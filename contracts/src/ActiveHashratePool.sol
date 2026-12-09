// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {SILToken} from "./SILToken.sol";
import {IBoardSettlement, TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {BoardRewardAccounting} from "./BoardRewardAccounting.sol";

interface IHashrateSource {
    function rigCount() external view returns (uint256);
    function rigAt(uint256 index) external view returns (uint256);
    function miningTerms(uint256 chipId)
        external
        view
        returns (
            uint256 weight,
            address owner,
            uint256 landlordBoard,
            uint16 landlordBps,
            address probeRecipient,
            uint64 probeStart,
            uint64 probeEnd
        );
}

/// @notice A shared mining accumulator for board weights and normalized fabrication cohorts.
/// @dev Decay changes at UTC midnight. A chip expires after 540 daily cohort boundaries.
contract ActiveHashratePool is Ownable, ReentrancyGuard, IBoardSettlement {
    using SafeERC20 for IERC20;
    using BoardRewardAccounting for BoardRewardAccounting.Ledger;

    uint256 public constant DECAY_DAYS = 540;
    uint256 public constant MAX_CHECKPOINT_STEPS = 8;
    uint256 private constant MAX_ACTIVE_DESIGNS = 48;
    uint256 private constant WEIGHT_SCALE = 1e27;
    uint256 private constant CREDIT_SCALE = 1e45;

    struct Era {
        uint256 base;
        uint256 bonus;
        uint256 index;
    }

    struct Expiry {
        uint256 base;
        uint256 bonus;
    }

    struct Rig {
        uint256 base;
        uint256 expiryDay;
        uint256 paidIndex;
        uint256 ownerCredit;
        bytes32 blueprint;
        uint256 landlordBoard;
        uint256 rentRemainder;
        address landlord;
        uint32 landlordVersion;
        uint16 rentBps;
        uint8 rentIndex;
        address probe;
        uint256 probeEndEpoch;
    }

    GenesisEmissionVault public immutable genesis;
    SILToken public immutable sil;
    TCT1MotherboardRegistry public immutable registry;
    IHashrateSource public source;
    uint256 public lastCheckpoint;
    uint256 public lastSettledEpoch;
    uint256 private scaledRigLiability;
    uint256 private liveRigBase;
    uint256 private probeExpiryBits;
    BoardRewardAccounting.Ledger private boardRewards;

    mapping(uint256 => Era) private eras;
    mapping(uint256 => Expiry) private dailyExpiries;
    mapping(uint256 => uint256) private expiredRigIndex;
    mapping(uint256 => mapping(uint256 => uint256)) private probeEndIndex;
    mapping(uint256 => Rig) private positions;
    mapping(address => uint256) private liquidReward;
    mapping(uint256 => uint256[]) private rentedRigs;

    bytes32[] private liveDesigns;
    mapping(bytes32 => uint256) private liveDesignIndex;
    mapping(bytes32 => bool) private supersededDesign;
    mapping(bytes32 => uint256) private supersededDay;
    mapping(bytes32 => mapping(uint256 => uint256)) private designEraBonus;
    mapping(bytes32 => mapping(uint256 => uint256)) private designExpiryBonus;
    mapping(bytes32 => mapping(uint256 => uint256)) private supersededIndex;

    error Unauthorized();
    error InvalidRig();
    error CheckpointBehind();
    event Checkpoint(uint256 indexed timestamp, uint256 rewards, uint256 totalWeight);

    constructor(GenesisEmissionVault emission, TCT1MotherboardRegistry boards, address admin) Ownable(admin) {
        genesis = emission;
        sil = emission.sil();
        registry = boards;
        lastCheckpoint = block.timestamp;
    }

    modifier onlySource() {
        if (msg.sender != address(source)) revert Unauthorized();
        _;
    }

    function setSource(IHashrateSource fab) external onlyOwner {
        if (address(source) != address(0) || address(fab).code.length == 0) revert Unauthorized();
        source = fab;
    }

    /// @notice Advance by at most eight UTC-day or probe-epoch boundaries.
    function checkpoint() public nonReentrant {
        _advance();
    }

    function _requireCurrent() private {
        _advance();
        if (lastCheckpoint != block.timestamp) revert CheckpointBehind();
    }

    function _advance() private {
        if (address(source) == address(0) || address(registry.miningPool()) != address(this)) return;
        bool live = genesis.isGenesisLive();
        if (live) {
            if (genesis.miners() != address(this)) revert InvalidRig();
            genesis.release();
        }
        uint256 target = block.timestamp;
        uint256 cursor = lastCheckpoint;
        uint256 boardWeight = live ? registry.totalRegisteredWeight() : 0;
        if (live) boardRewards.spread(0, boardWeight);

        for (uint256 step; step < MAX_CHECKPOINT_STEPS && cursor < target; ++step) {
            uint256 day = cursor / 1 days;
            uint256 nextDay = (day + 1) * 1 days;
            uint256 probeEpoch = _nextProbeExpiry();
            uint256 nextProbe = probeEpoch == type(uint256).max
                ? type(uint256).max
                : genesis.genesisStartTime() + probeEpoch * genesis.EPOCH_DURATION();
            uint256 next = Math.min(target, Math.min(liveRigBase == 0 ? type(uint256).max : nextDay, nextProbe));
            uint256 completed = genesis.completedEpochsAt(next);
            if (live) _distribute(_emissionsBetween(lastSettledEpoch, completed), boardWeight, day);
            lastSettledEpoch = completed;

            if (next == nextProbe) {
                uint256 era = day / DECAY_DAYS;
                probeEndIndex[probeEpoch][era] = eras[era].index;
                if (era != 0) probeEndIndex[probeEpoch][era - 1] = eras[era - 1].index;
                probeExpiryBits &= ~(uint256(1) << (probeEpoch % 256));
            }
            if (next == nextDay && liveRigBase != 0) _expireDay(day + 1);
            cursor = next;
        }

        lastCheckpoint = cursor;
        if (live && cursor == target) {
            // Includes direct transfers and emission which arrived while total weight was zero.
            uint256 booked = boardRewards.balance() + Math.ceilDiv(scaledRigLiability, CREDIT_SCALE);
            _distribute(sil.balanceOf(address(this)) - booked, boardWeight, cursor / 1 days);
        }
    }

    function _nextProbeExpiry() private view returns (uint256) {
        if (probeExpiryBits == 0) return type(uint256).max;
        uint256 first = lastSettledEpoch + 1;
        uint256 offset = first % 256;
        uint256 rotated = (probeExpiryBits >> offset) | (probeExpiryBits << (256 - offset));
        return first + Math.log2(rotated & (~rotated + 1));
    }

    function _emissionsBetween(uint256 prior, uint256 next) private view returns (uint256) {
        if (prior >= next) return 0;
        (uint256 beforeAmount,) = genesis.scheduled(prior);
        (uint256 afterAmount,) = genesis.scheduled(next);
        return afterAmount - beforeAmount;
    }

    function _distribute(uint256 amount, uint256 boardWeight, uint256 day) private {
        if (amount == 0) return;
        uint256 era = day / DECAY_DAYS;
        uint256 currentFactor = _decay(day % DECAY_DAYS);
        uint256 priorFactor = era == 0 ? 0 : _decay(day % DECAY_DAYS + DECAY_DAYS);
        uint256 currentUnits = eras[era].base + eras[era].bonus;
        uint256 priorUnits = era == 0 ? 0 : eras[era - 1].base + eras[era - 1].bonus;
        uint256 boardUnits = boardWeight * WEIGHT_SCALE;
        uint256 total = boardUnits + Math.mulDiv(currentUnits, currentFactor, WEIGHT_SCALE)
            + Math.mulDiv(priorUnits, priorFactor, WEIGHT_SCALE);
        if (total == 0) return;

        uint256 boardAmount = Math.mulDiv(amount, boardUnits, total);
        boardRewards.spread(boardAmount, boardWeight);
        uint256 rigScale = (amount - boardAmount) * CREDIT_SCALE;
        uint256 rigWeight = total - boardUnits;
        if (rigWeight != 0 && rigScale != 0) {
            uint256 currentIndex = _allocateEra(era, currentUnits, currentFactor, rigScale, rigWeight);
            uint256 priorIndex = era == 0 ? 0 : _allocateEra(era - 1, priorUnits, priorFactor, rigScale, rigWeight);
            uint256 credits = currentIndex * currentUnits + priorIndex * priorUnits;
            // Round the global denominator upwards within the captured allowance.
            if (credits > rigScale) revert InvalidRig();
            scaledRigLiability += credits;
        }
        emit Checkpoint(block.timestamp, amount, total / WEIGHT_SCALE);
    }

    function _allocateEra(uint256 era, uint256 units, uint256 factor, uint256 credits, uint256 rigWeight)
        private
        returns (uint256 increment)
    {
        if (units == 0) return 0;
        // The extra two denominator units cover both rounded aggregate era weights.
        increment = Math.mulDiv(credits, factor, (rigWeight + 2) * WEIGHT_SCALE);
        eras[era].index += increment;
    }

    function _decay(uint256 daysOld) private pure returns (uint256 factor) {
        factor = WEIGHT_SCALE;
        uint256 decay = 97 * WEIGHT_SCALE / 100;
        while (daysOld != 0) {
            if (daysOld & 1 != 0) factor = Math.mulDiv(factor, decay, WEIGHT_SCALE);
            daysOld >>= 1;
            decay = Math.mulDiv(decay, decay, WEIGHT_SCALE);
        }
    }

    function _expireDay(uint256 day) private {
        Expiry memory expiry = dailyExpiries[day];
        if (expiry.base == 0) return;
        uint256 era = (day - DECAY_DAYS) / DECAY_DAYS;
        Era storage cohort = eras[era];
        expiredRigIndex[day] = cohort.index;
        liveRigBase -= expiry.base;
        cohort.base -= expiry.base;
        cohort.bonus -= expiry.bonus;
        for (uint256 index; index < liveDesigns.length; ++index) {
            bytes32 design = liveDesigns[index];
            uint256 bonus = designExpiryBonus[design][day];
            if (bonus == 0) continue;
            designEraBonus[design][era] -= bonus;
            cohort.bonus -= bonus;
            delete designExpiryBonus[design][day];
        }
        delete dailyExpiries[day];
    }

    function registerRig(
        uint256 chipId,
        uint256 weight,
        bytes32 blueprint,
        uint256 landlordBoard,
        address landlord,
        uint32 landlordVersion,
        uint16 rentBps
    ) external onlySource nonReentrant {
        _requireCurrent();
        if (weight == 0 || positions[chipId].base != 0) revert InvalidRig();
        uint256 day = block.timestamp / 1 days;
        uint256 era = day / DECAY_DAYS;
        uint256 expires = day + DECAY_DAYS;
        Rig storage rig = positions[chipId];
        rig.base = Math.mulDiv(weight * WEIGHT_SCALE / 5, WEIGHT_SCALE, _decay(day % DECAY_DAYS), Math.Rounding.Ceil);
        rig.expiryDay = expires;
        rig.paidIndex = eras[era].index;
        rig.blueprint = blueprint;
        eras[era].base += rig.base;
        dailyExpiries[expires].base += rig.base;
        liveRigBase += rig.base;
        _changeBonus(rig, era, true);

        if (
            rentBps != 0 && registry.activeHolder(landlordBoard) == landlord
                && registry.registrationVersion(landlordBoard) == landlordVersion
        ) {
            uint256[] storage rented = rentedRigs[landlordBoard];
            if (rented.length >= 5) revert InvalidRig();
            rented.push(chipId);
            rig.landlordBoard = landlordBoard;
            rig.landlord = landlord;
            rig.landlordVersion = landlordVersion;
            rig.rentBps = rentBps;
            rig.rentIndex = uint8(rented.length);
        }
    }

    function _changeBonus(Rig storage rig, uint256 era, bool adding) private {
        bytes32 design = rig.blueprint;
        if (supersededDesign[design]) return;
        uint256 bonus = rig.base * 4;
        Era storage cohort = eras[era];
        cohort.bonus = adding ? cohort.bonus + bonus : cohort.bonus - bonus;
        if (design == bytes32(0)) {
            Expiry storage expiry = dailyExpiries[rig.expiryDay];
            expiry.bonus = adding ? expiry.bonus + bonus : expiry.bonus - bonus;
            return;
        }
        if (liveDesignIndex[design] == 0) {
            if (liveDesigns.length >= MAX_ACTIVE_DESIGNS) revert InvalidRig();
            liveDesigns.push(design);
            liveDesignIndex[design] = liveDesigns.length;
        }
        uint256 atExpiry = designExpiryBonus[design][rig.expiryDay];
        designExpiryBonus[design][rig.expiryDay] = adding ? atExpiry + bonus : atExpiry - bonus;
        uint256 designBonus = designEraBonus[design][era];
        designEraBonus[design][era] = adding ? designBonus + bonus : designBonus - bonus;
    }

    function markBlueprintSuperseded(bytes32 design) external onlySource nonReentrant {
        _requireCurrent();
        if (design == bytes32(0) || supersededDesign[design]) revert InvalidRig();
        supersededDesign[design] = true;
        uint256 day = block.timestamp / 1 days;
        supersededDay[design] = day;
        uint256 era = day / DECAY_DAYS;
        _freezeDesign(design, era);
        if (era != 0) _freezeDesign(design, era - 1);

        uint256 index = liveDesignIndex[design];
        if (index != 0) {
            bytes32 replacement = liveDesigns[liveDesigns.length - 1];
            liveDesigns[index - 1] = replacement;
            liveDesignIndex[replacement] = index;
            liveDesigns.pop();
            delete liveDesignIndex[design];
        }
    }

    function _freezeDesign(bytes32 design, uint256 era) private {
        supersededIndex[design][era] = eras[era].index;
        eras[era].bonus -= designEraBonus[design][era];
        delete designEraBonus[design][era];
    }

    function deactivateRig(uint256 chipId) external onlySource nonReentrant {
        _requireCurrent();
        Rig storage rig = positions[chipId];
        if (rig.base == 0) revert InvalidRig();
        _settle(rig);
        if (block.timestamp / 1 days < rig.expiryDay) {
            uint256 era = _eraOf(rig);
            liveRigBase -= rig.base;
            eras[era].base -= rig.base;
            dailyExpiries[rig.expiryDay].base -= rig.base;
            _changeBonus(rig, era, false);
        }
        _detachRent(rig);
        rig.base = 0;
        rig.probe = address(0);
    }

    function setProbe(uint256 chipId, address recipient) external onlySource nonReentrant {
        _requireCurrent();
        Rig storage rig = positions[chipId];
        if (rig.base == 0) revert InvalidRig();
        _settle(rig);
        rig.probe = recipient;
        if (recipient != address(0)) {
            uint256 endEpoch = genesis.completedEpochsAt(block.timestamp + 24 hours);
            if (endEpoch <= lastSettledEpoch || endEpoch > lastSettledEpoch + 144) revert InvalidRig();
            rig.probeEndEpoch = endEpoch;
            probeExpiryBits |= uint256(1) << (endEpoch % 256);
        }
    }

    function rigHashrate(uint256 chipId) external view returns (uint256) {
        Rig storage rig = positions[chipId];
        uint256 day = block.timestamp / 1 days;
        if (rig.base == 0 || day >= rig.expiryDay) return 0;
        uint256 ageInEra = day - _eraOf(rig) * DECAY_DAYS;
        uint256 units = supersededDesign[rig.blueprint] ? rig.base : rig.base * 5;
        return Math.mulDiv(units, _decay(ageInEra), WEIGHT_SCALE * WEIGHT_SCALE);
    }

    function _eraOf(Rig storage rig) private view returns (uint256) {
        return (rig.expiryDay - DECAY_DAYS) / DECAY_DAYS;
    }

    function _pending(Rig storage rig) private view returns (uint256 net, uint256 rent, uint256 probe, uint256 end) {
        if (rig.base == 0) return (0, 0, 0, rig.paidIndex);
        uint256 era = _eraOf(rig);
        end = lastCheckpoint / 1 days >= rig.expiryDay ? expiredRigIndex[rig.expiryDay] : eras[era].index;
        uint256 from = rig.paidIndex;
        uint256 gross = _rigGross(rig, era, from, end);
        if (
            rig.rentBps != 0 && registry.activeHolder(rig.landlordBoard) == rig.landlord
                && registry.registrationVersion(rig.landlordBoard) == rig.landlordVersion
        ) {
            rent = Math.mulDiv(gross, rig.rentBps, 10_000);
        }
        if (rig.probe != address(0)) {
            uint256 cutoff = end;
            uint256 probeEnds = genesis.genesisStartTime() + rig.probeEndEpoch * genesis.EPOCH_DURATION();
            if (lastSettledEpoch >= rig.probeEndEpoch && rig.expiryDay * 1 days > probeEnds) {
                cutoff = Math.min(end, probeEndIndex[rig.probeEndEpoch][era]);
            }
            probe = _rigGross(rig, era, from, cutoff) / 4;
        }
        net = gross - rent - probe;
    }

    function _rigGross(Rig storage rig, uint256 era, uint256 from, uint256 to) private view returns (uint256 gross) {
        if (to <= from) return 0;
        gross = (to - from) * rig.base;
        // A rig that expired before this replacement earned its full multiplier through expiry.
        bool lostBonus = supersededDesign[rig.blueprint] && rig.expiryDay > supersededDay[rig.blueprint];
        uint256 until = lostBonus ? Math.min(to, supersededIndex[rig.blueprint][era]) : to;
        if (until > from) gross += (until - from) * rig.base * 4;
    }

    function _settle(Rig storage rig) private {
        (uint256 ownerCredit, uint256 rent, uint256 probe, uint256 end) = _pending(rig);
        rig.paidIndex = end;
        rig.ownerCredit += ownerCredit;
        if (probe != 0) liquidReward[rig.probe] += probe;
        if (rent != 0) {
            uint256 rentCredit = rent + rig.rentRemainder;
            uint256 payableRent = rentCredit / CREDIT_SCALE;
            rig.rentRemainder = rentCredit % CREDIT_SCALE;
            if (payableRent != 0) {
                scaledRigLiability -= payableRent * CREDIT_SCALE;
                boardRewards.credit(rig.landlordBoard, payableRent);
            }
        }
    }

    function _settleBoardRent(uint256 tokenId) private {
        uint256[] storage rented = rentedRigs[tokenId];
        for (uint256 i; i < rented.length; ++i) {
            _settle(positions[rented[i]]);
        }
    }

    function _detachRent(Rig storage rig) private {
        uint256 index = rig.rentIndex;
        if (index == 0) return;
        _dropRent(rig);
        uint256[] storage rented = rentedRigs[rig.landlordBoard];
        uint256 replacement = rented[rented.length - 1];
        if (index != rented.length) {
            rented[index - 1] = replacement;
            positions[replacement].rentIndex = uint8(index);
        }
        rented.pop();
    }

    function _dropRent(Rig storage rig) private {
        scaledRigLiability -= rig.rentRemainder;
        rig.rentRemainder = 0;
        rig.rentIndex = 0;
        rig.rentBps = 0;
    }

    function settleChip(uint256 chipId) external nonReentrant {
        _requireCurrent();
        _settle(positions[chipId]);
    }

    function claimBoard(uint256 tokenId) external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        if (registry.activeHolder(tokenId) != msg.sender) revert Unauthorized();
        if (address(registry.miningPool()) != address(this)) return 0;
        _requireCurrent();
        _settleBoardRent(tokenId);
        amount = boardRewards.take(tokenId, registry.registrationVersion(tokenId), registry.genesisHashrate(tokenId));
        if (amount != 0) IERC20(address(sil)).safeTransfer(msg.sender, amount);
    }

    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external nonReentrant {
        if (msg.sender != address(registry)) revert Unauthorized();
        _requireCurrent();
        uint256[] storage rented = rentedRigs[tokenId];
        for (uint256 i; i < rented.length; ++i) {
            Rig storage rig = positions[rented[i]];
            _settle(rig);
            _dropRent(rig);
        }
        delete rentedRigs[tokenId];
        boardRewards.changePosition(tokenId, nextVersion, oldWeight, registry.totalRegisteredWeight() - oldWeight);
    }

    function boardCredits(uint256 tokenId, uint32 version) external view returns (uint256) {
        if (version != registry.registrationVersion(tokenId)) return 0;
        uint256 boardWeight = registry.genesisHashrate(tokenId);
        if (boardWeight == 0) return 0;
        uint256 amount = boardRewards.pending(tokenId, version, boardWeight);
        uint256[] storage rented = rentedRigs[tokenId];
        for (uint256 i; i < rented.length; ++i) {
            Rig storage rig = positions[rented[i]];
            (, uint256 rent,,) = _pending(rig);
            amount += (rent + rig.rentRemainder) / CREDIT_SCALE;
        }
        return amount;
    }

    function boardAccRewardPerWeight() external view returns (uint256) {
        return boardRewards.accRewardPerWeight;
    }

    function chipCredits(uint256 chipId) external view returns (uint256) {
        Rig storage rig = positions[chipId];
        (uint256 pending,,,) = _pending(rig);
        return (rig.ownerCredit + pending) / CREDIT_SCALE;
    }

    function liquidCredits(address recipient) external view returns (uint256) {
        return liquidReward[recipient] / CREDIT_SCALE;
    }

    function liability() external view returns (uint256) {
        return scaledRigLiability / CREDIT_SCALE + boardRewards.liability();
    }

    function claimChip(uint256 chipId) external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        (, address holder,,,,,) = source.miningTerms(chipId);
        if (holder != msg.sender) revert Unauthorized();
        _requireCurrent();
        return _releaseChip(chipId, msg.sender);
    }

    function releaseChip(uint256 chipId, address receiver) external onlySource nonReentrant returns (uint256 amount) {
        _requireCurrent();
        return _releaseChip(chipId, receiver);
    }

    function _releaseChip(uint256 chipId, address receiver) private returns (uint256 amount) {
        Rig storage rig = positions[chipId];
        _settle(rig);
        uint256 credit = rig.ownerCredit;
        amount = credit / CREDIT_SCALE;
        uint256 deduction = rig.base == 0 ? credit : amount * CREDIT_SCALE;
        rig.ownerCredit = credit - deduction;
        scaledRigLiability -= deduction;
        if (amount != 0) IERC20(address(sil)).safeTransfer(receiver, amount);
    }

    function claimLiquid() external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        _requireCurrent();
        amount = liquidReward[msg.sender] / CREDIT_SCALE;
        uint256 deduction = amount * CREDIT_SCALE;
        liquidReward[msg.sender] -= deduction;
        scaledRigLiability -= deduction;
        if (amount != 0) IERC20(address(sil)).safeTransfer(msg.sender, amount);
    }
}
