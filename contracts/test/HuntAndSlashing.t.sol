// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture} from "./ProtocolFixture.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";

contract HuntAndSlashingTest is ProtocolFixture {
    function testSyntheticSlashVestingCannotBypassAnnealing() public {
        _board(alice, 421);
        uint256 id = _chip(alice, 4, true, 421);
        bytes32 salt = keccak256("test audit witness");
        bytes32 selfCommit = iris.commitmentFor(id, alice, AUDIT_WORD, salt);
        vm.expectRevert(IRISHuntArena.Unauthorized.selector);
        vm.prank(alice);
        iris.commitAudit(id, selfCommit, false, 0);

        uint256 principal = fab.getChip(id).lockedSil;
        assertGt(principal, 0);
        vm.prank(alice);
        fab.requestWithdrawMelt(id);
        bytes32 commitment = iris.commitmentFor(id, bob, AUDIT_WORD, salt);
        vm.startPrank(bob);
        materials.buy(4, type(uint256).max, false);
        iris.commitAudit(id, commitment, false, 0);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        iris.revealAudit(id, AUDIT_WORD, salt);
        vm.stopPrank();
        vm.expectRevert(ActiveHashratePool.Unauthorized.selector);
        vm.prank(alice);
        mining.claimChip(id);
        vm.roll(block.number + 1);
        mining.checkpoint();
        uint256 recovery = principal + mining.chipCredits(id);
        uint256 supply = sil.totalSupply();
        uint256 hunterBalance = sil.balanceOf(bob);
        uint256 beforeDividend = sil.balanceOf(address(dividends));
        uint256 beforeMining = sil.balanceOf(address(mining));
        vm.prank(bob);
        assertTrue(iris.revealAudit(id, AUDIT_WORD, salt));
        assertEq(fab.getChip(id).lockedSil, 0);
        assertEq(uint8(fab.getChip(id).status), uint8(LithoFabEngine.Status.Slashed));
        assertEq(sil.balanceOf(bob), hunterBalance);
        assertEq(sil.totalSupply(), supply - (recovery - recovery / 2 - recovery * 30 / 100 + iris.AUDIT_FEE()));
        assertEq(sil.balanceOf(address(dividends)) - beforeDividend, recovery * 30 / 100);
        assertEq(beforeMining - sil.balanceOf(address(mining)), recovery - principal);
        assertEq(boards.activeHolder(421), alice);
        assertEq(fab.usedSlots(421), 0);

        vm.warp(block.timestamp + 36 hours);
        vm.prank(bob);
        assertEq(iris.claimVested(id), recovery / 4);
        vm.warp(block.timestamp + 36 hours);
        vm.prank(bob);
        iris.claimVested(id);
        assertEq(sil.balanceOf(bob), hunterBalance + recovery / 2);
        assertLt(sil.balanceOf(bob) - hunterBalance, recovery);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(alice);
        fab.claimWithdrawMelt(id);
    }

    function testFuzzProbeFeeFundsTct1DividendPool(bool hitExpected) public {
        _board(alice, 421);
        uint256 id = _chip(alice, 0, false, 0);
        vm.prank(bob);
        materials.buy(5, type(uint256).max, false);
        mining.checkpoint();

        uint256 beforeDividend = sil.balanceOf(address(dividends));
        uint256 beforeMining = sil.balanceOf(address(mining));
        uint256 beforePending = dividends.pendingDividend(421);
        uint256 feeShare = iris.PROBE_FEE() * 35 / 100;
        vm.prank(bob);
        assertEq(iris.playProbe(id, hitExpected ? 2 : 3), hitExpected);

        assertEq(sil.balanceOf(address(dividends)) - beforeDividend, feeShare);
        assertEq(sil.balanceOf(address(mining)), beforeMining);
        assertApproxEqAbs(dividends.pendingDividend(421) - beforePending, feeShare, 1);
    }

    function testTwentyFivePercentProbeRedirectsAll144FutureEpochsWithFrequentClaims() public {
        uint256 id = _chip(alice, 0, false, 0);
        uint256 principal = fab.getChip(id).lockedSil;
        vm.startPrank(bob);
        materials.buy(5, type(uint256).max, false);
        assertTrue(iris.playProbe(id, 2));
        mining.claimLiquid();
        vm.stopPrank();
        vm.prank(alice);
        mining.claimChip(id);

        uint256 targetBefore = sil.balanceOf(alice);
        uint256 hunterBefore = sil.balanceOf(bob);
        for (uint256 i; i < 144; ++i) {
            vm.roll(block.number + 1);
            vm.warp(block.timestamp + 600);
            vm.prank(alice);
            mining.claimChip(id);
        }
        vm.prank(bob);
        mining.claimLiquid();
        assertEq(sil.balanceOf(bob) - hunterBefore, 144 * 170 ether / 4);
        assertEq(sil.balanceOf(alice) - targetBefore, 144 * 170 ether * 3 / 4);
        assertEq(fab.getChip(id).lockedSil, principal);
        vm.warp(block.timestamp + 600);
        vm.prank(alice);
        assertEq(mining.claimChip(id), 170 ether);
        vm.prank(bob);
        assertEq(mining.claimLiquid(), 0);
    }

    function testProbeUsesEmissionBoundariesWithLateCheckpoint() public {
        uint256 id = _chip(alice, 0, false, 0);
        vm.warp(block.timestamp + 17);
        vm.startPrank(bob);
        materials.buy(5, type(uint256).max, false);
        assertTrue(iris.playProbe(id, 2));
        mining.claimLiquid();
        vm.stopPrank();
        vm.prank(alice);
        mining.claimChip(id);

        uint256 targetBefore = sil.balanceOf(alice);
        uint256 hunterBefore = sil.balanceOf(bob);
        vm.warp(block.timestamp + 24 hours + 600);
        vm.prank(alice);
        mining.claimChip(id);
        vm.prank(bob);
        mining.claimLiquid();
        assertEq(sil.balanceOf(bob) - hunterBefore, 144 * 170 ether / 4);
        assertEq(sil.balanceOf(alice) - targetBefore, (144 * 170 ether * 3 / 4) + 170 ether);
    }
}
