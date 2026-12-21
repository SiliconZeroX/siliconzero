// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Versioned price multipliers for future material purchases and fabrication orders.
/// @dev No token approvals, funds, external calls or ability to change existing orders.
contract EconomicPolicy {
    uint16 public constant BASE_BPS = 10_000;
    uint16 public constant MATERIAL_MIN = 8_000;
    uint16 public constant MATERIAL_MAX = 12_000;
    uint16 public constant FABRICATION_MIN = 9_000;
    uint16 public constant FABRICATION_MAX = 11_000;
    uint16 public constant MAX_STEP = 500;
    uint256 public constant NOTICE = 7 days;
    uint256 public constant COOLDOWN = 28 days;

    struct Policy {
        uint16[6] materials;
        uint16[6] fabrication;
        uint256 effectiveAt;
    }

    address public immutable governance;
    uint64 public version = 1;
    mapping(uint64 => Policy) private history;
    Policy private proposal;

    error InvalidGovernance();
    error Unauthorized();
    error InvalidIndex();
    error UnknownVersion();
    error PendingProposal();
    error NoProposal();
    error NoChange();
    error OutOfBounds();
    error StepTooLarge();
    error TooEarly();

    event PolicyProposed(
        uint64 indexed nextVersion, uint16[6] materials, uint16[6] fabrication, uint256 executableAt
    );
    event PolicyCancelled(uint64 indexed nextVersion);
    event PolicyExecuted(uint64 indexed version, uint16[6] materials, uint16[6] fabrication, uint256 effectiveAt);

    constructor(address governance_) {
        if (governance_ == address(0)) revert InvalidGovernance();
        governance = governance_;
        uint16[6] memory base;
        for (uint256 i; i < 6; ++i) base[i] = BASE_BPS;
        history[1] = Policy(base, base, block.timestamp);
        emit PolicyExecuted(1, base, base, block.timestamp);
    }

    modifier onlyGovernance() {
        if (msg.sender != governance) revert Unauthorized();
        _;
    }

    /// @param id One-based material ID, excluding scrap.
    function materialBps(uint256 id) external view returns (uint256) {
        if (id == 0 || id > 6) revert InvalidIndex();
        return history[version].materials[id - 1];
    }

    /// @param node Zero-based process index, from 180nm through 2nm.
    function fabricationBps(uint8 node) external view returns (uint256) {
        if (node >= 6) revert InvalidIndex();
        return history[version].fabrication[node];
    }

    function snapshot(uint64 number)
        external
        view
        returns (uint16[6] memory materials, uint16[6] memory fabrication, uint256 effectiveAt)
    {
        if (number == 0 || number > version) revert UnknownVersion();
        Policy storage row = history[number];
        return (row.materials, row.fabrication, row.effectiveAt);
    }

    /// @notice Returns zeroes when there is no proposal. The deadline only permits execution.
    function pending()
        external
        view
        returns (uint64 proposedVersion, uint16[6] memory materials, uint16[6] memory fabrication, uint256 executableAt)
    {
        if (proposal.effectiveAt != 0) proposedVersion = version + 1;
        return (proposedVersion, proposal.materials, proposal.fabrication, proposal.effectiveAt);
    }

    function propose(uint16[6] calldata materials, uint16[6] calldata fabrication) external onlyGovernance {
        if (proposal.effectiveAt != 0) revert PendingProposal();
        Policy storage live = history[version];
        bool changed;
        for (uint256 i; i < 6; ++i) {
            uint16 m = materials[i];
            uint16 f = fabrication[i];
            if (m < MATERIAL_MIN || m > MATERIAL_MAX || f < FABRICATION_MIN || f > FABRICATION_MAX) {
                revert OutOfBounds();
            }
            uint16 oldM = live.materials[i];
            uint16 oldF = live.fabrication[i];
            if (_delta(m, oldM) > MAX_STEP || _delta(f, oldF) > MAX_STEP) revert StepTooLarge();
            if (m != oldM || f != oldF) changed = true;
        }
        if (!changed) revert NoChange();
        // Initial deployment sets the neutral defaults. Cooldown starts at the first actual change.
        uint256 at = block.timestamp + NOTICE;
        if (version > 1 && live.effectiveAt + COOLDOWN > at) at = live.effectiveAt + COOLDOWN;
        proposal = Policy(materials, fabrication, at);
        emit PolicyProposed(version + 1, materials, fabrication, at);
    }

    function cancel() external onlyGovernance {
        if (proposal.effectiveAt == 0) revert NoProposal();
        delete proposal;
        emit PolicyCancelled(version + 1);
    }

    function execute() external {
        if (proposal.effectiveAt == 0) revert NoProposal();
        if (block.timestamp < proposal.effectiveAt) revert TooEarly();
        Policy memory next = proposal;
        next.effectiveAt = block.timestamp;
        delete proposal;
        ++version;
        history[version] = next;
        emit PolicyExecuted(version, next.materials, next.fabrication, next.effectiveAt);
    }

    function _delta(uint16 a, uint16 b) private pure returns (uint16) {
        return a >= b ? a - b : b - a;
    }
}
