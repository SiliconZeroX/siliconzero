// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ChipOperationsPreview} from "../src/ChipOperationsPreview.sol";
import {IChipOperations} from "../src/interfaces/IChipOperations.sol";
import {Test1V2Fixture} from "./Test1V2Fixture.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {ChipExchange} from "../src/ChipExchange.sol";
import {SiliconChip} from "../src/SiliconChip.sol";

contract ChipOwnershipTest is Test1V2Fixture {
    uint256 constant BOARD = 2089;
    SiliconChip private chips;
    ChipExchange private market;

    function setUp() public override {
        super.setUp();
        _enrollV2(BOARD, alice);
        chips = fab.chipNFT();
        market = fab.exchange();
        vm.prank(bob);
        sil.approve(address(market), type(uint256).max);
    }

    function _medium() private returns (uint256 id) {
        LithoFabEngine.Fabrication memory order;
        order.gates = 112;
        order.node = 3;
        order.mounted = true;
        order.motherboard = BOARD;
        (uint256 cost,,,,, uint64 version) = fab.quoteSpec(3, 2, 1);
        vm.startPrank(alice);
        for (uint256 i; i < 4; ++i) materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
        id = fab.requestSpec(order, 2, cost, 1, version);
        vm.stopPrank();
    }

    function testFuzzGatesAreNotThroughput(uint32 count) public {
        uint32 gates = uint32(bound(count, 1, 112));
        assertEq(fab.fabricationCost(gates, 3), 220 ether);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.fabricationCost(113, 3);
    }

    function testRecipesQuoteCostWeightMaterialsAndCycle() public {
        (uint256 cost, uint16 cells, uint256 masks, uint256 weight, uint64 duration,) = fab.quoteSpec(3, 1, 1);
        assertEq(cost, 220 ether);
        assertEq(cells, 7);
        assertEq(masks, 2);
        assertEq(weight, 3_200_000);
        assertEq(duration, 1 days);
        (cost, cells, masks, weight, duration,) = fab.quoteSpec(3, 2, 1);
        assertEq(cost, 440 ether);
        assertEq(cells, 14);
        assertEq(masks, 2);
        assertEq(weight, 6_256_000);
        assertEq(duration, 1 days);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.quoteSpec(3, 3, 1);
        for (uint8 i; i < 6; ++i) {
            (,,,, uint64 time,) = fab.quoteSpec(i, 1, 1);
            assertEq(time, i == 5 ? 72 hours : i == 4 ? 48 hours : 24 hours);
        }
    }

    function testCompletionOnlyOnceAndNoGatePaddingOrDelayBypass() public {
        uint256 id = _medium();
        assertEq(materials.balanceOf(alice, 1), 2);
        assertEq(materials.balanceOf(alice, 2), 2);
        assertEq(chips.balanceOf(alice), 0);
        assertEq(fab.usedSlots(BOARD), 1);
        fixtures.deliver(id, 0, bytes32(0));
        vm.warp(block.timestamp + 1 days - 1);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.resolveFabrication(id);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.cancelUnfulfilled(id);
        vm.prank(bob);
        assertTrue(fab.resolveFabrication(id));
        assertEq(chips.ownerOf(id), alice);
        assertEq(chips.designOf(id), chips.design(3, 2, 1));
        assertEq(fab.usedSlots(BOARD), 0);
        assertEq(fab.getChip(id).lockedSil, 264 ether);
        assertEq(fab.effectiveHashrate(id), 6_256_000);
        assertGt(bytes(chips.tokenURI(id)).length, 500);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.resolveFabrication(id);
        vm.expectRevert(SiliconChip.OnlyFactory.selector);
        chips.retire(id);
    }

    function testTimeoutReturnsExactMediumBatchAndNoNFT() public {
        uint256 beforePay = sil.balanceOf(alice);
        uint256 id = _medium();
        vm.warp(block.timestamp + 1 days);
        vm.prank(bob);
        fab.cancelUnfulfilled(id);
        assertEq(sil.balanceOf(alice), beforePay);
        assertEq(materials.balanceOf(alice, 1), 16);
        assertEq(materials.balanceOf(alice, 2), 4);
        assertEq(fab.usedSlots(BOARD), 0);
        assertEq(chips.balanceOf(alice), 0);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.cancelUnfulfilled(id);
    }

    function testTransferSplitsRewardAtCheckpointAndMovesRedemptionRight() public {
        uint256 id = _chip(alice, 3, true, BOARD);
        vm.warp(block.timestamp + 1 hours);
        mining.checkpoint();
        uint256 earned = mining.chipCredits(id);
        uint256 liability = mining.liability();
        assertGt(earned, 0);
        uint256 current = fab.effectiveHashrate(id);
        vm.prank(alice);
        chips.safeTransferFrom(alice, bob, id);
        assertEq(chips.ownerOf(id), bob);
        assertEq(fab.getChip(id).owner, bob);
        assertEq(fab.effectiveHashrate(id), current);
        assertEq(mining.liability(), liability);
        assertEq(mining.liquidCredits(alice), earned);
        assertEq(mining.chipCredits(id), 0);
        vm.prank(alice);
        assertEq(mining.claimLiquid(), earned);
        vm.expectRevert();
        vm.prank(alice);
        mining.claimChip(id);
        vm.expectRevert(LithoFabEngine.Unauthorized.selector);
        vm.prank(alice);
        fab.meltForReforge(id);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(bob);
        assertGt(mining.claimChip(id), 0);
        vm.prank(bob);
        fab.meltForReforge(id);
        assertEq(fab.reforgeCredit(bob), 132 ether);
        assertEq(chips.balanceOf(bob), 0);
        assertEq(chips.tradeState(id), bytes32(0));
        vm.expectRevert();
        chips.ownerOf(id);
    }

    function testFirstSaleResaleAndRoundTripInvalidation() public {
        uint256 id = _chip(alice, 0, true, BOARD);
        vm.startPrank(alice);
        chips.setApprovalForAll(address(market), true);
        uint256 listing = market.list(id, 30 ether, uint64(block.timestamp + 1 days));
        chips.transferFrom(alice, bob, id);
        vm.stopPrank();
        vm.prank(bob);
        chips.transferFrom(bob, alice, id);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(bob);
        market.buy(id, listing, 30 ether);
        vm.prank(alice);
        listing = market.list(id, 31 ether, uint64(block.timestamp + 1 days));
        uint256 balance = sil.balanceOf(alice);
        vm.prank(bob);
        market.buy(id, listing, 31 ether);
        assertEq(sil.balanceOf(alice), balance + 31 ether);
        assertEq(chips.ownerOf(id), bob);
        vm.startPrank(bob);
        chips.approve(address(market), id);
        listing = market.list(id, 29 ether, uint64(block.timestamp + 1 days));
        vm.stopPrank();
        vm.startPrank(alice);
        sil.approve(address(market), 29 ether);
        market.buy(id, listing, 29 ether);
        vm.stopPrank();
        assertEq(chips.transferNonce(id), 4);
        assertEq(fab.getChip(id).owner, alice);
    }

    function testManufacturerCanDeliverNewDeviceToBoardlessBuyer() public {
        bytes32 spec = chips.design(3, 1, 1);
        vm.prank(bob);
        uint256 order = market.placeOrder(alice, spec, 310 ether, uint64(block.timestamp + 2 days));
        assertEq(market.escrowed(), 310 ether);
        uint256 id = _chip(alice, 3, true, BOARD);
        vm.startPrank(alice);
        chips.approve(address(market), id);
        market.deliver(order, id);
        vm.stopPrank();
        assertEq(chips.ownerOf(id), bob);
        assertEq(fab.getChip(id).owner, bob);
        assertEq(market.escrowed(), 0);
        assertFalse(chips.deliveryReady(id));
        assertEq(chips.manufacturerOf(id), alice);
    }

    function testBackedDeliveryAcrossMidnightAndExactFreshnessWindow() public {
        vm.warp(vm.getBlockTimestamp() / 1 days * 1 days + 1 days - 1);
        bytes32 design = chips.design(3, 1, 1);
        uint64 expiry = uint64(block.timestamp + 3 days);
        vm.startPrank(bob);
        vm.expectRevert(ChipExchange.InvalidTerms.selector);
        market.placeOrderWithFloor(alice, design, 310 ether, expiry, 0);
        uint256 order = market.placeOrderWithFloor(alice, design, 310 ether, expiry, 132 ether);
        vm.stopPrank();
        uint256 id = _chip(alice, 3, true, BOARD);
        assertEq(market.firstEligibleId(order), id);
        assertEq(market.minimumLockedSil(order), 132 ether);
        uint64 issued = chips.issuedAt(id);
        vm.warp(uint256(issued) + 2);
        assertTrue(chips.deliveryReady(id));
        vm.warp(uint256(issued) + 1 days - 1);
        assertTrue(chips.deliveryReady(id));
        vm.startPrank(alice);
        chips.approve(address(market), id);
        market.deliver(order, id);
        vm.stopPrank();
        assertEq(chips.ownerOf(id), bob);
        assertEq(market.escrowed(), 0);
        vm.prank(bob);
        fab.meltForReforge(id);
        assertEq(fab.reforgeCredit(bob), 132 ether);
    }

    function testBackingFloorRejectsEarlierProductionInSameBlockAndInsufficientLockedSil() public {
        uint256 pendingId = _startJob(alice, 3, true, BOARD, true);
        bytes32 design = chips.design(3, 1, 1);
        uint64 expiry = uint64(block.timestamp + 4 days);
        vm.startPrank(bob);
        uint256 order = market.placeOrderWithFloor(alice, design, 310 ether, expiry, 132 ether);
        uint256 high = market.placeOrderWithFloor(alice, design, 310 ether, expiry, 132 ether + 1);
        vm.stopPrank();
        assertEq(market.firstEligibleId(order), pendingId + 1);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertTrue(fab.resolveFabrication(pendingId));
        vm.startPrank(alice);
        chips.approve(address(market), pendingId);
        vm.expectRevert(ChipExchange.WrongProduct.selector);
        market.deliver(order, pendingId);
        vm.stopPrank();
        uint256 id = _chip(alice, 3, true, BOARD);
        vm.startPrank(alice);
        chips.approve(address(market), id);
        vm.expectRevert(ChipExchange.WrongProduct.selector);
        market.deliver(high, id);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertFalse(chips.deliveryReady(id));
        vm.expectRevert(ChipExchange.WrongProduct.selector);
        market.deliver(order, id);
        assertEq(market.escrowed(), 620 ether);
        market.declineOrder(order);
        market.declineOrder(high);
        vm.stopPrank();
        assertEq(market.escrowed(), 0);
    }

    function testAnnealingBlocksTransfersAndClaimRetiresToken() public {
        uint256 id = _chip(alice, 0, true, BOARD);
        vm.prank(alice);
        fab.requestWithdrawMelt(id);
        assertEq(chips.tradeState(id), bytes32(0));
        vm.expectRevert(LithoFabEngine.BusyChip.selector);
        vm.prank(alice);
        chips.transferFrom(alice, bob, id);
        vm.warp(block.timestamp + 72 hours);
        uint256 beforeClaim = sil.balanceOf(alice);
        vm.prank(alice);
        fab.claimWithdrawMelt(id);
        assertEq(sil.balanceOf(alice), beforeClaim + 24 ether);
        vm.expectRevert();
        chips.ownerOf(id);
    }

    function testPendingProbeFreezesTransferUntilPermissionlessTimeout() public {
        uint256 id = _chip(alice, 0, true, BOARD);
        vm.startPrank(bob);
        materials.buy(5, type(uint256).max, false);
        iris.commitProbe(id, 0, bytes32(uint256(77)));
        vm.stopPrank();
        assertEq(chips.tradeState(id), bytes32(0));
        vm.expectRevert(LithoFabEngine.BusyChip.selector);
        vm.prank(alice);
        chips.transferFrom(alice, bob, id);
        vm.warp(block.timestamp + 2 days);
        iris.closeExpiredProbe(id);
        vm.prank(alice);
        chips.transferFrom(alice, bob, id);
        assertEq(chips.ownerOf(id), bob);
    }

    function testOptionalPowerAndRepairForecastCannotMoveFundsOrFollowSeller() public {
        uint256 id = _chip(alice, 3, true, BOARD);
        ChipOperationsPreview module = new ChipOperationsPreview(address(fab));
        (, bytes32 fingerprint) = module.context(id);
        uint256 balance = sil.balanceOf(alice);
        IChipOperations.Condition memory state = IChipOperations.Condition(12000, 0, false);
        IChipOperations.Forecast memory f = module.preview(id, state, IChipOperations.Mode.Extreme);
        assertEq(f.effectiveBps, 15500);
        assertEq(f.next.heat, 3);
        f = module.preview(id, f.next, IChipOperations.Mode.Extreme);
        assertEq(f.next.heat, 6);
        f = module.preview(id, f.next, IChipOperations.Mode.Extreme);
        assertEq(uint8(f.applied), uint8(IChipOperations.Mode.Standard));
        assertEq(f.next.heat, 4);
        assertEq(f.next.health, 11440);
        state.health = 4800;
        f = module.preview(id, state, IChipOperations.Mode.Repair);
        assertEq(f.expenseMilli, 21350);
        assertEq(f.next.health, 7200);
        assertEq(f.effectiveBps, 0);
        state.repaired = true;
        vm.expectRevert(ChipOperationsPreview.InvalidCondition.selector);
        module.preview(id, state, IChipOperations.Mode.Repair);
        assertEq(fab.effectiveHashrate(id), 3_200_000);
        assertEq(sil.balanceOf(alice), balance);
        vm.prank(alice);
        chips.transferFrom(alice, bob, id);
        (address holder, bytes32 afterSale) = module.context(id);
        assertEq(holder, bob);
        assertTrue(afterSale != fingerprint);
    }

    function testBlackboxCannotTradeOrSurviveSlashing() public {
        uint256 id = _chip(alice, 4, true, BOARD);
        assertEq(chips.tradeState(id), bytes32(0));
        vm.expectRevert(LithoFabEngine.BusyChip.selector);
        vm.prank(alice);
        chips.transferFrom(alice, bob, id);
        vm.startPrank(address(iris));
        fab.lockForAudit(id, uint64(block.timestamp + 1 hours));
        fab.slashAuditedChip(id);
        vm.stopPrank();
        assertEq(chips.balanceOf(alice), 0);
    }
}
