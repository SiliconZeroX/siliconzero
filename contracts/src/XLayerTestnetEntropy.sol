// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IEntropy} from "./interfaces/IProtocolAdapters.sol";
import {IProbeEntropy} from "./interfaces/IProbeEntropy.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";
import {XLayerQuicknetRegistry} from "./XLayerQuicknetRegistry.sol";

interface ITestnetArenaBinding {
    function fab() external view returns (address);
}

/// @notice X Layer testnet entropy backed by permissionlessly relayed, onchain-verified Quicknet beacons.
contract XLayerTestnetEntropy is IEntropy, IProbeEntropy {
    uint256 private constant GENESIS_TIME = 1_692_803_367;
    uint256 private constant PERIOD = 3;
    uint256 public constant ROUND_NOTICE = 60;
    uint256 public constant FULFILLMENT_WINDOW = 1 days;
    bytes32 private constant YIELD_DOMAIN = keccak256("SiliconZero Quicknet testnet fabrication yield v1");
    bytes32 private constant AUDIT_DOMAIN = keccak256("SiliconZero Quicknet testnet IRIS seed v1");
    bytes32 private constant PROBE_DOMAIN = keccak256("SiliconZero Quicknet testnet probe roll v1");

    struct Job {
        uint64 round;
        uint64 deadline;
        bool blackbox;
    }

    struct ProbeJob {
        uint64 round;
        uint64 deadline;
    }

    XLayerQuicknetRegistry public immutable registry;
    address public immutable deployer;
    address public fab;
    address public arena;
    mapping(uint256 => Job) public jobs;
    mapping(bytes32 => ProbeJob) public probeJobs;

    error WrongChain();
    error InvalidConfiguration();
    error Unauthorized();
    error InvalidJob();

    event FabBound(address indexed fab);
    event ArenaBound(address indexed arena);
    event FabricationRequested(uint256 indexed jobId, uint64 indexed round, uint64 deadline, bool blackbox);
    event ProbeRequested(bytes32 indexed jobId, uint64 indexed round, uint64 deadline);

    constructor(XLayerQuicknetRegistry proofRegistry) {
        if (block.chainid != 1952) revert WrongChain();
        if (address(proofRegistry).codehash != keccak256(type(XLayerQuicknetRegistry).runtimeCode)) {
            revert InvalidConfiguration();
        }
        registry = proofRegistry;
        deployer = msg.sender;
    }

    function bindFab(address factory) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (fab != address(0) || factory.code.length == 0 || address(LithoFabEngine(factory).entropy()) != address(this)) {
            revert InvalidConfiguration();
        }
        fab = factory;
        emit FabBound(factory);
    }

    function bindArena(address hunt) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (fab == address(0) || arena != address(0) || hunt.code.length == 0 || LithoFabEngine(fab).arena() != hunt
            || ITestnetArenaBinding(hunt).fab() != fab) revert InvalidConfiguration();
        arena = hunt;
        emit ArenaBound(hunt);
    }

    function streamActive() public view returns (bool) {
        return fab != address(0) && arena != address(0);
    }

    function roundPublishTime(uint64 roundNumber) external view returns (uint256) {
        return registry.roundPublishTime(roundNumber);
    }

    function request(uint256 jobId) external {
        if (msg.sender != fab) revert Unauthorized();
        if (!streamActive() || jobId == 0 || jobs[jobId].round != 0) revert InvalidJob();
        LithoFabEngine.Chip memory chip = LithoFabEngine(fab).getChip(jobId);
        if (chip.status != LithoFabEngine.Status.Pending || chip.startedAt != block.timestamp) revert InvalidJob();
        (uint64 round, uint64 deadline) = _schedule();
        jobs[jobId] = Job(round, deadline, chip.blackbox);
        emit FabricationRequested(jobId, round, deadline, chip.blackbox);
    }

    function requestProbe(bytes32 jobId) external returns (uint64 deadline) {
        if (msg.sender != arena) revert Unauthorized();
        if (!streamActive() || jobId == bytes32(0) || probeJobs[jobId].round != 0) revert InvalidJob();
        uint64 round;
        (round, deadline) = _schedule();
        probeJobs[jobId] = ProbeJob(round, deadline);
        emit ProbeRequested(jobId, round, deadline);
    }

    function result(uint256 jobId) external view returns (bool ready, uint256 roll, bytes32 trojanSeed) {
        Job memory job = jobs[jobId];
        bytes32 beacon;
        (ready, beacon) = _beacon(job.round, job.deadline);
        if (!ready) return (false, 0, bytes32(0));
        roll = uint256(_derive(YIELD_DOMAIN, fab, bytes32(jobId), job.round, beacon));
        if (job.blackbox) {
            trojanSeed = _derive(AUDIT_DOMAIN, fab, bytes32(jobId), job.round, beacon);
            if (trojanSeed == bytes32(0)) trojanSeed = bytes32(uint256(1));
        }
    }

    function probeEntropyResult(bytes32 jobId) external view returns (bool ready, uint256 roll) {
        ProbeJob memory job = probeJobs[jobId];
        bytes32 beacon;
        (ready, beacon) = _beacon(job.round, job.deadline);
        if (ready) roll = uint256(_derive(PROBE_DOMAIN, arena, jobId, job.round, beacon));
    }

    function _schedule() private view returns (uint64 round, uint64 deadline) {
        uint256 baseTime = block.timestamp + ROUND_NOTICE;
        if (baseTime < GENESIS_TIME) revert InvalidJob();
        round = uint64(1 + (baseTime - GENESIS_TIME + PERIOD - 1) / PERIOD);
        deadline = uint64(block.timestamp + FULFILLMENT_WINDOW);
    }

    function _beacon(uint64 round, uint64 deadline) private view returns (bool, bytes32) {
        if (round == 0) return (false, bytes32(0));
        uint64 verifiedAt = registry.provenAt(round);
        if (verifiedAt == 0 || verifiedAt >= deadline) return (false, bytes32(0));
        return (true, registry.roundRandomness(round));
    }

    function _derive(bytes32 domain, address requester, bytes32 jobId, uint64 round, bytes32 beacon)
        private view returns (bytes32)
    {
        return keccak256(abi.encode(domain, block.chainid, address(this), requester, jobId, round, beacon));
    }
}
