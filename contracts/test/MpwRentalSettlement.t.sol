// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture} from "./ProtocolFixture.sol";

contract MpwRentalSettlementTest is ProtocolFixture {
    uint256 private constant BOARD = 421;
    uint16 private constant FEE = 1250;

    function _open() private returns (uint32 version) {
        _board(alice, BOARD);
        vm.prank(alice);
        boards.setMpwConfig(BOARD, true, FEE);
        return boards.registrationVersion(BOARD);
    }

    function _page(uint256 n, uint256 begin, uint256 stop) private view {
        (uint256 count, uint256 cursor, uint256 end) = mining.rentPage(BOARD);
        assertEq(count, n);
        assertEq(cursor, begin);
        assertEq(end, stop);
    }

    function _advanceEpoch() private {
        vm.warp(vm.getBlockTimestamp() + genesis.EPOCH_DURATION());
        mining.checkpoint();
    }

    function testFinishedRentalsOutliveTheirSlotsAndSettleOncePerPage() public {
        uint32 version = _open();
        uint256 size = mining.RENT_PAGE_SIZE();
        uint256 count = size + 3;
        uint256[] memory ids = new uint256[](count);
        deal(address(sil), bob, 1_000_000 ether);
        for (uint256 i; i < count; ++i) {
            ids[i] = _chip(bob, 0, true, BOARD);
            assertEq(fab.usedSlots(BOARD), 0);
        }
        assertEq(fab.rigCount(), count);
        _page(count, 0, size);
        uint256 initial = mining.boardCredits(BOARD, version);
        uint256 rigWeight = fab.effectiveHashrate(ids[0]);
        uint256 share = 170 ether * rigWeight / (boards.genesisHashrate(BOARD) + count * rigWeight);
        uint256 rent = share * FEE / 10_000;
        _advanceEpoch();

        // The same page is used in the preview and in the withdrawal.
        uint256 first = mining.boardCredits(BOARD, version);
        vm.prank(alice);
        assertEq(mining.claimBoard(BOARD), first);
        _page(count, size, count);
        uint256 remaining = mining.boardCredits(BOARD, version);
        assertApproxEqAbs(remaining, 3 * rent, 3);

        // Anyone can advance a page, but the caller cannot redirect the rent.
        uint256 before = sil.balanceOf(bob);
        vm.prank(bob);
        mining.settleBoardRent(BOARD);
        assertEq(sil.balanceOf(bob), before);
        _page(count, 0, size);
        vm.prank(alice);
        assertEq(mining.claimBoard(BOARD), remaining);
        assertApproxEqAbs(first + remaining - initial, 170 ether - count * (share - rent), 2 * count);
        for (uint256 i; i < count; ++i) {
            vm.prank(bob);
            assertApproxEqAbs(mining.claimChip(ids[i]), share - rent, 2);
        }
        vm.prank(alice);
        assertEq(mining.claimBoard(BOARD), 0);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }

    // Isolate pool accounting from fabrication costs for large lists and multi-year expiry.
    function _seedRigs(uint256 count, uint32 version) private {
        vm.pauseGasMetering();
        vm.startPrank(address(fab));
        for (uint256 i = 1; i <= count; ++i) {
            mining.registerRig(i, 1_000_000, bytes32(0), BOARD, alice, version, FEE);
        }
        vm.stopPrank();
        vm.resumeGasMetering();
    }

    function testVoluntaryExitKeepsIdenticalRentAcrossBookedAndDeferredPages() public {
        uint32 version = _open();
        _seedRigs(17, version);
        _advanceEpoch();
        mining.settleBoardRent(BOARD);
        uint256 net = mining.chipCredits(1);
        assertEq(net, mining.chipCredits(17));
        vm.prank(alice);
        boards.unregister(BOARD);
        uint256 booked = mining.liquidCredits(alice);
        assertGt(booked, 0);
        assertEq(mining.chipCredits(17), net);
        _advanceEpoch();
        mining.settleChip(17);
        assertEq(mining.chipCredits(17), mining.chipCredits(1));
        assertEq(mining.liquidCredits(alice) - booked, booked / 16);
        vm.prank(alice);
        assertEq(mining.claimLiquid(), booked + booked / 16);
        mining.settleChip(17);
        assertEq(mining.liquidCredits(alice), 0);
    }

    function testLargeRentBookTransferCannotCreditOrUnlinkSuccessorRigs() public {
        uint32 version = _open();
        _board(bob, 1817);
        _seedRigs(257, version);
        _advanceEpoch();
        uint256 before = gasleft();
        vm.prank(alice);
        mining.claimBoard(BOARD);
        assertLt(before - gasleft(), 2_000_000);
        _page(257, 16, 32);
        vm.prank(address(fab));
        mining.deactivateRig(1); // Entry 257 must be movable without narrowing its index.
        _page(256, 16, 32);
        address successor = makeAddr("MPW successor");
        vm.prank(alice);
        nft.transferFrom(alice, successor, BOARD);
        before = gasleft();
        vm.prank(successor);
        boards.softStake(BOARD);
        assertLt(before - gasleft(), 700_000);
        _page(0, 0, 0);
        uint32 current = boards.registrationVersion(BOARD);
        assertEq(mining.boardCredits(BOARD, current), 0);
        vm.prank(address(fab));
        mining.registerRig(258, 1_000_000, bytes32(0), BOARD, successor, current, FEE);
        _page(1, 0, 1);
        vm.prank(address(fab));
        mining.deactivateRig(257); // The replacement now shares the new rig's old index.
        _page(1, 0, 1);
        uint256 afterTransfer = mining.chipCredits(2);
        _advanceEpoch();
        uint256 gross = mining.chipCredits(2) - afterTransfer;
        uint256 newNet = mining.chipCredits(258);
        assertApproxEqAbs(newNet, gross * (10_000 - FEE) / 10_000, 2);
        uint256 boardDue = mining.boardCredits(BOARD, current);
        mining.settleChip(2);
        assertEq(mining.boardCredits(BOARD, current), boardDue);
        vm.prank(successor);
        assertEq(mining.claimBoard(BOARD), boardDue);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }

    function testNewProductionCannotStarveEarlierRentals() public {
        uint32 version = _open();
        _seedRigs(17, version);
        _advanceEpoch();
        mining.settleBoardRent(BOARD);
        _page(17, 16, 17);
        vm.startPrank(address(fab));
        for (uint256 i = 18; i < 40; ++i) {
            mining.registerRig(i, 1_000_000, bytes32(0), BOARD, alice, version, FEE);
        }
        vm.stopPrank();
        _page(39, 16, 17);
        mining.settleBoardRent(BOARD);
        _page(39, 0, 16);
    }

    function testExpiryReclaimsRentalEntriesWithoutLosingFinalPage() public {
        uint32 version = _open();
        _seedRigs(19, version);
        uint256 end = (vm.getBlockTimestamp() / 1 days + mining.DECAY_DAYS()) * 1 days;
        vm.warp(end);
        vm.pauseGasMetering();
        for (uint256 i; i < 70 && mining.lastCheckpoint() < end; ++i) {
            mining.checkpoint();
        }
        vm.resumeGasMetering();
        assertEq(mining.lastCheckpoint(), end);
        _page(19, 0, 16);
        uint256 first = mining.boardCredits(BOARD, version);
        vm.prank(alice);
        assertEq(mining.claimBoard(BOARD), first);
        _page(3, 0, 3);
        mining.checkpoint(); // Redistribute sub-wei rent remainders from the expired page.
        uint256 tail = mining.boardCredits(BOARD, version);
        assertGt(tail, 0);
        vm.prank(alice);
        assertEq(mining.claimBoard(BOARD), tail);
        _page(0, 0, 0);
        assertEq(mining.boardCredits(BOARD, version), 0);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }
}
