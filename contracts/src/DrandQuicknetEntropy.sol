// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BLS2} from "./vendor/drand/BLS2.sol";
import {IEntropy} from "./interfaces/IProtocolAdapters.sol";
import {IProbeEntropy} from "./interfaces/IProbeEntropy.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";

interface IQuicknetArenaBinding {
    function fab() external view returns (address);
}

/// @notice Permissionless League of Entropy Quicknet beacons and fixed EVM block anchors.
/// @dev BLS verification follows Randamu's MIT QuicknetRegistry at commit 11af179a8287d978659aae07adb66aa60f64b8a6.
abstract contract QuicknetProofRegistry {
    bytes32 public constant DRAND_CHAIN_HASH = 0x52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971;
    uint256 public constant ANCHOR_DELAY = 2;
    uint256 private constant GENESIS_TIME = 1_692_803_367;
    uint256 private constant PERIOD = 3;
    string private constant DST = "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";

    struct Round {
        bytes32 randomness;
        bytes32 anchor;
        uint64 provenAt;
        uint64 anchorBlock;
        uint64 anchoredAt;
    }

    mapping(uint64 => Round) internal rounds;

    error WrongChain();
    error InvalidRound();
    error PrematureRound();
    error AlreadyProven();
    error InvalidSignature();
    error AnchorNotAvailable();

    event RoundProven(uint64 indexed roundNumber, bytes32 indexed randomness, bytes signature);
    event RoundAnchorPinned(uint64 indexed roundNumber, uint64 indexed blockNumber, bytes32 anchor);

    function roundPublishTime(uint64 roundNumber) public pure returns (uint256) {
        if (roundNumber == 0) revert InvalidRound();
        return GENESIS_TIME + (uint256(roundNumber) - 1) * PERIOD;
    }

    function firstRoundAtOrAfter(uint256 timestamp) public pure returns (uint64) {
        if (timestamp <= GENESIS_TIME) return 1;
        uint256 elapsed = timestamp - GENESIS_TIME;
        uint256 round = 1 + elapsed / PERIOD;
        if (elapsed % PERIOD != 0) ++round;
        if (round > type(uint64).max) revert InvalidRound();
        return uint64(round);
    }

    /// @notice Verify the official Quicknet BLS signature and commit to the block two heights ahead.
    function proveRound(bytes calldata signature, uint64 roundNumber) external {
        if (block.timestamp < roundPublishTime(roundNumber)) revert PrematureRound();
        Round storage round = rounds[roundNumber];
        if (round.provenAt != 0) revert AlreadyProven();
        if (signature.length != 48) revert InvalidSignature();

        (bool pairingSuccess, bool callSuccess) = BLS2.verifySingle(
            BLS2.g1UnmarshalCompressed(signature),
            _publicKey(),
            BLS2.hashToPoint(bytes(DST), abi.encodePacked(sha256(abi.encodePacked(roundNumber))))
        );
        if (!pairingSuccess || !callSuccess) revert InvalidSignature();

        bytes32 randomness = sha256(signature);
        round.randomness = randomness;
        round.provenAt = uint64(block.timestamp);
        round.anchorBlock = uint64(block.number + ANCHOR_DELAY);
        emit RoundProven(roundNumber, randomness, signature);
    }

    /// @notice Preserve the unique anchor during the EVM's 256-block blockhash window.
    /// @dev A missing or expired anchor cannot be re-assigned. A saved anchor never changes.
    function pinRoundAnchor(uint64 roundNumber) external returns (bytes32 anchor) {
        Round storage round = rounds[roundNumber];
        anchor = round.anchor;
        if (anchor != bytes32(0)) return anchor;
        uint64 targetBlock = round.anchorBlock;
        if (targetBlock == 0 || block.number <= targetBlock || block.number - targetBlock > 256) {
            revert AnchorNotAvailable();
        }
        anchor = blockhash(targetBlock);
        if (anchor == bytes32(0)) revert AnchorNotAvailable();
        round.anchor = anchor;
        round.anchoredAt = uint64(block.timestamp);
        emit RoundAnchorPinned(roundNumber, targetBlock, anchor);
    }

    function roundRandomness(uint64 roundNumber) external view returns (bytes32) {
        return rounds[roundNumber].randomness;
    }

    function provenAt(uint64 roundNumber) external view returns (uint64) {
        return rounds[roundNumber].provenAt;
    }

    function anchorBlock(uint64 roundNumber) external view returns (uint64) {
        return rounds[roundNumber].anchorBlock;
    }

    function anchorHash(uint64 roundNumber) external view returns (bytes32) {
        return rounds[roundNumber].anchor;
    }

    function anchoredAt(uint64 roundNumber) external view returns (uint64) {
        return rounds[roundNumber].anchoredAt;
    }

    function _publicKey() private pure returns (BLS2.PointG2 memory) {
        return BLS2.PointG2(
            0x03cf0f2896adee7eb8b5f01fcad39122,
            0x12c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d106451,
            0x0d1fec758c921cc22b0e17e63aaf4bcb,
            0x5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a,
            0x01a714f2edb74119a2f2b0d5a7c75ba9,
            0x02d163700a61bc224ededd8e63aef7be1aaf8e93d7a9718b047ccddb3eb5d68b,
            0x0e5db2b6bfbb01c867749cadffca88b3,
            0x6c24f3012ba09fc4d3022c5c37dce0f977d3adb5d183c7477c442b1f04515273
        );
    }
}

