// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture} from "./ProtocolFixture.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";

contract GenesisLaunchTest is ProtocolFixture {
    function setUp() public override {
        _deployProtocol();
    }

    function testCannotMineBeforeGenesisStartTime() public {
        _board(alice, 421);
        uint256 reserve = sil.balanceOf(address(genesis));
        assertFalse(genesis.isGenesisLive());
        _assertNoEmission(reserve);
        _assertClaimsBlocked();

        uint256 launch = vm.getBlockTimestamp() + 10 days;
        genesis.setGenesisStartTime(launch);
        vm.warp(launch - 1);
        vm.prank(alice);
        assertTrue(sil.transfer(address(dividends), 6 ether));
        dividends.checkpoint();
        assertEq(dividends.pendingDividend(421), 0);
        assertEq(dividends.dividendLiability(), 0);
        assertEq(dividends.dividendReserve(), 6 ether);
        _assertNoEmission(reserve);
        _assertClaimsBlocked();
    }

    function testPreLaunchSoftStakeAllowed() public {
        assertFalse(genesis.genesisLocked());
        _board(alice, 421);
        uint256 firstWeight = boards.genesisHashrate(421);
        assertGt(firstWeight, 0);
        assertEq(boards.activeHolder(421), alice);
        assertEq(nft.ownerOf(421), alice);

        uint256 launch = vm.getBlockTimestamp() + 10 days;
        genesis.setGenesisStartTime(launch);
        vm.warp(launch - 1);
        _board(bob, 422);
        vm.prank(bob);
        boards.setMpwConfig(422, true, 1200);
        (,,, uint16 mpwFee, bool mpwOpen) = boards.mpwInfo(422);
        assertTrue(mpwOpen);
        assertEq(mpwFee, 1200);
        assertEq(boards.activeHolder(422), bob);
        assertEq(nft.ownerOf(422), bob);
        assertEq(boards.registeredCount(), 2);
        assertEq(boards.totalRegisteredWeight(), firstWeight + boards.genesisHashrate(422));
        assertEq(genesis.releasedEpochs(), 0);
        assertEq(mining.boardCredits(421, boards.registrationVersion(421)), 0);
        assertEq(mining.boardCredits(422, boards.registrationVersion(422)), 0);
    }

    function testPreLaunchMpwRegistrationFollowsTheCurrentNftOwner() public {
        _board(alice, 421);
        vm.prank(alice);
        boards.setMpwConfig(421, true, 1250);
        uint32 previousVersion = boards.registrationVersion(421);

        vm.prank(alice);
        nft.transferFrom(alice, bob, 421);
        assertEq(boards.activeHolder(421), address(0));
        vm.prank(alice);
        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        boards.setMpwConfig(421, true, 1250);

        genesis.setGenesisStartTime(vm.getBlockTimestamp() + 1 days);
        vm.prank(bob);
        boards.softStake(421);
        (address holder,,, uint16 defaultFee, bool inheritedListing) = boards.mpwInfo(421);
        assertEq(holder, bob);
        assertEq(defaultFee, 1000);
        assertFalse(inheritedListing);
        assertGt(boards.registrationVersion(421), previousVersion);
        assertEq(boards.registeredCount(), 1);

        vm.prank(bob);
        boards.setMpwConfig(421, true, 1500);
        (,,, uint16 newFee, bool newListing) = boards.mpwInfo(421);
        assertTrue(newListing);
        assertEq(newFee, 1500);
        assertEq(nft.ownerOf(421), bob);
        assertEq(genesis.releasedEpochs(), 0);
        vm.prank(bob);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        mining.claimBoard(421);
    }

    function testAutoStartAtGenesisTimestamp() public {
        _board(alice, 421);
        uint256 reserve = sil.balanceOf(address(genesis));
        uint256 launch = vm.getBlockTimestamp() + 10 days;
        genesis.setGenesisStartTime(launch);
        vm.warp(launch - 1);
        assertFalse(genesis.isGenesisLive());
        assertFalse(materials.isGenesisLive());
        assertEq(genesis.completedEpochsAt(vm.getBlockTimestamp()), 0);

        vm.warp(launch);
        assertTrue(genesis.isGenesisLive());
        assertTrue(materials.isGenesisLive());
        assertEq(genesis.completedEpochsAt(vm.getBlockTimestamp()), 0);
        _assertNoEmission(reserve);
        vm.prank(alice);
        assertEq(mining.claimBoard(421), 0);
        vm.prank(alice);
        assertEq(dividends.claimDividend(421), 0);

        vm.warp(launch + 599);
        _assertNoEmission(reserve);
        vm.warp(launch + 600);
        assertEq(genesis.completedEpochsAt(vm.getBlockTimestamp()), 1);
        (uint256 miningPayment, uint256 paretoPayment) = genesis.release();
        assertEq(miningPayment, 170 ether);
        assertEq(paretoPayment, 30 ether);
        assertEq(sil.balanceOf(address(mining)), miningPayment);
        assertEq(sil.balanceOf(address(pareto)), paretoPayment);
        assertEq(sil.balanceOf(address(genesis)), reserve - 200 ether);
        assertEq(genesis.releasedEpochs(), 1);
        (miningPayment, paretoPayment) = genesis.release();
        assertEq(miningPayment + paretoPayment, 0);
    }

    function testGenesisScheduleIsFutureAdminOnlyAndImmutable() public {
        assertEq(genesis.genesisStartTime(), 0);
        assertEq(materials.genesisStartTime(), 0);
        assertFalse(genesis.genesisLocked());
        assertFalse(materials.genesisLocked());
        assertEq(genesis.genesisScheduleRelay(), address(materials));
        uint256 current = vm.getBlockTimestamp();
        uint256 launch = current + 10 days;
        vm.prank(alice);
        vm.expectRevert();
        genesis.setGenesisStartTime(launch);
        vm.prank(alice);
        vm.expectRevert();
        materials.setGenesisStartTime(launch);
        vm.expectRevert();
        genesis.setGenesisStartTime(current);
        vm.expectRevert();
        materials.setGenesisStartTime(current - 1);
        assertFalse(genesis.genesisLocked());

        materials.setGenesisStartTime(launch);
        assertEq(genesis.genesisStartTime(), launch);
        assertEq(materials.genesisStartTime(), launch);
        assertEq(materials.startAt(), launch);
        assertTrue(genesis.genesisLocked());
        assertTrue(materials.genesisLocked());
        vm.expectRevert();
        genesis.setGenesisStartTime(launch + 1 days);
        vm.warp(launch + 1 days);
        vm.expectRevert();
        materials.setGenesisStartTime(launch + 2 days);
        assertEq(genesis.genesisStartTime(), launch);
        assertEq(materials.genesisStartTime(), launch);
    }

    function testPolStarterAcceptsBothAssetsOnlyDuringGenesisSevenDayWindow() public {
        _assertStarterUnavailable();
        uint256 launch = vm.getBlockTimestamp() + 10 days;
        genesis.setGenesisStartTime(launch);
        vm.warp(launch - 1);
        _assertStarterUnavailable();
        assertEq(address(vault).balance, 0);
        assertEq(bem.balanceOf(address(vault)), 0);

        vm.warp(launch);
        _buyBothStarterPacks();
        assertEq(materials.balanceOf(alice, 1), 8);
        assertEq(materials.balanceOf(alice, 2), 2);
        assertEq(address(vault).balance, STARTER_OKB);
        assertEq(bem.balanceOf(address(vault)), STARTER_BEM);

        vm.warp(launch + 7 days - 1);
        _buyBothStarterPacks();
        assertEq(materials.balanceOf(alice, 1), 16);
        assertEq(materials.balanceOf(alice, 2), 4);
        vm.warp(launch + 7 days);
        _assertStarterUnavailable();
        assertEq(materials.balanceOf(alice, 1), 16);
        assertEq(materials.balanceOf(alice, 2), 4);
        assertEq(address(vault).balance, 2 * STARTER_OKB);
        assertEq(bem.balanceOf(address(vault)), 2 * STARTER_BEM);
    }

    function _assertNoEmission(uint256 reserve) private {
        (uint256 miningPayment, uint256 paretoPayment) = genesis.release();
        assertEq(miningPayment + paretoPayment, 0);
        mining.checkpoint();
        assertEq(genesis.releasedEpochs(), 0);
        assertEq(sil.balanceOf(address(genesis)), reserve);
        assertEq(sil.balanceOf(address(mining)), 0);
        assertEq(sil.balanceOf(address(pareto)), 0);
    }

    function _assertClaimsBlocked() private {
        vm.startPrank(alice);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        mining.claimBoard(421);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        mining.claimChip(1);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        mining.claimLiquid();
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        dividends.claimDividend(421);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        vault.claimDividend(address(0), 421);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        vault.claimDividend(address(bem), 421);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        iris.claimVested(1);
        vm.stopPrank();
    }

    function _assertStarterUnavailable() private {
        vm.startPrank(alice);
        vm.expectRevert(SiliconMaterials1155.InvalidPurchase.selector);
        materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
        vm.expectRevert(SiliconMaterials1155.InvalidPurchase.selector);
        materials.mintGenesisStarterPack(true);
        vm.stopPrank();
    }

    function _buyBothStarterPacks() private {
        vm.startPrank(alice);
        materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
        materials.mintGenesisStarterPack(true);
        vm.stopPrank();
    }
}
