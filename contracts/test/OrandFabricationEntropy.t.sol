// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IEntropy} from "../src/interfaces/IProtocolAdapters.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {IOrandV3, OrandFabricationEntropy} from "../src/OrandFabricationEntropy.sol";

contract OrandProofFixture {
    function verifyStructECVRFProof(uint256[2] calldata key, IOrandV3.ECVRFProof calldata proof)
        external pure returns (uint256)
    {
        require(proof.c == 1, "invalid ECVRF proof fixture");
        return uint256(keccak256(abi.encode(key, proof.alpha)));
    }
}

contract OrandOracleFixture {
    uint256 public requests;

    function request(uint256 id, bytes calldata data) external returns (bool) {
        require(id == 0 && data.length == 0, "unrecognized request");
        ++requests;
        return true;
    }
}

contract OrandProviderFixture is IOrandV3 {
    OrandOracleFixture private immutable requestOracle;
    OrandProofFixture private immutable proofVerifier;
    address private operator;
    mapping(address => uint96) private epochs;
    mapping(address => mapping(uint96 => uint256)) private values;

    constructor(address signer) {
        operator = signer;
        requestOracle = new OrandOracleFixture();
        proofVerifier = new OrandProofFixture();
    }

    function getOracle() external view returns (address) { return address(requestOracle); }
    function getECVRFVerifier() external view returns (address) { return address(proofVerifier); }
    function getOperator() external view returns (address) { return operator; }
    function getPublicKey() public pure returns (uint256[2] memory) { return [uint256(16), uint256(19)]; }
    function getTotalEpoch(address receiver) external view returns (uint96) { return epochs[receiver]; }
    function getEpochResult(address receiver, uint96 epoch) external view returns (uint256) { return values[receiver][epoch]; }

    function genesis(bytes calldata, ECVRFProof calldata proof) external returns (bool) {
        require(epochs[msg.sender] == 0, "already seeded");
        append(msg.sender, proofVerifier.verifyStructECVRFProof(getPublicKey(), proof));
        return true;
    }

    function append(address receiver, uint256 value) public {
        values[receiver][epochs[receiver]++] = value;
        OrandFabricationEntropy(receiver).consumeRandomness(value);
    }

    function rotateOperator(address other) external { operator = other; }
}

contract OrandFabFixture {
    IEntropy public immutable entropy;
    address public arena;
    mapping(uint256 => LithoFabEngine.Chip) private chips;

    constructor(IEntropy randomness) { entropy = randomness; }

    function setArena(address hunt) external { arena = hunt; }

    function getChip(uint256 jobId) external view returns (LithoFabEngine.Chip memory) { return chips[jobId]; }

    function order(uint256 jobId, bool blackbox) external {
        LithoFabEngine.Chip storage chip = chips[jobId];
        chip.startedAt = uint64(block.timestamp);
        chip.status = LithoFabEngine.Status.Pending;
        chip.blackbox = blackbox;
        entropy.request(jobId);
    }
}

contract OrandArenaFixture {
    address public immutable fab;
    OrandFabricationEntropy public immutable entropy;

    constructor(address factory, OrandFabricationEntropy adapter) {
        fab = factory;
        entropy = adapter;
    }

    function request(bytes32 jobId) external returns (uint64) { return entropy.requestProbe(jobId); }
}

