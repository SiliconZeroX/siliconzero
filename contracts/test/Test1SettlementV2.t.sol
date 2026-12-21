// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test1V2Fixture} from "./Test1V2Fixture.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";

contract Test1SettlementV2Test is Test1V2Fixture {
    uint256 private constant A = 2089;
    uint256 private constant B = 2104;

    function _beforePoolBinding() internal override {
        _enrollV2(A, alice);
        _enrollV2(B, bob);
        vm.prank(alice);
        boards.setMpwConfig(A, true, 1240);
        uint256[] memory ids = new uint256[](1);
        ids[0] = A;
        vm.expectRevert(Test1BoardRulesV2.InvalidRegistry.selector);
        rules.importBoards(ids);
    }

    function _afterPoolBinding() internal override {
        assertFalse(rules.ready());
        uint256[] memory ids = new uint256[](3);
        ids[0] = A;
        ids[1] = A;
        ids[2] = 99_000;
        vm.prank(makeAddr("indexer"));
        rules.importBoards(ids);
        assertFalse(rules.ready());
        assertEq(mining.totalBoardWeight(), 161 * 10_000);
        ids[1] = B;
        rules.importBoards(ids);
        rules.importBoards(ids);
        _check(2, 370);
        assertEq(boards.registrationVersion(A), 1);
        (address holder, uint8 slots,, uint16 fee, bool open) = fab.mpwInfo(A);
        assertEq(holder, alice);
        assertEq(slots, 1);
        assertEq(fee, 1240);
        assertTrue(open);
        assertEq(genesis.releasedEpochs(), 0);
        assertEq(sil.balanceOf(address(genesis)), sil.CAP());
    }

    function _check(uint256 count, uint256 gates) internal view {
        (uint256 indexedCount, uint256 eligible, uint256 weight) = rules.totals();
        assertTrue(rules.ready());
        assertEq(indexedCount, count);
        assertEq(eligible, count);
        assertEq(weight, gates * 10_000);
        assertEq(mining.totalBoardWeight(), weight);
        assertEq(dividends.totalBoardWeight(), weight);
        assertEq(vault.totalBoardWeight(), weight);
    }

    function _fundAll() internal {
        mining.checkpoint();
        vm.prank(alice);
        sil.transfer(address(dividends), 370 ether);
        dividends.checkpoint();
        deal(address(sil), address(dex), 100 ether);
        deal(address(sil), address(vault), 100 ether);
        vm.deal(address(vault), 1850 ether);
        bem.mint(address(vault), 1850 ether);
        vault.distributeExternalRevenue(address(0), 1850 ether, 1 ether, 1 ether, 1 ether, block.timestamp);
        vault.distributeExternalRevenue(address(bem), 1850 ether, 1 ether, 1 ether, 1 ether, block.timestamp);
    }

    function testExistingBoardsMineAndClaimBothAssetsAtV2RatiosWithoutResigning() public {
        _fundAll();
        assertEq(boards.genesisHashrate(A), 150 * 10_000);
        assertEq(mining.boardWeightOf(A), 161 * 10_000);
        assertEq(boards.registrationVersion(B), 1);
        _claim(alice, A, 161);
        _claim(bob, B, 209);
        assertLe(sil.balanceOf(address(mining)), 2);
        assertEq(sil.balanceOf(address(dividends)), 0);
        assertEq(address(vault).balance, 0);
        assertEq(bem.balanceOf(address(vault)), 0);
    }

    function _claim(address user, uint256 id, uint256 gates) private {
        vm.startPrank(user);
        assertApproxEqAbs(mining.claimBoard(id), uint256(170 ether) * gates / 370, 1);
        assertEq(dividends.claimDividend(id), gates * 1 ether);
        assertEq(vault.claimDividend(address(0), id), gates * 1 ether);
        assertEq(vault.claimDividend(address(bem), id), gates * 1 ether);
        assertEq(mining.claimBoard(id) + dividends.claimDividend(id), 0);
        assertEq(vault.claimDividend(address(0), id) + vault.claimDividend(address(bem), id), 0);
        vm.stopPrank();
    }

    function testDirectRestakeAfterTransferDoesNotInheritAccruedRewards() public {
        _fundAll();
        vm.prank(alice);
        nft.transferFrom(alice, bob, A);
        assertEq(mining.boardWeightOf(A), 0);
        assertEq(dividends.pendingDividend(A), 0);
        assertEq(vault.credits(address(0), A, 1), 0);
        vm.expectRevert(ActiveHashratePool.Unauthorized.selector);
        vm.prank(alice);
        mining.claimBoard(A);
        vm.prank(bob);
        boards.softStake(A);
        _check(2, 370);
        assertEq(boards.registrationVersion(A), 2);
        assertEq(mining.boardCredits(A, 2), 0);
        assertEq(dividends.pendingDividend(A), 0);
        assertEq(vault.credits(address(bem), A, 2), 0);
        vm.startPrank(bob);
        assertApproxEqAbs(mining.claimBoard(B), 170 ether, 2);
        assertApproxEqAbs(dividends.claimDividend(B), 370 ether, 1);
        assertApproxEqAbs(vault.claimDividend(address(0), B), 370 ether, 1);
        assertApproxEqAbs(vault.claimDividend(address(bem), B), 370 ether, 1);
        vm.stopPrank();
    }

    function testLastBoardCannotInheritItsOwnForfeiture() public {
        vm.prank(bob);
        boards.unregister(B);
        _fundAll();
        vm.prank(alice);
        nft.transferFrom(alice, bob, A);
        vm.prank(bob);
        boards.softStake(A);
        vm.startPrank(bob);
        assertEq(mining.claimBoard(A), 0);
        assertEq(dividends.claimDividend(A), 0);
        assertEq(vault.claimDividend(address(0), A), 0);
        assertEq(vault.claimDividend(address(bem), A), 0);
        boards.softStake(B);
        assertEq(dividends.claimDividend(A), 0);
        assertApproxEqAbs(mining.claimBoard(B), 170 ether, 2);
        assertApproxEqAbs(dividends.claimDividend(B), 370 ether, 2);
        assertApproxEqAbs(vault.claimDividend(address(0), B), 370 ether, 2);
        assertApproxEqAbs(vault.claimDividend(address(bem), B), 370 ether, 2);
        vm.stopPrank();
    }

    function testActivationThresholdExcludesStaleAndCountsPendingBranchOnlyOnce() public {
        assertTrue(rules.hasActiveBoards(2));
        vm.prank(alice);
        nft.transferFrom(alice, bob, A);
        assertTrue(rules.ready()); // imported does not imply still active
        assertFalse(rules.hasActiveBoards(2));
        vm.prank(bob);
        boards.softStake(A);
        assertTrue(rules.hasActiveBoards(2));
        assertFalse(rules.hasActiveBoards(3));
        vm.prank(bob);
        boards.unregister(B);
        assertFalse(rules.hasActiveBoards(2));
        assertTrue(rules.hasActiveBoards(1));
    }

    function testSameBlockMixedCallbacksAndCleanupAreExact() public {
        _fundAll();
        vm.prank(alice);
        nft.transferFrom(alice, bob, A);
        assertTrue(boards.syncBoard(A));
        assertFalse(boards.syncBoard(A));
        _check(1, 209);
        vm.startPrank(bob);
        boards.softStake(A);
        boards.softStake(A);
        _check(2, 370);
        boards.unregister(B);
        _check(1, 161);
        boards.unregister(A);
        _check(0, 0);
        vm.stopPrank();
        _enrollV2(1817, alice);
        _check(1, 163);
        vm.warp(vm.getBlockTimestamp() + 600);
        vm.prank(alice);
        assertGt(mining.claimBoard(1817), 0);
        assertEq(boards.registeredCount(), 1);
    }

    function testNewStakeCannotClaimEarlierRewardsOrForgeAnIndex() public {
        _fundAll();
        _enrollV2(1817, alice);
        _check(3, 533);
        assertEq(mining.boardCredits(1817, 1), 0);
        assertEq(dividends.pendingDividend(1817), 0);
        assertEq(vault.credits(address(0), 1817, 1), 0);
        vm.expectRevert(Test1BoardRulesV2.InvalidCallback.selector);
        rules.stageChange(A, 2);
        vm.expectRevert(Test1BoardRulesV2.InvalidBatch.selector);
        rules.importBoards(new uint256[](129));
        vm.expectRevert(Test1BoardRulesV2.InvalidBatch.selector);
        rules.importBoards(new uint256[](0));
        _check(3, 533);
    }

    function testExcludedIdsDoNotCountForMilestoneOrAnyReward() public {
        _enrollV2(4692, bob);
        (uint256 count, uint256 eligible, uint256 weight) = rules.totals();
        assertEq(count, 3);
        assertEq(eligible, 2);
        assertEq(weight, 370 * 10_000);
        _fundAll();
        vm.startPrank(bob);
        assertEq(mining.claimBoard(4692) + dividends.claimDividend(4692), 0);
        assertEq(vault.claimDividend(address(0), 4692), 0);
        boards.unregister(4692);
        vm.stopPrank();
        _check(2, 370);
    }

    function testFuzzConservationAcrossRegistrationAndWithdrawal(uint256 input, uint8 changes) public {
        uint256 reward = bound(input, 1, 1000 ether);
        vm.prank(alice);
        sil.transfer(address(dividends), reward);
        dividends.checkpoint();
        uint256 paid;
        for (uint256 i; i < 6; ++i) {
            uint256 id = i % 2 == 0 ? A : B;
            address owner = i % 2 == 0 ? alice : bob;
            vm.startPrank(owner);
            if (boards.isKnown(id)) {
                paid += dividends.claimDividend(id);
                if ((changes >> i) & 1 == 1) boards.unregister(id);
            } else boards.softStake(id);
            vm.stopPrank();
            uint256 expected = rules.genesisHashrate(A) + rules.genesisHashrate(B);
            _check(boards.registeredCount(), expected / 10_000);
            assertLe(dividends.dividendLiability(), sil.balanceOf(address(dividends)));
            assertEq(paid + sil.balanceOf(address(dividends)), reward);
        }
    }
}
