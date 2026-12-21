// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IGameplayModule {
    function moduleInfo() external view returns (address fab, bytes32 moduleId, uint64 version);
}

/// @notice Discovery only. Listing gives a module no authority over the fab or user assets.
/// @dev Review standalone immutable modules. A runtime hash cannot attest proxy implementation storage.
contract GameplayModuleRegistry {
    uint256 public constant DELAY = 7 days;
    address public immutable governance;
    address public immutable fab;
    bytes32 public immutable fabCodeHash;

    struct Proposal {
        address implementation;
        uint64 version;
        uint256 executableAt;
        bytes32 runtimeHash;
    }

    mapping(bytes32 => Proposal) public pending;
    mapping(bytes32 => uint64) public latestVersion;
    mapping(bytes32 => mapping(uint64 => address)) private modules;
    mapping(bytes32 => mapping(uint64 => bytes32)) public runtimeHash;
    mapping(address => bool) private published;

    error Unauthorized();
    error InvalidModule();
    error InvalidVersion();
    error AlreadyPending();
    error NothingPending();
    error DelayNotElapsed();
    error RuntimeChanged();

    event Proposed(
        bytes32 indexed moduleId,
        uint64 indexed version,
        address indexed implementation,
        bytes32 runtimeHash,
        uint256 executableAt
    );
    event Cancelled(bytes32 indexed moduleId, uint64 indexed version, address indexed implementation);
    event Published(bytes32 indexed moduleId, uint64 indexed version, address indexed implementation, bytes32 runtimeHash);

    constructor(address proposer, address engine) {
        if (proposer == address(0) || engine.code.length == 0 || proposer == engine) revert InvalidModule();
        governance = proposer;
        fab = engine;
        fabCodeHash = engine.codehash;
    }

    modifier onlyGovernance() {
        if (msg.sender != governance) revert Unauthorized();
        _;
    }

    function propose(bytes32 moduleId, uint64 version, address implementation) external onlyGovernance {
        if (pending[moduleId].implementation != address(0)) revert AlreadyPending();
        if (version != uint256(latestVersion[moduleId]) + 1) revert InvalidVersion();
        if (
            moduleId == bytes32(0) || implementation.code.length == 0 || implementation == address(this)
                || implementation == fab || published[implementation]
        ) revert InvalidModule();
        bytes32 hash = implementation.codehash;
        _check(moduleId, version, implementation, hash);
        uint256 eta = block.timestamp + DELAY;
        pending[moduleId] = Proposal(implementation, version, eta, hash);
        emit Proposed(moduleId, version, implementation, hash, eta);
    }

    function cancel(bytes32 moduleId) external onlyGovernance {
        Proposal memory p = pending[moduleId];
        if (p.implementation == address(0)) revert NothingPending();
        delete pending[moduleId];
        emit Cancelled(moduleId, p.version, p.implementation);
    }

    function execute(bytes32 moduleId) external {
        Proposal memory p = pending[moduleId];
        if (p.implementation == address(0)) revert NothingPending();
        if (block.timestamp < p.executableAt) revert DelayNotElapsed();
        if (published[p.implementation]) revert InvalidModule();
        _check(moduleId, p.version, p.implementation, p.runtimeHash);
        delete pending[moduleId];
        published[p.implementation] = true;
        modules[moduleId][p.version] = p.implementation;
        runtimeHash[moduleId][p.version] = p.runtimeHash;
        latestVersion[moduleId] = p.version;
        emit Published(moduleId, p.version, p.implementation, p.runtimeHash);
    }

    function latest(bytes32 moduleId) external view returns (address) {
        return lookup(moduleId, latestVersion[moduleId]);
    }

    /// @notice Pin an explicit version for existing gameplay. Never fall back to another implementation.
    function lookup(bytes32 moduleId, uint64 version) public view returns (address implementation) {
        implementation = modules[moduleId][version];
        if (implementation == address(0)) revert InvalidVersion();
        _check(moduleId, version, implementation, runtimeHash[moduleId][version]);
    }

    function _check(bytes32 moduleId, uint64 version, address implementation, bytes32 hash) private view {
        if (fab.codehash != fabCodeHash || implementation.codehash != hash) revert RuntimeChanged();
        // External view call compiles to STATICCALL. No module is ever invoked with write privileges.
        try IGameplayModule(implementation).moduleInfo{gas: 50_000}() returns (address engine, bytes32 id, uint64 v) {
            if (engine != fab || id != moduleId || v != version) revert InvalidModule();
        } catch {
            revert InvalidModule();
        }
    }
}
