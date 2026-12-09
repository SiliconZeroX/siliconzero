// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {
    DrandQuicknetEntropy,
    DrandQuicknetTestnetEntropy,
    DrandQuicknetEntropyCore,
    QuicknetProofRegistry
} from "../src/DrandQuicknetEntropy.sol";

contract MainnetQuicknetFabFixture {
    DrandQuicknetEntropy public immutable entropy;
    address public arena;
    mapping(uint256 => LithoFabEngine.Chip) private chips;

    constructor(DrandQuicknetEntropy adapter) {
        entropy = adapter;
    }

    function setArena(address hunt) external {
        arena = hunt;
    }

    function request(uint256 id, bool blackbox) external {
        LithoFabEngine.Chip storage chip = chips[id];
        chip.blackbox = blackbox;
        chip.status = LithoFabEngine.Status.Pending;
        chip.startedAt = uint64(block.timestamp);
        entropy.request(id);
    }

    function getChip(uint256 id) external view returns (LithoFabEngine.Chip memory) {
        return chips[id];
    }
}

contract MainnetQuicknetArenaFixture {
    DrandQuicknetEntropy public immutable entropy;
    address public immutable fab;

    constructor(DrandQuicknetEntropy adapter, address factory) {
        entropy = adapter;
        fab = factory;
    }

    function request(bytes32 id) external returns (uint64) {
        return entropy.requestProbe(id);
    }
}

