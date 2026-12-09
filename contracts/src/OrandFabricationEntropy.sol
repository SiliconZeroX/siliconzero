// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IEntropy} from "./interfaces/IProtocolAdapters.sol";
import {IProbeEntropy} from "./interfaces/IProbeEntropy.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";

/// @dev Minimal reader and authenticated bootstrap ABI from the published Orand V3 contracts.
interface IOrandV3 {
    struct ECVRFProof {
        uint256[2] gamma;
        uint256 c;
        uint256 s;
        uint256 alpha;
        address uWitness;
        uint256[2] cGammaWitness;
        uint256[2] sHashWitness;
        uint256 zInv;
    }

    function getTotalEpoch(address receiver) external view returns (uint96);
    function getEpochResult(address receiver, uint96 epoch) external view returns (uint256);
    function getECVRFVerifier() external view returns (address);
    function getOracle() external view returns (address);
    function getOperator() external view returns (address);
    function getPublicKey() external view returns (uint256[2] memory);
    function genesis(bytes calldata fraudProof, ECVRFProof calldata ecvrfProof) external returns (bool);
}

interface IOrandProofVerifier {
    function verifyStructECVRFProof(uint256[2] calldata publicKey, IOrandV3.ECVRFProof calldata proof)
        external view returns (uint256);
}

interface IOrandRequestOracle {
    function request(uint256 identifier, bytes calldata data) external returns (bool);
}

interface IOrandArenaBinding {
    function fab() external view returns (address);
}

