// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {SiliconChip} from "./SiliconChip.sol";
import {ChipExchange} from "./ChipExchange.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SILToken} from "./SILToken.sol";
import {SiliconMaterials1155} from "./SiliconMaterials1155.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {Test1BoardRulesV2} from "./Test1BoardRulesV2.sol";
import {TCT1DividendPool} from "./TCT1DividendPool.sol";
import {ActiveHashratePool, IHashrateSource} from "./ActiveHashratePool.sol";
import {EconomicPolicy} from "./EconomicPolicy.sol";
import {ProcessGenerations} from "./ProcessGenerations.sol";
import {IEntropy} from "./interfaces/IProtocolAdapters.sol";

interface IProbeLocks {
    function hasPendingProbe(uint256 id) external view returns (bool);
}

interface IParetoStatus {
    function superseded(bytes32 fingerprint) external view returns (bool);
    function usableBlueprint(bytes32 fingerprint, address consumer, uint32 gates) external view returns (bool);
}

contract LithoFabEngine is Ownable, ReentrancyGuard, IHashrateSource {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Pending,
        Active,
        Annealing,
        Melted,
        Slashed,
        Failed,
        Cancelled
    }

    struct Fabrication {
        uint32 gates;
        uint8 node;
        bool calibrated;
        bool mounted;
        bool payBem;
        uint256 motherboard;
        uint256 credit;
        bytes32 blueprint;
    }

    struct Chip {
        address owner;
        address landlord;
        address probeRecipient;
        uint64 startedAt;
        uint64 withdrawAt;
        uint64 auditLockUntil;
        uint64 probeStart;
        uint64 probeUntil;
        uint32 gates;
        uint32 motherboardVersion;
        uint16 rentBps;
        uint16 yieldBps;
        uint8 node;
        Status status;
        bool calibrated;
        bool mounted;
        bool blackbox;
        bool payBem;
        uint256 motherboard;
        uint256 externalFee;
        uint256 paidSil;
        uint256 creditUsed;
        uint256 lockedSil;
        bytes32 blueprint;
        bytes32 trojanSeed;
        uint64 shieldUntil;
    }

    uint256 public constant ANNEALING = 72 hours;
    uint256 public constant PROBE_PATCH_COST = 5 ether;
    uint256 public constant MPW_PROTOCOL_FEE_BPS = 300;
    uint8 public constant openRedlineNode = 3;
    /// @dev Stored separately to preserve the existing getChip() return tuple and selector.
    struct Terms {
        uint64 policyVersion;
        uint32 generation;
        uint32 throughputBps;
    }

    struct Batch {
        uint64 orderedAt;
        uint64 readyAt;
        uint16 cells;
        uint8 lanes;
    }

    mapping(uint256 => Batch) public batches;
    SiliconChip public immutable chipNFT;
    ChipExchange public immutable exchange;
    event ProductionCancelled(uint256 indexed chipId);
    event AnnealingStarted(uint256 indexed chipId, uint64 withdrawAt);
    event ProductionScheduled(uint256 indexed chipId, uint64 readyAt, uint8 lanes, uint16 cells);
    EconomicPolicy public immutable policy;
    ProcessGenerations public immutable generations;
    mapping(uint256 => Terms) public orderTerms;
    event TermsPinned(uint256 indexed chipId, uint64 indexed policyVersion, uint32 indexed generation, uint32 throughputBps);
    error StaleQuote();

    SILToken public immutable sil;
    IERC20 public immutable bem;
    SiliconMaterials1155 public immutable materials;
    TCT1MotherboardRegistry public immutable boards;
    Test1BoardRulesV2 public immutable boardRules;
    ActiveHashratePool public immutable mining;
    TCT1DividendPool public immutable dividends;
    address public immutable externalVault;
    IEntropy public immutable entropy;
    uint256[2] public nativeLicense;
    uint256[2] public bemLicense;
    IParetoStatus public pareto;
    address public arena;
    uint256 public nextChipId = 1;
    uint256 public pendingRigCount;
    mapping(uint256 => Chip) private chips;
    mapping(address => uint256) public reforgeCredit;
    mapping(address => uint256) public nativeFeeRefunds;
    /// @notice Only pending mounted orders occupy production slots. Completed chips retain their rental terms.
    mapping(uint256 => uint256) public usedSlots;
    uint256[] private rigs;
    mapping(uint256 => uint256) private rigIndexPlusOne;

    error Unauthorized();
    error InvalidFabrication();
    error BusyChip();
    error Unready();
    event FabricationRequested(uint256 indexed chipId, address indexed owner, uint8 node, uint256 cost);
    event FabricationResolved(uint256 indexed chipId, bool success, uint256 lockedSil);
    event Melted(uint256 indexed chipId, uint8 exitType, uint256 returnedSil);
    event AuditSlashed(uint256 indexed chipId, uint256 totalRecovered);
    event ProbeStarted(uint256 indexed chipId, address indexed recipient, uint256 until);
    event MetalShieldCharged(uint256 indexed chipId, uint64 shieldUntil);
    event NativeFeeRefundAvailable(address indexed account, uint256 amount);

    constructor(
        SILToken silToken,
        SiliconMaterials1155 materialShop,
        TCT1MotherboardRegistry registry,
        ActiveHashratePool miningPool,
        TCT1DividendPool dividendPool,
        IERC20 bemToken,
        address vault,
        IEntropy randomness,
        uint256[2] memory nativeFees,
        uint256[2] memory bemFees,
        address admin
    ) Ownable(admin) {
        sil = silToken;
        materials = materialShop;
        policy = materialShop.policy();
        generations = materialShop.generations();
        if (generations.genesis() != miningPool.genesis()) revert InvalidFabrication();
        boards = registry;
        mining = miningPool;
        Test1BoardRulesV2 rules = miningPool.boardRules();
        if (address(rules) != address(0) && rules.REGISTRY() != registry) revert InvalidFabrication();
        boardRules = rules;
        dividends = dividendPool;
        bem = bemToken;
        externalVault = vault;
        entropy = randomness;
        nativeLicense = nativeFees;
        bemLicense = bemFees;
        chipNFT = new SiliconChip();
        exchange = new ChipExchange(IERC721(address(chipNFT)), IERC20(address(silToken)));
    }

    function wire(address hunt, IParetoStatus optimization) external onlyOwner {
        if (arena != address(0) || hunt.code.length == 0 || address(optimization).code.length == 0) {
            revert Unauthorized();
        }
        arena = hunt;
        pareto = optimization;
    }

    function getChip(uint256 chipId) external view returns (Chip memory) {
        return chips[chipId];
    }

    function rigCount() external view returns (uint256) {
        return rigs.length;
    }

    function rigAt(uint256 index) external view returns (uint256) {
        return rigs[index];
    }

    function nodeMultiplier(uint8 node) public pure returns (uint256) {
        uint256[6] memory multipliers = [uint256(100), 150, 220, 320, 600, 1000];
        if (node > 5) revert InvalidFabrication();
        return multipliers[node];
    }

    /// @notice Existing clients always buy generation one. Future releases are explicit opt-ins.
    function fabricationCost(uint32 gates, uint8 node) public view returns (uint256) {
        if (address(boardRules) != address(0)) {
            uint256[6] memory price = [uint256(40), 76, 128, 220, 380, 620];
            if (node > 5 || gates == 0 || gates > _cells(node) * 16) revert InvalidFabrication();
            return price[node] * 1 ether * policy.fabricationBps(node) / 10_000;
        }
        return (uint256(gates) + 8) * 1 ether * nodeMultiplier(node) * policy.fabricationBps(node) / 1_000_000;
    }

    function _cells(uint8 node) internal pure returns (uint16) {
        uint16[6] memory capacity = [uint16(1), 2, 4, 7, 12, 20];
        return capacity[node];
    }

    function _duration(uint8 node) private pure returns (uint64) {
        return node > 3 ? uint64(node - 2) * 1 days : 1 days;
    }

    function _weight(uint8 node, uint8 lanes, uint32 scale) private pure returns (uint256) {
        return nodeMultiplier(node) * scale * (lanes == 2 ? 19_550 : 10_000) / 10_000;
    }

    /// @notice Gates are per lane. M reserves two copies, never a user-reported performance multiplier.
    /// @dev Cost excludes material inventory, external licence and rent. Weight has four decimal places.
    function quoteSpec(uint8 node, uint8 lanes, uint32 generation) external view returns (
        uint256 cost, uint16 cells, uint256 masks, uint256 weight, uint64 duration, uint64 version
    ) {
        if (address(boardRules) == address(0) || lanes == 0 || lanes > 2) revert InvalidFabrication();
        (uint256 unit, uint64 current, uint32 scale) = quoteGeneration(1, node, generation);
        return (unit * lanes, _cells(node) * lanes, photoMaskCost(node),
            _weight(node, lanes, scale), _duration(node), current);
    }

    function quoteGeneration(uint32 gates, uint8 node, uint32 generation)
        public view returns (uint256 cost, uint64 policyVersion, uint32 throughputBps)
    {
        if (gates == 0 || gates > 10_000) revert InvalidFabrication();
        throughputBps = generations.throughputBps(generation);
        policyVersion = policy.version();
        cost = fabricationCost(gates, node) * throughputBps / 10_000;
    }

    function photoMaskCost(uint8 node) public pure returns (uint256) {
        uint256[6] memory costs = [uint256(1), 1, 2, 2, 4, 6];
        if (node > 5) revert InvalidFabrication();
        return costs[node];
    }

    function splitFabrication(uint256 amount, bool success, bool mountedOpen)
        public
        pure
        returns (uint256 locked, uint256 burned, uint256 boardDividends, uint256 ai)
    {
        if (!success) {
            burned = amount * 30 / 100;
            boardDividends = amount * 45 / 100;
        } else if (mountedOpen) {
            locked = amount * 60 / 100;
            burned = amount * 15 / 100;
            boardDividends = amount * 15 / 100;
        } else {
            locked = amount * 50 / 100;
            burned = amount * 20 / 100;
            boardDividends = amount * 20 / 100;
        }
        ai = amount - locked - burned - boardDividends;
    }

    struct Choice {
        uint32 generation;
        uint64 expectedPolicy;
        uint8 lanes;
        bytes32 expectedLease;
    }

    function requestFabrication(Fabrication calldata order, uint256 maxSil)
        external
        payable
        nonReentrant
        returns (uint256 chipId)
    {
        return _request(order, maxSil, Choice(1, policy.version(), 1, bytes32(0)));
    }

    function requestGeneration(Fabrication calldata order, uint256 maxSil, uint32 generation, uint64 expectedPolicy)
        external payable nonReentrant returns (uint256 chipId)
    {
        return _request(order, maxSil, Choice(generation, expectedPolicy, 1, bytes32(0)));
    }

    function requestSpec(Fabrication calldata order, uint8 lanes, uint256 maxSil, uint32 generation, uint64 expectedPolicy)
        external payable nonReentrant returns (uint256)
    {
        if (address(boardRules) == address(0) || lanes == 0 || lanes > 2) revert InvalidFabrication();
        return _request(order, maxSil, Choice(generation, expectedPolicy, lanes, bytes32(0)));
    }

    /// @notice Pin the holder, effective rent (zero for own boards) and registration epoch at signing.
    function requestSpecPinned(
        Fabrication calldata order, uint8 lanes, uint256 maxSil, uint32 generation, uint64 expectedPolicy,
        bytes32 expectedLease
    ) external payable nonReentrant returns (uint256) {
        if (address(boardRules) == address(0) || lanes == 0 || lanes > 2) revert InvalidFabrication();
        if (expectedLease == bytes32(0)) revert StaleQuote();
        return _request(order, maxSil, Choice(generation, expectedPolicy, lanes, expectedLease));
    }

    function _request(Fabrication calldata order, uint256 maxSil, Choice memory choice)
        private returns (uint256 chipId)
    {
        uint8 lanes = choice.lanes;
        uint32 generation = choice.generation;
        bool v2 = address(boardRules) != address(0);
        if (v2) {
            mining.genesis().requireGenesisStarted();
            if (!order.mounted) revert InvalidFabrication();
        }
        (uint256 cost, uint64 version, uint32 scale) = quoteGeneration(order.gates, order.node, generation);
        cost *= lanes;
        if (version != choice.expectedPolicy) revert StaleQuote();
        if (cost > maxSil || order.credit > cost || reforgeCredit[msg.sender] < order.credit) {
            revert InvalidFabrication();
        }
        if (order.blueprint != bytes32(0) && !pareto.usableBlueprint(order.blueprint, msg.sender, order.gates)) {
            revert InvalidFabrication();
        }
        chipId = nextChipId++;
        uint16 cells = v2 ? _cells(order.node) * lanes : uint16(Math.ceilDiv(order.gates, 16));
        uint64 readyAt = uint64(block.timestamp) + (v2 ? _duration(order.node) : 0);
        batches[chipId] = Batch(uint64(block.timestamp), readyAt, cells, v2 ? lanes : 0);
        emit ProductionScheduled(chipId, readyAt, v2 ? lanes : 0, cells);
        orderTerms[chipId] = Terms(version, generation, scale);
        emit TermsPinned(chipId, version, generation, scale);
        Chip storage row = chips[chipId];
        row.owner = msg.sender;
        row.startedAt = uint64(block.timestamp);
        row.gates = order.gates;
        row.node = order.node;
        row.status = Status.Pending;
        row.calibrated = order.calibrated;
        row.mounted = order.mounted;
        row.blackbox = order.node > openRedlineNode;
        row.yieldBps = 6500;
        row.motherboard = order.motherboard;
        row.payBem = order.payBem;
        row.creditUsed = order.credit;
        row.paidSil = cost;
        row.blueprint = order.blueprint;
        ++pendingRigCount;
        if (order.mounted) _reserveSlot(row, choice.expectedLease);
        if (order.calibrated) row.yieldBps = 10_000;
        reforgeCredit[msg.sender] -= order.credit;
        _holdExternalFee(row);
        IERC20(address(sil)).safeTransferFrom(msg.sender, address(this), cost - order.credit);
        materials.consume(msg.sender, 1, cells);
        materials.consume(msg.sender, 2, photoMaskCost(order.node));
        if (order.calibrated) materials.consume(msg.sender, 3, 1);
        if (row.yieldBps != 10_000 || row.blackbox) entropy.request(chipId);
        emit FabricationRequested(chipId, msg.sender, order.node, cost);
    }

    /// @notice Return the exact capacity and live rental terms enforced by this factory.
    function mpwInfo(uint256 tokenId)
        public
        view
        returns (address holder, uint8 slots, uint16 yieldBps, uint16 feeBps, bool open)
    {
        if (address(boardRules) == address(0)) return boards.mpwInfo(tokenId);
        return boardRules.mpwInfo(tokenId);
    }

    function _reserveSlot(Chip storage row, bytes32 expectedLease) internal {
        (address holder, uint8 slots, uint16 bonus, uint16 fee, bool open) = mpwInfo(row.motherboard);
        if (holder == address(0) || usedSlots[row.motherboard] >= slots || (!open && holder != msg.sender)) {
            revert InvalidFabrication();
        }
        row.landlord = holder;
        row.motherboardVersion = boards.registrationVersion(row.motherboard);
        row.rentBps = holder == msg.sender ? 0 : fee;
        // A legacy V2 call may use its own board, never implicitly accept a third-party lease.
        if (expectedLease == bytes32(0)) {
            if (holder != msg.sender && address(boardRules) != address(0)) revert StaleQuote();
        } else if (expectedLease != keccak256(abi.encode(row.motherboard, holder, row.rentBps, row.motherboardVersion))) {
            revert StaleQuote();
        }
        row.yieldBps += bonus;
        ++usedSlots[row.motherboard];
    }

    function quoteExternalFee(uint8 node, bool blackbox, bool rented, bool payBem) public view returns (uint256 fee) {
        if (node > 5 || blackbox != (node > openRedlineNode)) revert InvalidFabrication();
        if (blackbox) {
            fee = payBem ? bemLicense[node - 4] : nativeLicense[node - 4];
            if (fee == 0) revert InvalidFabrication();
        }
        if (rented) {
            uint256 base = payBem ? materials.starterBem() : materials.starterOkb();
            uint256 commission = Math.mulDiv(base, MPW_PROTOCOL_FEE_BPS, 10_000);
            if (commission == 0) revert InvalidFabrication();
            fee += commission;
        }
    }

    function _holdExternalFee(Chip storage row) internal {
        bool rented = row.mounted && row.landlord != row.owner;
        if (!row.blackbox && !rented) {
            if (msg.value != 0 || row.payBem) revert InvalidFabrication();
            return;
        }
        uint256 fee = quoteExternalFee(row.node, row.blackbox, rented, row.payBem);
        row.externalFee = fee;
        if (row.payBem) {
            if (msg.value != 0 || address(bem) == address(0)) revert InvalidFabrication();
            bem.safeTransferFrom(msg.sender, address(this), fee);
        } else {
            if (fee != msg.value) revert InvalidFabrication();
        }
    }

    function resolveFabrication(uint256 chipId) external nonReentrant returns (bool success) {
        Chip storage row = chips[chipId];
        if (row.status != Status.Pending) revert InvalidFabrication();
        Batch memory batch = batches[chipId];
        if (block.timestamp < batch.readyAt) revert Unready();
        success = row.yieldBps == 10_000;
        bytes32 trojanSeed;
        if (!success || row.blackbox) {
            (bool ready, uint256 roll, bytes32 seed) = entropy.result(chipId);
            if (!ready) revert Unready();
            success = roll % 10_000 < row.yieldBps;
            if (success && row.blackbox && seed == bytes32(0)) revert Unready();
            trojanSeed = seed;
        }
        _finishProduction(row, success ? Status.Active : Status.Failed);
        uint256 amount = row.paidSil;
        (uint256 locked, uint256 burned, uint256 boardDividends, uint256 ai) =
            splitFabrication(amount, success, row.mounted && !row.blackbox);
        row.lockedSil = locked;
        if (success) {
            row.startedAt = uint64(block.timestamp);
            row.trojanSeed = row.blackbox ? trojanSeed : bytes32(0);
            rigs.push(chipId);
            rigIndexPlusOne[chipId] = rigs.length;
            Terms memory terms = orderTerms[chipId];
            uint256 weight = _weight(row.node, batch.lanes, terms.throughputBps);
            chipNFT.issue(chipId, SiliconChip.Recipe(
                row.owner, batch.orderedAt, row.node, batch.lanes, row.rentBps != 0 || row.blueprint != bytes32(0),
                terms.generation, row.startedAt, row.motherboard, weight / 10
            ));
            mining.registerRig(
                chipId,
                weight,
                row.blueprint,
                row.motherboard,
                row.landlord,
                row.motherboardVersion,
                row.rentBps
            );
        } else {
            materials.mintScrap(row.owner);
            materials.restoreFailedMasks(row.owner, photoMaskCost(row.node));
        }
        _sendExternalFee(row, externalVault);
        sil.burn(burned);
        IERC20(address(sil)).safeTransfer(address(dividends), boardDividends);
        dividends.checkpoint();
        IERC20(address(sil)).safeTransfer(address(pareto), ai);
        emit FabricationResolved(chipId, success, locked);
    }

    /// @dev A timed-out mounted job can be cleared by a third party only on explicit evidence of
    /// missing entropy. Only legacy jobs allow the owner to recover against a reverting provider.
    function cancelUnfulfilled(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (
            row.status != Status.Pending || (!row.mounted && row.owner != msg.sender)
                || block.timestamp < row.startedAt + 1 days || block.timestamp < batches[chipId].readyAt
                || (row.yieldBps == 10_000 && !row.blackbox)
        ) revert Unready();
        try entropy.result(chipId) returns (bool ready, uint256 roll, bytes32 trojanSeed) {
            if (ready && (!row.blackbox || roll % 10_000 >= row.yieldBps || trojanSeed != bytes32(0))) {
                revert Unready();
            }
        } catch {
            if (row.owner != msg.sender || address(boardRules) != address(0)) revert Unready();
        }
        _finishProduction(row, Status.Cancelled);
        emit ProductionCancelled(chipId);
        reforgeCredit[row.owner] += row.creditUsed;
        IERC20(address(sil)).safeTransfer(row.owner, row.paidSil - row.creditUsed);
        _sendExternalFee(row, row.owner);
        materials.restoreFabrication(row.owner, batches[chipId].cells, photoMaskCost(row.node), row.calibrated);
    }

    function _sendExternalFee(Chip storage row, address receiver) internal {
        uint256 fee = row.externalFee;
        if (fee == 0) return;
        row.externalFee = 0;
        if (row.payBem) {
            bem.safeTransfer(receiver, fee);
        } else if (receiver != externalVault && receiver.code.length != 0) {
            nativeFeeRefunds[receiver] += fee;
            emit NativeFeeRefundAvailable(receiver, fee);
        } else {
            (bool ok,) = receiver.call{value: fee}("");
            if (!ok) revert InvalidFabrication();
        }
    }

    function claimNativeFeeRefund(address payable recipient) external nonReentrant {
        uint256 amount = nativeFeeRefunds[msg.sender];
        if (amount == 0 || recipient == address(0)) revert InvalidFabrication();
        delete nativeFeeRefunds[msg.sender];
        (bool ok,) = recipient.call{value: amount}("");
        if (!ok) revert InvalidFabrication();
    }

    function lockedSilOf(uint256 id) external view returns (uint256) {
        return chips[id].lockedSil;
    }

    function chipAvailable(uint256 id) public view returns (bool) {
        Chip storage row = chips[id];
        return row.status == Status.Active && !row.blackbox && block.timestamp >= row.auditLockUntil
            && block.timestamp >= row.probeUntil && !IProbeLocks(arena).hasPendingProbe(id);
    }

    function moveChip(uint256 id, address previous, address next) external nonReentrant {
        if (msg.sender != address(chipNFT) || chips[id].owner != previous) revert Unauthorized();
        if (!chipAvailable(id) || next == address(exchange)) revert BusyChip();
        mining.settleTransfer(id, previous);
        chips[id].owner = next;
    }

    function effectiveHashrate(uint256 chipId) public view returns (uint256) {
        return mining.rigHashrate(chipId);
    }

    function notifyBlueprintSuperseded(bytes32 fingerprint) external {
        if (msg.sender != address(pareto)) revert Unauthorized();
        mining.markBlueprintSuperseded(fingerprint);
    }

    function miningTerms(uint256 chipId)
        external
        view
        returns (
            uint256 weight,
            address holder,
            uint256 landlordBoard,
            uint16 rentBps,
            address probe,
            uint64 probeStart,
            uint64 probeEnd
        )
    {
        Chip storage row = chips[chipId];
        weight = effectiveHashrate(chipId);
        if (block.timestamp >= row.auditLockUntil) holder = row.owner;
        if (
            row.mounted && boards.activeHolder(row.motherboard) == row.landlord
                && boards.registrationVersion(row.motherboard) == row.motherboardVersion
        ) {
            landlordBoard = row.motherboard;
            rentBps = row.rentBps;
        }
        return (weight, holder, landlordBoard, rentBps, row.probeRecipient, row.probeStart, row.probeUntil);
    }

    function spendMaterialCredit(address account, uint256 amount) external nonReentrant {
        if (msg.sender != address(materials)) revert Unauthorized();
        reforgeCredit[account] -= amount;
        sil.burn(amount);
    }

    function meltForReforge(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        _requireExitable(chipId, row);
        _stopRig(chipId, row, Status.Melted);
        uint256 amount = row.lockedSil;
        row.lockedSil = 0;
        reforgeCredit[msg.sender] += amount;
        emit Melted(chipId, 0, amount);
    }

    function requestWithdrawMelt(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        _requireExitable(chipId, row);
        _stopRig(chipId, row, Status.Annealing);
        row.withdrawAt = uint64(block.timestamp + ANNEALING);
        emit AnnealingStarted(chipId, row.withdrawAt);
    }

    function claimWithdrawMelt(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (
            row.owner != msg.sender || row.status != Status.Annealing || block.timestamp < row.withdrawAt
                || block.timestamp < row.auditLockUntil
        ) revert Unready();
        row.status = Status.Melted;
        chipNFT.retire(chipId);
        uint256 amount = row.lockedSil;
        row.lockedSil = 0;
        IERC20(address(sil)).safeTransfer(msg.sender, amount);
        emit Melted(chipId, 1, amount);
    }

    function instantWithdrawMelt(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        _requireExitable(chipId, row);
        _stopRig(chipId, row, Status.Melted);
        uint256 amount = row.lockedSil;
        row.lockedSil = 0;
        uint256 tax = amount * 15 / 100;
        sil.burn(tax);
        IERC20(address(sil)).safeTransfer(msg.sender, amount - tax);
        emit Melted(chipId, 2, amount - tax);
    }

    function _requireExitable(uint256 id, Chip storage row) internal view {
        if (row.owner != msg.sender || row.status != Status.Active) revert Unauthorized();
        if (block.timestamp < row.auditLockUntil || (address(boardRules) != address(0) && IProbeLocks(arena).hasPendingProbe(id))) revert BusyChip();
    }

    /// @dev Both callers require Pending and transition out of it exactly once.
    function _finishProduction(Chip storage row, Status next) private {
        row.status = next;
        --pendingRigCount;
        if (row.mounted) --usedSlots[row.motherboard];
    }

    function _stopRig(uint256 chipId, Chip storage row, Status next) internal {
        mining.deactivateRig(chipId);
        uint256 index = rigIndexPlusOne[chipId];
        uint256 replacement = rigs[rigs.length - 1];
        rigs[index - 1] = replacement;
        rigIndexPlusOne[replacement] = index;
        rigs.pop();
        delete rigIndexPlusOne[chipId];
        if (next != Status.Annealing) chipNFT.retire(chipId);
        row.status = next;
    }

    function chargeMetalShield(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (row.owner != msg.sender || !row.blackbox || row.status != Status.Active) revert Unauthorized();
        uint256 base = Math.max(row.shieldUntil, block.timestamp);
        row.shieldUntil = uint64(Math.min(base + 48 hours, block.timestamp + 144 hours));
        materials.consume(msg.sender, 6, 1);
        emit MetalShieldCharged(chipId, row.shieldUntil);
    }

    function lockForAudit(uint256 chipId, uint64 until) external {
        if (msg.sender != arena) revert Unauthorized();
        Chip storage row = chips[chipId];
        if (!row.blackbox || (row.status != Status.Active && row.status != Status.Annealing)) {
            revert InvalidFabrication();
        }
        if (block.timestamp < row.auditLockUntil) revert BusyChip();
        if (row.status == Status.Annealing && until > row.withdrawAt) revert Unready();
        row.auditLockUntil = until;
    }

    function unlockAudit(uint256 chipId) external {
        if (msg.sender != arena) revert Unauthorized();
        chips[chipId].auditLockUntil = 0;
    }

    function slashAuditedChip(uint256 chipId) external nonReentrant returns (uint256 amount) {
        if (msg.sender != arena) revert Unauthorized();
        Chip storage row = chips[chipId];
        if (!row.blackbox || block.timestamp >= row.auditLockUntil) revert InvalidFabrication();
        if (row.status == Status.Active) _stopRig(chipId, row, Status.Slashed);
        else if (row.status == Status.Annealing) {
            row.status = Status.Slashed;
            chipNFT.retire(chipId);
        }
        else revert InvalidFabrication();
        amount = row.lockedSil;
        row.lockedSil = 0;
        if (amount != 0) IERC20(address(sil)).safeTransfer(arena, amount);
        amount += mining.releaseChip(chipId, arena);
        emit AuditSlashed(chipId, amount);
    }

    function startProbe(uint256 chipId, address recipient) external nonReentrant {
        if (msg.sender != arena) revert Unauthorized();
        Chip storage row = chips[chipId];
        if (row.status != Status.Active || block.timestamp < row.probeUntil) revert BusyChip();
        mining.setProbe(chipId, recipient);
        row.probeRecipient = recipient;
        row.probeStart = uint64(block.timestamp);
        row.probeUntil = uint64(block.timestamp + 24 hours);
        emit ProbeStarted(chipId, recipient, row.probeUntil);
    }

    function patchProbe(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (row.owner != msg.sender || block.timestamp >= row.probeUntil) revert Unauthorized();
        mining.setProbe(chipId, address(0));
        row.probeUntil = uint64(block.timestamp);
        IERC20(address(sil)).safeTransferFrom(msg.sender, address(this), PROBE_PATCH_COST);
        sil.burn(PROBE_PATCH_COST);
    }
}
