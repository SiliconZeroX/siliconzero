// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture} from "./ProtocolFixture.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";

contract RigRewardAccumulatorTest is ProtocolFixture {
    function testMoreThanOneHundredPendingAndActiveRigsWithBoundedCheckpointGas() public {
        uint256 count = 110;
        uint256[] memory ids = new uint256[](count);
        deal(address(sil), alice, 1_000_000 ether);
        vm.pauseGasMetering();
        for (uint256 i; i < count; ++i) {
            ids[i] = _startJob(alice, 0, false, 0, true);
        }
        assertEq(fab.pendingRigCount(), count);
        assertEq(fab.rigCount(), 0);
        assertTrue(fab.resolveFabrication(ids[0]));
        vm.resumeGasMetering();

        vm.warp(vm.getBlockTimestamp() + 600);
        uint256 gasBefore = gasleft();
        mining.checkpoint();
        uint256 oneRigGas = gasBefore - gasleft();
        vm.pauseGasMetering();
        for (uint256 i = 1; i < count; ++i) {
            assertTrue(fab.resolveFabrication(ids[i]));
        }
        assertEq(fab.pendingRigCount(), 0);
        assertEq(fab.rigCount(), count);
        uint256 firstCredit = mining.chipCredits(ids[0]);
        assertEq(mining.chipCredits(ids[count - 1]), 0);
        vm.resumeGasMetering();

        vm.warp(vm.getBlockTimestamp() + 600);
        gasBefore = gasleft();
        mining.checkpoint();
        uint256 manyRigsGas = gasBefore - gasleft();
        emit log_named_uint("Checkpoint gas with one rig", oneRigGas);
        emit log_named_uint("Checkpoint gas with 110 rigs", manyRigsGas);
        assertLt(manyRigsGas, 500_000);
        assertLe(manyRigsGas, oneRigGas + 80_000);
        assertApproxEqAbs(mining.chipCredits(ids[0]) - firstCredit, 170 ether / count, 1);
        assertApproxEqAbs(mining.chipCredits(ids[count - 1]), 170 ether / count, 1);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));

        uint256 nextMidnight = (vm.getBlockTimestamp() / 1 days + 1) * 1 days;
        vm.warp(nextMidnight + 600);
        gasBefore = gasleft();
        mining.checkpoint();
        uint256 decayGas = gasBefore - gasleft();
        emit log_named_uint("Decay checkpoint gas with 110 rigs", decayGas);
        assertLt(decayGas, 500_000);
        assertEq(fab.effectiveHashrate(ids[0]), 970_000);
        assertEq(fab.effectiveHashrate(ids[count - 1]), 970_000);
        vm.prank(alice);
        assertGt(mining.claimChip(ids[count - 1]), 0);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }

    function testUtcDecayAndPermissionlessBoundedCatchupDoNotSettleOnStaleIndex() public {
        uint256 id = _chip(alice, 0, false, 0);
        uint256 firstMidnight = (vm.getBlockTimestamp() / 1 days + 1) * 1 days;
        vm.warp(firstMidnight - 1);
        assertEq(fab.effectiveHashrate(id), 1_000_000);
        vm.warp(firstMidnight);
        assertEq(fab.effectiveHashrate(id), 970_000);

        uint256 target = firstMidnight + 20 days;
        vm.warp(target);
        uint256 previous = mining.lastCheckpoint();
        vm.prank(alice);
        vm.expectRevert(ActiveHashratePool.CheckpointBehind.selector);
        mining.claimChip(id);
        assertEq(mining.lastCheckpoint(), previous);
        vm.prank(bob);
        mining.checkpoint();
        assertEq(mining.lastCheckpoint(), firstMidnight + 7 days);
        assertLt(mining.lastSettledEpoch(), genesis.releasedEpochs());
        mining.checkpoint();
        mining.checkpoint();
        assertEq(mining.lastCheckpoint(), target);
        assertEq(mining.lastSettledEpoch(), genesis.releasedEpochs());
        vm.prank(alice);
        assertGt(mining.claimChip(id), 0);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }

    function testProbeWindowEndsAt144EpochsEvenWithLateSettlement() public {
        uint256 id = _chip(alice, 0, false, 0);
        uint256 start = vm.getBlockTimestamp() + 17;
        vm.warp(start);
        vm.prank(address(iris));
        fab.startProbe(id, bob);
        vm.prank(alice);
        mining.claimChip(id);

        vm.warp(start + 24 hours + 600);
        uint256 priorBalance = sil.balanceOf(bob);
        mining.settleChip(id);
        vm.prank(bob);
        mining.claimLiquid();
        uint256 expectedCut = uint256(144) * 170 ether / 4;
        assertApproxEqAbs(sil.balanceOf(bob) - priorBalance, expectedCut, 2);
        vm.prank(alice);
        assertApproxEqAbs(mining.claimChip(id), uint256(145) * 170 ether - expectedCut, 2);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }

    function testSupersessionKeepsAccruedRewardsAndChangesOnlyLaterWeight() public {
        bytes32 track = pareto.MUL_TRACK();
        vm.prank(alice);
        bytes32 blueprint = pareto.verifyAndSubmit(track, abi.encode(uint32(16), uint32(16), uint32(16)));
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.calibrated = true;
        order.blueprint = blueprint;
        uint256 first = this.startFixtureJob(alice, order);
        assertTrue(fab.resolveFabrication(first));
        uint256 baseline = _chip(bob, 0, false, 0);
        assertEq(fab.effectiveHashrate(first), fab.effectiveHashrate(baseline));
        uint256 initialFirst = mining.chipCredits(first);
        uint256 initialBaseline = mining.chipCredits(baseline);

        vm.warp(vm.getBlockTimestamp() + 600);
        vm.prank(alice);
        pareto.verifyAndSubmit(track, abi.encode(uint32(16), uint32(8), uint32(8)));
        assertTrue(pareto.superseded(blueprint));
        assertEq(fab.effectiveHashrate(first), fab.effectiveHashrate(baseline) / 5);
        uint256 beforeFirst = mining.chipCredits(first);
        uint256 beforeBaseline = mining.chipCredits(baseline);
        assertApproxEqAbs(beforeFirst - initialFirst, beforeBaseline - initialBaseline, 1);
        vm.warp(vm.getBlockTimestamp() + 600);
        mining.checkpoint();
        assertApproxEqAbs(mining.chipCredits(first) - beforeFirst, uint256(170 ether) / 6, 1);
        assertApproxEqAbs(mining.chipCredits(baseline) - beforeBaseline, uint256(850 ether) / 6, 1);
    }

    function testRentalCreditsReachOnlyCurrentActiveBoardVersion() public {
        _board(alice, 421);
        vm.prank(alice);
        boards.setMpwConfig(421, true, 1_250);
        uint256 chipId = _chip(bob, 0, true, 421);
        uint32 version = boards.registrationVersion(421);
        uint256 oldBoardCredit = mining.boardCredits(421, version);
        uint256 boardWeight = boards.genesisHashrate(421);
        uint256 rigWeight = fab.effectiveHashrate(chipId);
        vm.warp(vm.getBlockTimestamp() + 600);
        mining.checkpoint();
        uint256 rigGross = 170 ether * rigWeight / (boardWeight + rigWeight);
        uint256 expectedRent = rigGross * 1_250 / 10_000;
        uint256 ownerCredit = mining.chipCredits(chipId);
        assertApproxEqAbs(ownerCredit, rigGross - expectedRent, 2);
        assertApproxEqAbs(mining.boardCredits(421, version) - oldBoardCredit, 170 ether - rigGross + expectedRent, 2);

        address successor = makeAddr("Current Test1 owner");
        vm.prank(alice);
        nft.transferFrom(alice, successor, 421);
        assertTrue(boards.syncBoard(421));
        assertEq(mining.boardCredits(421, version), 0);
        uint256 afterTransfer = mining.chipCredits(chipId);
        vm.warp(vm.getBlockTimestamp() + 600);
        mining.checkpoint();
        assertApproxEqAbs(mining.chipCredits(chipId) - afterTransfer, 170 ether, 2);
        assertEq(mining.boardCredits(421, boards.registrationVersion(421)), 0);
    }

    function testSupersessionAfterRigEraRetainsExpiredUnclaimedBonus() public {
        bytes32 track = pareto.MUL_TRACK();
        vm.prank(alice);
        bytes32 blueprint = pareto.verifyAndSubmit(track, abi.encode(uint32(16), uint32(16), uint32(16)));
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.calibrated = true;
        order.blueprint = blueprint;
        uint256 chipId = this.startFixtureJob(alice, order);
        assertTrue(fab.resolveFabrication(chipId));

        uint256 eraDays = mining.DECAY_DAYS();
        uint256 birthEra = vm.getBlockTimestamp() / 1 days / eraDays;
        uint256 target = (birthEra + 2) * eraDays * 1 days;
        vm.warp(target);
        vm.pauseGasMetering();
        for (uint256 i; i < 70 && mining.lastCheckpoint() != target; ++i) {
            mining.checkpoint();
        }
        vm.resumeGasMetering();
        assertEq(mining.lastCheckpoint(), target);
        assertEq(fab.effectiveHashrate(chipId), 0);
        uint256 historicalCredit = mining.chipCredits(chipId);
        assertGt(historicalCredit, 0);

        vm.prank(alice);
        pareto.verifyAndSubmit(track, abi.encode(uint32(16), uint32(8), uint32(8)));
        assertTrue(pareto.superseded(blueprint));
        assertEq(mining.chipCredits(chipId), historicalCredit);
        vm.prank(alice);
        assertEq(mining.claimChip(chipId), historicalCredit);
    }

    function testExpiredRigNeverAccruesNewRewardsAndCanStillExit() public {
        uint256 id = _chip(alice, 0, false, 0);
        uint256 expires = (vm.getBlockTimestamp() / 1 days + mining.DECAY_DAYS()) * 1 days;
        vm.warp(expires);
        vm.pauseGasMetering();
        for (uint256 i; i < 70 && mining.lastCheckpoint() != expires; ++i) {
            mining.checkpoint();
        }
        vm.resumeGasMetering();
        assertEq(mining.lastCheckpoint(), expires);
        assertEq(fab.effectiveHashrate(id), 0);
        uint256 credit = mining.chipCredits(id);
        assertGt(credit, 0);
        vm.warp(expires + 1 days);
        mining.checkpoint();
        assertEq(mining.chipCredits(id), credit);
        vm.prank(alice);
        fab.instantWithdrawMelt(id);
        assertEq(uint8(fab.getChip(id).status), uint8(LithoFabEngine.Status.Melted));
        vm.prank(alice);
        assertEq(mining.claimChip(id), credit);
        assertLe(mining.liability(), sil.balanceOf(address(mining)));
    }
}
