// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {SILToken} from "./SILToken.sol";
import {IPolExecutor, POLBuybackVault} from "./POLBuybackVault.sol";

interface IPolV2Router {
    function factory() external view returns (address);
    function WETH() external view returns (address);
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);
    function addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external returns (uint256 amountA, uint256 amountB, uint256 liquidity);
}

interface IPolV2Factory {
    function getPair(address tokenA, address tokenB) external view returns (address);
}

interface IPolV2Pair is IERC20 {
    function factory() external view returns (address);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function price0CumulativeLast() external view returns (uint256);
    function price1CumulativeLast() external view returns (uint256);
}

interface IPolWrappedNative is IERC20 {
    function deposit() external payable;
}

/// @notice Executes only the bound POL vault's direct SIL/WOKB and SIL/BEM V2 operations.
contract UniswapV2PolExecutor is IPolExecutor, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant XLAYER_ROUTER = 0x182a927119D56008d921126764bF884221b10f59;
    address public constant XLAYER_FACTORY = 0xDf38F24fE153761634Be942F9d859f3DBA857E95;
    address public constant XLAYER_WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address public constant XLAYER_BEM = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    uint256 private constant BPS = 10_000;
    uint256 private constant Q112 = 1 << 112;
    uint256 public constant MAX_SWAP_RESERVE_BPS = 50;
    uint256 public constant MAX_SWAP_DEVIATION_BPS = 100;
    uint256 public constant MAX_LIQUIDITY_DEVIATION_BPS = 200;
    uint256 public constant TWAP_MIN_INTERVAL = 30 minutes;
    uint256 public constant TWAP_MAX_INTERVAL = 2 hours;
    uint256 public constant TWAP_MAX_AGE = 1 hours;

    struct Observation {
        address pair;
        uint64 timestamp;
        uint224 priceX112;
        uint256 cumulativePrice;
    }

    struct Pool {
        IPolV2Pair pair;
        bool inputIsToken0;
        uint112 reserveInput;
        uint112 reserveSil;
        uint32 timestampLast;
    }

    IPolV2Router public immutable router;
    IPolV2Factory public immutable factory;
    IPolWrappedNative public immutable wrappedNative;
    IERC20 public immutable bem;
    address public immutable administrator;
    POLBuybackVault public vault;
    IERC20 public sil;
    mapping(address => Observation) public observations;

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidOrder();
    error InvalidPair();
    error InexactExecution();
    error TwapUnavailable();
    error PriceOutsideBounds();

    event VaultBound(address indexed vault, address indexed sil);
    event TwapObserved(address indexed asset, address indexed pair, uint256 timestamp, uint224 priceX112);

    constructor(address v2Router, address v2Factory, address wrapped, IERC20 bemToken, address admin) {
        if (
            admin == address(0) || v2Router.code.length == 0 || v2Factory.code.length == 0 || wrapped.code.length == 0
                || address(bemToken).code.length == 0 || wrapped == address(bemToken)
        ) revert InvalidConfiguration();
        if (
            block.chainid == 196
                && (v2Router != XLAYER_ROUTER
                    || v2Factory != XLAYER_FACTORY
                    || wrapped != XLAYER_WOKB
                    || address(bemToken) != XLAYER_BEM)
        ) revert InvalidConfiguration();
        if (IPolV2Router(v2Router).factory() != v2Factory || IPolV2Router(v2Router).WETH() != wrapped) {
            revert InvalidConfiguration();
        }
        router = IPolV2Router(v2Router);
        factory = IPolV2Factory(v2Factory);
        wrappedNative = IPolWrappedNative(wrapped);
        bem = bemToken;
        administrator = admin;
    }

    function bindVault(POLBuybackVault candidate) external nonReentrant {
        if (msg.sender != administrator || address(vault) != address(0)) revert Unauthorized();
        if (
            address(candidate).code.length == 0 || candidate.owner() != administrator
                || address(candidate.executor()) != address(this) || candidate.bem() != bem
        ) revert InvalidConfiguration();
        SILToken token = candidate.sil();
        GenesisEmissionVault genesis = candidate.genesis();
        if (
            address(token).code.length == 0 || address(genesis).code.length == 0 || address(token) == address(bem)
                || address(token) == address(wrappedNative) || token.genesis() != address(genesis)
                || genesis.sil() != token
        ) revert InvalidConfiguration();
        vault = candidate;
        sil = IERC20(address(token));
        emit VaultBound(address(candidate), address(token));
    }

    modifier onlyVault() {
        if (msg.sender != address(vault)) revert Unauthorized();
        _;
    }

    /// @notice Store a time-weighted SIL-per-input price using the verified V2 pair's cumulative price.
    /// @dev Anyone may maintain it. Stale observations must start a new interval before trading resumes.
    function updatePolTwap(address externalAsset) external returns (uint224 priceX112) {
        Pool memory pool = _pool(externalAsset);
        uint256 cumulative = pool.inputIsToken0 ? pool.pair.price0CumulativeLast() : pool.pair.price1CumulativeLast();
        unchecked {
            // Uniswap V2 intentionally wraps its pair timestamp and cumulative prices.
            uint32 elapsedSincePairUpdate = uint32(block.timestamp) - pool.timestampLast;
            cumulative += _spotPrice(pool) * elapsedSincePairUpdate;
        }

        Observation memory previous = observations[externalAsset];
        address pair = address(pool.pair);
        if (previous.pair == pair) {
            uint256 elapsed = block.timestamp - previous.timestamp;
            if (elapsed < TWAP_MIN_INTERVAL) revert TwapUnavailable();
            if (elapsed <= TWAP_MAX_INTERVAL) {
                uint256 priceDelta;
                unchecked {
                    priceDelta = cumulative - previous.cumulativePrice;
                }
                uint256 average = priceDelta / elapsed;
                if (average == 0 || average > type(uint224).max) revert TwapUnavailable();
                priceX112 = uint224(average);
            }
        }
        observations[externalAsset] = Observation(pair, uint64(block.timestamp), priceX112, cumulative);
        emit TwapObserved(externalAsset, pair, block.timestamp, priceX112);
    }

    function guardedBuybackMinimum(address externalAsset, uint256 amountIn) public view returns (uint256 minimumSil) {
        Pool memory pool = _pool(externalAsset);
        if (amountIn == 0 || amountIn > Math.mulDiv(pool.reserveInput, MAX_SWAP_RESERVE_BPS, BPS)) {
            revert InvalidOrder();
        }
        uint256 average = _freshPrice(externalAsset, pool.pair);
        _requireNearPrice(_spotPrice(pool), average, MAX_SWAP_DEVIATION_BPS);
        minimumSil = Math.mulDiv(amountIn, average * (BPS - MAX_SWAP_DEVIATION_BPS), Q112 * BPS, Math.Rounding.Ceil);
    }

    /// @notice Bound ordinary liquidity provisioning to the same TWAP and enforce a minimum LP receipt.
    function guardedLiquidityMinimum(address externalAsset, uint256 externalAmount, uint256 silAmount)
        external
        view
        returns (uint256 minimumLp)
    {
        if (externalAmount == 0 || silAmount == 0) revert InvalidOrder();
        Pool memory pool = _pool(externalAsset);
        uint256 average = _freshPrice(externalAsset, pool.pair);
        uint256 submittedRatio = Math.mulDiv(silAmount, Q112, externalAmount);
        _requireNearPrice(submittedRatio, average, MAX_LIQUIDITY_DEVIATION_BPS);
        uint256 supply = pool.pair.totalSupply();
        uint256 projected = Math.min(
            Math.mulDiv(externalAmount, supply, pool.reserveInput), Math.mulDiv(silAmount, supply, pool.reserveSil)
        );
        minimumLp = Math.mulDiv(projected, BPS - MAX_SWAP_DEVIATION_BPS, BPS, Math.Rounding.Ceil);
        if (minimumLp == 0) revert InvalidOrder();
    }

    function _freshPrice(address asset, IPolV2Pair pair) private view returns (uint224) {
        Observation memory snapshot = observations[asset];
        if (
            snapshot.pair != address(pair) || snapshot.priceX112 == 0
                || block.timestamp > uint256(snapshot.timestamp) + TWAP_MAX_AGE
        ) revert TwapUnavailable();
        return snapshot.priceX112;
    }

    function _requireNearPrice(uint256 actual, uint256 referencePrice, uint256 maxDeviationBps) private pure {
        uint256 deviation = actual > referencePrice ? actual - referencePrice : referencePrice - actual;
        if (deviation > Math.mulDiv(referencePrice, maxDeviationBps, BPS)) revert PriceOutsideBounds();
    }

    function _spotPrice(Pool memory pool) private pure returns (uint256) {
        return (uint256(pool.reserveSil) << 112) / pool.reserveInput;
    }

    function _pool(address externalAsset) private view returns (Pool memory pool) {
        IERC20 input = externalAsset == address(0) ? IERC20(address(wrappedNative)) : bem;
        if (externalAsset != address(0) && externalAsset != address(bem)) revert InvalidOrder();
        address pair = factory.getPair(address(input), address(sil));
        bool inputIsToken0 = _requirePair(pair, input);
        (uint112 reserve0, uint112 reserve1, uint32 timestampLast) = IPolV2Pair(pair).getReserves();
        if (reserve0 == 0 || reserve1 == 0) revert InvalidPair();
        return Pool(
            IPolV2Pair(pair),
            inputIsToken0,
            inputIsToken0 ? reserve0 : reserve1,
            inputIsToken0 ? reserve1 : reserve0,
            timestampLast
        );
    }

    function buySIL(address externalAsset, uint256 amountIn, uint256 minimumSil, uint256 deadline)
        external
        payable
        onlyVault
        nonReentrant
    {
        if (
            minimumSil == 0 || deadline < block.timestamp
                || (externalAsset == address(0) ? msg.value != amountIn : msg.value != 0)
        ) revert InvalidOrder();
        minimumSil = Math.max(minimumSil, guardedBuybackMinimum(externalAsset, amountIn));
        (IERC20 input, uint256 previousInput) = _takeExternal(externalAsset, amountIn);
        uint256 previousSil = sil.balanceOf(msg.sender);
        address[] memory path = new address[](2);
        path[0] = address(input);
        path[1] = address(sil);

        input.forceApprove(address(router), amountIn);
        uint256[] memory amounts = router.swapExactTokensForTokens(amountIn, minimumSil, path, msg.sender, deadline);
        input.forceApprove(address(router), 0);

        if (
            amounts.length != 2 || amounts[0] != amountIn || amounts[1] < minimumSil
                || sil.balanceOf(msg.sender) != previousSil + amounts[1]
                || input.balanceOf(address(this)) != previousInput
        ) revert InexactExecution();
    }

    function addLockedLiquidity(
        address externalAsset,
        uint256 externalAmount,
        uint256 silAmount,
        uint256 minimumLp,
        uint256 deadline
    ) external payable onlyVault nonReentrant returns (IERC20 lpToken, uint256 lpAmount) {
        if (silAmount == 0 || minimumLp == 0 || deadline < block.timestamp) revert InvalidOrder();
        (IERC20 input, uint256 previousInput) = _takeExternal(externalAsset, externalAmount);
        uint256 previousSil = _pullExact(sil, silAmount);
        address previousPair = factory.getPair(address(input), address(sil));
        uint256 previousLp;
        if (previousPair != address(0)) {
            _requirePair(previousPair, input);
            previousLp = IERC20(previousPair).balanceOf(msg.sender);
        }

        input.forceApprove(address(router), externalAmount);
        sil.forceApprove(address(router), silAmount);
        // Both minimum inputs match the exact amounts approved by the vault.
        (uint256 consumedInput, uint256 consumedSil, uint256 minted) = router.addLiquidity(
            address(input), address(sil), externalAmount, silAmount, externalAmount, silAmount, msg.sender, deadline
        );
        input.forceApprove(address(router), 0);
        sil.forceApprove(address(router), 0);

        address pair = factory.getPair(address(input), address(sil));
        _requirePair(pair, input);
        lpToken = IERC20(pair);
        if (
            (previousPair != address(0) && pair != previousPair) || consumedInput != externalAmount
                || consumedSil != silAmount || minted < minimumLp
                || lpToken.balanceOf(msg.sender) != previousLp + minted
                || input.balanceOf(address(this)) != previousInput || sil.balanceOf(address(this)) != previousSil
        ) revert InexactExecution();
        return (lpToken, minted);
    }

    function _takeExternal(address asset, uint256 amount) private returns (IERC20 input, uint256 previous) {
        if (amount == 0) revert InvalidOrder();
        if (asset == address(0)) {
            if (msg.value != amount) revert InvalidOrder();
            input = IERC20(address(wrappedNative));
            previous = input.balanceOf(address(this));
            uint256 remainingNative = address(this).balance - amount;
            wrappedNative.deposit{value: amount}();
            if (input.balanceOf(address(this)) != previous + amount || address(this).balance != remainingNative) {
                revert InexactExecution();
            }
        } else {
            if (asset != address(bem) || msg.value != 0) revert InvalidOrder();
            input = bem;
            previous = _pullExact(input, amount);
        }
    }

    function _pullExact(IERC20 token, uint256 amount) private returns (uint256 previous) {
        previous = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) != previous + amount) revert InexactExecution();
    }

    function _requirePair(address pair, IERC20 input) private view returns (bool inputIsToken0) {
        if (pair.code.length == 0 || pair == address(input) || pair == address(sil)) revert InvalidPair();
        IPolV2Pair lp = IPolV2Pair(pair);
        if (lp.factory() != address(factory)) revert InvalidPair();
        address token0 = lp.token0();
        address token1 = lp.token1();
        inputIsToken0 = token0 == address(input);
        if (inputIsToken0 ? token1 != address(sil) : token0 != address(sil) || token1 != address(input)) {
            revert InvalidPair();
        }
    }
}