contract XLayerMainnetEntropyTest is Test {
    uint64 private constant ROUND = 34_674_386;
    bytes private constant SIGNATURE = hex"8b314551abcd1578f6f2823fe56d57fc6dba29e868fe126a862a0ce586d9648acbaf44309040481427070d35189827da";
    bytes32 private constant RANDOMNESS = 0xc1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca;
    bytes32 private constant ANCHOR = keccak256("196 Quicknet fixed test block");
    bytes32 private constant FABRICATION_DOMAIN = keccak256("SiliconZero Quicknet mainnet fabrication yield v1");
    bytes32 private constant AUDIT_DOMAIN = keccak256("SiliconZero Quicknet mainnet IRIS seed v1");
    bytes32 private constant PROBE_DOMAIN = keccak256("SiliconZero Quicknet mainnet probe roll v1");

    DrandQuicknetEntropy private entropy;
    MainnetQuicknetFabFixture private fab;
    MainnetQuicknetArenaFixture private arena;

    function setUp() public {
        vm.chainId(196);
        entropy = new DrandQuicknetEntropy();
        fab = new MainnetQuicknetFabFixture(entropy);
        arena = new MainnetQuicknetArenaFixture(entropy, address(fab));
        fab.setArena(address(arena));
        entropy.bindFab(address(fab));
        entropy.bindArena(address(arena));
        vm.warp(entropy.roundPublishTime(ROUND) - entropy.ROUND_NOTICE());
    }

    function testOnlyTheMatchingChainCanDeployEachVariant() public {
        vm.expectRevert(QuicknetProofRegistry.WrongChain.selector);
        new DrandQuicknetTestnetEntropy();

        vm.chainId(1952);
        DrandQuicknetTestnetEntropy testnet = new DrandQuicknetTestnetEntropy();
        assertFalse(testnet.streamActive());
        vm.expectRevert(QuicknetProofRegistry.WrongChain.selector);
        new DrandQuicknetEntropy();
    }

    function testModulesNeedReciprocalBindingsAndCannotRewriteAssignedRequests() public {
        DrandQuicknetEntropy unbound = new DrandQuicknetEntropy();
        assertFalse(unbound.streamActive());
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidConfiguration.selector);
        unbound.bindFab(address(fab));
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidConfiguration.selector);
        unbound.bindArena(address(arena));

        assertTrue(entropy.streamActive());
        vm.expectRevert(DrandQuicknetEntropyCore.Unauthorized.selector);
        entropy.request(1);
        vm.expectRevert(DrandQuicknetEntropyCore.Unauthorized.selector);
        entropy.requestProbe(bytes32(uint256(1)));
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidConfiguration.selector);
        entropy.bindFab(address(fab));
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidConfiguration.selector);
        entropy.bindArena(address(arena));
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidJob.selector);
        fab.request(0, true);
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidJob.selector);
        arena.request(bytes32(0));

        fab.request(1, true);
        bytes32 probeId = bytes32(uint256(1));
        arena.request(probeId);
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidJob.selector);
        fab.request(1, true);
        vm.expectRevert(DrandQuicknetEntropyCore.InvalidJob.selector);
        arena.request(probeId);
        (uint64 fabRound,,) = entropy.jobs(1);
        (uint64 probeRound,) = entropy.probeJobs(probeId);
        assertEq(fabRound, ROUND);
        assertEq(probeRound, ROUND);
    }

    function testRoundRoundsUpAndNeverFallsBackToThePreviousRound() public {
        uint256 requestAt = vm.getBlockTimestamp() + 1;
        vm.warp(requestAt);
        fab.request(1, false);
        uint64 probeDeadline = arena.request(bytes32(uint256(1)));
        (uint64 fabRound, uint64 fabDeadline,) = entropy.jobs(1);
        (uint64 probeRound,) = entropy.probeJobs(bytes32(uint256(1)));
        assertEq(fabRound, ROUND + 1);
        assertEq(probeRound, fabRound);
        assertEq(fabDeadline, requestAt + 1 days);
        assertEq(probeDeadline, fabDeadline);
        assertEq(entropy.roundPublishTime(fabRound), requestAt + entropy.ROUND_NOTICE() + 2);

        uint64 previousPublication = uint64(entropy.roundPublishTime(ROUND));
        vm.warp(previousPublication + 4);
        _mockEvidence(previousPublication, previousPublication + 4, ANCHOR);
        _assertUnavailable(bytes32(uint256(1)));
    }

    function testFabAndProbeNeedTimelyDualAnchorsAndKeepIndependentResults() public {
        bytes32 jobId = bytes32(uint256(1));
        fab.request(1, true);
        fab.request(2, false);
        uint64 deadline = arena.request(jobId);
        uint64 published = uint64(entropy.roundPublishTime(ROUND));
        _assertUnavailable(jobId);

        vm.warp(published);
        _mockEvidence(published, 0, bytes32(0));
        _assertUnavailable(jobId);
        _mockEvidence(published, published + 4, ANCHOR);
        vm.warp(published + 4);
        (bool ready, uint256 yieldRoll, bytes32 seed) = entropy.result(1);
        assertTrue(ready);
        assertEq(yieldRoll, uint256(_expected(FABRICATION_DOMAIN, address(fab), jobId)));
        assertEq(seed, _expected(AUDIT_DOMAIN, address(fab), jobId));

        (bool openReady, uint256 openRoll, bytes32 openSeed) = entropy.result(2);
        assertTrue(openReady);
        assertNotEq(openRoll, yieldRoll);
        assertEq(openSeed, bytes32(0));

        (bool probeReady, uint256 probeRoll) = entropy.probeEntropyResult(jobId);
        assertTrue(probeReady);
        assertNotEq(probeRoll, yieldRoll);
        assertEq(probeRoll, uint256(_expected(PROBE_DOMAIN, address(arena), jobId)));

        vm.warp(deadline + 1 days);
        vm.roll(vm.getBlockNumber() + 300);
        (bool stillReady, uint256 stillRoll, bytes32 stillSeed) = entropy.result(1);
        assertTrue(stillReady);
        assertEq(stillRoll, yieldRoll);
        assertEq(stillSeed, seed);
        (bool probeStillReady, uint256 probeStillRoll) = entropy.probeEntropyResult(jobId);
        assertTrue(probeStillReady);
        assertEq(probeStillRoll, probeRoll);
    }

    function testLateOrMissingAnchorLeavesProbeRefundPathOpen() public {
        bytes32 jobId = bytes32(uint256(1));
        fab.request(1, true);
        uint64 deadline = arena.request(jobId);
        uint64 published = uint64(entropy.roundPublishTime(ROUND));
        vm.warp(deadline);

        _mockEvidence(published, 0, bytes32(0));
        _assertUnavailable(jobId);
        _mockEvidence(published, deadline, ANCHOR);
        _assertUnavailable(jobId);
        _mockEvidence(deadline, deadline + 1, ANCHOR);
        _assertUnavailable(jobId);
    }

    function testRegistryRejectsZeroPrematureAndMalformedProofs() public {
        vm.expectRevert(QuicknetProofRegistry.InvalidRound.selector);
        entropy.proveRound(SIGNATURE, 0);
        vm.expectRevert(QuicknetProofRegistry.PrematureRound.selector);
        entropy.proveRound(SIGNATURE, ROUND);
        vm.warp(entropy.roundPublishTime(ROUND));
        vm.expectRevert(QuicknetProofRegistry.InvalidSignature.selector);
        entropy.proveRound(abi.encodePacked(SIGNATURE, bytes1(0)), ROUND);
    }

    function testUnprivilegedUsersCanVerifyARealProofAndPinOnlyItsFixedAnchor() public {
        // EIP-2537 becomes available in Prague. Run this case separately from the Paris suite.
        (bool ok, bytes memory response) = address(0x0f).staticcall(new bytes(384));
        vm.skip(!(ok && response.length == 32 && abi.decode(response, (uint256)) == 1));

        vm.warp(entropy.roundPublishTime(ROUND));
        address relayer = makeAddr("open quicknet relay");
        address pinner = makeAddr("independent quicknet pinner");
        vm.prank(relayer);
        vm.expectRevert(QuicknetProofRegistry.InvalidSignature.selector);
        entropy.proveRound(SIGNATURE, ROUND - 1);
        bytes memory wrongSign = SIGNATURE;
        wrongSign[0] = bytes1(uint8(wrongSign[0]) ^ 0x20);
        vm.expectRevert(QuicknetProofRegistry.InvalidSignature.selector);
        entropy.proveRound(wrongSign, ROUND);
        vm.prank(relayer);
        entropy.proveRound(SIGNATURE, ROUND);
        assertEq(entropy.roundRandomness(ROUND), RANDOMNESS);
        assertEq(entropy.provenAt(ROUND), vm.getBlockTimestamp());
        uint64 target = entropy.anchorBlock(ROUND);
        assertEq(target, vm.getBlockNumber() + 2);
        assertEq(entropy.anchoredAt(ROUND), 0);
        vm.expectRevert(QuicknetProofRegistry.AlreadyProven.selector);
        entropy.proveRound(SIGNATURE, ROUND);

        vm.roll(target);
        vm.expectRevert(QuicknetProofRegistry.AnchorNotAvailable.selector);
        entropy.pinRoundAnchor(ROUND);

        uint256 state = vm.snapshotState();
        vm.roll(target + 257);
        vm.expectRevert(QuicknetProofRegistry.AnchorNotAvailable.selector);
        entropy.pinRoundAnchor(ROUND);
        assertEq(entropy.anchorHash(ROUND), bytes32(0));
        assertTrue(vm.revertToState(state));

        vm.roll(target + 256);
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.setBlockhash(target, ANCHOR);
        vm.prank(pinner);
        entropy.pinRoundAnchor(ROUND);
        assertEq(entropy.anchorHash(ROUND), ANCHOR);
        uint64 pinnedAt = entropy.anchoredAt(ROUND);
        assertEq(pinnedAt, vm.getBlockTimestamp());

        vm.roll(target + 257);
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(relayer);
        entropy.pinRoundAnchor(ROUND);
        assertEq(entropy.anchorHash(ROUND), ANCHOR);
        assertEq(entropy.anchoredAt(ROUND), pinnedAt);
        assertEq(entropy.anchorBlock(ROUND), target);
    }

    function _assertUnavailable(bytes32 jobId) private view {
        (bool ready, uint256 roll, bytes32 seed) = entropy.result(1);
        assertFalse(ready);
        assertEq(roll, 0);
        assertEq(seed, bytes32(0));
        (bool probeReady, uint256 probeRoll) = entropy.probeEntropyResult(jobId);
        assertFalse(probeReady);
        assertEq(probeRoll, 0);
    }

    function _mockEvidence(uint64 provenAt, uint64 anchoredAt, bytes32 hash) private {
        // Simulate registry state under Paris, where the BLS precompiles are unavailable.
        // Use the round getter's read slot as the base of the in-contract Round struct.
        vm.record();
        entropy.roundRandomness(ROUND);
        (bytes32[] memory readSlots,) = vm.accesses(address(entropy));
        assertEq(readSlots.length, 1);
        uint256 roundSlot = uint256(readSlots[0]);
        vm.store(address(entropy), bytes32(roundSlot), RANDOMNESS);
        vm.store(address(entropy), bytes32(roundSlot + 1), hash);
        vm.store(
            address(entropy), bytes32(roundSlot + 2), bytes32(uint256(provenAt) | (uint256(anchoredAt) << 128))
        );
        assertEq(entropy.provenAt(ROUND), provenAt);
        assertEq(entropy.anchoredAt(ROUND), anchoredAt);
        assertEq(entropy.anchorHash(ROUND), hash);
    }

    function _expected(bytes32 domain, address requester, bytes32 jobId) private view returns (bytes32) {
        return keccak256(abi.encode(domain, block.chainid, address(entropy), requester, jobId, ROUND, RANDOMNESS, ANCHOR));
    }
}
