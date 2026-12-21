// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SILToken} from "../src/SILToken.sol";
import {TCT1MotherboardRegistry, IBoardSettlement} from "../src/TCT1MotherboardRegistry.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {LithoFabEngine, IParetoStatus} from "../src/LithoFabEngine.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {DrandQuicknetEntropy, QuicknetProofRegistry} from "../src/DrandQuicknetEntropy.sol";
import {INetlistScore, IBemStaking} from "../src/interfaces/IProtocolAdapters.sol";

contract XLayer196BoardFixture is INetlistScore, IParetoStatus, IBoardSettlement {
    address private immutable maker;

    constructor(address owner) { maker = owner; }
    receive() external payable {}
    function ownerOf(uint256 id) external view returns (address) {
        require(id > 0 && id <= 7_000);
        return maker;
    }
    function scoreBps(address, uint256) external pure returns (uint16) { return 10_000; }
    function onBoardChanged(uint256, uint32, uint256) external pure {}
    function superseded(bytes32) external pure returns (bool) { return false; }
    function usableBlueprint(bytes32, address, uint32) external pure returns (bool) { return false; }
}

contract XLayer196QuicknetFactory {
    function deploy(address maker) external returns (GenesisEmissionVault genesis, LithoFabEngine fab, IRISHuntArena iris) {
        genesis = new GenesisEmissionVault(address(this));
        XLayer196BoardFixture fixture = new XLayer196BoardFixture(maker);
        TCT1MotherboardRegistry boards = new TCT1MotherboardRegistry(address(fixture), fixture, address(this));
        ActiveHashratePool mining = new ActiveHashratePool(genesis, boards, address(this));
        TCT1DividendPool dividends = new TCT1DividendPool(genesis.sil(), boards);
        SiliconMaterials1155 materials = new SiliconMaterials1155(
            genesis, IERC20(address(0)), IBemStaking(address(0)), address(fixture), address(mining), 0, 0, address(this), address(this)
        );
        DrandQuicknetEntropy entropy = new DrandQuicknetEntropy();
        fab = new LithoFabEngine(
            genesis.sil(), materials, boards, mining, dividends, IERC20(address(0)), address(fixture), entropy,
            [uint256(1), 1], [uint256(0), 0], address(this)
        );
        iris = new IRISHuntArena(fab);
        mining.setSource(fab);
        materials.wire(address(fab), address(iris));
        fab.wire(address(iris), fixture);
        boards.setArena(address(iris));
        boards.setRewardPools(mining, dividends, fixture);
        entropy.bindFab(address(fab));
        entropy.bindArena(address(iris));
    }
}

