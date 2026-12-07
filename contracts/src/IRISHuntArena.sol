// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SILToken} from "./SILToken.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";
import {SiliconMaterials1155} from "./SiliconMaterials1155.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {TCT1DividendPool} from "./TCT1DividendPool.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";

/// @notice Synthetic inspection game for SiliconZero's own simulated devices.
contract IRISHuntArena is ReentrancyGuard {
    uint256 public constant AUDIT_FEE = 10 ether;
    uint256 public constant PROBE_FEE = 8 ether;
    uint256 public constant REVEAL_WINDOW = 1 hours;
    uint256 public constant VESTING = 72 hours;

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

    SILToken public immutable sil;
    GenesisEmissionVault public immutable genesis;
    LithoFabEngine public immutable fab;
    SiliconMaterials1155 public immutable materials;
    TCT1MotherboardRegistry public immutable boards;
    TCT1DividendPool public immutable dividends;
    address public immutable mining;
    mapping(uint256 => Audit) public pending;
    mapping(uint256 => Grant) public grants;

    error InvalidProof();
    error Unauthorized();
    event AuditCommitted(uint256 indexed chipId, address indexed hunter, uint256 deadline);
    event AuditResolved(uint256 indexed chipId, address indexed hunter, bool hit, uint256 recovery);
    event ProbeResolved(uint256 indexed chipId, address indexed hunter, bool hit);

    constructor(LithoFabEngine engine) {
        fab = engine;
        sil = engine.sil();
        genesis = engine.mining().genesis();
        materials = engine.materials();
        boards = engine.boards();
        dividends = engine.dividends();
        mining = address(engine.mining());
    }

    function commitmentFor(uint256 chipId, address hunter, bytes32 fixtureWord, bytes32 salt)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), chipId, hunter, fixtureWord, salt));
    }

    function commitAudit(uint256 chipId, bytes32 commitment, bool useFreeTicket, uint256 motherboard)
        external
        nonReentrant
    {
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        if (chip.owner == msg.sender || chip.trojanCommitment == bytes32(0) || commitment == bytes32(0)) {
            revert Unauthorized();
        }
        Audit memory prior = pending[chipId];
        if (prior.hunter != address(0)) {
            if (block.timestamp < prior.expires) revert InvalidProof();
            _expire(chipId, chip.owner, prior.cost);
        }
        uint64 expires = uint64(block.timestamp + REVEAL_WINDOW);
        fab.lockForAudit(chipId, expires);
        uint256 cost;
        if (useFreeTicket) {
            boards.consumeFreeIris(motherboard, msg.sender);
        } else {
            uint256 packs = chip.shieldUntil > block.timestamp ? 2 : 1;
            materials.consume(msg.sender, 4, packs);
            cost = AUDIT_FEE * packs;
            sil.transferFrom(msg.sender, address(this), cost);
        }
        pending[chipId] = Audit(msg.sender, commitment, uint64(block.number + 1), expires, cost);
        emit AuditCommitted(chipId, msg.sender, expires);
    }

    function revealAudit(uint256 chipId, bytes32 fixtureWord, bytes32 salt) external nonReentrant returns (bool hit) {
        Audit memory audit = pending[chipId];
        if (
            audit.hunter != msg.sender || block.number < audit.revealAfterBlock || block.timestamp >= audit.expires
                || commitmentFor(chipId, msg.sender, fixtureWord, salt) != audit.commitment
        ) revert InvalidProof();

        delete pending[chipId];
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        hit = keccak256(abi.encode(fixtureWord)) == chip.trojanCommitment;
        if (hit) {
            uint256 recovered = fab.slashAuditedChip(chipId);
            uint256 hunterAward = recovered / 2;
            uint256 boardAward = recovered * 30 / 100;
            grants[chipId] = Grant(msg.sender, uint64(block.timestamp), hunterAward, 0);
            sil.transfer(address(dividends), boardAward);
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
        sil.transfer(target, cost / 2);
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
        if (amount != 0) sil.transfer(msg.sender, amount);
    }

    /// @notice Fixed-answer synthetic puzzle over protocol-owned game state.
    function playProbe(uint256 chipId, uint8 answer) external nonReentrant returns (bool hit) {
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        if (chip.owner == msg.sender || chip.status != LithoFabEngine.Status.Active) revert Unauthorized();
        materials.consume(msg.sender, 5, 1);
        sil.transferFrom(msg.sender, address(this), PROBE_FEE);

        uint256 burnAmount = PROBE_FEE * 35 / 100;
        uint256 dividendAmount = PROBE_FEE * 35 / 100;
        hit = answer < 7 && answer == (uint256(chip.gates) + chip.node) % 7;
        if (hit) fab.startProbe(chipId, msg.sender);
        sil.burn(burnAmount);
        sil.transfer(address(dividends), dividendAmount);
        dividends.checkpoint();
        sil.transfer(chip.owner, PROBE_FEE - burnAmount - dividendAmount);
        emit ProbeResolved(chipId, msg.sender, hit);
    }
}
