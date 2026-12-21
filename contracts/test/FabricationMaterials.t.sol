// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20Errors, IERC1155Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ProtocolFixture} from "./ProtocolFixture.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";

contract FabricationMaterialsTest is ProtocolFixture {
    event MetalShieldCharged(uint256 indexed chipId, uint64 shieldUntil);

    function testV1ProcessBoundaryIsFixedAcrossAllNodes() public {
        assertEq(fab.openRedlineNode(), 3);
        (bool voteOpened, bytes memory voteResult) = address(pareto).call(abi.encodeWithSignature("openRedlineVote()"));
        assertFalse(voteOpened);
        assertEq(voteResult.length, 0);
        vm.prank(address(pareto));
        (bool boundaryChanged, bytes memory boundaryResult) =
            address(fab).call(abi.encodeWithSignature("setOpenRedline(uint8)", 4));
        assertFalse(boundaryChanged);
        assertEq(boundaryResult.length, 0);
        assertEq(fab.openRedlineNode(), 3);

        for (uint8 node; node < 6; ++node) {
            bool blackbox = node >= 4;
            vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
            fab.quoteExternalFee(node, !blackbox, false, false);
            if (blackbox) assertGt(fab.quoteExternalFee(node, true, false, false), 0);
            else assertEq(fab.quoteExternalFee(node, false, false, false), 0);

            uint256 id = _startJob(alice, node, false, 0, true);
            assertEq(fab.getChip(id).blackbox, blackbox);
            assertEq(fixtures.requested(id), blackbox);
            if (blackbox) fixtures.deliver(id, 0, TEST_AUDIT_SEED);
            assertTrue(fab.resolveFabrication(id));
            assertEq(fab.getChip(id).trojanSeed, blackbox ? TEST_AUDIT_SEED : bytes32(0));

            uint64 auditUntil = uint64(vm.getBlockTimestamp() + 1 hours);
            if (!blackbox) vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
            vm.prank(address(iris));
            fab.lockForAudit(id, auditUntil);
            assertEq(fab.getChip(id).auditLockUntil, blackbox ? auditUntil : 0);
        }
    }

    function testPhotoMasksAreDeductedAndRestoredForEveryNode() public {
        uint256[6] memory maskCosts = [uint256(1), 1, 2, 2, 4, 6];
        _buy(alice, 1, 2);
        _buy(alice, 2, 7);

        for (uint8 node; node < maskCosts.length; ++node) {
            assertEq(fab.photoMaskCost(node), maskCosts[node]);
            LithoFabEngine.Fabrication memory order;
            order.gates = 17;
            order.node = node;
            uint256 fee = fab.quoteExternalFee(node, node > 3, false, false);
            vm.prank(alice);
            uint256 id = fab.requestFabrication{value: fee}(order, 10_000 ether);
            assertEq(materials.balanceOf(alice, 1), 0);
            assertEq(materials.balanceOf(alice, 2), 7 - maskCosts[node]);

            vm.warp(vm.getBlockTimestamp() + 1 days);
            // Standalone orders only exist in V1. Only the buyer may cancel them.
            vm.expectRevert(LithoFabEngine.Unready.selector);
            vm.prank(bob);
            fab.cancelUnfulfilled(id);
            vm.prank(alice);
            fab.cancelUnfulfilled(id);
            assertEq(materials.balanceOf(alice, 1), 2);
            assertEq(materials.balanceOf(alice, 2), 7);
        }

        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.photoMaskCost(6);
    }

    function testFabricationWithTooFewMasksLeavesInventoryAndEscrowUnchanged() public {
        _buy(alice, 1, 1);
        _buy(alice, 2, 5);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.node = 5;
        uint256 fee = fab.quoteExternalFee(5, true, false, false);
        uint256 walletBefore = sil.balanceOf(alice);
        uint256 nativeBefore = alice.balance;

        vm.expectRevert(abi.encodeWithSelector(IERC1155Errors.ERC1155InsufficientBalance.selector, alice, 5, 6, 2));
        vm.prank(alice);
        fab.requestFabrication{value: fee}(order, 10_000 ether);
        assertEq(materials.balanceOf(alice, 1), 1);
        assertEq(materials.balanceOf(alice, 2), 5);
        assertEq(sil.balanceOf(alice), walletBefore);
        assertEq(alice.balance, nativeBefore);
        assertEq(fab.pendingRigCount(), 0);
        assertEq(fab.nextChipId(), 1);
    }

    function testSevenNmShieldExtendsAndCapsFromCurrentTime() public {
        _assertShieldTimeline(4);
    }

    function testTwoNmShieldExtendsAndCapsFromCurrentTime() public {
        _assertShieldTimeline(5);
    }

    function testShieldRequiresRecordedChipOwnerAndActiveBlackbox() public {
        uint256 openChip = _chip(alice, 3, false, 0);
        uint256 blackbox = _startJob(alice, 4, false, 0, true);
        _buy(alice, 6, 1);
        _buy(bob, 6, 1);

        _expectShieldDenied(alice, openChip);
        _expectShieldDenied(alice, blackbox);
        fixtures.deliver(blackbox, 0, TEST_AUDIT_SEED);
        assertTrue(fab.resolveFabrication(blackbox));
        _expectShieldDenied(bob, blackbox);

        vm.prank(alice);
        fab.requestWithdrawMelt(blackbox);
        _expectShieldDenied(alice, blackbox);
        assertEq(materials.balanceOf(alice, 6), 1);
        assertEq(materials.balanceOf(bob, 6), 1);
        assertEq(fab.getChip(blackbox).shieldUntil, 0);
    }

    function testPaidAuditDoublesPacksAndHeldFeeWhileShieldIsActive() public {
        uint256 id = _chip(alice, 5, false, 0);
        _buy(alice, 6, 1);
        vm.prank(alice);
        fab.chargeMetalShield(id);
        uint256 shieldUntil = fab.getChip(id).shieldUntil;
        uint256 fee = iris.AUDIT_FEE();
        bytes32 commitment = iris.commitmentFor(id, bob, bytes32("shield witness"), bytes32("paid"));

        _buy(bob, 4, 1);
        vm.warp(shieldUntil - 1);
        vm.expectRevert(abi.encodeWithSelector(IERC1155Errors.ERC1155InsufficientBalance.selector, bob, 1, 2, 4));
        vm.prank(bob);
        iris.commitAudit(id, commitment, false, 0);
        assertEq(fab.getChip(id).auditLockUntil, 0);
        assertEq(materials.balanceOf(bob, 4), 1);

        _buy(bob, 4, 1);
        vm.prank(bob);
        sil.approve(address(iris), fee);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(iris), fee, 2 * fee)
        );
        vm.prank(bob);
        iris.commitAudit(id, commitment, false, 0);
        assertEq(materials.balanceOf(bob, 4), 2);

        uint256 before = sil.balanceOf(bob);
        vm.startPrank(bob);
        sil.approve(address(iris), type(uint256).max);
        iris.commitAudit(id, commitment, false, 0);
        vm.stopPrank();
        assertEq(materials.balanceOf(bob, 4), 0);
        assertEq(before - sil.balanceOf(bob), 2 * fee);
        assertEq(sil.balanceOf(address(iris)), 2 * fee);
        (,,, uint64 expiredAuditAt, uint256 feeHeld) = iris.pending(id);
        assertEq(feeHeld, 2 * fee);
        vm.warp(expiredAuditAt);
        before = sil.balanceOf(alice);
        iris.closeExpiredAudit(id);
        assertEq(sil.balanceOf(address(iris)), 0);
        assertEq(sil.balanceOf(alice) - before, fee);
    }

    function testPaidAuditAtExactShieldExpiryUsesOnePackAndBaseFee() public {
        uint256 id = _chip(alice, 4, false, 0);
        _buy(alice, 6, 1);
        _charge(id);
        vm.warp(fab.getChip(id).shieldUntil);
        _buy(bob, 4, 1);
        uint256 before = sil.balanceOf(bob);
        bytes32 commitment = iris.commitmentFor(id, bob, bytes32("shield witness"), bytes32("unshielded"));
        vm.prank(bob);
        iris.commitAudit(id, commitment, false, 0);
        assertEq(materials.balanceOf(bob, 4), 0);
        assertEq(before - sil.balanceOf(bob), iris.AUDIT_FEE());
    }

    function testFreeTicketStillBypassesShieldSurchargeAndPreservesCooldown() public {
        uint256 boardId = 1;
        while (boards.tierOf(boardId) < 2) ++boardId;
        _board(bob, boardId);
        uint256 id = _chip(alice, 4, false, 0);
        _buy(alice, 6, 1);
        vm.prank(alice);
        fab.chargeMetalShield(id);
        bytes32 commitment = iris.commitmentFor(id, bob, bytes32("shield witness"), bytes32("free"));
        uint256 walletBefore = sil.balanceOf(bob);

        vm.prank(bob);
        iris.commitAudit(id, commitment, true, boardId);
        assertEq(sil.balanceOf(bob), walletBefore);
        assertEq(materials.balanceOf(bob, 4), 0);
        (address hunter,,, uint64 expires, uint256 paid) = iris.pending(id);
        assertEq(hunter, bob);
        assertEq(paid, 0);

        vm.warp(expires);
        iris.closeExpiredAudit(id);
        vm.expectRevert(TCT1MotherboardRegistry.TicketUnavailable.selector);
        vm.prank(bob);
        iris.commitAudit(id, commitment, true, boardId);
    }

    function _assertShieldTimeline(uint8 node) internal {
        uint256 id = _chip(alice, node, false, 0);
        _buy(alice, 6, 6);
        uint256 start = vm.getBlockTimestamp();

        vm.expectEmit(true, false, false, true, address(fab));
        emit MetalShieldCharged(id, uint64(start + 48 hours));
        _charge(id);
        assertEq(fab.getChip(id).shieldUntil, start + 48 hours);
        vm.warp(start + 12 hours);
        _charge(id);
        assertEq(fab.getChip(id).shieldUntil, start + 96 hours);
        _charge(id);
        assertEq(fab.getChip(id).shieldUntil, start + 144 hours);
        _charge(id);
        assertEq(fab.getChip(id).shieldUntil, start + 156 hours);
        _charge(id);
        assertEq(fab.getChip(id).shieldUntil, start + 156 hours);
        assertEq(materials.balanceOf(alice, 6), 1);

        vm.warp(start + 156 hours);
        _charge(id);
        assertEq(fab.getChip(id).shieldUntil, start + 204 hours);
        assertEq(materials.balanceOf(alice, 6), 0);
    }

    function _buy(address account, uint256 materialId, uint256 amount) internal {
        vm.startPrank(account);
        for (uint256 i; i < amount; ++i) {
            materials.buy(materialId, type(uint256).max, false);
        }
        vm.stopPrank();
    }

    function _charge(uint256 chipId) internal {
        vm.prank(alice);
        fab.chargeMetalShield(chipId);
    }

    function _expectShieldDenied(address account, uint256 chipId) internal {
        vm.expectRevert(LithoFabEngine.Unauthorized.selector);
        vm.prank(account);
        fab.chargeMetalShield(chipId);
    }
}
