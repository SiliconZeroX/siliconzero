// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SILToken} from "./SILToken.sol";
import {Test1BoardRulesV2} from "./Test1BoardRulesV2.sol";

interface IGenesisClockClient {
    function genesis() external view returns (address);
}

interface IGenesisRegistry {
    function registeredCount() external view returns (uint256);
}

contract GenesisEmissionVault is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address private constant XLAYER_TEST1_REGISTRY = 0x21f89cF1622a10E4795D689E81109B558118c09B;
    uint256 public constant EPOCH_DURATION = 600;
    uint256 public constant HALVING_EPOCHS = 52_500;
    uint256 public constant FIRST_REWARD = 200 ether;
    uint256 public constant GENESIS_NOTICE_PERIOD = 48 hours;
    uint256 public constant GENESIS_BOARD_MILESTONE = 1_000;

    SILToken public immutable sil;
    Test1BoardRulesV2 public immutable boardRules;
    address public immutable genesisAdministrator;
    address public genesisScheduleRelay;
    IGenesisRegistry public launchRegistry;
    uint256 public announcedGenesisTime;
    uint256 public genesisAnnouncedAt;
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
    error InvalidLaunchRegistry();
    error GenesisMilestoneNotMet();
    error GenesisNoticeNotMet();

    event GenesisScheduled(uint256 indexed startTime);
    event GenesisAnnounced(uint256 indexed startTime, uint256 announcedAt, uint256 registeredBoards);
    event GenesisLaunchRegistrySet(address indexed registry);
    event GenesisScheduleRelaySet(address indexed relay);
    event Released(uint256 indexed throughEpoch, uint256 miningAmount, uint256 paretoAmount);

    constructor(address administrator) Ownable(administrator) {
        genesisAdministrator = administrator;
        sil = new SILToken();
        // The production catalog cannot be selected or replaced by an administrator.
        if (block.chainid == 196) boardRules = new Test1BoardRulesV2();
    }

    function setGenesisStartTime(uint256 startTime) external {
        if (msg.sender != genesisAdministrator && msg.sender != genesisScheduleRelay) {
            revert OwnableUnauthorizedAccount(msg.sender);
        }
        if (genesisLocked) revert GenesisAlreadyLocked();
        if (startTime <= block.timestamp) revert InvalidGenesisTime();
        if (_requiresNotice()) {
            _checkMilestone();
            if (announcedGenesisTime != startTime || block.timestamp - genesisAnnouncedAt < GENESIS_NOTICE_PERIOD) {
                revert GenesisNoticeNotMet();
            }
        }
        genesisStartTime = startTime;
        genesisLocked = true;
        emit GenesisScheduled(startTime);
    }

    /// @notice Bind the already deployed Registry as the source of the launch milestone.
    function setLaunchRegistry(address registry) external {
        if (msg.sender != genesisAdministrator) revert OwnableUnauthorizedAccount(msg.sender);
        if (genesisLocked) revert GenesisAlreadyLocked();
        if (address(launchRegistry) != address(0) || registry.code.length == 0
            || (block.chainid == 196 && registry != XLAYER_TEST1_REGISTRY)) revert InvalidLaunchRegistry();
        launchRegistry = IGenesisRegistry(registry);
        emit GenesisLaunchRegistrySet(registry);
    }

    /// @notice Publish the exact start time. Editing the announcement restarts its public notice period.
    function announceGenesisStartTime(uint256 startTime) external {
        if (msg.sender != genesisAdministrator) revert OwnableUnauthorizedAccount(msg.sender);
        if (genesisLocked) revert GenesisAlreadyLocked();
        if (startTime <= block.timestamp + GENESIS_NOTICE_PERIOD) revert InvalidGenesisTime();
        uint256 count = _checkMilestone();
        announcedGenesisTime = startTime;
        genesisAnnouncedAt = block.timestamp;
        emit GenesisAnnounced(startTime, block.timestamp, count);
    }

    function _requiresNotice() private view returns (bool) {
        return block.chainid == 196 || address(launchRegistry) != address(0);
    }

    function _checkMilestone() private view returns (uint256 count) {
        if (address(launchRegistry) == address(0)) revert InvalidLaunchRegistry();
        count = launchRegistry.registeredCount();
        if (count < GENESIS_BOARD_MILESTONE) revert GenesisMilestoneNotMet();
        if (block.chainid == 196) {
            if (!boardRules.ready() || address(boardRules.REGISTRY().miningPool()) != miners) {
                revert InvalidLaunchRegistry();
            }
            (, count,) = boardRules.totals();
            if (count < GENESIS_BOARD_MILESTONE || !boardRules.hasActiveBoards(GENESIS_BOARD_MILESTONE)) {
                revert GenesisMilestoneNotMet();
            }
        }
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

    function release() external nonReentrant returns (uint256 mining, uint256 ai) {
        uint256 completed = completedEpochsAt(block.timestamp);
        if (completed <= releasedEpochs) return (0, 0);
        if (miners == address(0)) revert InvalidPools();
        (uint256 nextMining, uint256 nextAi) = scheduled(completed);
        (uint256 priorMining, uint256 priorAi) = scheduled(releasedEpochs);
        releasedEpochs = completed;
        mining = nextMining - priorMining;
        ai = nextAi - priorAi;
        if (mining != 0) IERC20(address(sil)).safeTransfer(miners, mining);
        if (ai != 0) IERC20(address(sil)).safeTransfer(pareto, ai);
        emit Released(completed, mining, ai);
    }
}
