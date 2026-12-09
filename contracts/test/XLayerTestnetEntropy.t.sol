// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {XLayerQuicknetRegistry} from "../src/XLayerQuicknetRegistry.sol";
import {XLayerTestnetEntropy} from "../src/XLayerTestnetEntropy.sol";

contract QuicknetFabFixture {
    XLayerTestnetEntropy public immutable entropy;
    address public arena;
    mapping(uint256 => LithoFabEngine.Chip) private chips;

    constructor(XLayerTestnetEntropy adapter) { entropy = adapter; }

    function setArena(address hunt) external { arena = hunt; }

    function request(uint256 id, bool blackbox) external {
        LithoFabEngine.Chip storage chip = chips[id];
        chip.blackbox = blackbox;
        chip.status = LithoFabEngine.Status.Pending;
        chip.startedAt = uint64(block.timestamp);
        entropy.request(id);
    }

    function getChip(uint256 id) external view returns (LithoFabEngine.Chip memory) { return chips[id]; }
}

contract QuicknetArenaFixture {
    XLayerTestnetEntropy public immutable entropy;
    address public immutable fab;

    constructor(XLayerTestnetEntropy adapter, address factory) {
        entropy = adapter;
        fab = factory;
    }

    function request(bytes32 id) external returns (uint64) { return entropy.requestProbe(id); }
}

