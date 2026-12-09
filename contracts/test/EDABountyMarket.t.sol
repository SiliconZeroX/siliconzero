// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EDABountyMarket} from "../src/EDABountyMarket.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {POLBuybackVault, IPolExecutor} from "../src/POLBuybackVault.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {IParetoVerifier} from "../src/interfaces/IProtocolAdapters.sol";
import {TapMul4x6CircuitFixture} from "./TapMul4x6Verifier.t.sol";

contract BountyTestBem is ERC20 {
    bool public feeEnabled;

    constructor() ERC20("BEM test token", "BEM") {}

    function decimals() public pure override returns (uint8) { return 8; }

    function mint(address to, uint256 amount) external { _mint(to, amount); }

    function enableTransferFee() external { feeEnabled = true; }

    function _update(address from, address to, uint256 value) internal override {
        if (feeEnabled && from != address(0) && to != address(0) && value != 0) {
            super._update(from, address(0), 1);
            value -= 1;
        }
        super._update(from, to, value);
    }
}

contract BountyReviewRejectedVerifier is IParetoVerifier {
    function verify(bytes32, bytes calldata) external pure returns (bytes32, uint32, uint32, uint32) {
        return (bytes32(uint256(1)), 1, 1, 1);
    }
}

contract BountyNonpayableWallet {
    function create(EDABountyMarket market, bytes32 track, uint64 deadline) external payable returns (uint256) {
        return market.createBounty{value: msg.value}(track, address(0), msg.value, 384, 100, 1_536, deadline);
    }

    function refund(EDABountyMarket market, uint256 bountyId, address payable recipient) external {
        market.refundBounty(bountyId, recipient);
    }
}

contract BountyReentryReceiver {
    address public immutable market;
    bytes public nestedCall;
    bytes4 public callbackError;

    constructor(EDABountyMarket bountyMarket) { market = address(bountyMarket); }

    function prepare(bytes calldata payload) external { nestedCall = payload; }

    receive() external payable {
        (bool success, bytes memory reason) = market.call(nestedCall);
        if (!success && reason.length >= 4) callbackError = bytes4(reason);
    }
}

