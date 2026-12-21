// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";

/// @notice Optional new revisions of the six original processes. Published revisions never expire.
/// @dev No callbacks or token permissions. Throughput and SIL job cost scale together.
///      Neither this contract nor the governance address determines a rig's owner or accrued rewards.
contract ProcessGenerations {
    uint256 public constant NOTICE = 7 days;
    uint256 public constant MIN_INTERVAL = 180 days;
    uint32 public constant MAX_BPS = 100_000;
    uint32 public constant MAX_STEP_BPS = 1_500;
    address public immutable governance;
    GenesisEmissionVault public immutable genesis;

    struct Generation {
        uint32 throughputBps;
        uint64 activatedAt;
        bytes32 specification;
    }

    struct Proposal {
        uint32 throughputBps;
        uint64 executableAt;
        bytes32 specification;
    }

    uint32 public latest = 1;
    mapping(uint32 => Generation) public generations;
    Proposal public pending;
    mapping(bytes32 => bool) public published;

    error InvalidGeneration();
    error Unauthorized();
    error TooEarly();
    event Proposed(uint32 indexed revision, uint32 throughputBps, bytes32 specification, uint64 executableAt);
    event Cancelled(uint32 indexed revision, bytes32 specification);
    event Activated(uint32 indexed revision, uint32 throughputBps, bytes32 specification);

    constructor(address governance_, GenesisEmissionVault genesis_) {
        if (governance_ == address(0) || address(genesis_).code.length == 0) revert InvalidGeneration();
        governance = governance_;
        genesis = genesis_;
        bytes32 initial = keccak256("SiliconZero.generation.1");
        generations[1] = Generation(10_000, uint64(block.timestamp), initial);
        published[initial] = true;
        emit Activated(1, 10_000, initial);
    }

    function throughputBps(uint32 revision) external view returns (uint32 value) {
        value = generations[revision].throughputBps;
        if (value == 0) revert InvalidGeneration();
    }

    function propose(uint32 bps, bytes32 specification) external {
        if (msg.sender != governance) revert Unauthorized();
        if (!genesis.isGenesisLive()) revert TooEarly();
        Generation storage prior = generations[latest];
        if (
            pending.executableAt != 0 || specification == bytes32(0) || published[specification]
                || bps <= prior.throughputBps || bps > MAX_BPS
                || uint256(bps) * 10_000 > uint256(prior.throughputBps) * (10_000 + MAX_STEP_BPS)
        ) revert InvalidGeneration();
        // No catch-up burst after a long pause or a long Pre-Launch.
        uint256 first = (latest == 1 ? genesis.genesisStartTime() : uint256(prior.activatedAt)) + MIN_INTERVAL;
        uint256 eta = block.timestamp + NOTICE;
        if (eta < first) eta = first;
        pending = Proposal(bps, uint64(eta), specification);
        emit Proposed(latest + 1, bps, specification, uint64(eta));
    }

    function cancel() external {
        if (msg.sender != governance) revert Unauthorized();
        if (pending.executableAt == 0) revert InvalidGeneration();
        emit Cancelled(latest + 1, pending.specification);
        delete pending;
    }

    function execute() external {
        Proposal memory change = pending;
        if (change.executableAt == 0) revert InvalidGeneration();
        if (block.timestamp < change.executableAt) revert TooEarly();
        delete pending;
        published[change.specification] = true;
        generations[++latest] = Generation(change.throughputBps, uint64(block.timestamp), change.specification);
        emit Activated(latest, change.throughputBps, change.specification);
    }
}