contract XLayerTestnetEntropyTest is Test {
    uint64 private constant ROUND = 34_674_386;
    bytes private constant SIGNATURE = hex"8b314551abcd1578f6f2823fe56d57fc6dba29e868fe126a862a0ce586d9648acbaf44309040481427070d35189827da";
    bytes32 private constant RANDOMNESS = 0xc1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca;
    bytes32 private constant FABRICATION_DOMAIN = keccak256("SiliconZero Quicknet testnet fabrication yield v1");
    bytes32 private constant AUDIT_DOMAIN = keccak256("SiliconZero Quicknet testnet IRIS seed v1");
    bytes32 private constant PROBE_DOMAIN = keccak256("SiliconZero Quicknet testnet probe roll v1");

    XLayerQuicknetRegistry private registry;
    XLayerTestnetEntropy private entropy;
    QuicknetFabFixture private fab;
    QuicknetArenaFixture private arena;

    function setUp() public {
        vm.chainId(1952);
        registry = new XLayerQuicknetRegistry();
        entropy = new XLayerTestnetEntropy(registry);
        fab = new QuicknetFabFixture(entropy);
        arena = new QuicknetArenaFixture(entropy, address(fab));
        fab.setArena(address(arena));
        entropy.bindFab(address(fab));
        entropy.bindArena(address(arena));
        vm.warp(registry.roundPublishTime(ROUND) - entropy.ROUND_NOTICE());
    }

    function testRegistryAndAdapterRejectMainnetAndForeignBytecode() public {
        vm.expectRevert(XLayerTestnetEntropy.InvalidConfiguration.selector);
        new XLayerTestnetEntropy(XLayerQuicknetRegistry(address(this)));
        vm.chainId(196);
        vm.expectRevert(XLayerQuicknetRegistry.WrongChain.selector);
        new XLayerQuicknetRegistry();
        vm.expectRevert(XLayerTestnetEntropy.WrongChain.selector);
        new XLayerTestnetEntropy(registry);
    }

    function testOnlyBoundModulesAndNoRepeatedRequests() public {
        assertTrue(entropy.streamActive());
        vm.expectRevert(XLayerTestnetEntropy.Unauthorized.selector);
        vm.prank(address(0xB0B));
        entropy.request(1);
        vm.expectRevert(XLayerTestnetEntropy.Unauthorized.selector);
        vm.prank(address(0xB0B));
        entropy.requestProbe(bytes32(uint256(1)));
        vm.expectRevert(XLayerTestnetEntropy.InvalidConfiguration.selector);
        entropy.bindFab(address(fab));
        vm.expectRevert(XLayerTestnetEntropy.InvalidConfiguration.selector);
        entropy.bindArena(address(arena));
        vm.expectRevert(XLayerTestnetEntropy.InvalidJob.selector);
        fab.request(0, true);
        vm.expectRevert(XLayerTestnetEntropy.InvalidJob.selector);
        arena.request(bytes32(0));
        fab.request(1, true);
        arena.request(bytes32(uint256(1)));
        vm.expectRevert(XLayerTestnetEntropy.InvalidJob.selector);
        fab.request(1, true);
        vm.expectRevert(XLayerTestnetEntropy.InvalidJob.selector);
        arena.request(bytes32(uint256(1)));
    }

    function testRoundsAreFixedFutureAndReflectOnlyTimelyAuthenticatedBeacons() public {
        bytes32 jobId = bytes32(uint256(1));
        fab.request(1, true);
        fab.request(2, false);
        uint64 probeDeadline = arena.request(jobId);
        (uint64 round, uint64 deadline, bool blackbox) = entropy.jobs(1);
        assertEq(round, ROUND);
        assertTrue(blackbox);
        assertEq(deadline, block.timestamp + 1 days);
        assertEq(probeDeadline, deadline);
        assertEq(entropy.roundPublishTime(round), block.timestamp + entropy.ROUND_NOTICE());
        (bool ready,,) = entropy.result(1);
        (bool probeReady,) = entropy.probeEntropyResult(jobId);
        assertFalse(ready);
        assertFalse(probeReady);

        uint64 published = uint64(registry.roundPublishTime(round));
        vm.warp(published);
        _mockProof(round, published, RANDOMNESS);
        (bool readyAfter, uint256 roll, bytes32 auditSeed) = entropy.result(1);
        assertTrue(readyAfter);
        assertEq(roll, uint256(_expected(FABRICATION_DOMAIN, address(fab), jobId, RANDOMNESS)));
        assertEq(auditSeed, _expected(AUDIT_DOMAIN, address(fab), jobId, RANDOMNESS));
        (, uint256 openRoll, bytes32 openSeed) = entropy.result(2);
        assertTrue(roll != openRoll);
        assertEq(openSeed, bytes32(0));
        (bool probeReadyAfter, uint256 probeRoll) = entropy.probeEntropyResult(jobId);
        assertTrue(probeReadyAfter);
        assertEq(probeRoll, uint256(_expected(PROBE_DOMAIN, address(arena), jobId, RANDOMNESS)));
        assertTrue(probeRoll != roll);

        vm.warp(deadline + 10);
        (readyAfter,,) = entropy.result(1);
        assertTrue(readyAfter, "timely verification must remain available for settlement");
        _mockProof(round, deadline, RANDOMNESS);
        (readyAfter,,) = entropy.result(1);
        (probeReadyAfter,) = entropy.probeEntropyResult(jobId);
        assertFalse(readyAfter);
        assertFalse(probeReadyAfter);
    }

    function testRegistryRejectsPrematureRoundMalformedSignatureAndZeroRound() public {
        vm.expectRevert(XLayerQuicknetRegistry.PrematureRound.selector);
        registry.proveRound(SIGNATURE, ROUND);
        vm.expectRevert(XLayerQuicknetRegistry.InvalidRound.selector);
        registry.proveRound(SIGNATURE, 0);
        vm.warp(registry.roundPublishTime(ROUND));
        vm.expectRevert(XLayerQuicknetRegistry.InvalidSignature.selector);
        registry.proveRound(abi.encodePacked(SIGNATURE, bytes1(0)), ROUND);
    }

    function testAuthenticatesActualPublicSignatureAndRejectsReplayWhenBlsPrecompilesAvailable() public {
        // Paris-target runs do not expose EIP-2537. Live 1952 has it enabled.
        (bool ok, bytes memory output) = address(0x0F).staticcall(new bytes(384));
        vm.skip(!(ok && output.length == 32 && abi.decode(output, (uint256)) == 1));
        vm.warp(registry.roundPublishTime(ROUND));
        vm.expectRevert(XLayerQuicknetRegistry.InvalidSignature.selector);
        registry.proveRound(SIGNATURE, ROUND - 1);
        registry.proveRound(SIGNATURE, ROUND);
        assertEq(registry.roundRandomness(ROUND), RANDOMNESS);
        assertEq(registry.provenAt(ROUND), block.timestamp);
        vm.expectRevert(XLayerQuicknetRegistry.AlreadyProven.selector);
        registry.proveRound(SIGNATURE, ROUND);
    }

    function _mockProof(uint64 round, uint64 published, bytes32 beacon) private {
        vm.mockCall(address(registry), abi.encodeCall(registry.provenAt, (round)), abi.encode(published));
        vm.mockCall(address(registry), abi.encodeCall(registry.roundRandomness, (round)), abi.encode(beacon));
    }

    function _expected(bytes32 domain, address requester, bytes32 jobId, bytes32 beacon) private view returns (bytes32) {
        return keccak256(abi.encode(domain, block.chainid, address(entropy), requester, jobId, ROUND, beacon));
    }
}