contract EDABountyMarketTest is Test, TapMul4x6CircuitFixture {
    uint256 private constant NATIVE_BOUNTY = 10 ether;
    uint256 private constant BEM_BOUNTY = 35_000_000;
    bytes32 private constant SALT = keccak256("EDA proof salt fixture");

    EDABountyMarket private market;
    TrackParetoVerifier private router;
    POLBuybackVault private vault;
    BountyTestBem private bem;
    TapMul4x6Verifier private mul;
    bytes32 private mulTrack;
    uint64 private deadline;
    address private sponsor = makeAddr("EDA sponsor");
    address private solver = makeAddr("EDA solver");
    address private copier = makeAddr("EDA copier");

    function setUp() public {
        router = new TrackParetoVerifier(address(this));
        mul = new TapMul4x6Verifier();
        mulTrack = mul.TRACK();
        router.configureTrack(mulTrack, mul);
        GenesisEmissionVault genesis = new GenesisEmissionVault(address(this));
        bem = new BountyTestBem();
        vault = new POLBuybackVault(
            genesis.sil(), bem, IPolExecutor(address(0)), TCT1MotherboardRegistry(address(0)), address(this)
        );
        market = new EDABountyMarket(router, vault);
        deadline = uint64(vm.getBlockTimestamp() + 1 days);
        vm.deal(sponsor, 2_000 ether);
        bem.mint(sponsor, 2 * BEM_BOUNTY);
        vm.prank(sponsor);
        bem.approve(address(market), type(uint256).max);
    }

    function testNativeAwardPublishesExactVerifiedNetlistAndFundsRegularPolVault() public {
        bytes memory netlist = _referenceMultiplier();
        (bytes32 structure, uint32 gates, uint32 depth, uint32 area) = mul.verify(mulTrack, netlist);
        vm.prank(sponsor);
        uint256 id = market.createBounty{value: NATIVE_BOUNTY}(
            mulTrack, address(0), NATIVE_BOUNTY, gates, depth, area, deadline
        );
        assertEq(address(market).balance, NATIVE_BOUNTY);
        _commitAndAdvance(id, solver, netlist);

        vm.expectEmit(true, true, true, true, address(market));
        emit EDABountyMarket.BountySolved(
            id, solver, keccak256(netlist), structure, gates, depth, area, solver, 8.5 ether, 1.5 ether, netlist
        );
        vm.prank(solver);
        market.revealSolution(id, netlist, SALT, payable(solver));

        EDABountyMarket.Bounty memory bounty = market.getBounty(id);
        assertEq(uint256(bounty.status), uint256(EDABountyMarket.Status.Solved));
        assertEq(bounty.winner, solver);
        assertEq(bounty.netlistHash, keccak256(netlist));
        assertEq(solver.balance, 8.5 ether);
        assertEq(vault.availableRevenue(address(0)), 1.5 ether);
        assertEq(vault.genesisPolReserve(address(0)), 0);
        assertEq(address(market).balance, 0);
        (uint256 buyback, uint256 liquidity, uint256 dividends) = vault.revenueSplit(1.5 ether);
        assertEq(buyback, 0.75 ether);
        assertEq(liquidity, 0.45 ether);
        assertEq(dividends, 0.30 ether);
    }

    function testBemAwardPaysTheSolverAndPreservesSeparateNativeLedger() public {
        uint256 nativeId = _createNative(NATIVE_BOUNTY);
        uint256 id = _createBem();
        bytes memory netlist = _referenceMultiplier();
        _commitAndAdvance(id, solver, netlist);
        vm.prank(solver);
        market.revealSolution(id, netlist, SALT, payable(solver));
        assertEq(bem.balanceOf(solver), BEM_BOUNTY * 85 / 100);
        assertEq(vault.availableRevenue(address(bem)), BEM_BOUNTY * 15 / 100);
        assertEq(vault.genesisPolReserve(address(bem)), 0);
        assertEq(vault.availableRevenue(address(0)), 0);
        assertEq(bem.balanceOf(address(market)), 0);
        assertEq(address(market).balance, NATIVE_BOUNTY);
        assertEq(uint256(market.getBounty(nativeId).status), uint256(EDABountyMarket.Status.Open));
    }

    function testCopiedCommitAndSameBlockRevealCannotFrontRunAndWinnerSettlesOnlyOnce() public {
        uint256 id = _createNative(NATIVE_BOUNTY);
        bytes memory netlist = _referenceMultiplier();
        bytes32 digest = _digest(id, solver, netlist);
        assertEq(digest, _localDigest(id, solver, netlist));
        vm.prank(solver);
        market.commitSolution(id, digest);
        vm.prank(copier);
        market.commitSolution(id, digest);
        vm.prank(solver);
        vm.expectRevert(EDABountyMarket.RevealTooEarly.selector);
        market.revealSolution(id, netlist, SALT, payable(solver));

        vm.roll(vm.getBlockNumber() + 1);
        vm.prank(copier);
        vm.expectRevert(EDABountyMarket.InvalidCommitment.selector);
        market.revealSolution(id, netlist, SALT, payable(copier));
        bytes32 copierDigest = _digest(id, copier, netlist);
        vm.prank(copier);
        market.commitSolution(id, copierDigest);
        vm.prank(copier);
        vm.expectRevert(EDABountyMarket.RevealTooEarly.selector);
        market.revealSolution(id, netlist, SALT, payable(copier));
        vm.prank(solver);
        market.revealSolution(id, netlist, SALT, payable(solver));
        vm.roll(vm.getBlockNumber() + 1);
        vm.prank(copier);
        vm.expectRevert(EDABountyMarket.BountyNotOpen.selector);
        market.revealSolution(id, netlist, SALT, payable(copier));
        assertEq(copier.balance, 0);
    }

    function testCommitmentBindsBountyChainAndMarket() public {
        uint256 first = _createNative(NATIVE_BOUNTY);
        uint256 second = _createNative(NATIVE_BOUNTY);
        bytes memory netlist = _referenceMultiplier();
        bytes32 digest = _digest(first, solver, netlist);
        assertNotEq(digest, _digest(second, solver, netlist));
        uint256 originalChain = block.chainid;
        vm.chainId(originalChain + 1);
        assertNotEq(digest, _digest(first, solver, netlist));
        vm.chainId(originalChain);
        EDABountyMarket alternate = new EDABountyMarket(router, vault);
        assertNotEq(digest, alternate.solutionCommitment(first, solver, keccak256(netlist), SALT));
    }

    function testValidCircuitMustMeetAllThreeLimits() public {
        bytes memory netlist = _referenceMultiplier();
        (, uint32 gates, uint32 depth, uint32 area) = mul.verify(mulTrack, netlist);
        vm.startPrank(sponsor);
        uint256 narrowGates = market.createBounty{value: NATIVE_BOUNTY}(
            mulTrack, address(0), NATIVE_BOUNTY, gates - 1, depth, area, deadline
        );
        uint256 narrowDepth = market.createBounty{value: NATIVE_BOUNTY}(
            mulTrack, address(0), NATIVE_BOUNTY, gates, depth - 1, area, deadline
        );
        uint256 narrowArea = market.createBounty{value: NATIVE_BOUNTY}(
            mulTrack, address(0), NATIVE_BOUNTY, gates, depth, area - 1, deadline
        );
        vm.stopPrank();
        _assertGoalRejected(narrowGates, netlist);
        _assertGoalRejected(narrowDepth, netlist);
        _assertGoalRejected(narrowArea, netlist);
        assertEq(address(market).balance, 3 * NATIVE_BOUNTY);
    }

    function testIncorrectTruthTableAndOversizedNetlistCannotSettle() public {
        uint256 id = _createNative(NATIVE_BOUNTY);
        bytes memory netlist = _referenceMultiplier();
        netlist[netlist.length - 3] = 0;
        netlist[netlist.length - 2] = 0;
        netlist[netlist.length - 1] = 0;
        _commitAndAdvance(id, solver, netlist);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(TapMul4x6Verifier.WrongTruthTable.selector, 9));
        market.revealSolution(id, netlist, SALT, payable(solver));
        bytes memory oversized = new bytes(market.MAX_NETLIST_BYTES() + 1);
        _assertGoalRejected(id, oversized);
        assertEq(address(market).balance, NATIVE_BOUNTY);
        assertEq(vault.availableRevenue(address(0)), 0);
    }

    function testExpiredNativeAndBemRefundExactlyAndOnlySponsorCanWithdraw() public {
        uint256 nativeId = _createNative(NATIVE_BOUNTY);
        uint256 bemId = _createBem();
        _commitAndAdvance(nativeId, solver, _referenceMultiplier());
        vm.prank(sponsor);
        vm.expectRevert(EDABountyMarket.RefundUnavailable.selector);
        market.refundBounty(nativeId, payable(sponsor));

        vm.warp(deadline);
        vm.prank(solver);
        vm.expectRevert(EDABountyMarket.RefundUnavailable.selector);
        market.refundBounty(nativeId, payable(solver));
        vm.prank(solver);
        vm.expectRevert(EDABountyMarket.BountyNotOpen.selector);
        market.revealSolution(nativeId, _referenceMultiplier(), SALT, payable(solver));
        address payable recipient = payable(makeAddr("Sponsor refund account"));
        vm.startPrank(sponsor);
        market.refundBounty(nativeId, recipient);
        market.refundBounty(bemId, recipient);
        vm.expectRevert(EDABountyMarket.RefundUnavailable.selector);
        market.refundBounty(nativeId, recipient);
        vm.stopPrank();
        assertEq(recipient.balance, NATIVE_BOUNTY);
        assertEq(bem.balanceOf(recipient), BEM_BOUNTY);
        assertEq(address(market).balance, 0);
        assertEq(bem.balanceOf(address(market)), 0);
        assertEq(vault.availableRevenue(address(0)), 0);
        assertEq(vault.availableRevenue(address(bem)), 0);
    }

    function testSmartWalletCanRecoverThroughAnAlternateRefundRecipient() public {
        BountyNonpayableWallet wallet = new BountyNonpayableWallet();
        uint256 id = wallet.create{value: NATIVE_BOUNTY}(market, mulTrack, deadline);
        vm.warp(deadline);
        vm.expectRevert(EDABountyMarket.InexactTransfer.selector);
        wallet.refund(market, id, payable(address(wallet)));
        assertEq(uint256(market.getBounty(id).status), uint256(EDABountyMarket.Status.Open));
        wallet.refund(market, id, payable(sponsor));
        assertEq(sponsor.balance, 2_000 ether + NATIVE_BOUNTY);
    }

    function testNativeCallbackCannotReenterOtherOperations() public {
        uint256 id = _createNative(NATIVE_BOUNTY);
        uint256 otherId = _createNative(NATIVE_BOUNTY);
        bytes memory netlist = _referenceMultiplier();
        _commitAndAdvance(id, solver, netlist);
        BountyReentryReceiver receiver = new BountyReentryReceiver(market);
        receiver.prepare(abi.encodeCall(market.commitSolution, (otherId, bytes32(uint256(42)))));
        vm.prank(solver);
        market.revealSolution(id, netlist, SALT, payable(address(receiver)));
        assertEq(receiver.callbackError(), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(address(receiver).balance, 8.5 ether);
        assertEq(vault.availableRevenue(address(0)), 1.5 ether);
        (bytes32 callbackDigest,) = market.commitments(otherId, address(receiver));
        assertEq(callbackDigest, bytes32(0));

        vm.warp(deadline);
        receiver.prepare(abi.encodeCall(market.refundBounty, (otherId, payable(address(receiver)))));
        vm.prank(sponsor);
        market.refundBounty(otherId, payable(address(receiver)));
        assertEq(receiver.callbackError(), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(address(receiver).balance, 18.5 ether);
        assertEq(address(market).balance, 0);
    }

    function testRejectsUnknownOrCounterfeitVerifierRoutesAndSupportsAes() public {
        TapAesSboxVerifier aes = new TapAesSboxVerifier();
        bytes32 aesTrack = aes.TRACK();
        assertFalse(market.trackSupported(aesTrack));
        router.configureTrack(aesTrack, aes);
        assertTrue(market.trackSupported(aesTrack));
        assertEq(market.aesVerifierCodeHash(), address(aes).codehash);
        assertEq(market.mulVerifierCodeHash(), address(mul).codehash);

        TrackParetoVerifier falseRouter = new TrackParetoVerifier(address(this));
        falseRouter.configureTrack(mulTrack, new BountyReviewRejectedVerifier());
        EDABountyMarket alternate = new EDABountyMarket(falseRouter, vault);
        vm.prank(sponsor);
        vm.expectRevert(EDABountyMarket.InvalidTrack.selector);
        alternate.createBounty{value: NATIVE_BOUNTY}(mulTrack, address(0), NATIVE_BOUNTY, 1, 1, 1, deadline);
        vm.prank(sponsor);
        vm.expectRevert(EDABountyMarket.InvalidTrack.selector);
        market.createBounty{value: NATIVE_BOUNTY}(keccak256("private"), address(0), NATIVE_BOUNTY, 1, 1, 1, deadline);
        TrackParetoVerifier impersonator = TrackParetoVerifier(address(new BountyReviewRejectedVerifier()));
        vm.expectRevert(EDABountyMarket.InvalidConfiguration.selector);
        new EDABountyMarket(impersonator, vault);
    }

    function testRejectsUnexpectedAssetOrFeeOnTransferWithAtomicEscrow() public {
        vm.startPrank(sponsor);
        vm.expectRevert(EDABountyMarket.InvalidAsset.selector);
        market.createBounty(mulTrack, address(1), 10, 1, 1, 1, deadline);
        vm.expectRevert(EDABountyMarket.InvalidAsset.selector);
        market.createBounty{value: 1 ether}(mulTrack, address(bem), BEM_BOUNTY, 384, 100, 1_536, deadline);
        vm.stopPrank();
        uint256 id = _createBem();
        bem.enableTransferFee();
        vm.prank(sponsor);
        vm.expectRevert(EDABountyMarket.InexactTransfer.selector);
        market.createBounty(mulTrack, address(bem), BEM_BOUNTY, 384, 100, 1_536, deadline);
        assertEq(market.nextBountyId(), id + 1);

        bytes memory netlist = _referenceMultiplier();
        _commitAndAdvance(id, solver, netlist);
        vm.prank(solver);
        vm.expectRevert(EDABountyMarket.InexactTransfer.selector);
        market.revealSolution(id, netlist, SALT, payable(solver));
        assertEq(uint256(market.getBounty(id).status), uint256(EDABountyMarket.Status.Open));
        assertEq(vault.availableRevenue(address(bem)), 0);
        assertEq(bem.balanceOf(address(market)), BEM_BOUNTY);
    }

    function testFuzzNativeSplitConservesAllEscrow(uint256 amount) public {
        amount = bound(amount, 1, 1_000 ether);
        uint256 id = _createNative(amount);
        bytes memory netlist = _referenceMultiplier();
        _commitAndAdvance(id, solver, netlist);
        vm.prank(solver);
        market.revealSolution(id, netlist, SALT, payable(solver));
        uint256 fee = amount * 15 / 100;
        assertEq(vault.availableRevenue(address(0)), fee);
        assertEq(solver.balance, amount - fee);
        assertEq(address(market).balance, 0);
    }

    function _createNative(uint256 amount) private returns (uint256 id) {
        vm.prank(sponsor);
        id = market.createBounty{value: amount}(mulTrack, address(0), amount, 384, 100, 1_536, deadline);
    }

    function _createBem() private returns (uint256 id) {
        vm.prank(sponsor);
        id = market.createBounty(mulTrack, address(bem), BEM_BOUNTY, 384, 100, 1_536, deadline);
    }

    function _commitAndAdvance(uint256 id, address account, bytes memory netlist) private {
        bytes32 digest = _digest(id, account, netlist);
        vm.prank(account);
        market.commitSolution(id, digest);
        vm.roll(vm.getBlockNumber() + 1);
    }

    function _digest(uint256 id, address account, bytes memory netlist) private view returns (bytes32) {
        return market.solutionCommitment(id, account, keccak256(netlist), SALT);
    }

    function _localDigest(uint256 id, address account, bytes memory netlist) private view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(market), id, account, keccak256(netlist), SALT));
    }

    function _assertGoalRejected(uint256 id, bytes memory netlist) private {
        _commitAndAdvance(id, solver, netlist);
        vm.prank(solver);
        vm.expectRevert(EDABountyMarket.InvalidSolution.selector);
        market.revealSolution(id, netlist, SALT, payable(solver));
        assertEq(uint256(market.getBounty(id).status), uint256(EDABountyMarket.Status.Open));
    }
}
