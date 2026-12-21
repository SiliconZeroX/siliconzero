// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SILToken} from "./SILToken.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {IBoardSettlement, TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {BoardWeightSource} from "./BoardWeightSource.sol";
import {BoardRewardAccounting} from "./BoardRewardAccounting.sol";

interface IPolExecutor {
    function guardedBuybackMinimum(address externalAsset, uint256 amountIn) external view returns (uint256);
    function guardedLiquidityMinimum(address externalAsset, uint256 externalAmount, uint256 silAmount)
        external
        view
        returns (uint256);
    function buySIL(address externalAsset, uint256 amountIn, uint256 minimumSil, uint256 deadline) external payable;
    function addLockedLiquidity(
        address externalAsset,
        uint256 externalAmount,
        uint256 silAmount,
        uint256 minimumLp,
        uint256 deadline
    ) external payable returns (IERC20 lpToken, uint256 lpAmount);
}

contract POLBuybackVault is Ownable, ReentrancyGuard, IBoardSettlement, BoardWeightSource {
    using SafeERC20 for IERC20;
    using BoardRewardAccounting for BoardRewardAccounting.Ledger;

    address public constant LP_SINK = address(0xdead);
    uint256 public constant BUYBACK_COOLDOWN = 30 minutes;
    uint256 public constant MAX_EXECUTION_DELAY = 5 minutes;
    SILToken public immutable sil;
    GenesisEmissionVault public immutable genesis;
    IERC20 public immutable bem;
    IPolExecutor public immutable executor;
    mapping(address => uint256) public genesisPolReserve;
    mapping(address => uint256) public lastBuybackAt;
    mapping(address => BoardRewardAccounting.Ledger) private dividendsByAsset;

    error InvalidRevenue();
    error BuybackCoolingDown(address asset, uint256 eligibleAt);
    event RevenueDistributed(
        address indexed asset, uint256 buyback, uint256 liquidity, uint256 dividends, uint256 burned
    );
    event DividendsClaimed(address indexed asset, uint256 indexed tokenId, address indexed holder, uint256 amount);
    event GenesisPolDeposited(address indexed asset, uint256 amount);
    event GenesisPolLocked(
        address indexed asset, uint256 externalAmount, uint256 silAmount, address lpToken, uint256 lpAmount
    );

    constructor(
        SILToken silToken,
        IERC20 bemToken,
        IPolExecutor execution,
        TCT1MotherboardRegistry boards,
        address admin
    ) Ownable(admin) BoardWeightSource(GenesisEmissionVault(silToken.genesis()), boards) {
        sil = silToken;
        genesis = GenesisEmissionVault(silToken.genesis());
        bem = bemToken;
        executor = execution;
    }

    receive() external payable {}

    function revenueSplit(uint256 amount) public pure returns (uint256 swap, uint256 liquidity, uint256 dividends) {
        swap = Math.mulDiv(amount, 50, 100);
        liquidity = Math.mulDiv(amount, 30, 100);
        dividends = amount - swap - liquidity;
    }

    function availableRevenue(address asset) public view returns (uint256) {
        return _balance(asset) - dividendsByAsset[asset].balance() - genesisPolReserve[asset];
    }

    /// @notice Starter pack funds are reserved for permanent liquidity.
    /// @dev The linked materials contract checks the exact receipt when it pays in BEM.
    function recordGenesisStarterPack(address asset, uint256 amount) external payable nonReentrant {
        if (
            msg.sender != genesis.genesisScheduleRelay() || !genesis.isGenesisLive()
                || block.timestamp - genesis.genesisStartTime() >= 7 days || amount == 0
                || msg.value != (asset == address(0) ? amount : 0) || amount > availableRevenue(asset)
        ) revert InvalidRevenue();
        genesisPolReserve[asset] += amount;
        emit GenesisPolDeposited(asset, amount);
    }

    function seedGenesisPOL(address asset, uint256 externalAmount, uint256 silAmount, uint256 minLp, uint256 deadline)
        external
        onlyOwner
        nonReentrant
    {
        if (
            !genesis.isGenesisLive() || externalAmount == 0 || externalAmount > genesisPolReserve[asset]
                || silAmount == 0 || minLp == 0 || !_validDeadline(deadline) || address(executor).code.length == 0
        ) revert InvalidRevenue();
        genesisPolReserve[asset] -= externalAmount;
        (IERC20 lp, uint256 minted) = _lockLiquidity(asset, externalAmount, silAmount, minLp, deadline);
        emit GenesisPolLocked(asset, externalAmount, silAmount, address(lp), minted);
    }

    /// @notice Pair SIL must be funded separately to preserve the full buyback burn.
    function distributeExternalRevenue(
        address asset,
        uint256 amount,
        uint256 minSilOut,
        uint256 silForLiquidity,
        uint256 minLp,
        uint256 deadline
    ) external onlyOwner nonReentrant {
        if (
            !genesis.isGenesisLive() || amount == 0 || amount > availableRevenue(asset) || minSilOut == 0
                || silForLiquidity == 0 || minLp == 0 || !_validDeadline(deadline) || address(executor).code.length == 0
        ) revert InvalidRevenue();

        uint256 previousBuyback = lastBuybackAt[asset];
        if (previousBuyback != 0 && block.timestamp < previousBuyback + BUYBACK_COOLDOWN) {
            revert BuybackCoolingDown(asset, previousBuyback + BUYBACK_COOLDOWN);
        }
        (uint256 swap, uint256 liquidity, uint256 dividends) = revenueSplit(amount);
        if (swap == 0 || liquidity == 0) revert InvalidRevenue();

        uint256 protocolMinimum = executor.guardedBuybackMinimum(asset, swap);
        if (protocolMinimum == 0) revert InvalidRevenue();
        minSilOut = Math.max(minSilOut, protocolMinimum);
        uint256 previousSil = sil.balanceOf(address(this));
        if (previousSil < silForLiquidity) revert InvalidRevenue();
        uint256 previousExternal = _balance(asset);
        lastBuybackAt[asset] = block.timestamp;
        _spread(dividendsByAsset[asset], dividends, _dividendWeight());

        if (asset != address(0)) bem.forceApprove(address(executor), swap);
        executor.buySIL{value: asset == address(0) ? swap : 0}(asset, swap, minSilOut, deadline);
        if (asset != address(0)) bem.forceApprove(address(executor), 0);
        if (_balance(asset) != previousExternal - swap) revert InvalidRevenue();
        uint256 bought = sil.balanceOf(address(this)) - previousSil;
        if (bought < minSilOut) revert InvalidRevenue();
        sil.burn(bought);

        uint256 protocolLpMinimum = executor.guardedLiquidityMinimum(asset, liquidity, silForLiquidity);
        if (protocolLpMinimum == 0) revert InvalidRevenue();
        _lockLiquidity(asset, liquidity, silForLiquidity, Math.max(minLp, protocolLpMinimum), deadline);
        emit RevenueDistributed(asset, swap, liquidity, dividends, bought);
    }

    function _validDeadline(uint256 deadline) private view returns (bool) {
        return deadline >= block.timestamp && deadline - block.timestamp <= MAX_EXECUTION_DELAY;
    }

    function _lockLiquidity(address asset, uint256 amount, uint256 silAmount, uint256 minLp, uint256 deadline)
        private
        returns (IERC20 lp, uint256 minted)
    {
        uint256 beforeExternal = _balance(asset);
        uint256 beforeSil = sil.balanceOf(address(this));
        if (amount > beforeExternal || silAmount > beforeSil) revert InvalidRevenue();
        if (asset != address(0)) bem.forceApprove(address(executor), amount);
        IERC20(address(sil)).forceApprove(address(executor), silAmount);
        (lp, minted) = executor.addLockedLiquidity{value: asset == address(0) ? amount : 0}(
            asset, amount, silAmount, minLp, deadline
        );
        if (
            address(lp).code.length == 0 || address(lp) == address(sil) || address(lp) == address(bem) || minted < minLp
                || _balance(asset) != beforeExternal - amount || sil.balanceOf(address(this)) != beforeSil - silAmount
        ) revert InvalidRevenue();
        IERC20(address(sil)).forceApprove(address(executor), 0);
        if (asset != address(0)) bem.forceApprove(address(executor), 0);
        uint256 sinkBefore = lp.balanceOf(LP_SINK);
        lp.safeTransfer(LP_SINK, minted);
        if (lp.balanceOf(LP_SINK) != sinkBefore + minted) revert InvalidRevenue();
    }

    function _balance(address asset) internal view returns (uint256) {
        if (asset == address(0)) return address(this).balance;
        if (asset != address(bem)) revert InvalidRevenue();
        return bem.balanceOf(address(this));
    }

    function assignDividends(address asset) external nonReentrant {
        if (!genesis.isGenesisLive()) return;
        _balance(asset);
        _spread(dividendsByAsset[asset], 0, _dividendWeight());
    }

    function _dividendWeight() internal view returns (uint256) {
        if (address(registry.externalDividendPool()) != address(this) || !genesis.isGenesisLive()) return 0;
        return totalBoardWeight();
    }

    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external nonReentrant {
        if (msg.sender != address(registry)) revert InvalidRevenue();
        bool started = genesis.isGenesisLive();
        uint256 totalWeight = started ? totalBoardWeight() : 0;
        oldWeight = started ? _priorWeight(tokenId, oldWeight) : 0;
        _changePosition(address(0), tokenId, nextVersion, oldWeight, totalWeight);
        if (address(bem) != address(0)) _changePosition(address(bem), tokenId, nextVersion, oldWeight, totalWeight);
        // The canonical Registry calls this pool last, before committing its new version.
        if (address(boardRules) != address(0)) boardRules.stageChange(tokenId, nextVersion);
    }

    function _changePosition(address asset, uint256 tokenId, uint32 nextVersion, uint256 oldWeight, uint256 totalWeight)
        internal
    {
        BoardRewardAccounting.Ledger storage rewards = dividendsByAsset[asset];
        _spread(rewards, 0, totalWeight);
        rewards.changePosition(tokenId, nextVersion, oldWeight, totalWeight - oldWeight, address(boardRules) != address(0));
    }

    function claimDividend(address asset, uint256 tokenId) external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        _balance(asset);
        if (registry.activeHolder(tokenId) != msg.sender) revert InvalidRevenue();
        if (address(registry.externalDividendPool()) != address(this)) return 0;
        BoardRewardAccounting.Ledger storage rewards = dividendsByAsset[asset];
        _spread(rewards, 0, totalBoardWeight());
        amount = rewards.take(tokenId, registry.registrationVersion(tokenId), boardWeightOf(tokenId));
        if (amount == 0) return amount;
        if (asset == address(0)) {
            (bool ok,) = msg.sender.call{value: amount}("");
            if (!ok) revert InvalidRevenue();
        } else {
            bem.safeTransfer(msg.sender, amount);
        }
        emit DividendsClaimed(asset, tokenId, msg.sender, amount);
    }

    function credits(address asset, uint256 tokenId, uint32 version) external view returns (uint256) {
        if (version != registry.registrationVersion(tokenId) || registry.activeHolder(tokenId) == address(0)) return 0;
        return dividendsByAsset[asset].pending(tokenId, version, boardWeightOf(tokenId));
    }

    function accRewardPerWeight(address asset) external view returns (uint256) {
        return dividendsByAsset[asset].accRewardPerWeight;
    }

    function dividendLiability(address asset) public view returns (uint256) {
        return dividendsByAsset[asset].liability();
    }

    function dividendReserve(address asset) external view returns (uint256) {
        return dividendsByAsset[asset].balance() - dividendLiability(asset);
    }
}
