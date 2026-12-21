// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20, SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SILToken} from "./SILToken.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";
import {SiliconMaterials1155} from "./SiliconMaterials1155.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {TCT1DividendPool} from "./TCT1DividendPool.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {IProbeEntropy} from "./interfaces/IProbeEntropy.sol";

/// @notice Synthetic inspection game for SiliconZero's own simulated devices.
contract IRISHuntArena is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant AUDIT_FEE = 10 ether;
    uint256 public constant PROBE_FEE = 8 ether;
    uint256 public constant REVEAL_WINDOW = 1 hours;
    uint256 public constant VESTING = 72 hours;
    uint256 public constant PROBE_ENTROPY_WINDOW = 1 days;
    uint256 public constant PROBE_REVEAL_WINDOW = 1 hours;
    uint256 public constant PROBE_RETRY_COOLDOWN = 1 days;
    uint8 public constant PROBE_OPTIONS = 7;
    uint256 private constant DIFFICULTY_7NM = 1 << 232;
    uint256 private constant DIFFICULTY_2NM = 1 << 230;
    bytes32 private constant PROBE_COMMITMENT_DOMAIN = keccak256("SiliconZero synthetic probe commitment v1.1");
    bytes32 private constant PROBE_JOB_DOMAIN = keccak256("SiliconZero synthetic probe request v1.1");

    struct Audit {
        address hunter;
        bytes32 commitment;
        uint64 revealAfterBlock;
        uint64 expires;
        uint256 cost;
    }

    struct Grant {
        address winner;
        uint64 startAt;
        uint256 amount;
        uint256 paid;
    }

    struct Probe {
        address hunter;
        address target;
        bytes32 commitment;
        bytes32 jobId;
        uint256 nonce;
        uint64 entropyDeadline;
        uint64 revealDeadline;
    }

    SILToken public immutable sil;
    GenesisEmissionVault public immutable genesis;
    LithoFabEngine public immutable fab;
    SiliconMaterials1155 public immutable materials;
    TCT1MotherboardRegistry public immutable boards;
    TCT1DividendPool public immutable dividends;
    address public immutable mining;
    IProbeEntropy public immutable probeEntropy;
    IERC20 private immutable feeToken;
    mapping(uint256 => Audit) public pending;
    mapping(uint256 => Grant) public grants;
    mapping(uint256 => Probe) public pendingProbes;
    mapping(uint256 => uint256) public nextProbeAt;
    mapping(address => uint256) public probeNonces;
    mapping(address => uint256) public probeMaterialCredits;
    uint256 public probeToolReserve;

    error InvalidProof();
    error Unauthorized();
    error ProbeUnavailable();
    event AuditCommitted(uint256 indexed chipId, address indexed hunter, uint256 deadline);
    event AuditResolved(uint256 indexed chipId, address indexed hunter, bool hit, uint256 recovery);
    event ProbeResolved(uint256 indexed chipId, address indexed hunter, bool hit);
    event ProbeCommitted(
        uint256 indexed chipId, address indexed hunter, bytes32 indexed jobId, uint256 nonce,
        uint64 entropyDeadline, uint64 revealDeadline
    );
    event ProbeExpired(uint256 indexed chipId, address indexed hunter, bool refunded);
    event ProbeMaterialRestored(address indexed hunter);

    constructor(LithoFabEngine engine) {
        fab = engine;
        sil = engine.sil();
        genesis = engine.mining().genesis();
        materials = engine.materials();
        boards = engine.boards();
        dividends = engine.dividends();
        mining = address(engine.mining());
        probeEntropy = IProbeEntropy(address(engine.entropy()));
        feeToken = IERC20(address(sil));
    }

    /// @notice Hash threshold for the synthetic fault-vector challenge. A zero threshold disables the open nodes.
    function auditDifficulty(uint8 node) public pure returns (uint256) {
        if (node == 4) return DIFFICULTY_7NM;
        if (node == 5) return DIFFICULTY_2NM;
        return 0;
    }

    function commitmentFor(uint256 chipId, address hunter, bytes32 witness, bytes32 salt)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), chipId, hunter, witness, salt));
    }

    function commitAudit(uint256 chipId, bytes32 commitment, bool useFreeTicket, uint256 motherboard)
        external
        nonReentrant
    {
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        if (
            chip.owner == msg.sender || !chip.blackbox || chip.trojanSeed == bytes32(0)
                || auditDifficulty(chip.node) == 0 || commitment == bytes32(0)
        ) {
            revert Unauthorized();
        }
        // Reject stale mining state before consuming a ticket, pack, or fee.
        fab.mining().settleChip(chipId);
        Audit memory prior = pending[chipId];
        if (prior.hunter != address(0)) {
            if (block.timestamp < prior.expires) revert InvalidProof();
            _expire(chipId, chip.owner, prior.cost);
        }
        uint64 expires = uint64(block.timestamp + REVEAL_WINDOW);
        uint256 packs = chip.shieldUntil > block.timestamp ? 2 : 1;
        uint256 cost = useFreeTicket ? 0 : AUDIT_FEE * packs;
        pending[chipId] = Audit(msg.sender, commitment, uint64(block.number + 1), expires, cost);
        fab.lockForAudit(chipId, expires);
        if (useFreeTicket) {
            boards.consumeFreeIris(motherboard, msg.sender);
        } else {
            materials.consume(msg.sender, 4, packs);
            feeToken.safeTransferFrom(msg.sender, address(this), cost);
        }
        emit AuditCommitted(chipId, msg.sender, expires);
    }

    function revealAudit(uint256 chipId, bytes32 witness, bytes32 salt) external nonReentrant returns (bool hit) {
        Audit memory audit = pending[chipId];
        if (
            audit.hunter != msg.sender || block.number < audit.revealAfterBlock || block.timestamp >= audit.expires
                || commitmentFor(chipId, msg.sender, witness, salt) != audit.commitment
        ) revert InvalidProof();

        delete pending[chipId];
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        hit = uint256(keccak256(abi.encode(block.chainid, address(this), chipId, chip.trojanSeed, msg.sender, witness)))
            < auditDifficulty(chip.node);
        if (hit) {
            uint256 recovered = fab.slashAuditedChip(chipId);
            uint256 hunterAward = recovered / 2;
            uint256 boardAward = recovered * 30 / 100;
            grants[chipId] = Grant(msg.sender, uint64(block.timestamp), hunterAward, 0);
            feeToken.safeTransfer(address(dividends), boardAward);
            dividends.checkpoint();
            sil.burn(recovered - hunterAward - boardAward + audit.cost);
            emit AuditResolved(chipId, msg.sender, true, recovered);
        } else {
            _payFailed(chip.owner, audit.cost);
            emit AuditResolved(chipId, msg.sender, false, 0);
        }
        fab.unlockAudit(chipId);
    }

    function closeExpiredAudit(uint256 chipId) external nonReentrant {
        Audit memory audit = pending[chipId];
        if (audit.hunter == address(0) || block.timestamp < audit.expires) revert InvalidProof();
        _expire(chipId, fab.getChip(chipId).owner, audit.cost);
        fab.unlockAudit(chipId);
    }

    function _expire(uint256 chipId, address target, uint256 cost) internal {
        delete pending[chipId];
        _payFailed(target, cost);
    }

    function _payFailed(address target, uint256 cost) internal {
        if (cost == 0) return;
        feeToken.safeTransfer(target, cost / 2);
        sil.burn(cost - cost / 2);
    }

    function claimVested(uint256 chipId) external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        Grant storage grant = grants[chipId];
        if (grant.winner != msg.sender) revert Unauthorized();
        uint256 elapsed = block.timestamp - grant.startAt;
        uint256 vested = elapsed < VESTING ? grant.amount * elapsed / VESTING : grant.amount;
        amount = vested - grant.paid;
        grant.paid = vested;
        if (amount != 0) feeToken.safeTransfer(msg.sender, amount);
    }

    function probeCommitmentFor(uint256 chipId, address hunter, uint256 nonce, uint8 guess, bytes32 salt)
        public view returns (bytes32)
    {
        return keccak256(abi.encode(PROBE_COMMITMENT_DOMAIN, block.chainid, address(this), chipId, hunter, nonce, guess, salt));
    }

    function hasPendingProbe(uint256 chipId) external view returns (bool) {
        return pendingProbes[chipId].hunter != address(0);
    }

    /// @notice Escrow the synthetic challenge fee and commit to one guess before its entropy is available.
    function commitProbe(uint256 chipId, uint256 nonce, bytes32 commitment) external nonReentrant {
        genesis.requireGenesisStarted();
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        if (chip.owner == msg.sender || chip.status != LithoFabEngine.Status.Active) revert Unauthorized();
        if (pendingProbes[chipId].hunter != address(0) || block.timestamp < nextProbeAt[chipId]
            || block.timestamp < chip.probeUntil) revert ProbeUnavailable();
        if (commitment == bytes32(0) || nonce != probeNonces[msg.sender]) revert InvalidProof();
        fab.mining().settleChip(chipId);

        uint64 entropyDeadline = uint64(block.timestamp + PROBE_ENTROPY_WINDOW);
        uint64 revealDeadline = entropyDeadline + uint64(PROBE_REVEAL_WINDOW);
        bytes32 jobId = keccak256(abi.encode(PROBE_JOB_DOMAIN, block.chainid, address(this), chipId, msg.sender, nonce, commitment));
        probeNonces[msg.sender] = nonce + 1;
        nextProbeAt[chipId] = block.timestamp + PROBE_RETRY_COOLDOWN;
        pendingProbes[chipId] = Probe(msg.sender, chip.owner, commitment, jobId, nonce, entropyDeadline, revealDeadline);

        materials.consume(msg.sender, 5, 1);
        feeToken.safeTransferFrom(msg.sender, address(this), PROBE_FEE);
        if (probeEntropy.requestProbe(jobId) != entropyDeadline) revert ProbeUnavailable();
        emit ProbeCommitted(chipId, msg.sender, jobId, nonce, entropyDeadline, revealDeadline);
    }

    function probeResult(uint256 chipId) public view returns (bool ready, uint8 winningGuess) {
        Probe memory pendingProbe = pendingProbes[chipId];
        if (pendingProbe.hunter == address(0)) return (false, 0);
        uint256 roll;
        (ready, roll) = probeEntropy.probeEntropyResult(pendingProbe.jobId);
        winningGuess = ready ? uint8(roll % PROBE_OPTIONS) : 0;
    }

    function revealProbe(uint256 chipId, uint8 guess, bytes32 salt) external nonReentrant returns (bool hit) {
        Probe memory attempt = pendingProbes[chipId];
        if (attempt.hunter != msg.sender || block.timestamp >= attempt.revealDeadline || guess >= PROBE_OPTIONS
            || probeCommitmentFor(chipId, msg.sender, attempt.nonce, guess, salt) != attempt.commitment) revert InvalidProof();
        (bool ready, uint8 winner) = probeResult(chipId);
        if (!ready) revert ProbeUnavailable();
        delete pendingProbes[chipId];

        // A synthetic challenge does not lock the target's rig during the asynchronous request.
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        hit = guess == winner && chip.owner == attempt.target && chip.status == LithoFabEngine.Status.Active;
        _settleProbeFee(attempt.target, hit);
        if (hit) fab.startProbe(chipId, msg.sender);
        emit ProbeResolved(chipId, msg.sender, hit);
    }

    function closeExpiredProbe(uint256 chipId) external nonReentrant {
        Probe memory attempt = pendingProbes[chipId];
        if (attempt.hunter == address(0) || block.timestamp < attempt.entropyDeadline) revert ProbeUnavailable();
        (bool ready,) = probeResult(chipId);
        if (ready && block.timestamp < attempt.revealDeadline) revert ProbeUnavailable();
        delete pendingProbes[chipId];
        if (ready) {
            _settleProbeFee(attempt.target, false);
        } else {
            ++probeMaterialCredits[attempt.hunter];
            feeToken.safeTransfer(attempt.hunter, PROBE_FEE);
        }
        emit ProbeExpired(chipId, attempt.hunter, !ready);
    }

    function claimProbeMaterials() external nonReentrant {
        uint256 credit = probeMaterialCredits[msg.sender];
        if (credit == 0) revert ProbeUnavailable();
        probeMaterialCredits[msg.sender] = credit - 1;
        materials.restoreProbe(msg.sender);
        emit ProbeMaterialRestored(msg.sender);
    }

    function _settleProbeFee(address target, bool hit) private {
        uint256 burnAmount = PROBE_FEE * 35 / 100;
        uint256 dividendAmount = PROBE_FEE * 35 / 100;
        uint256 remainder = PROBE_FEE - burnAmount - dividendAmount;
        if (hit) probeToolReserve += remainder;
        sil.burn(burnAmount);
        feeToken.safeTransfer(address(dividends), dividendAmount);
        dividends.checkpoint();
        if (!hit) feeToken.safeTransfer(target, remainder);
    }
}