/// @notice SiliconZero's pull-based adapter for an authenticated, receiver-specific Orochi Orand V3 stream.
/// @dev See github.com/orochi-network/smart-contracts/tree/main/contracts/orand-v3.
contract OrandFabricationEntropy is IEntropy, IProbeEntropy {
    bytes32 private constant SEED_DOMAIN = keccak256("SiliconZero Orand stream seed v1");
    bytes32 private constant YIELD_DOMAIN = keccak256("SiliconZero fabrication yield v1");
    bytes32 private constant AUDIT_SEED_DOMAIN = keccak256("SiliconZero IRIS fault-vector seed v1.2");
    bytes32 private constant PROBE_ROLL_DOMAIN = keccak256("SiliconZero synthetic probe roll v1.1");
    uint256 public constant FULFILLMENT_WINDOW = 1 days;
    uint256 public constant SIGNAL_RETRY_INTERVAL = 10 minutes;
    uint256 public constant AUDIT_ANCHOR_DELAY = 2;

    struct Job {
        uint96 targetEpoch;
        uint64 deadline;
        bool blackbox;
    }

    struct CertifiedEpoch {
        uint256 randomness;
        uint64 certifiedAt;
        uint64 certifiedBlock;
    }

    struct ProbeJob {
        uint96 targetEpoch;
        uint64 deadline;
    }

    address public immutable deployer;
    address public immutable orandOperator;
    IOrandV3 public immutable provider;
    IOrandProofVerifier public immutable verifier;
    IOrandRequestOracle public immutable oracle;
    bytes32 public immutable verifierCodeHash;
    uint256 public immutable publicKeyX;
    uint256 public immutable publicKeyY;
    address public fab;
    address public arena;
    bool public streamActive;
    uint96 public lastCertifiedEpoch;
    uint96 public lastAssignedEpoch;
    uint96 public lastSignaledEpoch;
    uint64 public lastSignalAt;
    mapping(uint256 => Job) public jobs;
    mapping(bytes32 => ProbeJob) public probeJobs;
    mapping(uint96 => CertifiedEpoch) public certifiedEpochs;
    mapping(uint256 => bytes32) public auditAnchors;

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidBootstrap();
    error InvalidEpoch();
    error InvalidAuditAnchor();
    error InvalidJob();
    error RequestFailed();

    event FabBound(address indexed fab);
    event ArenaBound(address indexed arena);
    event StreamActivated(uint256 seed, uint256 randomness);
    event JobRequested(uint256 indexed jobId, uint96 indexed targetEpoch, bool blackbox, uint64 deadline);
    event AuditAnchorPinned(uint256 indexed jobId, uint256 indexed anchorBlock, bytes32 anchor);
    event ProbeEntropyRequested(bytes32 indexed jobId, uint96 indexed targetEpoch, uint64 deadline);
    event EpochCertified(uint96 indexed epoch, uint256 randomness, uint64 certifiedAt);

    constructor(address orandProvider) {
        if (orandProvider.code.length == 0) revert InvalidConfiguration();
        provider = IOrandV3(orandProvider);
        address proofVerifier = provider.getECVRFVerifier();
        address requestOracle = provider.getOracle();
        address operator = provider.getOperator();
        uint256[2] memory publicKey = provider.getPublicKey();
        if (proofVerifier.code.length == 0 || requestOracle.code.length == 0 || operator == address(0)
            || (publicKey[0] == 0 && publicKey[1] == 0)) revert InvalidConfiguration();

        deployer = msg.sender;
        orandOperator = operator;
        verifier = IOrandProofVerifier(proofVerifier);
        oracle = IOrandRequestOracle(requestOracle);
        verifierCodeHash = proofVerifier.codehash;
        publicKeyX = publicKey[0];
        publicKeyY = publicKey[1];
    }

    /// @notice Bind once to the completed Fab that refers back to this adapter.
    function bindFab(address factory) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (fab != address(0) || factory.code.length == 0 || address(LithoFabEngine(factory).entropy()) != address(this)) {
            revert InvalidConfiguration();
        }
        fab = factory;
        emit FabBound(factory);
    }

    /// @notice Bind once to the arena already wired to the Fabrication Engine.
    function bindArena(address hunt) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (fab == address(0) || arena != address(0) || hunt.code.length == 0 || LithoFabEngine(fab).arena() != hunt
            || IOrandArenaBinding(hunt).fab() != fab) revert InvalidConfiguration();
        arena = hunt;
        emit ArenaBound(hunt);
    }

    function streamSeed() public view returns (uint256) {
        return uint256(keccak256(abi.encode(SEED_DOMAIN, block.chainid, address(provider), address(this))));
    }

    /// @notice Relay the Orochi operator's signed epoch-zero proof for this receiver's unique seed.
    /// @dev An already published epoch zero is accepted only if it exactly matches this authenticated proof.
    function activateStream(bytes calldata signedEpochZero, IOrandV3.ECVRFProof calldata proof) external {
        if (streamActive || signedEpochZero.length != 129 || proof.alpha != streamSeed()) revert InvalidBootstrap();
        _checkProvider();
        bytes calldata message = signedEpochZero[65:];
        if (uint96(bytes12(message[:12])) != 0 || address(bytes20(message[12:32])) != address(this)
            || uint256(bytes32(message[32:])) != _proofDigest(proof)
            || ECDSA.recover(MessageHashUtils.toEthSignedMessageHash(message), signedEpochZero[:65]) != orandOperator) {
            revert InvalidBootstrap();
        }
        uint256 randomness = verifier.verifyStructECVRFProof(_publicKey(), proof);
        if (provider.getTotalEpoch(address(this)) == 0 && !provider.genesis(signedEpochZero, proof)) revert InvalidBootstrap();
        if (provider.getTotalEpoch(address(this)) == 0 || provider.getEpochResult(address(this), 0) != randomness) {
            revert InvalidBootstrap();
        }
        _certify(0, randomness);
        streamActive = true;
        emit StreamActivated(proof.alpha, randomness);
    }

    function request(uint256 jobId) external {
        if (msg.sender != fab) revert Unauthorized();
        if (!streamActive || jobId == 0 || jobs[jobId].targetEpoch != 0) revert InvalidJob();
        LithoFabEngine.Chip memory chip = LithoFabEngine(fab).getChip(jobId);
        if (chip.status != LithoFabEngine.Status.Pending || chip.startedAt != block.timestamp) revert InvalidJob();
        (uint96 epoch, uint96 published) = _assignEpoch();
        uint64 deadline = uint64(chip.startedAt + FULFILLMENT_WINDOW);
        jobs[jobId] = Job(epoch, deadline, chip.blackbox);
        emit JobRequested(jobId, epoch, chip.blackbox, deadline);
        _signal(published);
    }

    function requestProbe(bytes32 jobId) external returns (uint64 deadline) {
        if (msg.sender != arena) revert Unauthorized();
        if (!streamActive || jobId == bytes32(0) || probeJobs[jobId].targetEpoch != 0) revert InvalidJob();
        (uint96 epoch, uint96 published) = _assignEpoch();
        deadline = uint64(block.timestamp + FULFILLMENT_WINDOW);
        probeJobs[jobId] = ProbeJob(epoch, deadline);
        emit ProbeEntropyRequested(jobId, epoch, deadline);
        _signal(published);
    }

    /// @notice Request another provider feed for the receiver when a job's assigned epoch is still pending.
    function signalPendingEpoch() external {
        if (!streamActive) revert InvalidEpoch();
        _checkProvider();
        uint96 nextUnpublished = provider.getTotalEpoch(address(this));
        if (nextUnpublished <= lastCertifiedEpoch || nextUnpublished > lastAssignedEpoch) revert InvalidEpoch();
        _signal(nextUnpublished);
    }

    /// @notice Permissionlessly certify one already published epoch with its full ECVRF proof.
    /// @dev Verify the whole chain from genesis. The provider also exposes a separate signature-only publication path.
    function verifyNextEpoch(IOrandV3.ECVRFProof calldata proof) external returns (uint96 epoch) {
        if (!streamActive) revert InvalidEpoch();
        _checkProvider();
        epoch = lastCertifiedEpoch + 1;
        if (epoch >= provider.getTotalEpoch(address(this)) || proof.alpha != certifiedEpochs[lastCertifiedEpoch].randomness) {
            revert InvalidEpoch();
        }
        uint256 randomness = verifier.verifyStructECVRFProof(_publicKey(), proof);
        if (randomness != provider.getEpochResult(address(this), epoch)) revert InvalidEpoch();
        _certify(epoch, randomness);
    }

    /// @notice The fixed future block assigned by proof certification, or zero before certification or for open chips.
    function auditAnchorBlock(uint256 jobId) public view returns (uint256) {
        Job memory job = jobs[jobId];
        if (!job.blackbox || job.targetEpoch > lastCertifiedEpoch) return 0;
        CertifiedEpoch memory epoch = certifiedEpochs[job.targetEpoch];
        if (epoch.certifiedAt >= job.deadline) return 0;
        return uint256(epoch.certifiedBlock) + AUDIT_ANCHOR_DELAY;
    }

    /// @notice Cache the predetermined block hash for later resolution within the job's fulfillment policy.
    function pinAuditAnchor(uint256 jobId) external returns (bytes32 anchor) {
        uint256 anchorBlock = auditAnchorBlock(jobId);
        if (anchorBlock == 0 || block.timestamp >= jobs[jobId].deadline) revert InvalidAuditAnchor();
        anchor = auditAnchors[jobId];
        if (anchor != bytes32(0)) return anchor;
        anchor = _recentAnchor(anchorBlock);
        if (anchor == bytes32(0)) revert InvalidAuditAnchor();
        auditAnchors[jobId] = anchor;
        emit AuditAnchorPinned(jobId, anchorBlock, anchor);
    }

    /// @notice A certified yield can be ready while a successful blackbox still awaits its fault-vector seed.
    function result(uint256 jobId) external view returns (bool ready, uint256 roll, bytes32 trojanSeed) {
        Job memory job = jobs[jobId];
        if (job.targetEpoch == 0 || job.targetEpoch > lastCertifiedEpoch) return (false, 0, bytes32(0));
        CertifiedEpoch memory epoch = certifiedEpochs[job.targetEpoch];
        if (epoch.certifiedAt >= job.deadline) return (false, 0, bytes32(0));
        roll = _derive(YIELD_DOMAIN, jobId, job.targetEpoch, epoch.randomness);
        if (job.blackbox) {
            bytes32 anchor = auditAnchors[jobId];
            if (anchor == bytes32(0) && block.timestamp < job.deadline) {
                anchor = _recentAnchor(uint256(epoch.certifiedBlock) + AUDIT_ANCHOR_DELAY);
            }
            if (anchor == bytes32(0)) return (true, roll, bytes32(0));
            // A future block fixes the seed after certification, including for the VRF key holder.
            trojanSeed = keccak256(abi.encode(
                AUDIT_SEED_DOMAIN, block.chainid, address(this), fab, jobId, job.targetEpoch, epoch.randomness, anchor
            ));
            if (trojanSeed == bytes32(0)) trojanSeed = bytes32(uint256(1));
        }
        return (true, roll, trojanSeed);
    }

    function _recentAnchor(uint256 anchorBlock) private view returns (bytes32) {
        if (block.number <= anchorBlock || block.number - anchorBlock > 256) return bytes32(0);
        return blockhash(anchorBlock);
    }

    function probeEntropyResult(bytes32 jobId) external view returns (bool ready, uint256 roll) {
        ProbeJob memory job = probeJobs[jobId];
        if (job.targetEpoch == 0 || job.targetEpoch > lastCertifiedEpoch) return (false, 0);
        CertifiedEpoch memory epoch = certifiedEpochs[job.targetEpoch];
        if (epoch.certifiedAt >= job.deadline) return (false, 0);
        roll = uint256(keccak256(abi.encode(
            PROBE_ROLL_DOMAIN, block.chainid, address(this), arena, jobId, job.targetEpoch, epoch.randomness
        )));
        return (true, roll);
    }

    /// @dev Orand V3 calls its receiver after publishing. This acknowledgement never certifies a result.
    function consumeRandomness(uint256) external view returns (bool) {
        if (msg.sender != address(provider)) revert Unauthorized();
        return true;
    }

    function isFulfilled() external view returns (bool) {
        return streamActive && provider.getTotalEpoch(address(this)) > lastAssignedEpoch;
    }

    function _checkProvider() private view {
        uint256[2] memory key = provider.getPublicKey();
        if (address(verifier).codehash != verifierCodeHash || provider.getECVRFVerifier() != address(verifier)
            || provider.getOracle() != address(oracle) || provider.getOperator() != orandOperator
            || key[0] != publicKeyX || key[1] != publicKeyY) revert InvalidConfiguration();
    }

    function _signal(uint96 nextUnpublished) private {
        if (nextUnpublished == lastSignaledEpoch && block.timestamp < lastSignalAt + SIGNAL_RETRY_INTERVAL) return;
        lastSignaledEpoch = nextUnpublished;
        lastSignalAt = uint64(block.timestamp);
        if (!oracle.request(0, "")) revert RequestFailed();
    }

    function _assignEpoch() private returns (uint96 epoch, uint96 published) {
        _checkProvider();
        // The current first unpublished index may already have an in-flight relay transaction.
        published = provider.getTotalEpoch(address(this));
        if (published <= lastCertifiedEpoch) revert InvalidEpoch();
        uint96 latest = published > lastAssignedEpoch ? published : lastAssignedEpoch;
        epoch = latest + 1;
        lastAssignedEpoch = epoch;
    }

    function _certify(uint96 epoch, uint256 randomness) private {
        uint64 nowAt = uint64(block.timestamp);
        certifiedEpochs[epoch] = CertifiedEpoch(randomness, nowAt, uint64(block.number));
        lastCertifiedEpoch = epoch;
        emit EpochCertified(epoch, randomness, nowAt);
    }

    function _derive(bytes32 domain, uint256 jobId, uint96 epoch, uint256 randomness) private view returns (uint256) {
        return uint256(keccak256(abi.encode(domain, block.chainid, address(this), fab, jobId, epoch, randomness)));
    }

    function _publicKey() private view returns (uint256[2] memory) {
        return [publicKeyX, publicKeyY];
    }

    function _proofDigest(IOrandV3.ECVRFProof calldata proof) private view returns (uint256) {
        return uint256(keccak256(abi.encodePacked(
            _publicKey(), proof.gamma, proof.c, proof.s, proof.alpha, proof.uWitness,
            proof.cGammaWitness, proof.sHashWitness, proof.zInv
        )));
    }
}
