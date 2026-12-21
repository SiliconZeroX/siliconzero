// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test1V2Fixture} from "./Test1V2Fixture.sol";
import {EconomicPolicy} from "../src/EconomicPolicy.sol";
import {ProcessGenerations} from "../src/ProcessGenerations.sol";
import {GameplayModuleRegistry} from "../src/GameplayModuleRegistry.sol";
import {ProductionSeason} from "../src/ProductionSeason.sol";
import {ProductionLens} from "../src/ProductionLens.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";

/// @dev Local fixture only. A pre-existing Test1 registration is never signed again.
contract ExtensionContinuityTest is Test1V2Fixture {
    uint256 constant BOARD = 2089;
    EconomicPolicy policy;
    ProcessGenerations tech;
    GameplayModuleRegistry directory;

    function _beforePoolBinding() internal override {
        _enrollV2(BOARD, alice);
        vm.prank(alice);
        boards.setMpwConfig(BOARD, true, 1234);
    }

    function _afterPoolBinding() internal override {
        policy = materials.policy();
        tech = materials.generations();
        directory = materials.modules();
        uint256[] memory ids = new uint256[](1);
        ids[0] = BOARD;
        vm.prank(bob);
        rules.importBoards(ids);
        rules.importBoards(ids);
        _unchanged();
    }

    function _unchanged() private view {
        assertTrue(rules.ready());
        assertEq(boards.registeredCount(), 1);
        assertEq(boards.registrationVersion(BOARD), 1);
        assertEq(boards.activeHolder(BOARD), alice);
        (address holder, uint8 slots,, uint16 fee, bool open) = fab.mpwInfo(BOARD);
        assertEq(holder, alice);
        assertEq(slots, 1);
        assertEq(fee, 1234);
        assertTrue(open);
        assertEq(mining.totalBoardWeight(), 161 * 10_000);
        assertEq(dividends.totalBoardWeight(), mining.totalBoardWeight());
        assertEq(vault.totalBoardWeight(), mining.totalBoardWeight());
        assertEq(sil.CAP(), 21_000_000 ether);
    }

    function _propose() private {
        (uint16[6] memory m, uint16[6] memory f,) = policy.snapshot(1);
        m[0] = 9_500;
        f[0] = 10_500;
        f[3] = 10_500;
        policy.propose(m, f);
    }

    function _order() private pure returns (LithoFabEngine.Fabrication memory order) {
        order.gates = 16;
        order.calibrated = true;
        order.motherboard = BOARD;
        order.mounted = true;
    }

    function _buy() private {
        vm.startPrank(alice);
        materials.buy(1, type(uint256).max, false);
        materials.buy(2, type(uint256).max, false);
        materials.buy(3, type(uint256).max, false);
        vm.stopPrank();
    }

    function _advance(uint256 next) private {
        vm.warp(next);
        for (uint256 i; i < 100 && mining.lastCheckpoint() != next; ++i) mining.checkpoint();
        assertEq(mining.lastCheckpoint(), next);
    }

    function testPendingOrderOldCostAndYieldSurvivePriceChange() public {
        uint256 id = _startJob(alice, 3, true, BOARD, false);
        LithoFabEngine.Chip memory before = fab.getChip(id);
        _propose();
        uint256 proposedAt = vm.getBlockTimestamp();
        // The randomness arrives inside the Quicknet window. Only settlement is delayed.
        vm.warp(proposedAt + 2 minutes);
        fixtures.deliver(id, 0, bytes32(0));
        vm.warp(proposedAt + 7 days);
        uint256 prior = materials.quote(1, alice);
        vm.prank(bob);
        policy.execute();
        assertEq(materials.quote(1, alice), prior * 95 / 100);
        assertEq(fab.fabricationCost(16, 3), before.paidSil * 105 / 100);
        assertTrue(fab.resolveFabrication(id));
        LithoFabEngine.Chip memory afterJob = fab.getChip(id);
        assertEq(afterJob.yieldBps, before.yieldBps);
        assertEq(afterJob.lockedSil, before.paidSil * 60 / 100);
        assertEq(fab.usedSlots(BOARD), 0);
        (uint64 v, uint32 g, uint32 rate) = fab.orderTerms(id);
        assertEq(v, 1);
        assertEq(g, 1);
        assertEq(rate, 10_000);
        _unchanged();
    }

    function testRefundUsesOriginalDebitAndMasksAfterNewQuotes() public {
        uint256 id = _startJob(alice, 3, true, BOARD, false);
        uint256 before = sil.balanceOf(alice);
        uint256 masks = materials.balanceOf(alice, 2);
        uint256 paid = fab.getChip(id).paidSil;
        _propose();
        vm.warp(vm.getBlockTimestamp() + 7 days);
        policy.execute();
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        assertEq(sil.balanceOf(alice), before + paid);
        assertEq(materials.balanceOf(alice, 2), masks + 2);
        assertEq(fab.usedSlots(BOARD), 0);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
    }

    function testStaleAndSlippedQuotesCannotSpendTokensOrSlots() public {
        _buy();
        (uint256 cost, uint64 v,) = fab.quoteGeneration(16, 0, 1);
        _propose();
        vm.warp(vm.getBlockTimestamp() + 7 days);
        policy.execute();
        uint256 before = sil.balanceOf(alice);
        LithoFabEngine.Fabrication memory order = _order();
        vm.startPrank(alice);
        vm.expectRevert(LithoFabEngine.StaleQuote.selector);
        fab.requestGeneration(order, type(uint256).max, 1, v);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.requestFabrication(order, cost);
        vm.expectRevert(ProcessGenerations.InvalidGeneration.selector);
        fab.requestGeneration(order, type(uint256).max, 99, 2);
        vm.expectRevert(SiliconMaterials1155.InvalidPurchase.selector);
        materials.buy(1, 0, false);
        vm.stopPrank();
        assertEq(fab.nextChipId(), 1);
        assertEq(fab.usedSlots(BOARD), 0);
        assertEq(materials.balanceOf(alice, 2), 1);
        assertEq(sil.balanceOf(alice), before);
    }

    function testNeverScheduleEarlyOrOverwritePublishedTechnology() public {
        uint256 start = genesis.genesisStartTime();
        vm.warp(start - 1);
        vm.expectRevert(ProcessGenerations.TooEarly.selector);
        tech.propose(11_500, bytes32("A"));
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        fab.requestGeneration(_order(), type(uint256).max, 1, 1);
        vm.warp(start);
        vm.expectRevert(ProcessGenerations.Unauthorized.selector);
        vm.prank(alice);
        tech.propose(11_500, bytes32("A"));
        vm.expectRevert(ProcessGenerations.InvalidGeneration.selector);
        tech.propose(11_501, bytes32("A"));
        tech.propose(11_500, bytes32("A"));
        vm.expectRevert(ProcessGenerations.InvalidGeneration.selector);
        tech.propose(10_001, bytes32("B"));
        vm.warp(start + 180 days - 1);
        vm.expectRevert(ProcessGenerations.TooEarly.selector);
        tech.execute();
        tech.cancel();
        tech.propose(11_500, bytes32("A"));
        vm.warp(start + 180 days);
        vm.expectRevert(ProcessGenerations.TooEarly.selector);
        tech.execute();
        vm.warp(start + 187 days);
        vm.prank(bob);
        tech.execute();
        assertEq(tech.throughputBps(1), 10_000);
        vm.expectRevert(ProcessGenerations.InvalidGeneration.selector);
        tech.propose(11_600, bytes32("A"));
        vm.expectRevert(ProcessGenerations.InvalidGeneration.selector);
        tech.propose(11_000, bytes32("B"));
        vm.expectRevert(ProcessGenerations.InvalidGeneration.selector);
        tech.execute();
    }

    function testFirstDayChipSurvivesTenGenerationsAndFiveYears() public {
        uint256 id = _chip(alice, 0, true, BOARD);
        uint256 locked = fab.getChip(id).lockedSil;
        uint256 start = vm.getBlockTimestamp();
        assertEq(fab.effectiveHashrate(id), 100 * 10_000);
        _propose();
        uint256 vestedAtExpiry;
        uint32 scale = 10_000;
        for (uint32 i = 1; i <= 10; ++i) {
            scale = uint32(uint256(scale) * 115 / 100);
            tech.propose(scale, bytes32(uint256(i)));
            _advance(start + 180 days * i);
            if (i == 1) policy.execute();
            uint256 prior = fab.effectiveHashrate(id);
            uint256 credit = mining.chipCredits(id);
            if (i == 3) {
                assertEq(prior, 0);
                vestedAtExpiry = credit;
            }
            tech.execute();
            assertEq(fab.effectiveHashrate(id), prior);
            assertEq(mining.chipCredits(id), credit);
            assertEq(tech.throughputBps(1), 10_000);
            assertEq(fab.getChip(id).lockedSil, locked);
        }
        _advance(start + 365 days * 5);
        assertEq(fab.effectiveHashrate(id), 0); // The original 540-day ageing curve still applies.
        uint256 earned = mining.chipCredits(id);
        assertGt(earned, 0);
        assertEq(earned, vestedAtExpiry);
        assertEq(scale, 40_448);
        vm.prank(alice);
        assertEq(mining.claimChip(id), earned);
        vm.prank(alice);
        fab.requestWithdrawMelt(id);
        uint256 before = sil.balanceOf(alice);
        vm.warp(vm.getBlockTimestamp() + 72 hours);
        vm.prank(alice);
        fab.claimWithdrawMelt(id);
        assertEq(sil.balanceOf(alice), before + locked);
        _unchanged();
        _buy();
        _buy();
        (uint256 cost, uint64 version, uint32 priceScale) = fab.quoteGeneration(16, 0, 11);
        assertEq(priceScale, scale);
        assertEq(cost, fab.fabricationCost(16, 0) * scale / 10_000);
        vm.prank(alice);
        uint256 fresh = fab.requestGeneration(_order(), cost, 11, version);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        fab.resolveFabrication(fresh);
        assertEq(fab.effectiveHashrate(fresh), 100 * uint256(scale));
        vm.prank(alice);
        uint256 legacy = fab.requestFabrication(_order(), type(uint256).max);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        fab.resolveFabrication(legacy);
        assertEq(fab.effectiveHashrate(legacy), 100 * 10_000);
        assertEq(fab.usedSlots(BOARD), 0);
    }

    function testVersionedSeasonIsOptInAndCannotChangeUnderlyingRecords() public {
        uint256 id = _chip(alice, 0, true, BOARD);
        uint256 start = vm.getBlockTimestamp() + 8 days;
        ProductionSeason season = new ProductionSeason(fab, 1, start);
        ProductionSeason other = new ProductionSeason(fab, 2, start);
        ProductionLens lens = new ProductionLens(address(fab), 1);
        bytes32 key = season.MODULE_ID();
        directory.propose(key, 1, address(season));
        directory.propose(lens.MODULE_ID(), 1, address(lens));
        _advance(start);
        directory.execute(key);
        directory.execute(lens.MODULE_ID());
        vm.expectRevert(ProductionSeason.NotEligible.selector);
        vm.prank(alice);
        season.record(id);
        directory.propose(key, 2, address(other));
        _advance(start + 7 days);
        directory.execute(key);
        assertEq(directory.lookup(key, 1), address(season));
        assertEq(directory.latest(key), address(other));
        _buy();
        vm.prank(alice);
        uint256 fresh = fab.requestFabrication(_order(), type(uint256).max);
        (, uint256 used,, bool rentable) = lens.utilization(BOARD);
        assertEq(used, 1);
        assertFalse(rentable);
        vm.expectRevert(ProductionSeason.NotEligible.selector);
        vm.prank(alice);
        season.record(fresh);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        fab.resolveFabrication(fresh);
        (,, uint256 available,) = lens.utilization(BOARD);
        assertEq(available, 1);
        vm.expectRevert(ProductionSeason.NotEligible.selector);
        vm.prank(bob);
        season.record(fresh);
        bytes32 before = keccak256(abi.encode(fab.getChip(fresh)));
        vm.prank(alice);
        season.record(fresh);
        vm.expectRevert(ProductionSeason.NotEligible.selector);
        vm.prank(alice);
        season.record(fresh);
        vm.expectRevert(SiliconMaterials1155.Unauthorized.selector);
        vm.prank(address(season));
        materials.consume(alice, 1, 1);
        vm.expectRevert(LithoFabEngine.Unauthorized.selector);
        vm.prank(address(season));
        fab.meltForReforge(fresh);
        assertEq(keccak256(abi.encode(fab.getChip(fresh))), before);
        assertEq(season.deliveries(alice), 1);
        assertEq(other.deliveries(alice), 0);
        // Contests have independent records, even if two versions overlap.
        vm.prank(alice);
        other.record(fresh);
        assertEq(other.deliveries(alice), 1);
        assertEq(season.deliveries(alice), 1);
        _advance(season.closes());
        vm.expectRevert(ProductionSeason.OutsideSeason.selector);
        vm.prank(alice);
        other.record(fresh);
        vm.prank(alice);
        fab.meltForReforge(fresh);
        assertEq(season.entrant(fresh), alice);
        _unchanged();
    }
}
