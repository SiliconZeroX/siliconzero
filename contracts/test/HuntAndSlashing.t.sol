// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture} from "./ProtocolFixture.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";

contract HuntAndSlashingTest is ProtocolFixture {
    bytes32 private constant PROBE_SALT = keccak256("synthetic probe test salt");
    address private constant AUDIT_VECTOR_ARENA = address(0x1a15);
    // Public 26-bit test vector for chain 31337, arena 0x1a15, first chip, TEST_AUDIT_SEED and Bob.
    bytes32 private constant AUDIT_VECTOR_WITNESS = bytes32(uint256(0x019cd952));

    function setUp() public override {
        vm.chainId(31_337);
        super.setUp();
    }

    function _createArena(LithoFabEngine engine) internal override returns (IRISHuntArena) {
        // Copy the real runtime with its immutable topology to an address that keeps the test vector stable.
        IRISHuntArena instance = new IRISHuntArena(engine);
        vm.etch(AUDIT_VECTOR_ARENA, address(instance).code);
        return IRISHuntArena(AUDIT_VECTOR_ARENA);
    }

    function testSyntheticSlashVestingCannotBypassAnnealing() public {
        _board(alice, 421);
        uint256 id = _chip(alice, 4, true, 421);
        bytes32 salt = keccak256("test audit salt");
        bytes32 witness = AUDIT_VECTOR_WITNESS;
        bytes32 selfCommit = iris.commitmentFor(id, alice, witness, salt);
        vm.expectRevert(IRISHuntArena.Unauthorized.selector);
        vm.prank(alice);
        iris.commitAudit(id, selfCommit, false, 0);

        uint256 principal = fab.getChip(id).lockedSil;
        assertGt(principal, 0);
        vm.prank(alice);
        fab.requestWithdrawMelt(id);
        bytes32 commitment = iris.commitmentFor(id, bob, witness, salt);
        vm.startPrank(bob);
        materials.buy(4, type(uint256).max, false);
        iris.commitAudit(id, commitment, false, 0);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        iris.revealAudit(id, witness, salt);
        vm.stopPrank();
        vm.expectRevert(ActiveHashratePool.Unauthorized.selector);
        vm.prank(alice);
        mining.claimChip(id);
        vm.roll(block.number + 1);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        vm.prank(bob);
        iris.revealAudit(id, witness, bytes32("wrong salt"));
        mining.checkpoint();
        uint256 recovery = principal + mining.chipCredits(id);
        uint256 supply = sil.totalSupply();
        uint256 hunterBalance = sil.balanceOf(bob);
        uint256 beforeDividend = sil.balanceOf(address(dividends));
        uint256 beforeMining = sil.balanceOf(address(mining));
        vm.prank(bob);
        assertTrue(iris.revealAudit(id, witness, salt));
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

    function testTwoNmPublicWitnessIsBoundToHunterAndCannotBeCopied() public {
        assertEq(iris.auditDifficulty(3), 0);
        assertEq(iris.auditDifficulty(4), 1 << 232);
        assertEq(iris.auditDifficulty(5), 1 << 230);
        uint256 id = _chip(alice, 5, false, 0);
        address copycat = makeAddr("Witness copycat");
        bytes32 witness = AUDIT_VECTOR_WITNESS;
        bytes32 salt = keccak256("caller-specific audit salt");
        bytes32 copiedCommitment = iris.commitmentFor(id, bob, witness, salt);
        uint256 beforePrincipal = fab.getChip(id).lockedSil;
        deal(address(sil), copycat, 1_000 ether);
        vm.startPrank(copycat);
        sil.approve(address(materials), type(uint256).max);
        sil.approve(address(iris), type(uint256).max);
        materials.buy(4, type(uint256).max, false);
        iris.commitAudit(id, copiedCommitment, false, 0);
        vm.roll(vm.getBlockNumber() + 1);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        iris.revealAudit(id, witness, salt);
        vm.stopPrank();

        vm.warp(vm.getBlockTimestamp() + iris.REVEAL_WINDOW());
        iris.closeExpiredAudit(id);
        bytes32 copycatCommitment = iris.commitmentFor(id, copycat, witness, salt);
        vm.startPrank(copycat);
        materials.buy(4, type(uint256).max, false);
        iris.commitAudit(id, copycatCommitment, false, 0);
        vm.roll(vm.getBlockNumber() + 1);
        assertFalse(iris.revealAudit(id, witness, salt));
        vm.stopPrank();
        assertEq(fab.getChip(id).lockedSil, beforePrincipal);

        vm.startPrank(bob);
        materials.buy(4, type(uint256).max, false);
        iris.commitAudit(id, copiedCommitment, false, 0);
        vm.roll(vm.getBlockNumber() + 1);
        assertTrue(iris.revealAudit(id, witness, salt));
        vm.stopPrank();
        assertEq(uint8(fab.getChip(id).status), uint8(LithoFabEngine.Status.Slashed));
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
        uint256 beforeTarget = sil.balanceOf(alice);
        uint256 beforeReserve = iris.probeToolReserve();
        assertEq(_resolveProbe(id, hitExpected ? 2 : 3), hitExpected);

        assertEq(sil.balanceOf(address(dividends)) - beforeDividend, feeShare);
        assertEq(sil.balanceOf(address(mining)), beforeMining);
        assertApproxEqAbs(dividends.pendingDividend(421) - beforePending, feeShare, 1);
        uint256 remainder = iris.PROBE_FEE() - 2 * feeShare;
        assertEq(sil.balanceOf(alice) - beforeTarget, hitExpected ? 0 : remainder);
        assertEq(iris.probeToolReserve() - beforeReserve, hitExpected ? remainder : 0);
    }

    function testTwentyFivePercentProbeRedirectsAll144FutureEpochsWithFrequentClaims() public {
        uint256 id = _chip(alice, 0, false, 0);
        uint256 principal = fab.getChip(id).lockedSil;
        vm.prank(bob);
        materials.buy(5, type(uint256).max, false);
        assertTrue(_resolveProbe(id, 2));
        vm.prank(bob);
        mining.claimLiquid();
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
        // The accumulator keeps sub-wei balances until they can be paid together.
        assertApproxEqAbs(sil.balanceOf(bob) - hunterBefore, 144 * 170 ether / 4, 1);
        assertApproxEqAbs(sil.balanceOf(alice) - targetBefore, 144 * 170 ether * 3 / 4, 1);
        assertEq(fab.getChip(id).lockedSil, principal);
        vm.warp(block.timestamp + 600);
        vm.prank(alice);
        assertApproxEqAbs(mining.claimChip(id), 170 ether, 1);
        vm.prank(bob);
        assertEq(mining.claimLiquid(), 0);
    }

    function testProbeUsesEmissionBoundariesWithLateCheckpoint() public {
        uint256 id = _chip(alice, 0, false, 0);
        vm.warp(block.timestamp + 17);
        vm.prank(bob);
        materials.buy(5, type(uint256).max, false);
        assertTrue(_resolveProbe(id, 2));
        vm.prank(bob);
        mining.claimLiquid();
        vm.prank(alice);
        mining.claimChip(id);

        uint256 targetBefore = sil.balanceOf(alice);
        uint256 hunterBefore = sil.balanceOf(bob);
        vm.warp(block.timestamp + 24 hours + 600);
        vm.prank(alice);
        mining.claimChip(id);
        vm.prank(bob);
        mining.claimLiquid();
        assertApproxEqAbs(sil.balanceOf(bob) - hunterBefore, 144 * 170 ether / 4, 1);
        assertApproxEqAbs(sil.balanceOf(alice) - targetBefore, (144 * 170 ether * 3 / 4) + 170 ether, 2);
    }

    function testProbeCommitmentBindsHunterGuessAndNonceAndCanOnlyResolveOnce() public {
        uint256 id = _chip(alice, 0, false, 0);
        vm.startPrank(bob);
        materials.buy(5, type(uint256).max, false);
        materials.buy(5, type(uint256).max, false);
        vm.stopPrank();
        bytes32 commitment = iris.probeCommitmentFor(id, bob, 0, 2, PROBE_SALT);
        vm.expectRevert(IRISHuntArena.Unauthorized.selector);
        vm.prank(alice);
        iris.commitProbe(id, 0, commitment);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        vm.prank(bob);
        iris.commitProbe(id, 1, commitment);

        (bytes32 jobId,,) = _commitProbe(id, 2);
        assertEq(iris.probeNonces(bob), 1);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        vm.prank(bob);
        iris.revealProbe(id, 2, PROBE_SALT);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        vm.prank(bob);
        iris.commitProbe(id, 1, commitment);
        fixtures.deliverProbe(jobId, 2);

        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        vm.prank(alice);
        iris.revealProbe(id, 2, PROBE_SALT);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        vm.prank(bob);
        iris.revealProbe(id, 3, PROBE_SALT);
        vm.prank(bob);
        assertTrue(iris.revealProbe(id, 2, PROBE_SALT));
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        vm.prank(bob);
        iris.revealProbe(id, 2, PROBE_SALT);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        vm.prank(bob);
        iris.commitProbe(id, 1, commitment);
    }

    function testProbeOutageRefundsExactlyOnceAndRestoresMaterialByCredit() public {
        uint256 id = _chip(alice, 0, false, 0);
        vm.prank(bob);
        materials.buy(5, type(uint256).max, false);
        uint256 initial = sil.balanceOf(bob);
        (, uint64 entropyDeadline,) = _commitProbe(id, 2);
        assertEq(sil.balanceOf(bob), initial - iris.PROBE_FEE());
        assertEq(materials.balanceOf(bob, 5), 0);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.closeExpiredProbe(id);
        vm.warp(entropyDeadline);
        iris.closeExpiredProbe(id);
        assertEq(sil.balanceOf(bob), initial);
        assertEq(iris.probeMaterialCredits(bob), 1);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.closeExpiredProbe(id);
        vm.prank(bob);
        iris.claimProbeMaterials();
        assertEq(iris.probeMaterialCredits(bob), 0);
        assertEq(materials.balanceOf(bob, 5), 1);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        vm.prank(bob);
        iris.claimProbeMaterials();
    }

    function testKnownProbeResultCannotBeRefundedOrAbruptlyCloseRevealWindow() public {
        uint256 chip = _chip(alice, 0, false, 0);
        vm.prank(bob);
        materials.buy(5, type(uint256).max, false);
        uint256 initial = sil.balanceOf(bob);
        (bytes32 jobId, uint64 entropyDeadline, uint64 revealDeadline) = _commitProbe(chip, 2);
        fixtures.deliverProbe(jobId, 3);
        vm.warp(entropyDeadline);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.closeExpiredProbe(chip);
        vm.warp(revealDeadline);
        uint256 beforeTarget = sil.balanceOf(alice);
        iris.closeExpiredProbe(chip);
        assertEq(sil.balanceOf(bob), initial - iris.PROBE_FEE());
        assertEq(sil.balanceOf(alice) - beforeTarget, iris.PROBE_FEE() * 30 / 100);
        assertEq(iris.probeMaterialCredits(bob), 0);
        assertEq(fab.getChip(chip).probeRecipient, address(0));
    }

    function _resolveProbe(uint256 chip, uint8 guess) private returns (bool) {
        (bytes32 jobId,,) = _commitProbe(chip, guess);
        fixtures.deliverProbe(jobId, 2);
        vm.prank(bob);
        return iris.revealProbe(chip, guess, PROBE_SALT);
    }

    function _commitProbe(uint256 chip, uint8 guess) private returns (bytes32 jobId, uint64 entropyDeadline, uint64 revealDeadline) {
        uint256 nonce = iris.probeNonces(bob);
        bytes32 commitment = iris.probeCommitmentFor(chip, bob, nonce, guess, PROBE_SALT);
        vm.prank(bob);
        iris.commitProbe(chip, nonce, commitment);
        (,,, jobId,, entropyDeadline, revealDeadline) = iris.pendingProbes(chip);
    }
}