contract XLayer196QuicknetRehearsalTest is Test {
    address private constant FACTORY = address(0xfa0196);
    address private constant MAKER = address(0xa00196);
    address private constant HUNTER = address(0xb00196);
    address private constant PROVER = address(0xc00196);
    address private constant PINNER = address(0xd00196);
    uint256 private constant FORK_BLOCK = 78_057_560;
    uint256 private constant AUDIT_BLOCK = 78_057_486;
    uint256 private constant PROBE_BLOCK = 78_057_549;
    uint256 private constant AUDIT_PUBLISHED_AT = 1_796_826_522;
    uint256 private constant PROBE_PUBLISHED_AT = 1_796_826_585;
    uint64 private constant AUDIT_ROUND = 34_674_386;
    uint64 private constant PROBE_ROUND = 34_674_407;
    bytes32 private constant AUDIT_ANCHOR = 0xd0fca04c26ec3e55ef8e49d4bd386d49d8d80f6f8bc1283a3ddc383751b0c324;
    bytes32 private constant PROBE_ANCHOR = 0xebb02cf9ed9e6e13e819ed4274f30cb6427add025a1a823c6a7dbfda9d54d411;
    bytes private constant AUDIT_SIGNATURE =
        hex"8b314551abcd1578f6f2823fe56d57fc6dba29e868fe126a862a0ce586d9648acbaf44309040481427070d35189827da";
    bytes private constant PROBE_SIGNATURE =
        hex"929139fc366d82c020839fb64b3c8ed187c6253f1d22f175efccdc48880af50aa6d54b380f1616f32d1ee52348dd5226";

    GenesisEmissionVault private genesis;
    LithoFabEngine private fab;
    IRISHuntArena private iris;
    DrandQuicknetEntropy private entropy;
    SiliconMaterials1155 private materials;
    SILToken private sil;

    event AuditResolved(uint256 indexed chipId, address indexed hunter, bool hit, uint256 recovery);
    event ProbeResolved(uint256 indexed chipId, address indexed hunter, bool hit);
    event ProbeExpired(uint256 indexed chipId, address indexed hunter, bool refunded);

    function testXLayer196QuicknetBlackboxShieldAndAuditOnFork() public {
        _setUpFork(AUDIT_ROUND, AUDIT_BLOCK, AUDIT_PUBLISHED_AT, AUDIT_ANCHOR);
        TCT1MotherboardRegistry boards = fab.boards();
        uint256 board = 1;
        while (boards.tierOf(board) == 0) ++board;
        vm.prank(MAKER);
        boards.softStake(board);
        assertEq(_request(4, board), 1);
        assertEq(_request(5, 0), 2);
        assertEq(_request(4, 0), 3);
        (uint64 round,, bool blackbox) = entropy.jobs(1);
        assertEq(round, AUDIT_ROUND);
        assertTrue(blackbox);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        fab.resolveFabrication(1);
        _proveAndPin(AUDIT_ROUND, AUDIT_BLOCK, AUDIT_SIGNATURE, AUDIT_ANCHOR);
        _resolveAndShield(1, 6968, 0x30d992a8faa499b828e3ae5d86ceca1963777f3fbbeb1fe567e09544c62e41b2);
        _resolveAndShield(2, 4664, 0xd477b9a6639c44b70193c4ff7085efff9e476dcd2b1b5e7a0c192e3f11fdbbc8);
        (, uint256 failRoll,) = entropy.result(3);
        assertEq(failRoll % 10_000, 7045);
        assertFalse(fab.resolveFabrication(3));
        assertEq(uint8(fab.getChip(3).status), uint8(LithoFabEngine.Status.Failed));
        _audit(1, bytes32(uint256(0xf5b6c4)));
        _audit(2, bytes32(uint256(0xa2985b2)));
        assertEq(fab.rigCount(), 0);
        vm.prank(HUNTER);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        iris.claimVested(1);
        _assertPreLaunch();
    }


    function testXLayer196QuicknetProbeHitMissAndRevealForfeitOnFork() public {
        _setUpFork(PROBE_ROUND, PROBE_BLOCK, PROBE_PUBLISHED_AT, PROBE_ANCHOR);
        _openChip();
        _openChip();
        _openChip();
        bytes32 hitSalt = bytes32(uint256(31));
        bytes32 missSalt = bytes32(uint256(1));
        bytes32 commitment = iris.probeCommitmentFor(1, HUNTER, 0, 0, hitSalt);
        vm.prank(HUNTER);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        iris.commitProbe(1, 0, commitment);
        _bypassProbeGate();
        _probe(1, 0, hitSalt);
        _probe(2, 1, missSalt);
        uint256 deadline = _probe(3, 2, missSalt);
        vm.prank(HUNTER);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.revealProbe(1, 0, hitSalt);
        _proveAndPin(PROBE_ROUND, PROBE_BLOCK, PROBE_SIGNATURE, PROBE_ANCHOR);

        (bool ready, uint8 winningGuess) = iris.probeResult(1);
        assertTrue(ready);
        assertEq(winningGuess, 0);
        (ready, winningGuess) = iris.probeResult(2);
        assertTrue(ready);
        assertEq(winningGuess, 3);

        uint256 fee = iris.PROBE_FEE();
        uint256 supplyBefore = sil.totalSupply();
        uint256 dividendsBefore = sil.balanceOf(address(fab.dividends()));
        uint256 makerBefore = sil.balanceOf(MAKER);
        vm.expectEmit(true, true, false, true, address(iris));
        emit ProbeResolved(2, HUNTER, false);
        vm.prank(HUNTER);
        assertFalse(iris.revealProbe(2, 0, missSalt));
        assertEq(sil.balanceOf(MAKER) - makerBefore, fee * 30 / 100);

        uint256 end = vm.getBlockTimestamp() + 24 hours;
        // Only the end epoch is supplied. The vault clock stays unscheduled and releases zero epochs.
        vm.mockCall(address(genesis), abi.encodeCall(GenesisEmissionVault.completedEpochsAt, (end)), abi.encode(144));
        vm.expectEmit(true, true, false, true, address(iris));
        emit ProbeResolved(1, HUNTER, true);
        vm.prank(HUNTER);
        uint256 gasBefore = gasleft();
        assertTrue(iris.revealProbe(1, 0, hitSalt));
        emit log_named_uint("Probe hit gas", gasBefore - gasleft());
        assertEq(fab.getChip(1).probeUntil, end);
        assertEq(iris.probeToolReserve(), fee * 30 / 100);
        assertEq(supplyBefore - sil.totalSupply(), fee * 70 / 100);
        assertEq(sil.balanceOf(address(fab.dividends())) - dividendsBefore, fee * 70 / 100);

        vm.warp(deadline);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.closeExpiredProbe(3);
        vm.warp(deadline + iris.PROBE_REVEAL_WINDOW());
        uint256 hunterBefore = sil.balanceOf(HUNTER);
        vm.expectEmit(true, true, false, true, address(iris));
        emit ProbeExpired(3, HUNTER, false);
        iris.closeExpiredProbe(3);
        assertEq(sil.balanceOf(HUNTER), hunterBefore);
        assertEq(iris.probeMaterialCredits(HUNTER), 0);
        vm.clearMockedCalls();
        _assertPreLaunch();
    }

    function testXLayer196QuicknetProbeRefundAtExactDeadlineWithoutTimelyAnchorOnFork() public {
        _setUpFork(PROBE_ROUND, PROBE_BLOCK, PROBE_PUBLISHED_AT, PROBE_ANCHOR);
        _openChip();
        _openChip();
        _bypassProbeGate();
        uint256 firstDeadline = _probe(1, 0, bytes32(uint256(31)));
        vm.warp(vm.getBlockTimestamp() + 3);
        uint256 secondDeadline = _probe(2, 1, bytes32(uint256(1)));
        assertEq(secondDeadline, firstDeadline + 3);
        uint256 hunterBefore = sil.balanceOf(HUNTER);
        uint256 supplyBefore = sil.totalSupply();
        uint256 dividendBefore = sil.balanceOf(address(fab.dividends()));
        vm.roll(PROBE_BLOCK);
        vm.warp(entropy.roundPublishTime(PROBE_ROUND));
        vm.prank(PROVER);
        entropy.proveRound(PROBE_SIGNATURE, PROBE_ROUND);
        assertEq(entropy.roundRandomness(PROBE_ROUND), sha256(PROBE_SIGNATURE));
        assertEq(entropy.anchorBlock(PROBE_ROUND), PROBE_BLOCK + 2);
        vm.roll(PROBE_BLOCK + 259);
        vm.expectRevert(QuicknetProofRegistry.AnchorNotAvailable.selector);
        entropy.pinRoundAnchor(PROBE_ROUND);

        vm.warp(firstDeadline - 1);
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.closeExpiredProbe(1);
        vm.warp(firstDeadline);
        vm.expectEmit(true, true, false, true, address(iris));
        emit ProbeExpired(1, HUNTER, true);
        uint256 gasBefore = gasleft();
        iris.closeExpiredProbe(1);
        emit log_named_uint("Probe timeout refund gas", gasBefore - gasleft());
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.closeExpiredProbe(2);
        vm.warp(secondDeadline);
        iris.closeExpiredProbe(2);
        assertEq(sil.balanceOf(HUNTER) - hunterBefore, 2 * iris.PROBE_FEE());
        assertEq(iris.probeMaterialCredits(HUNTER), 2);
        uint256 probeId = materials.HIGH_VOLTAGE_PROBE();
        assertEq(materials.balanceOf(HUNTER, probeId), 0);
        vm.startPrank(HUNTER);
        iris.claimProbeMaterials();
        iris.claimProbeMaterials();
        vm.expectRevert(IRISHuntArena.ProbeUnavailable.selector);
        iris.claimProbeMaterials();
        vm.stopPrank();
        assertEq(materials.balanceOf(HUNTER, probeId), 2);
        assertEq(sil.totalSupply(), supplyBefore);
        assertEq(sil.balanceOf(address(fab.dividends())), dividendBefore);
        vm.clearMockedCalls();
        _assertPreLaunch();
    }


    function _setUpFork(uint64 round, uint256 proofBlock, uint256 publishedAt, bytes32 expectedAnchor) private {
        bool forked;
        try vm.activeFork() returns (uint256) { forked = true; }
        catch {}
        vm.skip(!forked || block.chainid != 196 || block.number != FORK_BLOCK, "Run on X Layer fork block 78057560");
        assertEq(blockhash(proofBlock + 2), expectedAnchor);
        vm.roll(proofBlock - 60);
        vm.warp(publishedAt - 60);

        // Inject only the test factory. All protocol components use their actual constructors.
        vm.etch(FACTORY, vm.getDeployedCode("XLayer196QuicknetRehearsal.t.sol:XLayer196QuicknetFactory"));
        vm.setNonce(FACTORY, 2);
        (genesis, fab, iris) = XLayer196QuicknetFactory(FACTORY).deploy(MAKER);
        entropy = DrandQuicknetEntropy(address(fab.entropy()));
        assertEq(entropy.roundPublishTime(round) - entropy.ROUND_NOTICE(), vm.getBlockTimestamp());
        materials = fab.materials();
        sil = genesis.sil();
        assertEq(address(entropy), vm.computeCreateAddress(FACTORY, 8));
        assertEq(address(fab), vm.computeCreateAddress(FACTORY, 9));
        assertEq(address(iris), vm.computeCreateAddress(FACTORY, 10));
        vm.deal(MAKER, 1 ether);
        // Move existing vault SIL to fixture actors while leaving total supply and emission counters intact.
        uint256 balance = sil.balanceOf(address(genesis));
        deal(address(sil), address(genesis), balance - 11_000 ether);
        deal(address(sil), MAKER, 10_000 ether);
        deal(address(sil), HUNTER, 1_000 ether);
        vm.prank(MAKER);
        sil.approve(address(materials), type(uint256).max);
        vm.prank(HUNTER);
        sil.approve(address(materials), type(uint256).max);
        vm.prank(HUNTER);
        sil.approve(address(iris), type(uint256).max);
    }

    function _proveAndPin(uint64 round, uint256 proofBlock, bytes memory signature, bytes32 anchor) private {
        assertNotEq(PROVER, entropy.deployer());
        assertNotEq(PINNER, entropy.deployer());
        vm.prank(PROVER);
        vm.expectRevert(QuicknetProofRegistry.PrematureRound.selector);
        entropy.proveRound(signature, round);
        uint256 published = entropy.roundPublishTime(round);
        vm.roll(proofBlock);
        vm.warp(published);
        vm.prank(PROVER);
        uint256 gasBefore = gasleft();
        entropy.proveRound(signature, round);
        emit log_named_uint("Quicknet BLS proof gas", gasBefore - gasleft());
        assertEq(entropy.roundRandomness(round), sha256(signature));
        assertEq(entropy.anchorBlock(round), proofBlock + entropy.ANCHOR_DELAY());
        vm.prank(PINNER);
        vm.expectRevert(QuicknetProofRegistry.AnchorNotAvailable.selector);
        entropy.pinRoundAnchor(round);
        vm.roll(proofBlock + 3);
        vm.warp(published + 3);
        // Preserve the already verified canonical hash across Foundry's local block-number changes.
        vm.setBlockhash(proofBlock + 2, anchor);
        vm.prank(PINNER);
        gasBefore = gasleft();
        assertEq(entropy.pinRoundAnchor(round), anchor);
        emit log_named_uint("Quicknet anchor pin gas", gasBefore - gasleft());
        assertEq(entropy.anchoredAt(round), published + 3);
        assertEq(entropy.anchorHash(round), anchor);
        assertEq(entropy.pinRoundAnchor(round), anchor);
    }

    function _request(uint8 node, uint256 board) private returns (uint256 id) {
        LithoFabEngine.Fabrication memory order;
        order.gates = 1;
        order.node = node;
        order.mounted = board != 0;
        order.motherboard = board;
        uint256 price = fab.fabricationCost(order.gates, node);
        vm.startPrank(MAKER);
        materials.buy(materials.STANDARD_CELL(), 50 ether, false);
        for (uint256 i; i < fab.photoMaskCost(node); ++i) {
            materials.buy(materials.PHOTO_MASK(), 50 ether, false);
        }
        if (node < 4) {
            order.calibrated = true;
            materials.buy(materials.EDA_CALIB(), 50 ether, false);
        } else {
            materials.buy(materials.METAL_SHIELD(), 50 ether, false);
        }
        sil.approve(address(fab), price);
        uint256 gasBefore = gasleft();
        id = fab.requestFabrication{value: node >= 4 ? 1 : 0}(order, price);
        uint256 gasUsed = gasBefore - gasleft();
        vm.stopPrank();
        emit log_named_uint("Fabrication request gas", gasUsed);
    }

    function _openChip() private {
        assertTrue(fab.resolveFabrication(_request(3, 0)));
    }

    function _resolveAndShield(uint256 chipId, uint256 expectedRoll, bytes32 expectedSeed) private {
        (bool ready, uint256 roll, bytes32 seed) = entropy.result(chipId);
        assertTrue(ready);
        assertEq(roll % 10_000, expectedRoll);
        assertEq(seed, expectedSeed);
        uint256 gasBefore = gasleft();
        assertTrue(fab.resolveFabrication(chipId));
        emit log_named_uint("Fabrication resolve gas", gasBefore - gasleft());
        uint256 inventory = materials.balanceOf(MAKER, materials.METAL_SHIELD());
        vm.prank(MAKER);
        gasBefore = gasleft();
        fab.chargeMetalShield(chipId);
        emit log_named_uint("Metal shield gas", gasBefore - gasleft());
        assertEq(fab.getChip(chipId).shieldUntil, vm.getBlockTimestamp() + 48 hours);
        assertEq(fab.getChip(chipId).trojanSeed, expectedSeed);
        assertEq(materials.balanceOf(MAKER, materials.METAL_SHIELD()), inventory - 1);
    }

    function _audit(uint256 chipId, bytes32 witness) private {
        bytes32 salt = bytes32(chipId);
        bytes32 commitment = iris.commitmentFor(chipId, HUNTER, witness, salt);
        uint256 irisPack = materials.IRIS_PACK();
        vm.prank(HUNTER);
        materials.buy(irisPack, 50 ether, false);
        vm.prank(HUNTER);
        vm.expectRevert();
        iris.commitAudit(chipId, commitment, false, 0);
        assertEq(materials.balanceOf(HUNTER, irisPack), 1);
        vm.prank(HUNTER);
        materials.buy(irisPack, 50 ether, false);

        uint256 fee = 2 * iris.AUDIT_FEE();
        uint256 hunterBefore = sil.balanceOf(HUNTER);
        vm.prank(HUNTER);
        uint256 gasBefore = gasleft();
        iris.commitAudit(chipId, commitment, false, 0);
        emit log_named_uint("Shielded audit commit gas", gasBefore - gasleft());
        assertEq(hunterBefore - sil.balanceOf(HUNTER), fee);
        assertEq(materials.balanceOf(HUNTER, irisPack), 0);
        vm.prank(HUNTER);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        iris.revealAudit(chipId, witness, salt);

        vm.roll(block.number + 1);
        vm.prank(PINNER);
        vm.expectRevert(IRISHuntArena.InvalidProof.selector);
        iris.revealAudit(chipId, witness, salt);

        uint256 recovery = fab.getChip(chipId).lockedSil;
        uint256 dividendBefore = sil.balanceOf(address(fab.dividends()));
        uint256 supplyBefore = sil.totalSupply();
        vm.expectEmit(true, true, false, true, address(iris));
        emit AuditResolved(chipId, HUNTER, true, recovery);
        vm.prank(HUNTER);
        gasBefore = gasleft();
        assertTrue(iris.revealAudit(chipId, witness, salt));
        emit log_named_uint("Shielded audit reveal gas", gasBefore - gasleft());
        (address winner,, uint256 awarded, uint256 paid) = iris.grants(chipId);
        assertEq(winner, HUNTER);
        assertEq(awarded, recovery * 50 / 100);
        assertEq(paid, 0);
        assertEq(sil.balanceOf(address(fab.dividends())) - dividendBefore, recovery * 30 / 100);
        assertEq(supplyBefore - sil.totalSupply(), recovery * 20 / 100 + fee);
        assertEq(uint8(fab.getChip(chipId).status), uint8(LithoFabEngine.Status.Slashed));
    }

    function _bypassProbeGate() private {
        // Exercise downstream probe logic with the real vault still unscheduled.
        vm.mockCall(address(genesis), abi.encodeCall(GenesisEmissionVault.requireGenesisStarted, ()), bytes(""));
    }

    function _probe(uint256 chipId, uint256 nonce, bytes32 salt) private returns (uint256 deadline) {
        bytes32 commitment = iris.probeCommitmentFor(chipId, HUNTER, nonce, 0, salt);
        vm.startPrank(HUNTER);
        materials.buy(materials.HIGH_VOLTAGE_PROBE(), 50 ether, false);
        uint256 gasBefore = gasleft();
        iris.commitProbe(chipId, nonce, commitment);
        uint256 gasUsed = gasBefore - gasleft();
        vm.stopPrank();
        emit log_named_uint("Probe commit gas", gasUsed);
        (,,,,, uint64 entropyDeadline,) = iris.pendingProbes(chipId);
        assertEq(entropyDeadline, vm.getBlockTimestamp() + 24 hours);
        return entropyDeadline;
    }

    function _assertPreLaunch() private view {
        assertEq(genesis.genesisStartTime(), 0);
        assertFalse(genesis.genesisLocked());
        assertFalse(genesis.isGenesisLive());
        assertEq(genesis.releasedEpochs(), 0);
    }
}
