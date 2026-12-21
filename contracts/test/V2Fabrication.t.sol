// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test1V2Fixture} from "./Test1V2Fixture.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {IEntropy} from "../src/interfaces/IProtocolAdapters.sol";

contract V2FabricationTest is Test1V2Fixture {
    uint256 private constant COMMON = 2089;

    function testGenesisGateRejectsFundedRequestsBeforeLaunch() public {
        _enrollV2(COMMON, alice);
        vm.warp(genesis.genesisStartTime() - 1);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        for (uint256 i; i < 2; ++i) {
            order.mounted = i != 0;
            order.motherboard = order.mounted ? COMMON : 0;
            vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
            vm.prank(alice);
            fab.requestFabrication(order, type(uint256).max);
        }
        assertEq(fab.pendingRigCount(), 0);
        assertEq(fab.usedSlots(COMMON), 0);
    }

    function testAllRaritiesCapConcurrentOrdersAndReleaseEachOnCompletion() public {
        uint256[5] memory ids = [COMMON, 5, 2, 43, 87];
        for (uint8 capacity = 1; capacity <= 5; ++capacity) {
            uint256 board = ids[capacity - 1];
            _enrollV2(board, alice);
            (address holder, uint8 slots, uint16 bonus, uint16 fee, bool open) = fab.mpwInfo(board);
            (,, uint16 registryBonus,,) = boards.mpwInfo(board);
            assertEq(holder, alice);
            assertEq(slots, capacity);
            assertEq(bonus, registryBonus);
            assertEq(fee, 1000);
            assertFalse(open);
            uint256 first = fab.nextChipId();
            for (uint256 i; i < capacity; ++i) {
                _startJob(alice, 0, true, board, true);
                assertEq(fab.usedSlots(board), i + 1);
            }
            _expectSlotDenied(alice, board);
            vm.warp(vm.getBlockTimestamp() + 1 days - 1);
            vm.expectRevert(LithoFabEngine.Unready.selector);
            fab.resolveFabrication(first);
            assertEq(fab.usedSlots(board), capacity);
            vm.warp(vm.getBlockTimestamp() + 1);
            for (uint256 i; i < capacity; ++i) {
                assertTrue(fab.resolveFabrication(first + i));
                assertEq(fab.usedSlots(board), capacity - i - 1);
            }
            assertEq(fab.pendingRigCount(), 0);
        }
        assertEq(fab.rigCount(), 15);
    }

    function testSingleSlotReuseSurvivesMeltAnnealSlashAndRejectsStandalone() public {
        _enrollV2(COMMON, alice);
        uint256 openChip = _chip(alice, 3, true, COMMON);
        uint256 audited = _chip(alice, 4, true, COMMON);
        uint256 annealing = _chip(alice, 5, true, COMMON);
        uint256 pending = _startJob(alice, 0, true, COMMON, true);
        LithoFabEngine.Fabrication memory standalone;
        standalone.gates = 16;
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        vm.prank(alice);
        fab.requestFabrication(standalone, type(uint256).max);
        assertEq(fab.usedSlots(COMMON), 1);
        vm.startPrank(alice);
        fab.meltForReforge(openChip);
        fab.requestWithdrawMelt(annealing);
        vm.stopPrank();
        vm.startPrank(address(iris));
        fab.lockForAudit(audited, uint64(block.timestamp + 1 hours));
        fab.slashAuditedChip(audited);
        fab.lockForAudit(annealing, uint64(block.timestamp + 1 hours));
        fab.slashAuditedChip(annealing);
        vm.stopPrank();
        assertEq(fab.usedSlots(COMMON), 1);
        _expectSlotDenied(alice, COMMON);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertTrue(fab.resolveFabrication(pending));
        assertEq(fab.usedSlots(COMMON), 0);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.resolveFabrication(pending);
    }

    function testUnsuccessfulOrderReleasesSlotAndSuccessfulRentalKeepsOriginalTerms() public {
        _enrollV2(COMMON, alice);
        _expectSlotDenied(bob, COMMON);
        vm.prank(alice);
        boards.setMpwConfig(COMMON, true, 1240);
        uint256 failed = _startJob(bob, 0, true, COMMON, false);
        fixtures.deliver(failed, 9999, bytes32(0));
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertFalse(fab.resolveFabrication(failed));
        assertEq(fab.usedSlots(COMMON), 0);
        uint256 pending = _startJob(bob, 0, true, COMMON, false);
        vm.prank(alice);
        boards.setMpwConfig(COMMON, false, 1400);
        fixtures.deliver(pending, 0, bytes32(0));
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertTrue(fab.resolveFabrication(pending));
        assertEq(fab.usedSlots(COMMON), 0);
        (,, uint256 board, uint16 rent,,,) = fab.miningTerms(pending);
        assertEq(board, COMMON);
        assertEq(rent, 1240);
        _expectSlotDenied(bob, COMMON);
    }

    function testTransferDuringProductionCannotRedirectOldRentOrDoubleBook() public {
        _enrollV2(COMMON, alice);
        vm.prank(alice);
        boards.setMpwConfig(COMMON, true, 1350);
        uint256 id = _startJob(bob, 0, true, COMMON, true);
        address successor = makeAddr("New Test1 holder");
        vm.prank(alice);
        nft.transferFrom(alice, successor, COMMON);
        (address holder, uint8 slots,,,) = fab.mpwInfo(COMMON);
        assertEq(holder, address(0));
        assertEq(slots, 0);
        vm.startPrank(successor);
        boards.softStake(COMMON);
        boards.setMpwConfig(COMMON, true, 1500);
        vm.stopPrank();
        assertEq(fab.usedSlots(COMMON), 1);
        _expectSlotDenied(bob, COMMON);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertTrue(fab.resolveFabrication(id));
        assertEq(fab.usedSlots(COMMON), 0);
        (,, uint256 board, uint16 rent,,,) = fab.miningTerms(id);
        assertEq(board, 0);
        assertEq(rent, 0);
        uint256 replacement = _chip(bob, 0, true, COMMON);
        (,, board, rent,,,) = fab.miningTerms(replacement);
        assertEq(board, COMMON);
        assertEq(rent, 1500);
    }

    function testClearingTimedOutRentalPaysOnlyOriginalBuyer() public {
        _enrollV2(COMMON, alice);
        vm.prank(alice);
        boards.setMpwConfig(COMMON, true, 1500);
        uint256 recycled = _chip(bob, 0, true, COMMON);
        vm.prank(bob);
        fab.meltForReforge(recycled);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.mounted = true;
        order.motherboard = COMMON;
        order.credit = fab.reforgeCredit(bob);
        uint256 id = this.startFixtureJob(bob, order);
        uint256 silBefore = sil.balanceOf(bob);
        uint256 nativeBefore = bob.balance;
        uint256 masks = materials.balanceOf(bob, 2);
        uint256 cells = materials.balanceOf(bob, 1);
        assertEq(fab.reforgeCredit(bob), 0);
        assertGt(order.credit, 0);
        vm.warp(vm.getBlockTimestamp() + 1 days - 1);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        assertEq(fab.usedSlots(COMMON), 0);
        assertEq(fab.pendingRigCount(), 0);
        assertEq(fab.reforgeCredit(bob), order.credit);
        assertEq(bob.balance, nativeBefore + fab.quoteExternalFee(0, false, true, false));
        assertEq(sil.balanceOf(bob), silBefore + fab.fabricationCost(16, 0) - order.credit);
        assertEq(materials.balanceOf(bob, 2), masks + 1);
        assertEq(materials.balanceOf(bob, 1), cells + 1);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(bob);
        fab.cancelUnfulfilled(id);
    }

    function testNoCancellationOnReadyJobOrRevertingProviderEvenByBuyer() public {
        _enrollV2(COMMON, alice);
        uint256 id = _startJob(alice, 0, true, COMMON, false);
        fixtures.deliver(id, 0, bytes32(0));
        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.startPrank(bob);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.cancelUnfulfilled(id);
        vm.mockCallRevert(address(fixtures), abi.encodeCall(IEntropy.result, (id)), hex"");
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.cancelUnfulfilled(id);
        vm.stopPrank();
        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        vm.clearMockedCalls();
        assertEq(fab.usedSlots(COMMON), 1);
        assertTrue(fab.resolveFabrication(id));
        assertEq(fab.usedSlots(COMMON), 0);
    }

    function testBlackboxTimeoutReturnsBemLicenseAndRentToRenter() public {
        _enrollV2(COMMON, alice);
        vm.prank(alice);
        boards.setMpwConfig(COMMON, true, 1000);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.node = 4;
        order.mounted = true;
        order.motherboard = COMMON;
        order.payBem = true;
        uint256 before = bem.balanceOf(bob);
        vm.startPrank(bob);
        bem.approve(address(fab), type(uint256).max);
        materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
        for (uint256 i = 4; i < 12; ++i) materials.buy(1, type(uint256).max, false);
        for (uint256 i = 1; i < fab.photoMaskCost(order.node); ++i) {
            materials.buy(2, type(uint256).max, false);
        }
        bytes32 lease = keccak256(abi.encode(COMMON, alice, uint16(1000), boards.registrationVersion(COMMON)));
        uint256 id = fab.requestSpecPinned(order, 1, type(uint256).max, 1, fab.policy().version(), lease);
        vm.stopPrank();
        assertEq(before - bem.balanceOf(bob), fab.quoteExternalFee(4, true, true, true));
        vm.warp(vm.getBlockTimestamp() + 2 days - 1);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        assertEq(fab.usedSlots(COMMON), 1);
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        assertEq(fab.usedSlots(COMMON), 0);
        assertEq(bem.balanceOf(bob), before);
        assertEq(materials.balanceOf(bob, 1), 12);
        assertEq(materials.balanceOf(bob, 2), 4);
    }

    function testPinnedRentalRequiresUnchangedLeaseAndRegistrationBeforePayment() public {
        _enrollV2(COMMON, alice);
        vm.prank(alice);
        boards.setMpwConfig(COMMON, true, 1250);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.mounted = true;
        order.motherboard = COMMON;
        uint64 policyVersion = fab.policy().version();
        bytes32 lease = keccak256(abi.encode(COMMON, alice, uint16(1250), boards.registrationVersion(COMMON)));
        uint256 fee = fab.quoteExternalFee(0, false, true, false);
        vm.prank(bob);
        materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
        uint256 beforeSil = sil.balanceOf(bob);
        uint256 beforeNative = bob.balance;
        uint256 beforeMasks = materials.balanceOf(bob, 2);
        vm.startPrank(bob);
        vm.expectRevert(LithoFabEngine.StaleQuote.selector);
        fab.requestSpec{value: fee}(order, 1, 100 ether, 1, policyVersion);
        vm.expectRevert(LithoFabEngine.StaleQuote.selector);
        fab.requestSpecPinned{value: fee}(order, 1, 100 ether, 1, policyVersion, bytes32(0));
        vm.stopPrank();

        vm.prank(alice);
        boards.setMpwConfig(COMMON, true, 1500);
        vm.expectRevert(LithoFabEngine.StaleQuote.selector);
        vm.prank(bob);
        fab.requestSpecPinned{value: fee}(order, 1, 100 ether, 1, policyVersion, lease);
        vm.startPrank(alice);
        boards.unregister(COMMON);
        boards.softStake(COMMON);
        boards.setMpwConfig(COMMON, true, 1250);
        vm.stopPrank();
        vm.expectRevert(LithoFabEngine.StaleQuote.selector);
        vm.prank(bob);
        fab.requestSpecPinned{value: fee}(order, 1, 100 ether, 1, policyVersion, lease);
        uint32 epoch = boards.registrationVersion(COMMON);
        bytes32 wrongHolder = keccak256(abi.encode(COMMON, bob, uint16(1250), epoch));
        vm.expectRevert(LithoFabEngine.StaleQuote.selector);
        vm.prank(bob);
        fab.requestSpecPinned{value: fee}(order, 1, 100 ether, 1, policyVersion, wrongHolder);
        assertEq(fab.nextChipId(), 1);
        assertEq(fab.usedSlots(COMMON), 0);
        assertEq(fab.pendingRigCount(), 0);
        assertEq(sil.balanceOf(bob), beforeSil);
        assertEq(bob.balance, beforeNative);
        assertEq(materials.balanceOf(bob, 2), beforeMasks);

        lease = keccak256(abi.encode(COMMON, alice, uint16(1250), epoch));
        vm.prank(bob);
        uint256 id = fab.requestSpecPinned{value: fee}(order, 1, 100 ether, 1, policyVersion, lease);
        assertEq(fab.getChip(id).rentBps, 1250);
        assertEq(fab.getChip(id).landlord, alice);
        assertEq(fab.getChip(id).motherboardVersion, epoch);
        assertEq(fab.usedSlots(COMMON), 1);
    }

    function _expectSlotDenied(address account, uint256 board) private {
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.mounted = true;
        order.motherboard = board;
        uint256 fee = fab.quoteExternalFee(0, false, boards.activeHolder(board) != account, false);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        vm.prank(account);
        fab.requestFabrication{value: fee}(order, type(uint256).max);
    }
}
