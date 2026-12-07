// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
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

/// @notice A board accumulator plus a bounded checkpoint over fabricated rigs.
contract ActiveHashratePool is Ownable, ReentrancyGuard, IBoardSettlement {
    using BoardRewardAccounting for BoardRewardAccounting.Ledger;

    GenesisEmissionVault public immutable genesis;
    SILToken public immutable sil;
    TCT1MotherboardRegistry public immutable registry;
    IHashrateSource public source;
    uint256 public lastCheckpoint;
    uint256 public lastSettledEpoch;
    uint256 private rigLiability;
    BoardRewardAccounting.Ledger private boardRewards;
    mapping(uint256 => uint256) public chipCredits;
    mapping(address => uint256) public liquidCredits;

    error Unauthorized();
    event Checkpoint(uint256 indexed timestamp, uint256 rewards, uint256 totalWeight);

    constructor(GenesisEmissionVault emission, TCT1MotherboardRegistry boards, address admin) Ownable(admin) {
        genesis = emission;
        sil = emission.sil();
        registry = boards;
        lastCheckpoint = block.timestamp;
    }

    function setSource(IHashrateSource fab) external onlyOwner {
        if (address(source) != address(0) || address(fab).code.length == 0) revert Unauthorized();
        source = fab;
    }

    function checkpoint() public nonReentrant {
        if (
            address(source) == address(0) || address(registry.miningPool()) != address(this) || !genesis.isGenesisLive()
        ) {
            return;
        }
        genesis.release();
        uint256 bookedForBoards = boardRewards.balance();
        uint256 available = sil.balanceOf(address(this)) - rigLiability - bookedForBoards;
        uint256 boardWeight = registry.totalRegisteredWeight();
        boardRewards.spread(0, boardWeight);
        uint256 priorEpoch = lastSettledEpoch;
        uint256 nextEpoch = genesis.releasedEpochs();
        lastSettledEpoch = nextEpoch;
        lastCheckpoint = block.timestamp;
        if (available == 0) return;

        uint256 rigs = source.rigCount();
        uint256[] memory rigWeights = new uint256[](rigs);
        uint256 total = boardWeight;
        for (uint256 i; i < rigs; ++i) {
            (rigWeights[i],,,,,,) = source.miningTerms(source.rigAt(i));
            total += rigWeights[i];
        }
        if (total == 0) return;

        uint256 assignedToBoards = Math.mulDiv(available, boardWeight, total);
        boardRewards.spread(assignedToBoards, boardWeight);
        uint256 assignedToRigs;
        uint256 supplementalRewards = available - _emissionsBetween(priorEpoch, nextEpoch);
        for (uint256 i; i < rigs; ++i) {
            if (rigWeights[i] == 0) continue;
            uint256 chipId = source.rigAt(i);
            uint256 amount = Math.mulDiv(available, rigWeights[i], total);
            assignedToRigs += _creditRig(chipId, amount, available, supplementalRewards, priorEpoch, nextEpoch);
        }
        rigLiability += assignedToRigs;
        emit Checkpoint(block.timestamp, boardRewards.balance() - bookedForBoards + assignedToRigs, total);
    }

    function _creditRig(
        uint256 chipId,
        uint256 amount,
        uint256 available,
        uint256 supplementalRewards,
        uint256 priorEpoch,
        uint256 nextEpoch
    ) internal returns (uint256 netRigAmount) {
        (,, uint256 landlordBoard, uint16 rent, address probe, uint64 start, uint64 end) = source.miningTerms(chipId);
        uint256 rentAmount = rent == 0 ? 0 : amount * rent / 10_000;
        if (rentAmount != 0) {
            boardRewards.credit(landlordBoard, rentAmount);
        }
        uint256 probeAmount;
        if (probe != address(0)) {
            uint256 probeFrom = Math.max(genesis.completedEpochsAt(start), priorEpoch);
            uint256 probeUntil = Math.min(genesis.completedEpochsAt(end), nextEpoch);
            uint256 eligible = _emissionsBetween(probeFrom, probeUntil);
            if (start <= block.timestamp && block.timestamp < end) eligible += supplementalRewards;
            probeAmount = Math.mulDiv(amount, eligible, available) / 4;
        }
        if (probeAmount != 0) liquidCredits[probe] += probeAmount;
        netRigAmount = amount - rentAmount;
        chipCredits[chipId] += netRigAmount - probeAmount;
    }

    function _emissionsBetween(uint256 prior, uint256 next) internal view returns (uint256 amount) {
        if (prior >= next) return 0;
        (uint256 beforeAmount,) = genesis.scheduled(prior);
        (uint256 afterAmount,) = genesis.scheduled(next);
        amount = afterAmount - beforeAmount;
    }

    function claimBoard(uint256 tokenId) external returns (uint256 amount) {
        genesis.requireGenesisStarted();
        if (registry.activeHolder(tokenId) != msg.sender) revert Unauthorized();
        if (address(registry.miningPool()) != address(this)) return 0;
        checkpoint();
        amount = boardRewards.take(tokenId, registry.registrationVersion(tokenId), registry.genesisHashrate(tokenId));
        if (amount != 0) sil.transfer(msg.sender, amount);
    }

    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external {
        if (msg.sender != address(registry)) revert Unauthorized();
        checkpoint();
        boardRewards.changePosition(tokenId, nextVersion, oldWeight, registry.totalRegisteredWeight() - oldWeight);
    }

    function boardCredits(uint256 tokenId, uint32 version) external view returns (uint256) {
        if (version != registry.registrationVersion(tokenId)) return 0;
        return boardRewards.pending(tokenId, version, registry.genesisHashrate(tokenId));
    }

    function boardAccRewardPerWeight() external view returns (uint256) {
        return boardRewards.accRewardPerWeight;
    }

    function liability() external view returns (uint256) {
        return rigLiability + boardRewards.liability();
    }

    function claimChip(uint256 chipId) external returns (uint256 amount) {
        genesis.requireGenesisStarted();
        checkpoint();
        (, address holder,,,,,) = source.miningTerms(chipId);
        if (holder != msg.sender) revert Unauthorized();
        amount = _releaseChip(chipId, msg.sender);
    }

    function releaseChip(uint256 chipId, address receiver) external returns (uint256 amount) {
        if (msg.sender != address(source)) revert Unauthorized();
        return _releaseChip(chipId, receiver);
    }

    function _releaseChip(uint256 chipId, address receiver) internal returns (uint256 amount) {
        amount = chipCredits[chipId];
        delete chipCredits[chipId];
        _pay(receiver, amount);
    }

    function claimLiquid() external returns (uint256 amount) {
        genesis.requireGenesisStarted();
        checkpoint();
        amount = liquidCredits[msg.sender];
        delete liquidCredits[msg.sender];
        _pay(msg.sender, amount);
    }

    function _pay(address receiver, uint256 amount) internal {
        rigLiability -= amount;
        if (amount != 0) sil.transfer(receiver, amount);
    }
}
