// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture} from "./ProtocolFixture.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {POLBuybackVault} from "../src/POLBuybackVault.sol";

contract SiliconZeroCoreTest is ProtocolFixture {
    function testTransferDisablesOldHolderAndDoesNotTransferCustody() public {
        nft.mint(alice, 421);
        assertEq(boards.genesisHashrate(421), 0);
        vm.prank(alice);
        boards.softStake(421);
        assertEq(nft.ownerOf(421), alice);
        assertGe(boards.genesisHashrate(421), 100 * 10_000);
        assertLe(boards.genesisHashrate(421), 270 * 10_000);
        mining.checkpoint();
        uint32 oldVersion = boards.registrationVersion(421);
        assertGt(mining.boardCredits(421, oldVersion), 0);
        vm.prank(alice);
        nft.transferFrom(alice, bob, 421);
        assertEq(boards.activeHolder(421), address(0));
        assertEq(boards.genesisHashrate(421), 0);
        vm.prank(alice);
        vm.expectRevert(ActiveHashratePool.Unauthorized.selector);
        mining.claimBoard(421);
        assertTrue(boards.syncBoard(421));
        assertEq(mining.boardCredits(421, oldVersion), 0);
        vm.prank(bob);
        boards.softStake(421);
        assertEq(boards.activeHolder(421), bob);
        assertGt(boards.registrationVersion(421), oldVersion);
        assertEq(mining.boardCredits(421, oldVersion), 0);
    }

    function testMeltPathsAndBackedCredit() public {
        _board(alice, 421);
        uint256 id = _chip(alice, 3, true, 421);
        uint256 locked = fab.getChip(id).lockedSil;
        assertEq(locked, fab.fabricationCost(16, 3) * 60 / 100);
        uint256 beforeWallet = sil.balanceOf(alice);
        vm.prank(alice);
        fab.meltForReforge(id);
        assertEq(sil.balanceOf(alice), beforeWallet);
        assertEq(fab.reforgeCredit(alice), locked);
        assertEq(fab.effectiveHashrate(id), 0);
        assertEq(fab.usedSlots(421), 0);
        uint256 price = materials.quote(1, alice);
        vm.prank(alice);
        materials.buy(1, price, true);
        assertEq(fab.reforgeCredit(alice), locked - price);

        uint256 annealing = _chip(alice, 0, false, 0);
        uint256 annealingLocked = fab.getChip(annealing).lockedSil;
        vm.prank(alice);
        fab.requestWithdrawMelt(annealing);
        assertEq(fab.effectiveHashrate(annealing), 0);
        vm.warp(block.timestamp + 72 hours - 1);
        vm.prank(alice);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.claimWithdrawMelt(annealing);
        vm.warp(block.timestamp + 1);
        beforeWallet = sil.balanceOf(alice);
        vm.prank(alice);
        fab.claimWithdrawMelt(annealing);
        assertEq(sil.balanceOf(alice), beforeWallet + annealingLocked);

        uint256 instant = _chip(alice, 0, false, 0);
        uint256 instantLocked = fab.getChip(instant).lockedSil;
        beforeWallet = sil.balanceOf(alice);
        uint256 beforeSupply = sil.totalSupply();
        vm.prank(alice);
        fab.instantWithdrawMelt(instant);
        assertEq(sil.balanceOf(alice), beforeWallet + instantLocked * 85 / 100);
        assertEq(sil.totalSupply(), beforeSupply - instantLocked * 15 / 100);
    }

    function testYieldFailureAllocationsAndScrapCrafting() public {
        for (uint256 i; i < 3; ++i) {
            uint256 id = _startJob(alice, 0, false, 0, false);
            uint256 paid = fab.getChip(id).paidSil;
            fixtures.deliver(id, 9999, bytes32(0));
            uint256 supply = sil.totalSupply();
            mining.checkpoint();
            uint256 miners = sil.balanceOf(address(mining));
            uint256 boardDividends = sil.balanceOf(address(dividends));
            uint256 ai = sil.balanceOf(address(pareto));
            assertFalse(fab.resolveFabrication(id));
            assertEq(supply - sil.totalSupply(), paid * 30 / 100);
            assertEq(sil.balanceOf(address(mining)), miners);
            assertEq(sil.balanceOf(address(dividends)) - boardDividends, paid * 45 / 100);
            assertEq(sil.balanceOf(address(pareto)) - ai, paid * 25 / 100);
        }
        assertEq(materials.balanceOf(alice, 7), 3);
        vm.prank(alice);
        materials.craftEdaFromScrap();
        assertEq(materials.balanceOf(alice, 7), 0);
        assertEq(materials.balanceOf(alice, 3), 1);
    }

    function testSuccessfulFabricationFundsOnlyTct1Dividends() public {
        _board(alice, 421);
        for (uint256 i; i < 2; ++i) {
            bool mounted = i != 0;
            uint256 id = _startJob(alice, 3, mounted, mounted ? 421 : 0, true);
            uint256 paid = fab.getChip(id).paidSil;
            mining.checkpoint();
            uint256 miners = sil.balanceOf(address(mining));
            uint256 boardDividends = sil.balanceOf(address(dividends));
            uint256 ai = sil.balanceOf(address(pareto));
            uint256 supply = sil.totalSupply();
            assertTrue(fab.resolveFabrication(id));
            assertEq(sil.balanceOf(address(mining)), miners);
            assertEq(sil.balanceOf(address(dividends)) - boardDividends, paid * (mounted ? 15 : 20) / 100);
            assertEq(sil.balanceOf(address(pareto)) - ai, paid * 10 / 100);
            assertEq(supply - sil.totalSupply(), paid * (mounted ? 15 : 20) / 100);
            assertEq(fab.getChip(id).lockedSil, paid * (mounted ? 60 : 50) / 100);
        }
    }

    function testMpwUsesRentalFeeRoutesAndKeepsOriginalNft() public {
        _board(alice, 421);
        vm.prank(alice);
        boards.setMpwConfig(421, true, 1250);
        uint256 externalBefore = address(vault).balance;
        uint256 id = _chip(bob, 3, true, 421);
        LithoFabEngine.Chip memory rented = fab.getChip(id);
        assertEq(rented.rentBps, 1250);
        assertEq(address(vault).balance - externalBefore, STARTER_OKB + STARTER_OKB * 3 / 100);
        assertEq(nft.ownerOf(421), alice);
    }

    function testFabricationDistributionBps() public view {
        uint256 unit = 10_000 ether;
        (uint256 locked, uint256 burned, uint256 boardDividend, uint256 ai) = fab.splitFabrication(unit, false, false);
        assertEq(locked, 0);
        assertEq(burned, 3_000 ether);
        assertEq(boardDividend, 4_500 ether);
        assertEq(ai, 2_500 ether);
        (locked, burned, boardDividend, ai) = fab.splitFabrication(unit, true, false);
        assertEq(locked, 5_000 ether);
        assertEq(burned, 2_000 ether);
        assertEq(boardDividend, 2_000 ether);
        assertEq(ai, 1_000 ether);
        (locked, burned, boardDividend, ai) = fab.splitFabrication(unit, true, true);
        assertEq(locked, 6_000 ether);
        assertEq(burned, 1_500 ether);
        assertEq(boardDividend, 1_500 ether);
        assertEq(ai, 1_000 ether);
    }

    function testVerifiedParetoReplacementAndRoyalty() public {
        bytes32 track = pareto.MUL_TRACK();
        vm.prank(alice);
        bytes32 incumbent = pareto.verifyAndSubmit(track, abi.encode(uint32(80), uint32(12), uint32(400)));
        vm.prank(alice);
        pareto.listBlueprint(incumbent, 10 ether, true);
        uint256 startWallet = sil.balanceOf(alice);
        uint256 startSupply = sil.totalSupply();
        uint256 startDividends = sil.balanceOf(address(dividends));
        uint256 startMining = sil.balanceOf(address(mining));
        vm.prank(bob);
        pareto.buyBlueprint(incumbent, 10 ether);
        assertEq(sil.balanceOf(alice) - startWallet, 8 ether);
        assertEq(startSupply - sil.totalSupply(), 1.5 ether);
        assertEq(sil.balanceOf(address(dividends)) - startDividends, 0.5 ether);
        assertEq(sil.balanceOf(address(mining)), startMining);
        assertTrue(pareto.usableBlueprint(incumbent, bob, 80));
        vm.prank(bob);
        bytes32 replacement = pareto.verifyAndSubmit(track, abi.encode(uint32(77), uint32(11), uint32(390)));
        assertTrue(pareto.superseded(incumbent));
        assertEq(pareto.frontierOf(track)[0], replacement);
    }

    function testNativeAndBemBuybackSplitAndLpLock() public {
        _board(alice, 421);
        vm.prank(alice);
        (bool donated,) = address(vault).call{value: STARTER_OKB}("");
        assertTrue(donated);
        vm.prank(alice);
        assertTrue(bem.transfer(address(vault), STARTER_BEM));
        assertEq(vault.availableRevenue(address(0)), STARTER_OKB);
        assertEq(vault.availableRevenue(address(bem)), STARTER_BEM);
        deal(address(sil), address(dex), 1000 ether);
        deal(address(sil), address(vault), 1000 ether);
        uint256 supply = sil.totalSupply();
        vault.distributeExternalRevenue(address(0), STARTER_OKB, 5 ether, 3 ether, 1 ether, block.timestamp);
        vault.distributeExternalRevenue(address(bem), STARTER_BEM, 50 ether, 30 ether, 10 ether, block.timestamp);
        assertEq(supply - sil.totalSupply(), 55 ether);
        assertEq(dex.lp().balanceOf(vault.LP_SINK()), 11 ether);
        assertEq(dex.lp().balanceOf(address(vault)), 0);
        assertEq(vault.dividendLiability(address(0)) + vault.dividendReserve(address(0)), STARTER_OKB * 20 / 100);
        assertEq(vault.dividendLiability(address(bem)) + vault.dividendReserve(address(bem)), STARTER_BEM * 20 / 100);
        assertApproxEqAbs(vault.dividendLiability(address(0)), STARTER_OKB * 20 / 100, 1);
        assertApproxEqAbs(vault.dividendLiability(address(bem)), STARTER_BEM * 20 / 100, 1);
        uint32 version = boards.registrationVersion(421);
        assertGt(vault.credits(address(0), 421, version), 0);
        assertGt(vault.credits(address(bem), 421, version), 0);
        vm.prank(alice);
        nft.transferFrom(alice, bob, 421);
        assertEq(vault.credits(address(0), 421, version), 0);
        assertEq(vault.credits(address(bem), 421, version), 0);
        vm.expectRevert(POLBuybackVault.InvalidRevenue.selector);
        vm.prank(alice);
        vault.claimDividend(address(0), 421);
    }

    function testGenesisStarterPaymentsAreReservedAndLockedWithoutBuybackOrDividend() public {
        vm.expectRevert(POLBuybackVault.InvalidRevenue.selector);
        vault.recordGenesisStarterPack(address(0), 1);
        vm.startPrank(alice);
        materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
        materials.mintGenesisStarterPack(true);
        vm.stopPrank();

        assertEq(vault.genesisPolReserve(address(0)), STARTER_OKB);
        assertEq(vault.genesisPolReserve(address(bem)), STARTER_BEM);
        assertEq(vault.availableRevenue(address(0)), 0);
        assertEq(vault.availableRevenue(address(bem)), 0);
        vm.expectRevert(POLBuybackVault.InvalidRevenue.selector);
        vault.distributeExternalRevenue(address(0), STARTER_OKB, 5 ether, 3 ether, 1 ether, block.timestamp);
        vm.expectRevert(POLBuybackVault.InvalidRevenue.selector);
        vault.seedGenesisPOL(address(0), STARTER_OKB, 3 ether, 1 ether, block.timestamp);
        assertEq(vault.genesisPolReserve(address(0)), STARTER_OKB);

        deal(address(sil), address(vault), 33 ether);
        uint256 supply = sil.totalSupply();
        vault.seedGenesisPOL(address(0), STARTER_OKB, 3 ether, 1 ether, block.timestamp);
        vault.seedGenesisPOL(address(bem), STARTER_BEM, 30 ether, 10 ether, block.timestamp);
        assertEq(dex.lp().balanceOf(vault.LP_SINK()), 11 ether);
        assertEq(dex.lp().balanceOf(address(vault)), 0);
        assertEq(vault.genesisPolReserve(address(0)), 0);
        assertEq(vault.genesisPolReserve(address(bem)), 0);
        assertEq(vault.dividendReserve(address(0)), 0);
        assertEq(vault.dividendReserve(address(bem)), 0);
        assertEq(sil.totalSupply(), supply);
    }

    function testVRGDADiscountAndStarterDeadline() public {
        uint256 price = materials.quote(4, alice);
        fixtures.markBEMStaker(alice);
        assertEq(materials.quote(4, alice), price * 80 / 100);
        vm.prank(bob);
        materials.buy(4, type(uint256).max, false);
        assertGt(materials.quote(4, bob), price);
        uint256 demandAdjusted = materials.quote(4, bob);
        vm.warp(block.timestamp + 30);
        assertLt(materials.quote(4, bob), demandAdjusted);
        vm.warp(materials.startAt() + 7 days);
        assertLt(materials.quote(4, bob), price);
        vm.expectRevert();
        vm.prank(alice);
        materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
    }

    function testBlackboxWithUnanchoredSuccessfulYieldCanRecoverEscrowAfterTimeout() public {
        uint256 id = _startJob(alice, 4, false, 0, true);
        uint256 fee = fab.getChip(id).externalFee;
        uint256 paid = fab.getChip(id).paidSil;
        fixtures.deliver(id, 0, bytes32(0));
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.resolveFabrication(id);
        vm.warp(block.timestamp + 1 days);
        uint256 okbBefore = alice.balance;
        uint256 silBefore = sil.balanceOf(alice);
        uint256 cellsBefore = materials.balanceOf(alice, 1);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        assertEq(alice.balance - okbBefore, fee);
        assertEq(sil.balanceOf(alice) - silBefore, paid);
        assertEq(materials.balanceOf(alice, 1) - cellsBefore, 1);
        assertEq(materials.balanceOf(alice, 2), 4);
        assertEq(materials.balanceOf(alice, 3), 1);
        assertEq(uint8(fab.getChip(id).status), uint8(LithoFabEngine.Status.Cancelled));
    }

    function testBlackboxWithCertifiedFailureCannotUseMissingAnchorToRecoverEscrow() public {
        uint256 id = _startJob(alice, 4, false, 0, false);
        LithoFabEngine.Chip memory chip = fab.getChip(id);
        fixtures.deliver(id, 9_999, bytes32(0));
        vm.warp(vm.getBlockTimestamp() + 1 days);

        vm.expectRevert(LithoFabEngine.Unready.selector);
        vm.prank(alice);
        fab.cancelUnfulfilled(id);
        assertFalse(fab.resolveFabrication(id));
        assertEq(uint8(fab.getChip(id).status), uint8(LithoFabEngine.Status.Failed));
        assertEq(fab.getChip(id).trojanSeed, bytes32(0));
        assertEq(materials.balanceOf(alice, materials.PHOTO_MASK()), fab.photoMaskCost(chip.node));
    }
}
