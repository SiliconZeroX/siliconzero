// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {SILToken} from "./SILToken.sol";
import {IBemStaking} from "./interfaces/IProtocolAdapters.sol";

interface IReforgeCredit {
    function spendMaterialCredit(address account, uint256 amount) external;
}

interface IGenesisPolVault {
    function recordGenesisStarterPack(address asset, uint256 amount) external payable;
}

import {EconomicPolicy} from "./EconomicPolicy.sol";
import {ProcessGenerations} from "./ProcessGenerations.sol";
import {GameplayModuleRegistry} from "./GameplayModuleRegistry.sol";

contract SiliconMaterials1155 is ERC1155, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant STANDARD_CELL = 1;
    uint256 public constant PHOTO_MASK = 2;
    uint256 public constant EDA_CALIB = 3;
    uint256 public constant IRIS_PACK = 4;
    uint256 public constant HIGH_VOLTAGE_PROBE = 5;
    uint256 public constant METAL_SHIELD = 6;
    uint256 public constant SCRAP = 7;
    uint256 public constant WAD = 1 ether;

    EconomicPolicy public immutable policy;
    ProcessGenerations public immutable generations;
    GameplayModuleRegistry public modules;
    IERC20 public immutable sil;
    GenesisEmissionVault public immutable genesis;
    IERC20 public immutable bem;
    IBemStaking public immutable staking;
    address public immutable externalVault;
    address public immutable mining;
    uint256 public immutable starterOkb;
    uint256 public immutable starterBem;
    mapping(uint256 => uint256) public sold;
    mapping(address => mapping(uint256 => uint256)) public materialRefunds;
    address public engine;
    address public arena;

    error InvalidPurchase();
    error Unauthorized();
    event Purchased(address indexed account, uint256 indexed materialId, uint256 price, bool usedCredit);
    event StarterPack(address indexed account, bool paidInBem);
    event MaterialRefundReserved(address indexed account, uint256 indexed materialId, uint256 amount);

    constructor(
        GenesisEmissionVault emission,
        IERC20 bemToken,
        IBemStaking stakingAdapter,
        address vault,
        address activePool,
        uint256 nativePackPrice,
        uint256 bemPackPrice,
        address admin,
        address extensionGovernance
    ) ERC1155("") Ownable(admin) {
        policy = new EconomicPolicy(extensionGovernance);
        generations = new ProcessGenerations(extensionGovernance, emission);
        genesis = emission;
        sil = emission.sil();
        bem = bemToken;
        staking = stakingAdapter;
        externalVault = vault;
        mining = activePool;
        starterOkb = nativePackPrice;
        starterBem = bemPackPrice;
    }

    function wire(address fab, address hunt) external onlyOwner {
        if (engine != address(0) || fab.code.length == 0 || hunt.code.length == 0) revert Unauthorized();
        engine = fab;
        arena = hunt;
        // Discovery starts empty. No extension can become an ERC1155 operator through registration.
        modules = new GameplayModuleRegistry(policy.governance(), fab);
    }

    function genesisStartTime() public view returns (uint256) {
        return genesis.genesisStartTime();
    }

    function genesisLocked() external view returns (bool) {
        return genesis.genesisLocked();
    }

    function isGenesisLive() public view returns (bool) {
        return genesis.isGenesisLive();
    }

    function setGenesisStartTime(uint256 startTime) external {
        if (msg.sender != genesis.genesisAdministrator()) revert OwnableUnauthorizedAccount(msg.sender);
        genesis.setGenesisStartTime(startTime);
    }

    function startAt() external view returns (uint256) {
        return genesisStartTime();
    }

    /// @notice Bounded variable-rate gradual Dutch auction at one target unit per hour per material.
    function quote(uint256 id, address account) public view returns (uint256) {
        if (id < STANDARD_CELL || id > METAL_SHIELD) revert InvalidPurchase();
        uint256[6] memory base = [uint256(2 ether), 8 ether, 17 ether, 10 ether, 8 ether, 14 ether];
        uint256 start = genesisStartTime();
        uint256 target = start != 0 && block.timestamp > start ? block.timestamp - start : 0;
        uint256 demand = sold[id] * 1 hours;
        uint256 distance = demand > target ? demand - target : target - demand;
        if (distance > 64 hours) distance = 64 hours;
        uint256 fullHours = distance / 1 hours;
        uint256 remainingSeconds = distance % 1 hours;
        uint256 growth = WAD;
        for (uint256 i; i < fullHours; ++i) {
            growth = growth * 102 / 100;
        }
        // Interpolate within the compound intervals at block timestamp resolution.
        growth += growth * 2 * remainingSeconds / (100 * 1 hours);
        uint256 price = demand >= target ? base[id - 1] * growth / WAD : base[id - 1] * WAD / growth;
        if (
            (id == IRIS_PACK || id == HIGH_VOLTAGE_PROBE) && address(staking) != address(0)
                && staking.isStaking(account)
        ) {
            price = price * 80 / 100;
        }
        return price * policy.materialBps(id) / 10_000;
    }

    function buy(uint256 id, uint256 maxPrice, bool useReforgeCredit) external nonReentrant {
        uint256 price = quote(id, msg.sender);
        if (price > maxPrice) revert InvalidPurchase();
        sold[id]++;
        if (useReforgeCredit) IReforgeCredit(engine).spendMaterialCredit(msg.sender, price);
        else {
            sil.safeTransferFrom(msg.sender, address(this), price);
            SILToken(address(sil)).burn(price);
        }
        _mint(msg.sender, id, 1, "");
        emit Purchased(msg.sender, id, price, useReforgeCredit);
    }

    function mintGenesisStarterPack(bool payBem) external payable nonReentrant {
        if (!isGenesisLive() || block.timestamp - genesisStartTime() >= 7 days) revert InvalidPurchase();
        if (payBem) {
            if (msg.value != 0 || starterBem == 0 || address(bem) == address(0)) revert InvalidPurchase();
            uint256 beforeBalance = bem.balanceOf(externalVault);
            bem.safeTransferFrom(msg.sender, externalVault, starterBem);
            if (bem.balanceOf(externalVault) - beforeBalance != starterBem) revert InvalidPurchase();
            IGenesisPolVault(externalVault).recordGenesisStarterPack(address(bem), starterBem);
        } else {
            if (starterOkb == 0 || msg.value != starterOkb) revert InvalidPurchase();
            IGenesisPolVault(externalVault).recordGenesisStarterPack{value: msg.value}(address(0), starterOkb);
        }
        uint256[] memory ids = new uint256[](2);
        uint256[] memory amounts = new uint256[](2);
        ids[0] = STANDARD_CELL;
        ids[1] = PHOTO_MASK;
        amounts[0] = 4;
        amounts[1] = 1;
        _mintBatch(msg.sender, ids, amounts, "");
        emit StarterPack(msg.sender, payBem);
    }

    function craftEdaFromScrap() external nonReentrant {
        _burn(msg.sender, SCRAP, 3);
        _mint(msg.sender, EDA_CALIB, 1, "");
    }

    function consume(address account, uint256 id, uint256 amount) external {
        if (msg.sender == engine) {
            if (id > EDA_CALIB && id != METAL_SHIELD) revert Unauthorized();
        } else if (msg.sender == arena) {
            if (id != IRIS_PACK && id != HIGH_VOLTAGE_PROBE) revert Unauthorized();
        } else {
            revert Unauthorized();
        }
        _burn(account, id, amount);
    }

    function mintScrap(address account) external {
        if (msg.sender != engine) revert Unauthorized();
        _returnMaterial(account, SCRAP, 1);
    }

    function restoreFabrication(address account, uint256 cells, uint256 masks, bool calibrated) external {
        if (msg.sender != engine) revert Unauthorized();
        _returnMaterial(account, STANDARD_CELL, cells);
        _returnMaterial(account, PHOTO_MASK, masks);
        if (calibrated) _returnMaterial(account, EDA_CALIB, 1);
    }

    function restoreFailedMasks(address account, uint256 masks) external {
        if (msg.sender != engine) revert Unauthorized();
        _returnMaterial(account, PHOTO_MASK, masks);
    }

    /// @notice Restore one probe reserved by an audit whose certified entropy was unavailable.
    function restoreProbe(address account) external {
        if (msg.sender != arena) revert Unauthorized();
        _returnMaterial(account, HIGH_VOLTAGE_PROBE, 1);
    }

    /// @notice Claim refunded materials to a recipient that can accept ERC-1155 tokens.
    function claimMaterialRefund(uint256 id, address recipient) external nonReentrant {
        uint256 amount = materialRefunds[msg.sender][id];
        if (recipient == address(0) || amount == 0) revert InvalidPurchase();
        delete materialRefunds[msg.sender][id];
        _mint(recipient, id, amount, "");
    }

    function _returnMaterial(address account, uint256 id, uint256 amount) private {
        // Contract owners can decline ERC-1155 callbacks. A pull credit lets Fab always release their slot.
        if (account.code.length == 0) {
            _mint(account, id, amount, "");
        } else {
            materialRefunds[account][id] += amount;
            emit MaterialRefundReserved(account, id, amount);
        }
    }
}
