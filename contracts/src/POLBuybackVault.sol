// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SILToken} from "./SILToken.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {IBoardSettlement, TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {BoardRewardAccounting} from "./BoardRewardAccounting.sol";

interface IPolExecutor {
    function buySIL(address externalAsset, uint256 amountIn, uint256 minimumSil, uint256 deadline) external payable;
    function addLockedLiquidity(
        address externalAsset,
        uint256 externalAmount,
        uint256 silAmount,
        uint256 minimumLp,
        uint256 deadline
    ) external payable returns (IERC20 lpToken, uint256 lpAmount);
}

contract POLBuybackVault is Ownable, ReentrancyGuard, IBoardSettlement {
    using SafeERC20 for IERC20;
    using BoardRewardAccounting for BoardRewardAccounting.Ledger;

    address public constant LP_SINK = address(0xdead);
    SILToken public immutable sil;
    GenesisEmissionVault public immutable genesis;
    IERC20 public immutable bem;
    IPolExecutor public immutable executor;
    TCT1MotherboardRegistry public immutable registry;
    mapping(address => BoardRewardAccounting.Ledger) private dividendsByAsset;

    error InvalidRevenue();
    event RevenueDistributed(
        address indexed asset, uint256 buyback, uint256 liquidity, uint256 dividends, uint256 burned
    );
    event DividendsClaimed(address indexed asset, uint256 indexed tokenId, address indexed holder, uint256 amount);

    constructor(
        SILToken silToken,
        IERC20 bemToken,
        IPolExecutor execution,
        TCT1MotherboardRegistry boards,
        address admin
    ) Ownable(admin) {
        sil = silToken;
        genesis = GenesisEmissionVault(silToken.genesis());
        bem = bemToken;
        executor = execution;
        registry = boards;
    }

    receive() external payable {}

    function revenueSplit(uint256 amount) public pure returns (uint256 swap, uint256 liquidity, uint256 dividends) {
        swap = amount * 50 / 100;
        liquidity = amount * 30 / 100;
        dividends = amount - swap - liquidity;
    }

    function availableRevenue(address asset) public view returns (uint256) {
        return _balance(asset) - dividendsByAsset[asset].balance();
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
            amount == 0 || amount > availableRevenue(asset) || minSilOut == 0 || silForLiquidity == 0 || minLp == 0
                || deadline < block.timestamp || address(executor) == address(0)
        ) revert InvalidRevenue();

        (uint256 swap, uint256 liquidity, uint256 dividends) = revenueSplit(amount);
        if (swap == 0 || liquidity == 0) revert InvalidRevenue();
        uint256 previousSil = sil.balanceOf(address(this));
        if (previousSil < silForLiquidity) revert InvalidRevenue();
        uint256 previousExternal = _balance(asset);
        if (asset != address(0)) bem.forceApprove(address(executor), swap);
        executor.buySIL{value: asset == address(0) ? swap : 0}(asset, swap, minSilOut, deadline);
        if (_balance(asset) != previousExternal - swap) revert InvalidRevenue();
        uint256 bought = sil.balanceOf(address(this)) - previousSil;
        if (bought < minSilOut) revert InvalidRevenue();
        sil.burn(bought);

        if (asset != address(0)) bem.forceApprove(address(executor), liquidity);
        sil.approve(address(executor), silForLiquidity);
        (IERC20 lp, uint256 minted) = executor.addLockedLiquidity{value: asset == address(0) ? liquidity : 0}(
            asset, liquidity, silForLiquidity, minLp, deadline
        );
        if (
            address(lp).code.length == 0 || address(lp) == address(sil) || address(lp) == address(bem) || minted < minLp
                || _balance(asset) != previousExternal - swap - liquidity
                || sil.balanceOf(address(this)) != previousSil - silForLiquidity
        ) revert InvalidRevenue();
        sil.approve(address(executor), 0);
        if (asset != address(0)) bem.forceApprove(address(executor), 0);
        lp.safeTransfer(LP_SINK, minted);
        dividendsByAsset[asset].spread(dividends, _dividendWeight());
        emit RevenueDistributed(asset, swap, liquidity, dividends, bought);
    }

    function _balance(address asset) internal view returns (uint256) {
        if (asset == address(0)) return address(this).balance;
        if (asset != address(bem)) revert InvalidRevenue();
        return bem.balanceOf(address(this));
    }

    function assignDividends(address asset) external nonReentrant {
        if (!genesis.isGenesisLive()) return;
        _balance(asset);
        dividendsByAsset[asset].spread(0, _dividendWeight());
    }

    function _dividendWeight() internal view returns (uint256) {
        if (address(registry.externalDividendPool()) != address(this) || !genesis.isGenesisLive()) return 0;
        return registry.totalRegisteredWeight();
    }

    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external {
        if (msg.sender != address(registry)) revert InvalidRevenue();
        bool started = genesis.isGenesisLive();
        uint256 totalWeight = started ? registry.totalRegisteredWeight() : 0;
        if (!started) oldWeight = 0;
        _changePosition(address(0), tokenId, nextVersion, oldWeight, totalWeight);
        if (address(bem) != address(0)) _changePosition(address(bem), tokenId, nextVersion, oldWeight, totalWeight);
    }

    function _changePosition(address asset, uint256 tokenId, uint32 nextVersion, uint256 oldWeight, uint256 totalWeight)
        internal
    {
        BoardRewardAccounting.Ledger storage rewards = dividendsByAsset[asset];
        rewards.spread(0, totalWeight);
        rewards.changePosition(tokenId, nextVersion, oldWeight, totalWeight - oldWeight);
    }

    function claimDividend(address asset, uint256 tokenId) external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        _balance(asset);
        if (registry.activeHolder(tokenId) != msg.sender) revert InvalidRevenue();
        if (address(registry.externalDividendPool()) != address(this)) return 0;
        BoardRewardAccounting.Ledger storage rewards = dividendsByAsset[asset];
        rewards.spread(0, registry.totalRegisteredWeight());
        amount = rewards.take(tokenId, registry.registrationVersion(tokenId), registry.genesisHashrate(tokenId));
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
        if (version != registry.registrationVersion(tokenId)) return 0;
        return dividendsByAsset[asset].pending(tokenId, version, registry.genesisHashrate(tokenId));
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