/// @notice Fabrication and probe entropy from fixed future Quicknet rounds and EVM block anchors.
abstract contract DrandQuicknetEntropyCore is QuicknetProofRegistry, IEntropy, IProbeEntropy {
    uint256 public constant ROUND_NOTICE = 60;
    uint256 public constant FULFILLMENT_WINDOW = 1 days;

    bytes32 private constant YIELD_DOMAIN = keccak256("SiliconZero Quicknet mainnet fabrication yield v1");
    bytes32 private constant AUDIT_DOMAIN = keccak256("SiliconZero Quicknet mainnet IRIS seed v1");
    bytes32 private constant PROBE_DOMAIN = keccak256("SiliconZero Quicknet mainnet probe roll v1");

    struct Job {
        uint64 round;
        uint64 deadline;
        bool blackbox;
    }

    struct ProbeJob {
        uint64 round;
        uint64 deadline;
    }

    address public immutable deployer;
    address public fab;
    address public arena;
    mapping(uint256 => Job) public jobs;
    mapping(bytes32 => ProbeJob) public probeJobs;

    error InvalidConfiguration();
    error Unauthorized();
    error InvalidJob();

    event FabBound(address indexed fab);
    event ArenaBound(address indexed arena);
    event FabricationRequested(uint256 indexed jobId, uint64 indexed round, uint64 deadline, bool blackbox);
    event ProbeRequested(bytes32 indexed jobId, uint64 indexed round, uint64 deadline);

    constructor() {
        deployer = msg.sender;
    }

    /// @notice The proof registry is integrated into the adapter at the same address.
    function registry() external view returns (address) {
        return address(this);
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
            || IQuicknetArenaBinding(hunt).fab() != fab) revert InvalidConfiguration();
        arena = hunt;
        emit ArenaBound(hunt);
    }

    function streamActive() public view returns (bool) {
        return fab != address(0) && arena != address(0);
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
        (bytes32 beacon, bytes32 anchor) = _beacon(job.round, job.deadline);
        if (anchor == bytes32(0)) return (false, 0, bytes32(0));
        roll = uint256(_derive(YIELD_DOMAIN, fab, bytes32(jobId), job.round, beacon, anchor));
        if (job.blackbox) {
            trojanSeed = _derive(AUDIT_DOMAIN, fab, bytes32(jobId), job.round, beacon, anchor);
            if (trojanSeed == bytes32(0)) trojanSeed = bytes32(uint256(1));
        }
        return (true, roll, trojanSeed);
    }

    function probeEntropyResult(bytes32 jobId) external view returns (bool ready, uint256 roll) {
        ProbeJob memory job = probeJobs[jobId];
        (bytes32 beacon, bytes32 anchor) = _beacon(job.round, job.deadline);
        if (anchor == bytes32(0)) return (false, 0);
        return (true, uint256(_derive(PROBE_DOMAIN, arena, jobId, job.round, beacon, anchor)));
    }

    function _schedule() private view returns (uint64 round, uint64 deadline) {
        round = firstRoundAtOrAfter(block.timestamp + ROUND_NOTICE);
        deadline = uint64(block.timestamp + FULFILLMENT_WINDOW);
    }

    function _beacon(uint64 roundNumber, uint64 deadline) private view returns (bytes32 beacon, bytes32 anchor) {
        Round storage round = rounds[roundNumber];
        // Persisting the timely anchor keeps readiness stable after the EVM hash window expires.
        if (round.anchoredAt == 0 || round.anchoredAt >= deadline) return (bytes32(0), bytes32(0));
        return (round.randomness, round.anchor);
    }

    function _derive(bytes32 domain, address requester, bytes32 jobId, uint64 round, bytes32 beacon, bytes32 anchor)
        private view returns (bytes32)
    {
        return keccak256(abi.encode(domain, block.chainid, address(this), requester, jobId, round, beacon, anchor));
    }
}

/// @notice Production Quicknet adapter for X Layer mainnet.
contract DrandQuicknetEntropy is DrandQuicknetEntropyCore {
    constructor() {
        if (block.chainid != 196) revert WrongChain();
    }
}

/// @notice X Layer testnet adapter using the production Quicknet logic.
contract DrandQuicknetTestnetEntropy is DrandQuicknetEntropyCore {
    constructor() {
        if (block.chainid != 1952) revert WrongChain();
    }
}