contract OrandFabricationEntropyTest is Test {
    uint256 private constant ORAND_KEY = 0x1C0;
    OrandProviderFixture private provider;
    OrandFabricationEntropy private entropy;
    OrandFabFixture private fab;
    OrandArenaFixture private arena;

    function setUp() public {
        provider = new OrandProviderFixture(vm.addr(ORAND_KEY));
        entropy = new OrandFabricationEntropy(address(provider));
        fab = new OrandFabFixture(entropy);
        arena = new OrandArenaFixture(address(fab), entropy);
        fab.setArena(address(arena));
        entropy.bindFab(address(fab));
        entropy.bindArena(address(arena));
    }

    function testUniqueFutureTargetAndPermissionlessSequentialCertification() public {
        _activate();
        fab.order(1, false);
        fab.order(2, false);
        (uint96 first,,) = entropy.jobs(1);
        (uint96 second,,) = entropy.jobs(2);
        assertEq(first, 2);
        assertEq(second, 3);
        assertEq(OrandOracleFixture(provider.getOracle()).requests(), 1);
        entropy.signalPendingEpoch();
        assertEq(OrandOracleFixture(provider.getOracle()).requests(), 1);
        vm.warp(vm.getBlockTimestamp() + entropy.SIGNAL_RETRY_INTERVAL());
        entropy.signalPendingEpoch();
        assertEq(OrandOracleFixture(provider.getOracle()).requests(), 2);

        IOrandV3.ECVRFProof memory leading = _publish(0);
        entropy.signalPendingEpoch();
        assertEq(OrandOracleFixture(provider.getOracle()).requests(), 3);
        IOrandV3.ECVRFProof memory target = _publish(1);
        vm.expectRevert(OrandFabricationEntropy.InvalidEpoch.selector);
        entropy.verifyNextEpoch(target);
        (bool ready,,) = entropy.result(1);
        assertFalse(ready);

        vm.prank(address(0xA11CE));
        assertEq(entropy.verifyNextEpoch(leading), 1);
        assertEq(entropy.verifyNextEpoch(target), 2);
        (bool readyNow, uint256 roll, bytes32 trojanSeed) = entropy.result(1);
        assertTrue(readyNow);
        assertEq(trojanSeed, bytes32(0));
        uint256 expected = uint256(keccak256(abi.encode(
            keccak256("SiliconZero fabrication yield v1"), block.chainid, address(entropy), address(fab),
            uint256(1), uint96(2), provider.getEpochResult(address(entropy), 2)
        )));
        assertEq(roll, expected);
        vm.expectRevert(OrandFabricationEntropy.InvalidEpoch.selector);
        entropy.verifyNextEpoch(target);

        entropy.verifyNextEpoch(_publish(2));
        assertTrue(entropy.isFulfilled());
        (readyNow, roll,) = entropy.result(1);
        assertTrue(readyNow);
        assertEq(roll, expected);

        vm.expectRevert(OrandFabricationEntropy.InvalidJob.selector);
        fab.order(1, false);
    }

    function testBootstrapRequiresScopedSignedSeedAndAcceptsExactPublishedProof() public {
        vm.expectRevert(OrandFabricationEntropy.InvalidJob.selector);
        fab.order(1, false);
        IOrandV3.ECVRFProof memory wrongSeed = _proof(0);
        bytes memory invalidSignature = _signature(address(entropy), wrongSeed, ORAND_KEY);
        vm.expectRevert(OrandFabricationEntropy.InvalidBootstrap.selector);
        entropy.activateStream(invalidSignature, wrongSeed);

        IOrandV3.ECVRFProof memory proof = _proof(entropy.streamSeed());
        invalidSignature = _signature(address(0xABCDE), proof, ORAND_KEY);
        vm.expectRevert(OrandFabricationEntropy.InvalidBootstrap.selector);
        entropy.activateStream(invalidSignature, proof);
        invalidSignature = _signature(address(entropy), proof, ORAND_KEY + 1);
        vm.expectRevert(OrandFabricationEntropy.InvalidBootstrap.selector);
        entropy.activateStream(invalidSignature, proof);

        provider.append(address(entropy), _expected(proof));
        entropy.activateStream(_signature(address(entropy), proof, ORAND_KEY), proof);
        assertTrue(entropy.streamActive());
        assertEq(entropy.lastCertifiedEpoch(), 0);
        assertTrue(entropy.isFulfilled());
    }

    function testRefusesIncorrectPublishedEpochAndProviderRotation() public {
        _activate();
        uint256 prior = provider.getEpochResult(address(entropy), 0);
        provider.append(address(entropy), 707);
        vm.expectRevert(OrandFabricationEntropy.InvalidEpoch.selector);
        entropy.verifyNextEpoch(_proof(prior));
        assertEq(entropy.lastCertifiedEpoch(), 0);

        provider.rotateOperator(address(0x123));
        vm.expectRevert(OrandFabricationEntropy.InvalidConfiguration.selector);
        fab.order(1, false);
    }

    function testBlackboxSeedsRequireFixedFutureBlockAfterCertifiedEcvrf() public {
        _activate();
        (bool oldRoleExists,) = address(entropy).staticcall(abi.encodeWithSignature("fixtureOperator()"));
        assertFalse(oldRoleExists);
        fab.order(1, true);
        fab.order(2, false);
        (uint96 firstEpoch,, bool blackbox) = entropy.jobs(1);
        (,, bool openIsBlackbox) = entropy.jobs(2);
        assertTrue(blackbox);
        assertFalse(openIsBlackbox);
        assertEq(entropy.auditAnchorBlock(1), 0);

        entropy.verifyNextEpoch(_publish(0));
        entropy.verifyNextEpoch(_publish(1));
        (bool ready,, bytes32 pendingSeed) = entropy.result(1);
        assertTrue(ready);
        assertEq(pendingSeed, bytes32(0));
        uint256 anchorBlock = vm.getBlockNumber() + entropy.AUDIT_ANCHOR_DELAY();
        assertEq(entropy.auditAnchorBlock(1), anchorBlock);
        assertEq(entropy.auditAnchorBlock(2), 0);

        vm.roll(anchorBlock);
        vm.expectRevert(OrandFabricationEntropy.InvalidAuditAnchor.selector);
        entropy.pinAuditAnchor(1);
        vm.roll(anchorBlock + 1);
        bytes32 blockAnchor = keccak256("fixed future block");
        vm.setBlockhash(anchorBlock, blockAnchor);
        bytes32 expected = keccak256(abi.encode(
            keccak256("SiliconZero IRIS fault-vector seed v1.2"), block.chainid, address(entropy), address(fab),
            uint256(1), firstEpoch, provider.getEpochResult(address(entropy), firstEpoch), blockAnchor
        ));
        (,, bytes32 derived) = entropy.result(1);
        assertEq(derived, expected);
        vm.prank(address(0xBEEF));
        assertEq(entropy.pinAuditAnchor(1), blockAnchor);
        vm.roll(anchorBlock + 257);
        (ready,, derived) = entropy.result(1);
        assertTrue(ready);
        assertEq(derived, expected);
    }

    function testMissingAnchorCannotBeReplacedByLaterBlock() public {
        _activate();
        fab.order(1, true);
        (, uint64 deadline,) = entropy.jobs(1);
        entropy.verifyNextEpoch(_publish(0));
        entropy.verifyNextEpoch(_publish(1));
        uint256 anchorBlock = entropy.auditAnchorBlock(1);

        vm.roll(anchorBlock + 257);
        vm.setBlockhash(anchorBlock + 256, keccak256("unrelated later block"));
        vm.expectRevert(OrandFabricationEntropy.InvalidAuditAnchor.selector);
        entropy.pinAuditAnchor(1);
        vm.warp(deadline);
        (bool ready,, bytes32 seed) = entropy.result(1);
        assertTrue(ready);
        assertEq(seed, bytes32(0));
    }

    function testExpiredJobCannotBecomeReadyAfterLateCertification() public {
        _activate();
        fab.order(1, false);
        fab.order(2, false);
        entropy.verifyNextEpoch(_publish(0));
        entropy.verifyNextEpoch(_publish(1));
        (, uint64 deadline,) = entropy.jobs(2);
        vm.warp(deadline);
        entropy.verifyNextEpoch(_publish(2));
        (bool ready,,) = entropy.result(2);
        assertFalse(ready);
        (ready,,) = entropy.result(1);
        assertTrue(ready);
    }

    function testProbeSharesUniqueFutureEpochQueueWithSeparateRollDomain() public {
        bytes32 attempt = keccak256("synthetic probe attempt");
        bytes32 expired = keccak256("expired synthetic probe attempt");
        _activate();
        vm.expectRevert(OrandFabricationEntropy.Unauthorized.selector);
        entropy.requestProbe(attempt);
        vm.expectRevert(OrandFabricationEntropy.InvalidConfiguration.selector);
        entropy.bindArena(address(arena));
        fab.order(1, false);
        uint64 deadline = arena.request(attempt);
        arena.request(expired);
        vm.expectRevert(OrandFabricationEntropy.InvalidJob.selector);
        arena.request(attempt);

        (uint96 fabricationEpoch,,) = entropy.jobs(1);
        (uint96 probeEpoch, uint64 recordedDeadline) = entropy.probeJobs(attempt);
        assertEq(fabricationEpoch, 2);
        assertEq(probeEpoch, 3);
        assertEq(recordedDeadline, deadline);
        (bool ready,) = entropy.probeEntropyResult(attempt);
        assertFalse(ready);

        entropy.verifyNextEpoch(_publish(0));
        entropy.verifyNextEpoch(_publish(1));
        entropy.verifyNextEpoch(_publish(2));
        (bool probeReady, uint256 roll) = entropy.probeEntropyResult(attempt);
        assertTrue(probeReady);
        assertEq(roll, uint256(keccak256(abi.encode(
            keccak256("SiliconZero synthetic probe roll v1.1"), block.chainid, address(entropy), address(arena),
            attempt, probeEpoch, provider.getEpochResult(address(entropy), probeEpoch)
        ))));
        vm.warp(deadline);
        entropy.verifyNextEpoch(_publish(3));
        (probeReady,) = entropy.probeEntropyResult(expired);
        assertFalse(probeReady);
        (probeReady,) = entropy.probeEntropyResult(attempt);
        assertTrue(probeReady);
    }

    function _activate() private {
        IOrandV3.ECVRFProof memory proof = _proof(entropy.streamSeed());
        entropy.activateStream(_signature(address(entropy), proof, ORAND_KEY), proof);
    }

    function _publish(uint96 predecessor) private returns (IOrandV3.ECVRFProof memory proof) {
        proof = _proof(provider.getEpochResult(address(entropy), predecessor));
        provider.append(address(entropy), _expected(proof));
    }

    function _proof(uint256 alpha) private pure returns (IOrandV3.ECVRFProof memory proof) {
        proof.alpha = alpha;
        proof.c = 1;
    }

    function _expected(IOrandV3.ECVRFProof memory proof) private view returns (uint256) {
        return OrandProofFixture(provider.getECVRFVerifier()).verifyStructECVRFProof(provider.getPublicKey(), proof);
    }

    function _signature(address receiver, IOrandV3.ECVRFProof memory proof, uint256 signerKey)
        private pure returns (bytes memory)
    {
        uint256 digest = uint256(keccak256(abi.encodePacked(
            [uint256(16), uint256(19)], proof.gamma, proof.c, proof.s, proof.alpha, proof.uWitness,
            proof.cGammaWitness, proof.sHashWitness, proof.zInv
        )));
        bytes memory message = abi.encodePacked(uint96(0), receiver, digest);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, MessageHashUtils.toEthSignedMessageHash(message));
        return abi.encodePacked(r, s, v, message);
    }

}
