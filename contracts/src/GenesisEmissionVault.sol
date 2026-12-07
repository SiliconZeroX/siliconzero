// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {SILToken} from "./SILToken.sol";

interface IGenesisClockClient {
    function genesis() external view returns (address);
}

contract GenesisEmissionVault is Ownable {
    uint256 public constant EPOCH_DURATION = 600;
    uint256 public constant HALVING_EPOCHS = 52_500;
    uint256 public constant FIRST_REWARD = 200 ether;

    SILToken public immutable sil;
    address public immutable genesisAdministrator;
    address public genesisScheduleRelay;
    uint256 public genesisStartTime;
    bool public genesisLocked;
    uint256 public releasedEpochs;
    address public miners;
    address public pareto;

    error InvalidPools();
    error InvalidGenesisTime();
    error InvalidGenesisRelay();
    error GenesisAlreadyLocked();
    error GenesisNotStarted();

    event GenesisScheduled(uint256 indexed startTime);
    event GenesisScheduleRelaySet(address indexed relay);
    event Released(uint256 indexed throughEpoch, uint256 miningAmount, uint256 paretoAmount);

    constructor(address administrator) Ownable(administrator) {
        genesisAdministrator = administrator;
        sil = new SILToken();
    }

    function setGenesisStartTime(uint256 startTime) external {
        if (msg.sender != genesisAdministrator && msg.sender != genesisScheduleRelay) {
            revert OwnableUnauthorizedAccount(msg.sender);
        }
        if (genesisLocked) revert GenesisAlreadyLocked();
        if (startTime <= block.timestamp) revert InvalidGenesisTime();
        genesisStartTime = startTime;
        genesisLocked = true;
        emit GenesisScheduled(startTime);
    }

    /// @notice Wire the materials contract once, so both entry points can set this same clock.
    function setGenesisScheduleRelay(address relay) external {
        if (msg.sender != genesisAdministrator) revert OwnableUnauthorizedAccount(msg.sender);
        if (genesisLocked) revert GenesisAlreadyLocked();
        if (genesisScheduleRelay != address(0) || relay.code.length == 0) revert InvalidGenesisRelay();
        if (IGenesisClockClient(relay).genesis() != address(this)) revert InvalidGenesisRelay();
        genesisScheduleRelay = relay;
        emit GenesisScheduleRelaySet(relay);
    }

    function startAt() external view returns (uint256) {
        return genesisStartTime;
    }

    function isGenesisLive() public view returns (bool) {
        return genesisLocked && block.timestamp >= genesisStartTime;
    }

    function requireGenesisStarted() external view {
        if (!isGenesisLive()) revert GenesisNotStarted();
    }

    function completedEpochsAt(uint256 timestamp) public view returns (uint256) {
        if (!genesisLocked || timestamp <= genesisStartTime) return 0;
        return (timestamp - genesisStartTime) / EPOCH_DURATION;
    }

    function setPools(address miningPool, address paretoPool) external onlyOwner {
        if (miners != address(0) || miningPool.code.length == 0 || paretoPool.code.length == 0) revert InvalidPools();
        miners = miningPool;
        pareto = paretoPool;
    }

    function rewardAt(uint256 epoch) public pure returns (uint256) {
        return FIRST_REWARD >> (epoch / HALVING_EPOCHS);
    }

    /// @notice Exact cumulative wei emission using the per-epoch mining share and AI remainder.
    function scheduled(uint256 epochs) public pure returns (uint256 mining, uint256 ai) {
        for (uint256 period; epochs != 0; ++period) {
            uint256 reward = FIRST_REWARD >> period;
            if (reward == 0) break;
            uint256 count = epochs < HALVING_EPOCHS ? epochs : HALVING_EPOCHS;
            uint256 miningPerEpoch = reward * 85 / 100;
            mining += miningPerEpoch * count;
            ai += (reward - miningPerEpoch) * count;
            epochs -= count;
        }
    }

    function release() external returns (uint256 mining, uint256 ai) {
        uint256 completed = completedEpochsAt(block.timestamp);
        if (completed <= releasedEpochs) return (0, 0);
        if (miners == address(0)) revert InvalidPools();
        (uint256 nextMining, uint256 nextAi) = scheduled(completed);
        (uint256 priorMining, uint256 priorAi) = scheduled(releasedEpochs);
        releasedEpochs = completed;
        mining = nextMining - priorMining;
        ai = nextAi - priorAi;
        if (mining != 0) sil.transfer(miners, mining);
        if (ai != 0) sil.transfer(pareto, ai);
        emit Released(completed, mining, ai);
    }
}
