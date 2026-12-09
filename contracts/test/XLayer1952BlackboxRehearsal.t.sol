// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {RehearseBlackboxXLayer, XLayerAuditFixture, XLayerAuditTestCredit} from "../script/RehearseBlackboxXLayer.s.sol";
import {XLayerQuicknetRegistry} from "../src/XLayerQuicknetRegistry.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";

contract XLayerBlackboxForkFactory is RehearseBlackboxXLayer {
    function deployFixture(address maker, address hunter) external returns (Stack memory stack) {
        XLayerQuicknetRegistry registry = new XLayerQuicknetRegistry();
        stack = _deploy(address(this), maker, hunter, registry);
    }
}

contract XLayer1952BlackboxRehearsalTest is Test {
    address private constant FACTORY = address(0xfa1952);
    address private constant MAKER = address(0xa01952);
    address private constant HUNTER = address(0xb01952);
    uint64 private constant ROUND = 34_674_386;
    bytes32 private constant RANDOMNESS = 0xc1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca;
    bytes private constant SIGNATURE = hex"8b314551abcd1578f6f2823fe56d57fc6dba29e868fe126a862a0ce586d9648acbaf44309040481427070d35189827da";
    bytes32 private constant SALT = keccak256("SiliconZero 1952 public fork audit fixture");

    event AuditResolved(uint256 indexed chipId, address indexed hunter, bool hit, uint256 recovery);

    function testXLayer1952ConfirmedQuicknetFabricationAndIrisAudit() public {
        vm.skip(block.chainid != 1952 || !_onFork(), "Run against an X Layer 1952 fork with Prague precompiles");
        vm.etch(FACTORY, vm.getDeployedCode("XLayer1952BlackboxRehearsal.t.sol:XLayerBlackboxForkFactory"));
        vm.setNonce(FACTORY, 1);
        vm.deal(MAKER, 1 ether);
        RehearseBlackboxXLayer.Stack memory stack = XLayerBlackboxForkFactory(FACTORY).deployFixture(MAKER, HUNTER);
        assertEq(address(stack.entropy), vm.computeCreateAddress(FACTORY, 7));
        assertEq(address(stack.fab), vm.computeCreateAddress(FACTORY, 8));
        assertEq(address(stack.iris), vm.computeCreateAddress(FACTORY, 9));

        uint256 publishTime = stack.registry.roundPublishTime(ROUND);
        vm.warp(publishTime - stack.entropy.ROUND_NOTICE());
        uint256 board = 1;
        while (stack.boards.tierOf(board) == 0) ++board;
        vm.prank(MAKER);
        stack.boards.softStake(board);
        uint256 first = _request(stack, 4, 0);
        uint256 second = _request(stack, 5, board);
        uint256 failed = _request(stack, 4, 0);
        assertEq(first, 1);
        assertEq(second, 2);
        (uint64 firstRound,, bool blackbox) = stack.entropy.jobs(first);
        (uint64 secondRound,,) = stack.entropy.jobs(second);
        assertEq(firstRound, ROUND);
        assertEq(secondRound, ROUND);
        assertTrue(blackbox);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        stack.fab.resolveFabrication(first);

        vm.expectRevert(XLayerQuicknetRegistry.PrematureRound.selector);
        stack.registry.proveRound(SIGNATURE, ROUND);
        vm.warp(publishTime);
        uint256 gasBefore = gasleft();
        stack.registry.proveRound(SIGNATURE, ROUND);
        emit log_named_uint("Quicknet proof gas", gasBefore - gasleft());
        assertEq(stack.registry.roundRandomness(ROUND), RANDOMNESS);
        assertEq(stack.registry.provenAt(ROUND), publishTime);

        (bool ready, uint256 failedRoll,) = stack.entropy.result(failed);
        assertTrue(ready);
        assertEq(failedRoll % 10_000, 8025);
        assertFalse(stack.fab.resolveFabrication(failed));
        assertEq(uint8(stack.fab.getChip(failed).status), uint8(LithoFabEngine.Status.Failed));
        assertEq(stack.fab.getChip(failed).lockedSil, 0);
        emit log_named_uint("Failed chip actual Quicknet roll", failedRoll % 10_000);
        _resolveAndShield(stack, first);
        _resolveAndShield(stack, second);
        emit log_named_address("Entropy", address(stack.entropy));
        emit log_named_address("Fab", address(stack.fab));
        emit log_named_address("IRIS", address(stack.iris));
        emit log_named_bytes32("7nm seed", stack.fab.getChip(first).trojanSeed);
        emit log_named_bytes32("2nm seed", stack.fab.getChip(second).trojanSeed);
        _audit(stack, first, vm.envBytes32("XLAYER_AUDIT_WITNESS_7NM"));
        _audit(stack, second, vm.envBytes32("XLAYER_AUDIT_WITNESS_2NM"));
        assertEq(stack.fab.rigCount(), 0);
        assertEq(stack.mining.lastSettledEpoch(), 0);
        assertEq(stack.fixture.genesisStartTime(), 0);
        assertEq(stack.fixture.releasedEpochs(), 0);
        assertFalse(stack.fixture.genesisLocked());
        assertFalse(stack.fixture.isGenesisLive());
        vm.prank(HUNTER);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        stack.iris.claimVested(first);
    }

    function testFixtureCannotDeployOnMainnetOrWithSameWallet() public {
        vm.chainId(196);
        vm.expectRevert(bytes("X Layer testnet only"));
        new XLayerAuditFixture(MAKER, HUNTER);
        vm.chainId(1952);
        vm.expectRevert(bytes("Use separate test wallets"));
        new XLayerAuditFixture(MAKER, MAKER);
    }

    function _request(RehearseBlackboxXLayer.Stack memory stack, uint8 node, uint256 motherboard) private returns (uint256 id) {
        LithoFabEngine.Fabrication memory order;
        order.gates = 1;
        order.node = node;
        order.mounted = motherboard != 0;
        order.motherboard = motherboard;
        uint256 price = stack.fab.fabricationCost(order.gates, node);
        vm.startPrank(MAKER);
        stack.fixture.sil().approve(address(stack.materials), 500 ether);
        stack.materials.buy(stack.materials.STANDARD_CELL(), 50 ether, false);
        for (uint256 i; i < stack.fab.photoMaskCost(node); ++i) {
            stack.materials.buy(stack.materials.PHOTO_MASK(), 50 ether, false);
        }
        stack.materials.buy(stack.materials.METAL_SHIELD(), 50 ether, false);
        stack.fixture.sil().approve(address(stack.fab), price);
        uint256 gasBefore = gasleft();
        id = stack.fab.requestFabrication{value: 1 wei}(order, price);
        uint256 used = gasBefore - gasleft();
        vm.stopPrank();
        emit log_named_uint("Fabrication request chip", id);
        emit log_named_uint("Fabrication request gas", used);
        assertEq(uint8(stack.fab.getChip(id).status), uint8(LithoFabEngine.Status.Pending));
    }

    function _resolveAndShield(RehearseBlackboxXLayer.Stack memory stack, uint256 id) private {
        (bool ready, uint256 roll,) = stack.entropy.result(id);
        assertTrue(ready);
        uint256 yieldBps = stack.fab.getChip(id).yieldBps;
        assertLt(yieldBps, 10_000);
        assertLt(roll % 10_000, yieldBps);
        uint256 gasBefore = gasleft();
        assertTrue(stack.fab.resolveFabrication(id));
        uint256 resolveGas = gasBefore - gasleft();
        vm.prank(MAKER);
        gasBefore = gasleft();
        stack.fab.chargeMetalShield(id);
        uint256 shieldGas = gasBefore - gasleft();
        LithoFabEngine.Chip memory chip = stack.fab.getChip(id);
        assertEq(uint8(chip.status), uint8(LithoFabEngine.Status.Active));
        assertNotEq(chip.trojanSeed, bytes32(0));
        assertEq(chip.shieldUntil, block.timestamp + 48 hours);
        assertGt(chip.lockedSil, 0);
        emit log_named_uint("Successful chip", id);
        emit log_named_uint("Actual Quicknet roll", roll % 10_000);
        emit log_named_uint("Yield threshold bps", yieldBps);
        emit log_named_uint("Fabrication resolution gas", resolveGas);
        emit log_named_uint("Shield charge gas", shieldGas);
    }

    function _audit(RehearseBlackboxXLayer.Stack memory stack, uint256 id, bytes32 witness) private {
        XLayerAuditTestCredit sil = stack.fixture.sil();
        uint256 fee = 2 * stack.iris.AUDIT_FEE();
        uint256 locked = stack.fab.getChip(id).lockedSil;
        bytes32 commitment = stack.iris.commitmentFor(id, HUNTER, witness, SALT);
        vm.startPrank(HUNTER);
        sil.approve(address(stack.materials), 100 ether);
        uint256 pack = stack.materials.IRIS_PACK();
        stack.materials.buy(pack, 50 ether, false);
        sil.approve(address(stack.iris), fee);
        vm.expectRevert();
        stack.iris.commitAudit(id, commitment, false, 0);
        assertEq(stack.materials.balanceOf(HUNTER, pack), 1);
        stack.materials.buy(pack, 50 ether, false);
        uint256 hunterBalance = sil.balanceOf(HUNTER);
        uint256 gasBefore = gasleft();
        stack.iris.commitAudit(id, commitment, false, 0);
        uint256 commitGas = gasBefore - gasleft();
        assertEq(stack.materials.balanceOf(HUNTER, pack), 0);
        assertEq(hunterBalance - sil.balanceOf(HUNTER), fee);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        stack.iris.revealAudit(id, witness, SALT);
        vm.stopPrank();

        vm.roll(block.number + 1);
        vm.prank(MAKER);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        stack.iris.revealAudit(id, witness, SALT);
        uint256 dividendsBefore = sil.balanceOf(address(stack.dividends));
        uint256 supplyBefore = sil.totalSupply();
        uint256 arenaBefore = sil.balanceOf(address(stack.iris));
        vm.expectEmit(true, true, false, true, address(stack.iris));
        emit AuditResolved(id, HUNTER, true, locked);
        vm.prank(HUNTER);
        gasBefore = gasleft();
        assertTrue(stack.iris.revealAudit(id, witness, SALT));
        uint256 revealGas = gasBefore - gasleft();

        (address winner,, uint256 award, uint256 paid) = stack.iris.grants(id);
        assertEq(winner, HUNTER);
        assertEq(award, locked * 50 / 100);
        assertEq(paid, 0);
        assertEq(sil.balanceOf(address(stack.dividends)) - dividendsBefore, locked * 30 / 100);
        assertEq(supplyBefore - sil.totalSupply(), locked * 20 / 100 + fee);
        assertEq(sil.balanceOf(address(stack.iris)) + fee - arenaBefore, award);
        assertEq(stack.fab.getChip(id).lockedSil, 0);
        assertEq(uint8(stack.fab.getChip(id).status), uint8(LithoFabEngine.Status.Slashed));
        emit log_named_uint("Audit slash locked amount", locked);
        emit log_named_uint("Shielded audit fee", fee);
        emit log_named_uint("IRIS grant", award);
        emit log_named_uint("IRIS commit gas", commitGas);
        emit log_named_uint("IRIS reveal gas", revealGas);
    }

    function _onFork() private view returns (bool) {
        try vm.activeFork() returns (uint256) { return true; }
        catch { return false; }
    }
}
