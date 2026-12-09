// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SILToken} from "./SILToken.sol";
import {SiliconMaterials1155} from "./SiliconMaterials1155.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {TCT1DividendPool} from "./TCT1DividendPool.sol";
import {ActiveHashratePool, IHashrateSource} from "./ActiveHashratePool.sol";
import {IEntropy} from "./interfaces/IProtocolAdapters.sol";

interface IParetoStatus {
    function superseded(bytes32 fingerprint) external view returns (bool);
    function usableBlueprint(bytes32 fingerprint, address consumer, uint32 gates) external view returns (bool);
}

contract LithoFabEngine is Ownable, ReentrancyGuard, IHashrateSource {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Pending,
        Active,
        Annealing,
        Melted,
        Slashed,
        Failed,
        Cancelled
    }

    struct Fabrication {
        uint32 gates;
        uint8 node;
        bool calibrated;
        bool mounted;
        bool payBem;
        uint256 motherboard;
        uint256 credit;
        bytes32 blueprint;
    }

    struct Chip {
        address owner;
        address landlord;
        address probeRecipient;
        uint64 startedAt;
        uint64 withdrawAt;
        uint64 auditLockUntil;
        uint64 probeStart;
        uint64 probeUntil;
        uint32 gates;
        uint32 motherboardVersion;
        uint16 rentBps;
        uint16 yieldBps;
        uint8 node;
        Status status;
        bool calibrated;
        bool mounted;
        bool blackbox;
        bool payBem;
        uint256 motherboard;
        uint256 externalFee;
        uint256 paidSil;
        uint256 creditUsed;
        uint256 lockedSil;
        bytes32 blueprint;
        bytes32 trojanSeed;
        uint64 shieldUntil;
    }

    uint256 public constant ANNEALING = 72 hours;
    uint256 public constant PROBE_PATCH_COST = 5 ether;
    uint256 public constant MPW_PROTOCOL_FEE_BPS = 300;
    uint8 public constant openRedlineNode = 3;
    SILToken public immutable sil;
    IERC20 public immutable bem;
    SiliconMaterials1155 public immutable materials;
    TCT1MotherboardRegistry public immutable boards;
    ActiveHashratePool public immutable mining;
    TCT1DividendPool public immutable dividends;
    address public immutable externalVault;
    IEntropy public immutable entropy;
    uint256[2] public nativeLicense;
    uint256[2] public bemLicense;
    IParetoStatus public pareto;
    address public arena;
    uint256 public nextChipId = 1;
    uint256 public pendingRigCount;
    mapping(uint256 => Chip) private chips;
    mapping(address => uint256) public reforgeCredit;
    mapping(address => uint256) public nativeFeeRefunds;
    mapping(uint256 => uint256) public usedSlots;
    uint256[] private rigs;
    mapping(uint256 => uint256) private rigIndexPlusOne;

    error Unauthorized();
    error InvalidFabrication();
    error BusyChip();
    error Unready();
    event FabricationRequested(uint256 indexed chipId, address indexed owner, uint8 node, uint256 cost);
    event FabricationResolved(uint256 indexed chipId, bool success, uint256 lockedSil);
    event Melted(uint256 indexed chipId, uint8 exitType, uint256 returnedSil);
    event AuditSlashed(uint256 indexed chipId, uint256 totalRecovered);
    event ProbeStarted(uint256 indexed chipId, address indexed recipient, uint256 until);
    event MetalShieldCharged(uint256 indexed chipId, uint64 shieldUntil);
    event NativeFeeRefundAvailable(address indexed account, uint256 amount);

    constructor(
        SILToken silToken,
        SiliconMaterials1155 materialShop,
        TCT1MotherboardRegistry registry,
        ActiveHashratePool miningPool,
        TCT1DividendPool dividendPool,
        IERC20 bemToken,
        address vault,
        IEntropy randomness,
        uint256[2] memory nativeFees,
        uint256[2] memory bemFees,
        address admin
    ) Ownable(admin) {
        sil = silToken;
        materials = materialShop;
        boards = registry;
        mining = miningPool;
        dividends = dividendPool;
        bem = bemToken;
        externalVault = vault;
        entropy = randomness;
        nativeLicense = nativeFees;
        bemLicense = bemFees;
    }

    function wire(address hunt, IParetoStatus optimization) external onlyOwner {
        if (arena != address(0) || hunt.code.length == 0 || address(optimization).code.length == 0) {
            revert Unauthorized();
        }
        arena = hunt;
        pareto = optimization;
    }

    function getChip(uint256 chipId) external view returns (Chip memory) {
        return chips[chipId];
    }

    function rigCount() external view returns (uint256) {
        return rigs.length;
    }

    function rigAt(uint256 index) external view returns (uint256) {
        return rigs[index];
    }

    function nodeMultiplier(uint8 node) public pure returns (uint256) {
        uint256[6] memory multipliers = [uint256(100), 150, 220, 320, 600, 1000];
        if (node > 5) revert InvalidFabrication();
        return multipliers[node];
    }

    function fabricationCost(uint32 gates, uint8 node) public pure returns (uint256) {
        return (uint256(gates) + 8) * 1 ether * nodeMultiplier(node) / 100;
    }

    function photoMaskCost(uint8 node) public pure returns (uint256) {
        uint256[6] memory costs = [uint256(1), 1, 2, 2, 4, 6];
        if (node > 5) revert InvalidFabrication();
        return costs[node];
    }

    function splitFabrication(uint256 amount, bool success, bool mountedOpen)
        public
        pure
        returns (uint256 locked, uint256 burned, uint256 boardDividends, uint256 ai)
    {
        if (!success) {
            burned = amount * 30 / 100;
            boardDividends = amount * 45 / 100;
        } else if (mountedOpen) {
            locked = amount * 60 / 100;
            burned = amount * 15 / 100;
            boardDividends = amount * 15 / 100;
        } else {
            locked = amount * 50 / 100;
            burned = amount * 20 / 100;
            boardDividends = amount * 20 / 100;
        }
        ai = amount - locked - burned - boardDividends;
    }

    function requestFabrication(Fabrication calldata order, uint256 maxSil)
        external
        payable
        nonReentrant
        returns (uint256 chipId)
    {
        if (order.gates == 0 || order.gates > 10_000) {
            revert InvalidFabrication();
        }
        uint256 cost = fabricationCost(order.gates, order.node);
        if (cost > maxSil || order.credit > cost || reforgeCredit[msg.sender] < order.credit) {
            revert InvalidFabrication();
        }
        if (order.blueprint != bytes32(0) && !pareto.usableBlueprint(order.blueprint, msg.sender, order.gates)) {
            revert InvalidFabrication();
        }
        chipId = nextChipId++;
        Chip storage row = chips[chipId];
        row.owner = msg.sender;
        row.startedAt = uint64(block.timestamp);
        row.gates = order.gates;
        row.node = order.node;
        row.status = Status.Pending;
        row.calibrated = order.calibrated;
        row.mounted = order.mounted;
        row.blackbox = order.node > openRedlineNode;
        row.yieldBps = 6500;
        row.motherboard = order.motherboard;
        row.payBem = order.payBem;
        row.creditUsed = order.credit;
        row.paidSil = cost;
        row.blueprint = order.blueprint;
        ++pendingRigCount;
        if (order.mounted) _reserveSlot(row);
        if (order.calibrated) row.yieldBps = 10_000;
        reforgeCredit[msg.sender] -= order.credit;
        _holdExternalFee(row);
        IERC20(address(sil)).safeTransferFrom(msg.sender, address(this), cost - order.credit);
        materials.consume(msg.sender, 1, Math.ceilDiv(order.gates, 16));
        materials.consume(msg.sender, 2, photoMaskCost(order.node));
        if (order.calibrated) materials.consume(msg.sender, 3, 1);
        if (row.yieldBps != 10_000 || row.blackbox) entropy.request(chipId);
        emit FabricationRequested(chipId, msg.sender, order.node, cost);
    }

    function _reserveSlot(Chip storage row) internal {
        (address holder, uint8 slots, uint16 bonus, uint16 fee, bool open) = boards.mpwInfo(row.motherboard);
        if (holder == address(0) || usedSlots[row.motherboard] >= slots || (!open && holder != msg.sender)) {
            revert InvalidFabrication();
        }
        row.landlord = holder;
        row.motherboardVersion = boards.registrationVersion(row.motherboard);
        row.rentBps = holder == msg.sender ? 0 : fee;
        row.yieldBps += bonus;
        ++usedSlots[row.motherboard];
    }

    function quoteExternalFee(uint8 node, bool blackbox, bool rented, bool payBem) public view returns (uint256 fee) {
        if (node > 5 || blackbox != (node > openRedlineNode)) revert InvalidFabrication();
        if (blackbox) {
            fee = payBem ? bemLicense[node - 4] : nativeLicense[node - 4];
            if (fee == 0) revert InvalidFabrication();
        }
        if (rented) {
            uint256 base = payBem ? materials.starterBem() : materials.starterOkb();
            uint256 commission = Math.mulDiv(base, MPW_PROTOCOL_FEE_BPS, 10_000);
            if (commission == 0) revert InvalidFabrication();
            fee += commission;
        }
    }

    function _holdExternalFee(Chip storage row) internal {
        bool rented = row.mounted && row.landlord != row.owner;
        if (!row.blackbox && !rented) {
            if (msg.value != 0 || row.payBem) revert InvalidFabrication();
            return;
        }
        uint256 fee = quoteExternalFee(row.node, row.blackbox, rented, row.payBem);
        row.externalFee = fee;
        if (row.payBem) {
            if (msg.value != 0 || address(bem) == address(0)) revert InvalidFabrication();
            bem.safeTransferFrom(msg.sender, address(this), fee);
        } else {
            if (fee != msg.value) revert InvalidFabrication();
        }
    }

    function resolveFabrication(uint256 chipId) external nonReentrant returns (bool success) {
        Chip storage row = chips[chipId];
        if (row.status != Status.Pending) revert InvalidFabrication();
        success = row.yieldBps == 10_000;
        bytes32 trojanSeed;
        if (!success || row.blackbox) {
            (bool ready, uint256 roll, bytes32 seed) = entropy.result(chipId);
            if (!ready) revert Unready();
            success = roll % 10_000 < row.yieldBps;
            if (success && row.blackbox && seed == bytes32(0)) revert Unready();
            trojanSeed = seed;
        }
        --pendingRigCount;
        row.status = success ? Status.Active : Status.Failed;
        uint256 amount = row.paidSil;
        (uint256 locked, uint256 burned, uint256 boardDividends, uint256 ai) =
            splitFabrication(amount, success, row.mounted && !row.blackbox);
        row.lockedSil = locked;
        if (success) {
            row.startedAt = uint64(block.timestamp);
            row.trojanSeed = row.blackbox ? trojanSeed : bytes32(0);
            rigs.push(chipId);
            rigIndexPlusOne[chipId] = rigs.length;
            mining.registerRig(
                chipId,
                nodeMultiplier(row.node) * 10_000,
                row.blueprint,
                row.motherboard,
                row.landlord,
                row.motherboardVersion,
                row.rentBps
            );
        } else {
            _freeSlot(row);
            materials.mintScrap(row.owner);
            materials.restoreFailedMasks(row.owner, photoMaskCost(row.node));
        }
        _sendExternalFee(row, externalVault);
        sil.burn(burned);
        IERC20(address(sil)).safeTransfer(address(dividends), boardDividends);
        dividends.checkpoint();
        IERC20(address(sil)).safeTransfer(address(pareto), ai);
        emit FabricationResolved(chipId, success, locked);
    }

    function cancelUnfulfilled(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (
            row.status != Status.Pending || row.owner != msg.sender || block.timestamp < row.startedAt + 1 days
                || (row.yieldBps == 10_000 && !row.blackbox)
        ) revert Unready();
        try entropy.result(chipId) returns (bool ready, uint256 roll, bytes32 trojanSeed) {
            if (ready && (!row.blackbox || roll % 10_000 >= row.yieldBps || trojanSeed != bytes32(0))) {
                revert Unready();
            }
        } catch {
            // A broken provider cannot prevent recovery of a timed-out escrow.
        }
        row.status = Status.Cancelled;
        --pendingRigCount;
        _freeSlot(row);
        reforgeCredit[msg.sender] += row.creditUsed;
        IERC20(address(sil)).safeTransfer(msg.sender, row.paidSil - row.creditUsed);
        _sendExternalFee(row, msg.sender);
        materials.restoreFabrication(msg.sender, Math.ceilDiv(row.gates, 16), photoMaskCost(row.node), row.calibrated);
    }

    function _sendExternalFee(Chip storage row, address receiver) internal {
        uint256 fee = row.externalFee;
        if (fee == 0) return;
        row.externalFee = 0;
        if (row.payBem) {
            bem.safeTransfer(receiver, fee);
        } else if (receiver != externalVault && receiver.code.length != 0) {
            nativeFeeRefunds[receiver] += fee;
            emit NativeFeeRefundAvailable(receiver, fee);
        } else {
            (bool ok,) = receiver.call{value: fee}("");
            if (!ok) revert InvalidFabrication();
        }
    }

    function claimNativeFeeRefund(address payable recipient) external nonReentrant {
        uint256 amount = nativeFeeRefunds[msg.sender];
        if (amount == 0 || recipient == address(0)) revert InvalidFabrication();
        delete nativeFeeRefunds[msg.sender];
        (bool ok,) = recipient.call{value: amount}("");
        if (!ok) revert InvalidFabrication();
    }

    function effectiveHashrate(uint256 chipId) public view returns (uint256) {
        return mining.rigHashrate(chipId);
    }

    function notifyBlueprintSuperseded(bytes32 fingerprint) external {
        if (msg.sender != address(pareto)) revert Unauthorized();
        mining.markBlueprintSuperseded(fingerprint);
    }

    function miningTerms(uint256 chipId)
        external
        view
        returns (
            uint256 weight,
            address holder,
            uint256 landlordBoard,
            uint16 rentBps,
            address probe,
            uint64 probeStart,
            uint64 probeEnd
        )
    {
        Chip storage row = chips[chipId];
        weight = effectiveHashrate(chipId);
        if (block.timestamp >= row.auditLockUntil) holder = row.owner;
        if (
            row.mounted && boards.activeHolder(row.motherboard) == row.landlord
                && boards.registrationVersion(row.motherboard) == row.motherboardVersion
        ) {
            landlordBoard = row.motherboard;
            rentBps = row.rentBps;
        }
        return (weight, holder, landlordBoard, rentBps, row.probeRecipient, row.probeStart, row.probeUntil);
    }

    function spendMaterialCredit(address account, uint256 amount) external nonReentrant {
        if (msg.sender != address(materials)) revert Unauthorized();
        reforgeCredit[account] -= amount;
        sil.burn(amount);
    }

    function meltForReforge(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        _requireExitable(row);
        _stopRig(chipId, row, Status.Melted);
        uint256 amount = row.lockedSil;
        row.lockedSil = 0;
        reforgeCredit[msg.sender] += amount;
        emit Melted(chipId, 0, amount);
    }

    function requestWithdrawMelt(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        _requireExitable(row);
        _stopRig(chipId, row, Status.Annealing);
        row.withdrawAt = uint64(block.timestamp + ANNEALING);
    }

    function claimWithdrawMelt(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (
            row.owner != msg.sender || row.status != Status.Annealing || block.timestamp < row.withdrawAt
                || block.timestamp < row.auditLockUntil
        ) revert Unready();
        row.status = Status.Melted;
        uint256 amount = row.lockedSil;
        row.lockedSil = 0;
        IERC20(address(sil)).safeTransfer(msg.sender, amount);
        emit Melted(chipId, 1, amount);
    }

    function instantWithdrawMelt(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        _requireExitable(row);
        _stopRig(chipId, row, Status.Melted);
        uint256 amount = row.lockedSil;
        row.lockedSil = 0;
        uint256 tax = amount * 15 / 100;
        sil.burn(tax);
        IERC20(address(sil)).safeTransfer(msg.sender, amount - tax);
        emit Melted(chipId, 2, amount - tax);
    }

    function _requireExitable(Chip storage row) internal view {
        if (row.owner != msg.sender || row.status != Status.Active) revert Unauthorized();
        if (block.timestamp < row.auditLockUntil) revert BusyChip();
    }

    function _freeSlot(Chip storage row) internal {
        if (row.mounted) --usedSlots[row.motherboard];
    }

    function _stopRig(uint256 chipId, Chip storage row, Status next) internal {
        mining.deactivateRig(chipId);
        uint256 index = rigIndexPlusOne[chipId];
        uint256 replacement = rigs[rigs.length - 1];
        rigs[index - 1] = replacement;
        rigIndexPlusOne[replacement] = index;
        rigs.pop();
        delete rigIndexPlusOne[chipId];
        row.status = next;
        _freeSlot(row);
    }

    function chargeMetalShield(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (row.owner != msg.sender || !row.blackbox || row.status != Status.Active) revert Unauthorized();
        uint256 base = Math.max(row.shieldUntil, block.timestamp);
        row.shieldUntil = uint64(Math.min(base + 48 hours, block.timestamp + 144 hours));
        materials.consume(msg.sender, 6, 1);
        emit MetalShieldCharged(chipId, row.shieldUntil);
    }

    function lockForAudit(uint256 chipId, uint64 until) external {
        if (msg.sender != arena) revert Unauthorized();
        Chip storage row = chips[chipId];
        if (!row.blackbox || (row.status != Status.Active && row.status != Status.Annealing)) {
            revert InvalidFabrication();
        }
        if (block.timestamp < row.auditLockUntil) revert BusyChip();
        if (row.status == Status.Annealing && until > row.withdrawAt) revert Unready();
        row.auditLockUntil = until;
    }

    function unlockAudit(uint256 chipId) external {
        if (msg.sender != arena) revert Unauthorized();
        chips[chipId].auditLockUntil = 0;
    }

    function slashAuditedChip(uint256 chipId) external nonReentrant returns (uint256 amount) {
        if (msg.sender != arena) revert Unauthorized();
        Chip storage row = chips[chipId];
        if (!row.blackbox || block.timestamp >= row.auditLockUntil) revert InvalidFabrication();
        if (row.status == Status.Active) _stopRig(chipId, row, Status.Slashed);
        else if (row.status == Status.Annealing) row.status = Status.Slashed;
        else revert InvalidFabrication();
        amount = row.lockedSil;
        row.lockedSil = 0;
        if (amount != 0) IERC20(address(sil)).safeTransfer(arena, amount);
        amount += mining.releaseChip(chipId, arena);
        emit AuditSlashed(chipId, amount);
    }

    function startProbe(uint256 chipId, address recipient) external nonReentrant {
        if (msg.sender != arena) revert Unauthorized();
        Chip storage row = chips[chipId];
        if (row.status != Status.Active || block.timestamp < row.probeUntil) revert BusyChip();
        mining.setProbe(chipId, recipient);
        row.probeRecipient = recipient;
        row.probeStart = uint64(block.timestamp);
        row.probeUntil = uint64(block.timestamp + 24 hours);
        emit ProbeStarted(chipId, recipient, row.probeUntil);
    }

    function patchProbe(uint256 chipId) external nonReentrant {
        Chip storage row = chips[chipId];
        if (row.owner != msg.sender || block.timestamp >= row.probeUntil) revert Unauthorized();
        mining.setProbe(chipId, address(0));
        row.probeUntil = uint64(block.timestamp);
        IERC20(address(sil)).safeTransferFrom(msg.sender, address(this), PROBE_PATCH_COST);
        sil.burn(PROBE_PATCH_COST);
    }
}
