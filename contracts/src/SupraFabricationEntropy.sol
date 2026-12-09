// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IEntropy} from "./interfaces/IProtocolAdapters.sol";
import {IProbeEntropy} from "./interfaces/IProbeEntropy.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";

interface ISupraV3Router {
    function generateRequest(string calldata callback, uint8 count, uint256 confirmations, address client)
        external returns (uint256 nonce);
}

interface ISupraV3Deposit {
    function getContractDetails(address consumer) external view returns (uint128, uint128);
    function checkClientFund(address client) external view returns (uint128);
    function checkMinBalanceClient(address client) external view returns (uint128);
}

interface ISupraArenaBinding {
    function fab() external view returns (address);
}

/// @notice X Layer Testnet adapter for the published Supra dVRF V3 router and deposit.
/// @dev The subscription wallet independently enrolls and funds the adapter through Supra. Only the
/// published router can fulfill a request. No local caller can submit a random word as proof.
contract SupraFabricationEntropy is IEntropy, IProbeEntropy {
    uint256 public constant CHAIN_ID = 1952;
    address public constant ROUTER = 0x7c569Db6da9955001779b99580CC70c557DFD509;
    address public constant DEPOSIT = 0xAf5Ed99C6Bc898B6b8009caA86bda27218a80A36;
    uint256 public constant FULFILLMENT_WINDOW = 1 days;
    uint256 public constant AUDIT_ANCHOR_DELAY = 2;
    uint256 public constant REQUEST_CONFIRMATIONS = 3;

    bytes32 private constant FAB_JOB_DOMAIN = keccak256("SiliconZero Supra fabrication request v1");
    bytes32 private constant PROBE_JOB_DOMAIN = keccak256("SiliconZero Supra probe request v1");
    bytes32 private constant YIELD_DOMAIN = keccak256("SiliconZero Supra fabrication yield v1");
    bytes32 private constant AUDIT_SEED_DOMAIN = keccak256("SiliconZero Supra IRIS fault-vector seed v1");
    bytes32 private constant PROBE_ROLL_DOMAIN = keccak256("SiliconZero Supra probe roll v1");

    struct Job {
        uint256 nonce;
        uint256 randomness;
        uint64 deadline;
        uint64 callbackBlock;
        bool blackbox;
        bool fulfilled;
    }

    address public immutable deployer;
    address public immutable client;
    address public fab;
    address public arena;
    mapping(bytes32 => Job) private requests;
    mapping(uint256 => bytes32) private nonceRequests;
    mapping(uint256 => bytes32) public auditAnchors;

    error UnsupportedChain();
    error InvalidConfiguration();
    error Unauthorized();
    error InvalidJob();
    error InvalidCallback();
    error InvalidAuditAnchor();

    event FabBound(address indexed fab);
    event ArenaBound(address indexed arena);
    event FabricationRequested(uint256 indexed jobId, uint256 indexed nonce, uint64 deadline, bool blackbox);
    event ProbeRequested(bytes32 indexed jobId, uint256 indexed nonce, uint64 deadline);
    event RandomnessAccepted(uint256 indexed nonce, uint256 randomness);
    event AuditAnchorPinned(uint256 indexed jobId, uint256 indexed anchorBlock, bytes32 anchor);

    constructor(address subscriptionClient) {
        if (block.chainid != CHAIN_ID) revert UnsupportedChain();
        if (subscriptionClient == address(0) || ROUTER.code.length == 0 || DEPOSIT.code.length == 0) {
            revert InvalidConfiguration();
        }
        client = subscriptionClient;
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
        if (arena != address(0) || fab == address(0) || hunt.code.length == 0 || LithoFabEngine(fab).arena() != hunt
            || ISupraArenaBinding(hunt).fab() != fab) revert InvalidConfiguration();
        arena = hunt;
        emit ArenaBound(hunt);
    }

    /// @notice Show whether the adapter is wired, enrolled and the subscription meets its configured minimum.
    /// @dev The router enforces the actual eligibility and balance for each request independently.
    function streamActive() external view returns (bool) {
        if (fab == address(0) || arena == address(0)) return false;
        ISupraV3Deposit deposit = ISupraV3Deposit(DEPOSIT);
        try deposit.getContractDetails(address(this)) returns (uint128 gasPrice, uint128 gasLimit) {
            if (gasPrice == 0 || gasLimit == 0) return false;
        } catch {
            return false;
        }
        uint128 minimum = deposit.checkMinBalanceClient(client);
        return minimum != 0 && deposit.checkClientFund(client) >= minimum;
    }

    function request(uint256 jobId) external {
        if (msg.sender != fab) revert Unauthorized();
        LithoFabEngine.Chip memory chip = LithoFabEngine(fab).getChip(jobId);
        if (jobId == 0 || chip.status != LithoFabEngine.Status.Pending || chip.startedAt != block.timestamp) {
            revert InvalidJob();
        }
        uint64 deadline = uint64(chip.startedAt + FULFILLMENT_WINDOW);
        uint256 nonce = _request(_fabKey(jobId), deadline, chip.blackbox);
        emit FabricationRequested(jobId, nonce, deadline, chip.blackbox);
    }

    function requestProbe(bytes32 jobId) external returns (uint64 deadline) {
        if (msg.sender != arena) revert Unauthorized();
        if (jobId == bytes32(0)) revert InvalidJob();
        deadline = uint64(block.timestamp + FULFILLMENT_WINDOW);
        uint256 nonce = _request(_probeKey(jobId), deadline, false);
        emit ProbeRequested(jobId, nonce, deadline);
    }

    function _request(bytes32 key, uint64 deadline, bool blackbox) private returns (uint256 nonce) {
        Job storage job = requests[key];
        if (job.deadline != 0) revert InvalidJob();
        job.deadline = deadline;
        job.blackbox = blackbox;
        nonce = ISupraV3Router(ROUTER).generateRequest(
            "supraCallback(uint256,uint256[])", 1, REQUEST_CONFIRMATIONS, client
        );
        if (nonceRequests[nonce] != bytes32(0)) revert InvalidJob();
        nonceRequests[nonce] = key;
        job.nonce = nonce;
    }

    function supraCallback(uint256 nonce, uint256[] calldata randomWords) external {
        if (msg.sender != ROUTER) revert Unauthorized();
        bytes32 key = nonceRequests[nonce];
        if (key == bytes32(0) || randomWords.length != 1) revert InvalidCallback();
        Job storage job = requests[key];
        if (job.fulfilled || block.timestamp >= job.deadline) return;
        job.fulfilled = true;
        job.callbackBlock = uint64(block.number);
        job.randomness = randomWords[0];
        emit RandomnessAccepted(nonce, job.randomness);
    }

    function auditAnchorBlock(uint256 jobId) public view returns (uint256) {
        Job storage job = requests[_fabKey(jobId)];
        if (!job.blackbox || !job.fulfilled) return 0;
        return uint256(job.callbackBlock) + AUDIT_ANCHOR_DELAY;
    }

    function pinAuditAnchor(uint256 jobId) external returns (bytes32 anchor) {
        uint256 anchorBlock = auditAnchorBlock(jobId);
        if (anchorBlock == 0 || block.timestamp >= requests[_fabKey(jobId)].deadline) revert InvalidAuditAnchor();
        anchor = auditAnchors[jobId];
        if (anchor != bytes32(0)) return anchor;
        anchor = _recentAnchor(anchorBlock);
        if (anchor == bytes32(0)) revert InvalidAuditAnchor();
        auditAnchors[jobId] = anchor;
        emit AuditAnchorPinned(jobId, anchorBlock, anchor);
    }

    function result(uint256 jobId) external view returns (bool ready, uint256 roll, bytes32 trojanSeed) {
        Job storage job = requests[_fabKey(jobId)];
        if (!job.fulfilled) return (false, 0, bytes32(0));
        roll = uint256(keccak256(abi.encode(YIELD_DOMAIN, block.chainid, address(this), fab, jobId, job.nonce, job.randomness)));
        if (job.blackbox) {
            bytes32 anchor = auditAnchors[jobId];
            if (anchor == bytes32(0) && block.timestamp < job.deadline) {
                anchor = _recentAnchor(uint256(job.callbackBlock) + AUDIT_ANCHOR_DELAY);
            }
            if (anchor == bytes32(0)) return (true, roll, bytes32(0));
            trojanSeed = keccak256(abi.encode(
                AUDIT_SEED_DOMAIN, block.chainid, address(this), fab, jobId, job.nonce, job.randomness, anchor
            ));
            if (trojanSeed == bytes32(0)) trojanSeed = bytes32(uint256(1));
        }
        return (true, roll, trojanSeed);
    }

    function probeEntropyResult(bytes32 jobId) external view returns (bool ready, uint256 roll) {
        Job storage job = requests[_probeKey(jobId)];
        if (!job.fulfilled) return (false, 0);
        return (true, uint256(keccak256(abi.encode(
            PROBE_ROLL_DOMAIN, block.chainid, address(this), arena, jobId, job.nonce, job.randomness
        ))));
    }

    function _recentAnchor(uint256 anchorBlock) private view returns (bytes32) {
        if (block.number <= anchorBlock || block.number - anchorBlock > 256) return bytes32(0);
        return blockhash(anchorBlock);
    }

    function _fabKey(uint256 jobId) private pure returns (bytes32) {
        return keccak256(abi.encode(FAB_JOB_DOMAIN, jobId));
    }

    function _probeKey(bytes32 jobId) private pure returns (bytes32) {
        return keccak256(abi.encode(PROBE_JOB_DOMAIN, jobId));
    }
}
