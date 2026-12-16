// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {POLBuybackVault} from "../src/POLBuybackVault.sol";
import {SILToken} from "../src/SILToken.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";
import {FixtureERC20, FixtureTest1, FixtureVerification} from "./ProtocolFixture.sol";

contract PolV2FixtureWrappedNative is ERC20 {
    constructor() ERC20("Fixture wrapped OKB", "F-WOKB") {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }
}

contract PolV2FixtureFactory {
    mapping(address => mapping(address => address)) public getPair;

    function setPair(address asset, address sil, address pair) external {
        getPair[asset][sil] = pair;
        getPair[sil][asset] = pair;
    }
}

contract PolV2FixturePair is FixtureERC20 {
    address public immutable factory;
    address public immutable token0;
    address public immutable token1;
    uint112 private reserve0;
    uint112 private reserve1;
    uint32 private timestampLast;
    uint256 public price0CumulativeLast;
    uint256 public price1CumulativeLast;

    constructor(address originFactory, address first, address second) FixtureERC20("Fixture V2 liquidity", "F-V2-LP") {
        factory = originFactory;
        token0 = first;
        token1 = second;
    }

    function setReserves(uint112 first, uint112 second) external {
        uint32 timestamp = uint32(block.timestamp);
        unchecked {
            uint32 elapsed = timestamp - timestampLast;
            if (reserve0 != 0 && reserve1 != 0) {
                price0CumulativeLast += ((uint256(reserve1) << 112) / reserve0) * elapsed;
                price1CumulativeLast += ((uint256(reserve0) << 112) / reserve1) * elapsed;
            }
        }
        (reserve0, reserve1, timestampLast) = (first, second, timestamp);
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (reserve0, reserve1, timestampLast);
    }
}

contract PolV2FixtureRouter {
    uint256 public constant SWAP_OUTPUT = 7 ether;
    uint256 public constant LP_OUTPUT = 11 ether;
    address public immutable factory;
    address public immutable WETH;
    bool public partialLiquidity;
    uint256 public lastSwapMinimum;

    constructor(PolV2FixtureFactory initialFactory, PolV2FixtureWrappedNative wrapped) {
        factory = address(initialFactory);
        WETH = address(wrapped);
    }

    function createPair(address asset, address sil) public returns (PolV2FixturePair lp) {
        (address first, address second) = asset == WETH ? (asset, sil) : (sil, asset);
        lp = new PolV2FixturePair(factory, first, second);
        PolV2FixtureFactory(factory).setPair(asset, sil, address(lp));
        lp.mint(address(1), 100 ether);
    }

    function setPartialLiquidity() external {
        partialLiquidity = true;
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts) {
        require(path.length == 2 && amountOutMin <= SWAP_OUTPUT && deadline >= block.timestamp);
        lastSwapMinimum = amountOutMin;
        address pair = PolV2FixtureFactory(factory).getPair(path[0], path[1]);
        require(pair != address(0));
        require(IERC20(path[0]).transferFrom(msg.sender, pair, amountIn));
        require(IERC20(path[1]).transfer(to, SWAP_OUTPUT));
        amounts = new uint256[](2);
        amounts[0] = amountIn;
        amounts[1] = SWAP_OUTPUT;
    }

    function addLiquidity(
        address asset,
        address sil,
        uint256 desiredExternal,
        uint256 desiredSil,
        uint256 minimumExternal,
        uint256 minimumSil,
        address to,
        uint256 deadline
    ) external returns (uint256 consumedExternal, uint256 consumedSil, uint256 minted) {
        require(desiredExternal == minimumExternal && desiredSil == minimumSil && deadline >= block.timestamp);
        PolV2FixturePair lp = PolV2FixturePair(PolV2FixtureFactory(factory).getPair(asset, sil));
        if (address(lp) == address(0)) lp = createPair(asset, sil);
        consumedExternal = partialLiquidity ? desiredExternal - 1 : desiredExternal;
        consumedSil = desiredSil;
        minted = LP_OUTPUT;
        require(IERC20(asset).transferFrom(msg.sender, address(lp), consumedExternal));
        require(IERC20(sil).transferFrom(msg.sender, address(lp), consumedSil));
        lp.mint(to, minted);
    }
}

