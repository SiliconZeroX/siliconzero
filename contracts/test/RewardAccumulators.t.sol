// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ProtocolFixture} from "./ProtocolFixture.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";

contract RewardAccumulatorsTest is ProtocolFixture {
    function testUnallocatedDividendsStayOutsideActiveChipMiningUntilBoardRegisters() public {
        uint256 chipId = _chip(alice, 0, false, 0);
        uint256 paid = fab.fabricationCost(16, 0);
        uint256 reserved = paid * 20 / 100;

        vm.prank(alice);
        mining.claimChip(chipId);
        vm.warp(block.timestamp + 600);
        dividends.checkpoint();
        assertEq(dividends.dividendReserve(), reserved);
        assertEq(dividends.dividendLiability(), 0);
        vm.prank(alice);
        assertEq(mining.claimChip(chipId), 170 ether);
        assertEq(sil.balanceOf(address(dividends)), reserved);

        _board(bob, 421);
        dividends.checkpoint();
        uint256 beforeWallet = sil.balanceOf(bob);
        vm.prank(bob);
        uint256 received = dividends.claimDividend(421);
        assertApproxEqAbs(received, reserved, 1);
        assertEq(sil.balanceOf(bob) - beforeWallet, received);
        assertEq(sil.balanceOf(address(dividends)) + received, reserved);
        vm.prank(alice);
        assertEq(mining.claimChip(chipId), 0);
    }

    function testDividendDebtStartsAtRegistrationAndForfeitsOnObservedTransfer() public {
        uint256 firstId = 421;
        uint256 secondId = _differentTier(firstId);
        _board(alice, firstId);
        _fundDividend(6 ether);
        dividends.checkpoint();
        assertApproxEqAbs(dividends.pendingDividend(firstId), 6 ether, 1);

        _board(bob, secondId);
        assertEq(dividends.pendingDividend(secondId), 0);
        uint256 aliceWeight = boards.genesisHashrate(firstId);
        uint256 bobWeight = boards.genesisHashrate(secondId);
        uint256 totalWeight = aliceWeight + bobWeight;
        assertEq(boards.totalRegisteredWeight(), totalWeight);
        assertNotEq(aliceWeight, bobWeight);
        _fundDividend(9 ether);
        dividends.checkpoint();
        uint256 aliceDue = 6 ether + Math.mulDiv(9 ether, aliceWeight, totalWeight);
        uint256 bobDue = Math.mulDiv(9 ether, bobWeight, totalWeight);
        assertApproxEqAbs(dividends.pendingDividend(firstId), aliceDue, 2);
        assertApproxEqAbs(dividends.pendingDividend(secondId), bobDue, 2);

        address newOwner = makeAddr("Transferred board holder");
        vm.prank(alice);
        nft.transferFrom(alice, newOwner, firstId);
        assertEq(boards.genesisHashrate(firstId), 0);
        assertEq(dividends.pendingDividend(firstId), 0);
        vm.expectRevert(TCT1DividendPool.Unauthorized.selector);
        vm.prank(alice);
        dividends.claimDividend(firstId);
        vm.expectRevert(TCT1DividendPool.Unauthorized.selector);
        vm.prank(newOwner);
        dividends.claimDividend(firstId);
        assertTrue(boards.syncBoard(firstId));
        assertEq(boards.totalRegisteredWeight(), bobWeight);
        assertFalse(boards.syncBoard(firstId));
        assertEq(boards.registeredCount(), 1);

        dividends.checkpoint();
        vm.prank(newOwner);
        boards.softStake(firstId);
        assertEq(boards.totalRegisteredWeight(), totalWeight);
        assertEq(dividends.pendingDividend(firstId), 0);
        _fundDividend(3 ether);
        dividends.checkpoint();
        uint256 newOwnerDue = Math.mulDiv(3 ether, aliceWeight, totalWeight);
        assertApproxEqAbs(dividends.pendingDividend(firstId), newOwnerDue, 2);
        vm.prank(newOwner);
        boards.unregister(firstId);
        assertEq(boards.totalRegisteredWeight(), bobWeight);
        assertEq(dividends.pendingDividend(firstId), 0);
        assertEq(nft.ownerOf(firstId), newOwner);
        dividends.checkpoint();
        vm.prank(newOwner);
        boards.softStake(firstId);
        assertEq(dividends.pendingDividend(firstId), 0);
    }

    function testFuzzDividendRoundingConservesFundingAndClaimIsIdempotent(uint256 input) public {
        uint256 firstId = 421;
        uint256 secondId = _differentTier(firstId);
        _board(alice, firstId);
        _board(bob, secondId);
        uint256 first = boards.genesisHashrate(firstId);
        uint256 second = boards.genesisHashrate(secondId);
        uint256 amount = bound(input, 1, 1_000 ether);
        _fundDividend(amount);
        dividends.checkpoint();
        vm.prank(alice);
        uint256 alicePaid = dividends.claimDividend(firstId);
        vm.prank(bob);
        uint256 bobPaid = dividends.claimDividend(secondId);
        assertApproxEqAbs(alicePaid, Math.mulDiv(amount, first, first + second), 1);
        assertApproxEqAbs(bobPaid, Math.mulDiv(amount, second, first + second), 1);
        assertEq(alicePaid + bobPaid + sil.balanceOf(address(dividends)), amount);
        assertLe(dividends.dividendLiability(), sil.balanceOf(address(dividends)));
        vm.prank(alice);
        assertEq(dividends.claimDividend(firstId), 0);
        vm.prank(bob);
        assertEq(dividends.claimDividend(secondId), 0);
    }

    function testSevenThousandRegistrationsKeepCheckpointGasBounded() public {
        _board(alice, 1);
        vm.warp(block.timestamp + 600);
        _fundDividend(3 ether);
        uint256 before = gasleft();
        mining.checkpoint();
        dividends.checkpoint();
        uint256 singleBoardGas = before - gasleft();
        uint256 expectedWeight = boards.genesisHashrate(1);

        vm.pauseGasMetering();
        for (uint256 id = 2; id <= 7_000; ++id) {
            _board(alice, id);
            expectedWeight += boards.genesisHashrate(id);
        }
        vm.resumeGasMetering();
        assertEq(boards.registeredCount(), 7_000);
        assertEq(boards.totalRegisteredWeight(), expectedWeight);
        assertEq(boards.activeHolder(129), alice);
        assertEq(boards.activeHolder(7_000), alice);

        vm.warp(block.timestamp + 600);
        _fundDividend(3 ether);
        before = gasleft();
        mining.checkpoint();
        dividends.checkpoint();
        uint256 fullRosterGas = before - gasleft();
        assertLt(fullRosterGas, singleBoardGas + 50_000, "checkpoints cannot scale with the Test1 roster");
        uint256 lastBoardDividend = Math.mulDiv(3 ether, boards.genesisHashrate(7_000), expectedWeight);
        vm.prank(alice);
        assertApproxEqAbs(dividends.claimDividend(7_000), lastBoardDividend, 2);
        vm.prank(alice);
        assertGt(mining.claimBoard(7_000), 0);

        vm.prank(alice);
        (bool donated,) = address(vault).call{value: STARTER_OKB}("");
        assertTrue(donated);
        deal(address(sil), address(dex), 1000 ether);
        deal(address(sil), address(vault), 1000 ether);
        vault.distributeExternalRevenue(address(0), STARTER_OKB, 5 ether, 3 ether, 1 ether, block.timestamp);
        uint256 lastBoardExternal = Math.mulDiv(STARTER_OKB * 20 / 100, boards.genesisHashrate(7_000), expectedWeight);
        vm.prank(alice);
        assertApproxEqAbs(vault.claimDividend(address(0), 7_000), lastBoardExternal, 1);
    }

    function _fundDividend(uint256 amount) private {
        vm.prank(alice);
        assertTrue(sil.transfer(address(dividends), amount));
    }

    function _differentTier(uint256 firstId) private view returns (uint256 candidate) {
        uint8 tier = boards.tierOf(firstId);
        candidate = firstId + 1;
        while (boards.tierOf(candidate) == tier) ++candidate;
    }
}