contract UniswapV2PolExecutorTest is Test {
    uint256 private constant NATIVE_REVENUE = 10 ether;
    uint256 private constant BEM_REVENUE = 1_000_000_000;
    uint256 private constant SIL_FOR_PAIR = 4.2 ether;

    GenesisEmissionVault private genesis;
    SILToken private sil;
    FixtureERC20 private bem;
    PolV2FixtureWrappedNative private wrapped;
    PolV2FixtureFactory private factory;
    PolV2FixtureRouter private router;
    UniswapV2PolExecutor private executor;
    TCT1MotherboardRegistry private registry;
    POLBuybackVault private vault;

    function setUp() public {
        wrapped = new PolV2FixtureWrappedNative();
        factory = new PolV2FixtureFactory();
        router = new PolV2FixtureRouter(factory, wrapped);
        bem = new FixtureERC20("Fixture BEM", "F-BEM");
        registry = new TCT1MotherboardRegistry(address(new FixtureTest1()), new FixtureVerification(), address(this));
        genesis = new GenesisEmissionVault(address(this));
        sil = genesis.sil();
        executor = _newExecutor();
        vault = new POLBuybackVault(sil, bem, executor, registry, address(this));
        executor.bindVault(vault);
        uint256 start = vm.getBlockTimestamp() + 1 days;
        genesis.setGenesisStartTime(start);
        vm.warp(start);
        vm.prank(address(genesis));
        sil.transfer(address(router), 200 ether);
        vm.prank(address(genesis));
        sil.transfer(address(vault), SIL_FOR_PAIR);
    }

    function testNativeRevenueWrapsExactAmountsThenVaultBurnsSILAndLocksLP() public {
        PolV2FixturePair lp = _warmPair(address(0));
        vm.deal(address(vault), NATIVE_REVENUE);

        vault.distributeExternalRevenue(
            address(0), NATIVE_REVENUE, 7 ether, SIL_FOR_PAIR, 11 ether, vm.getBlockTimestamp()
        );

        assertEq(address(vault).balance, 2 ether);
        assertEq(address(wrapped).balance, 8 ether);
        assertEq(wrapped.balanceOf(address(lp)), 8 ether);
        _assertSettlement(lp, wrapped);
    }

    function testBemRevenueUsesRawUnitsAndVaultBurnsSILAndLocksLP() public {
        PolV2FixturePair lp = _warmPair(address(bem));
        bem.mint(address(vault), BEM_REVENUE);

        vault.distributeExternalRevenue(
            address(bem), BEM_REVENUE, 7 ether, SIL_FOR_PAIR, 11 ether, vm.getBlockTimestamp()
        );

        assertEq(bem.balanceOf(address(vault)), 200_000_000);
        assertEq(bem.balanceOf(address(lp)), 800_000_000);
        assertEq(bem.allowance(address(vault), address(executor)), 0);
        _assertSettlement(lp, bem);
    }

    function testMissingBEMAndShortPairFundsPreserveRevenueUntilTopUp() public {
        PolV2FixturePair lp = _warmPair(address(bem));
        vm.deal(address(vault), NATIVE_REVENUE);
        vm.expectRevert(POLBuybackVault.InvalidRevenue.selector);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 7 ether, SIL_FOR_PAIR, 11 ether, block.timestamp);
        bem.mint(address(vault), BEM_REVENUE);
        vm.prank(address(vault));
        sil.transfer(address(this), 1);
        vm.expectRevert(POLBuybackVault.InvalidRevenue.selector);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 7 ether, SIL_FOR_PAIR, 11 ether, block.timestamp);
        assertEq(vault.availableRevenue(address(bem)), BEM_REVENUE);
        assertEq(vault.lastBuybackAt(address(bem)), 0);
        assertEq(lp.balanceOf(vault.LP_SINK()), 0);
        sil.transfer(address(vault), 1);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 7 ether, SIL_FOR_PAIR, 11 ether, block.timestamp);
        assertEq(vault.availableRevenue(address(0)), NATIVE_REVENUE);
        assertEq(vault.dividendReserve(address(bem)), 200_000_000);
        assertEq(lp.balanceOf(vault.LP_SINK()), 11 ether);
    }

    function testCreatesMissingPairAndReturnsActualLpToVault() public {
        bem.mint(address(vault), BEM_REVENUE);
        vm.startPrank(address(vault));
        bem.approve(address(executor), BEM_REVENUE);
        sil.approve(address(executor), SIL_FOR_PAIR);
        (IERC20 lp, uint256 minted) =
            executor.addLockedLiquidity(address(bem), BEM_REVENUE, SIL_FOR_PAIR, 11 ether, vm.getBlockTimestamp());
        vm.stopPrank();

        assertEq(address(lp), factory.getPair(address(bem), address(sil)));
        assertEq(minted, 11 ether);
        assertEq(lp.balanceOf(address(vault)), minted);
        assertEq(bem.balanceOf(address(lp)), BEM_REVENUE);
        assertEq(sil.balanceOf(address(lp)), SIL_FOR_PAIR);
    }

    function testBindsOnlyOnceAndChecksVaultOwnershipAndExecutor() public {
        address outsider = makeAddr("Outside POL operator");
        UniswapV2PolExecutor unbound = _newExecutor();

        vm.prank(outsider);
        vm.expectRevert(UniswapV2PolExecutor.Unauthorized.selector);
        unbound.bindVault(vault);

        vm.expectRevert(UniswapV2PolExecutor.InvalidConfiguration.selector);
        unbound.bindVault(vault);

        POLBuybackVault wrongOwner = new POLBuybackVault(sil, bem, unbound, registry, outsider);
        vm.expectRevert(UniswapV2PolExecutor.InvalidConfiguration.selector);
        unbound.bindVault(wrongOwner);

        vm.expectRevert(UniswapV2PolExecutor.Unauthorized.selector);
        executor.bindVault(vault);
        assertEq(address(executor.vault()), address(vault));
        assertEq(address(executor.sil()), address(sil));

        vm.prank(outsider);
        vm.expectRevert(UniswapV2PolExecutor.Unauthorized.selector);
        executor.buySIL(address(bem), 1, 1, vm.getBlockTimestamp());
    }

    function testRejectsUnverifiedMainnetTuple() public {
        vm.chainId(196);
        vm.expectRevert(UniswapV2PolExecutor.InvalidConfiguration.selector);
        _newExecutor();
    }

    function testRejectsWrongNativeAmountExpiredDeadlineAndMissingPair() public {
        uint256 nowAt = vm.getBlockTimestamp();
        bem.mint(address(vault), BEM_REVENUE);
        vm.startPrank(address(vault));
        bem.approve(address(executor), BEM_REVENUE);

        vm.expectRevert(UniswapV2PolExecutor.InvalidOrder.selector);
        executor.buySIL(address(0), 1 ether, 1, nowAt);

        vm.expectRevert(UniswapV2PolExecutor.InvalidOrder.selector);
        executor.buySIL(address(bem), BEM_REVENUE, 1, nowAt - 1);

        vm.expectRevert(UniswapV2PolExecutor.InvalidPair.selector);
        executor.buySIL(address(bem), BEM_REVENUE, 1, nowAt);
        vm.stopPrank();
        assertEq(bem.balanceOf(address(vault)), BEM_REVENUE);
    }

    function testRejectsLowLpAndPartialExecutionWithoutMovingVaultAssets() public {
        PolV2FixturePair lp = _warmPair(address(bem));
        bem.mint(address(vault), BEM_REVENUE);
        uint256 nowAt = vm.getBlockTimestamp();

        vm.expectRevert(UniswapV2PolExecutor.InexactExecution.selector);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 7 ether, SIL_FOR_PAIR, 12 ether, nowAt);

        router.setPartialLiquidity();
        vm.expectRevert(UniswapV2PolExecutor.InexactExecution.selector);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 7 ether, SIL_FOR_PAIR, 11 ether, nowAt);

        assertEq(bem.balanceOf(address(vault)), BEM_REVENUE);
        assertEq(sil.balanceOf(address(vault)), SIL_FOR_PAIR);
        assertEq(sil.totalSupply(), sil.CAP());
        assertEq(bem.balanceOf(address(lp)), 0);
        assertEq(lp.totalSupply(), 100 ether);
    }

    function testTwapUsesLongCumulativeWindowAndRejectsDislocationAndExpiry() public {
        PolV2FixturePair lp = _createPair(address(0));
        assertEq(executor.updatePolTwap(address(0)), 0);
        vm.expectRevert(UniswapV2PolExecutor.TwapUnavailable.selector);
        executor.guardedBuybackMinimum(address(0), 5 ether);

        uint256 timestamp = vm.getBlockTimestamp();
        vm.warp(timestamp + executor.TWAP_MIN_INTERVAL() - 1);
        vm.expectRevert(UniswapV2PolExecutor.TwapUnavailable.selector);
        executor.updatePolTwap(address(0));
        vm.warp(timestamp + executor.TWAP_MIN_INTERVAL());
        lp.setReserves(1000 ether, 2000 ether);
        uint256 measured = executor.updatePolTwap(address(0));
        assertEq(measured, (uint256(1400 ether) << 112) / 1000 ether);
        vm.expectRevert(UniswapV2PolExecutor.PriceOutsideBounds.selector);
        executor.guardedBuybackMinimum(address(0), 5 ether);

        lp.setReserves(1000 ether, 1400 ether);
        assertEq(executor.guardedBuybackMinimum(address(0), 5 ether), 6.93 ether);
        uint256 observedAt = vm.getBlockTimestamp();
        vm.warp(observedAt + executor.TWAP_MAX_AGE() + 1);
        vm.expectRevert(UniswapV2PolExecutor.TwapUnavailable.selector);
        executor.guardedBuybackMinimum(address(0), 5 ether);
        vm.warp(observedAt + executor.TWAP_MAX_INTERVAL() + 1);
        assertEq(executor.updatePolTwap(address(0)), 0);
        vm.expectRevert(UniswapV2PolExecutor.TwapUnavailable.selector);
        executor.guardedBuybackMinimum(address(0), 5 ether);
        vm.warp(vm.getBlockTimestamp() + executor.TWAP_MIN_INTERVAL());
        assertEq(executor.updatePolTwap(address(0)), measured);
    }

    function testBuybackEnforcesReserveCapAndProtocolMinimum() public {
        _warmPair(address(0));
        vm.deal(address(vault), 2 * NATIVE_REVENUE);
        uint256 nowAt = vm.getBlockTimestamp();
        vm.expectRevert(UniswapV2PolExecutor.InvalidOrder.selector);
        vault.distributeExternalRevenue(address(0), NATIVE_REVENUE + 2, 1, SIL_FOR_PAIR, 1, nowAt);
        assertEq(vault.lastBuybackAt(address(0)), 0);
        assertEq(vault.availableRevenue(address(0)), 2 * NATIVE_REVENUE);

        vault.distributeExternalRevenue(address(0), NATIVE_REVENUE, 1, SIL_FOR_PAIR, 1, nowAt);
        assertEq(router.lastSwapMinimum(), 6.93 ether);
    }

    function testRejectsUnbalancedOrdinaryProvisionWithoutExposingVaultBalances() public {
        PolV2FixturePair lp = _warmPair(address(bem));
        bem.mint(address(vault), BEM_REVENUE);
        vm.expectRevert(UniswapV2PolExecutor.PriceOutsideBounds.selector);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 1, 3 ether, 1, vm.getBlockTimestamp());
        assertEq(vault.availableRevenue(address(bem)), BEM_REVENUE);
        assertEq(vault.dividendReserve(address(bem)), 0);
        assertEq(vault.lastBuybackAt(address(bem)), 0);
        assertEq(sil.totalSupply(), sil.CAP());
        assertEq(lp.balanceOf(vault.LP_SINK()), 0);
    }

    function testBuybackCooldownAndRoundedDividendsAreIndependentPerAsset() public {
        _createPair(address(0));
        _createPair(address(bem));
        executor.updatePolTwap(address(0));
        executor.updatePolTwap(address(bem));
        vm.warp(vm.getBlockTimestamp() + executor.TWAP_MIN_INTERVAL());
        executor.updatePolTwap(address(0));
        executor.updatePolTwap(address(bem));
        vm.deal(address(vault), 2 * NATIVE_REVENUE);
        bem.mint(address(vault), BEM_REVENUE);
        vm.prank(address(genesis));
        sil.transfer(address(vault), 2 * SIL_FOR_PAIR);
        uint256 nowAt = vm.getBlockTimestamp();

        vault.distributeExternalRevenue(address(0), NATIVE_REVENUE - 1, 1, SIL_FOR_PAIR, 1, nowAt);
        assertEq(vault.dividendReserve(address(0)), 2 ether + 1);
        assertEq(vault.dividendReserve(address(bem)), 0);
        vm.expectRevert(
            abi.encodeWithSelector(
                POLBuybackVault.BuybackCoolingDown.selector, address(0), nowAt + vault.BUYBACK_COOLDOWN()
            )
        );
        vault.distributeExternalRevenue(address(0), NATIVE_REVENUE, 1, SIL_FOR_PAIR, 1, nowAt);
        vault.distributeExternalRevenue(address(bem), BEM_REVENUE, 1, SIL_FOR_PAIR, 1, nowAt);
        assertEq(vault.dividendReserve(address(bem)), 200_000_000);
        assertEq(vault.availableRevenue(address(bem)), 0);

        vm.warp(nowAt + vault.BUYBACK_COOLDOWN());
        vault.distributeExternalRevenue(address(0), NATIVE_REVENUE, 1, SIL_FOR_PAIR, 1, vm.getBlockTimestamp());
        assertEq(vault.lastBuybackAt(address(bem)), nowAt);
        assertEq(vault.dividendReserve(address(0)), 4 ether + 1);
        assertEq(vault.availableRevenue(address(0)), 1);
    }

    function _createPair(address asset) private returns (PolV2FixturePair lp) {
        if (asset == address(0)) {
            lp = router.createPair(address(wrapped), address(sil));
            lp.setReserves(1000 ether, 1400 ether);
        } else {
            lp = router.createPair(address(bem), address(sil));
            lp.setReserves(1400 ether, 100_000_000_000);
        }
    }

    function _warmPair(address asset) private returns (PolV2FixturePair lp) {
        lp = _createPair(asset);
        executor.updatePolTwap(asset);
        vm.warp(vm.getBlockTimestamp() + executor.TWAP_MIN_INTERVAL());
        executor.updatePolTwap(asset);
    }

    function _newExecutor() private returns (UniswapV2PolExecutor) {
        return new UniswapV2PolExecutor(address(router), address(factory), address(wrapped), bem, address(this));
    }

    function _assertSettlement(FixtureERC20 lp, IERC20 input) private view {
        assertEq(sil.totalSupply(), sil.CAP() - 7 ether);
        assertEq(sil.balanceOf(address(lp)), SIL_FOR_PAIR);
        assertEq(lp.balanceOf(vault.LP_SINK()), 11 ether);
        assertEq(lp.balanceOf(address(vault)), 0);
        assertEq(address(executor).balance, 0);
        assertEq(input.balanceOf(address(executor)), 0);
        assertEq(sil.balanceOf(address(executor)), 0);
        assertEq(input.allowance(address(executor), address(router)), 0);
        assertEq(sil.allowance(address(executor), address(router)), 0);
    }
}
