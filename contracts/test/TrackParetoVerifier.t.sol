// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IParetoVerifier} from "../src/interfaces/IProtocolAdapters.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";

contract FixtureTrackOnlyVerifier is IParetoVerifier {
    function verify(bytes32 track, bytes calldata netlist) external pure returns (bytes32, uint32, uint32, uint32) {
        return (keccak256(abi.encode(track, netlist)), 10, 4, 12);
    }
}

contract TrackParetoVerifierTest is Test {
    bytes32 private constant MUL_TRACK = keccak256("PoD-Mul4x6");
    bytes32 private constant PQC_TRACK = keccak256("PQC-Dilithium/NTT");

    function testDoesNotAdvertiseUnconfiguredTrackAndForwardsToConfiguredVerifier() public {
        TrackParetoVerifier router = new TrackParetoVerifier(address(this));
        FixtureTrackOnlyVerifier verifier = new FixtureTrackOnlyVerifier();
        router.configureTrack(MUL_TRACK, verifier);

        bytes memory input = hex"0001";
        (bytes32 hash, uint32 gates, uint32 depth, uint32 area) = router.verify(MUL_TRACK, input);
        assertEq(hash, keccak256(abi.encode(MUL_TRACK, input)));
        assertEq(gates, 10);
        assertEq(depth, 4);
        assertEq(area, 12);
        assertEq(address(router.verifiers(MUL_TRACK)), address(verifier));
        vm.expectRevert(TrackParetoVerifier.UnsupportedTrack.selector);
        router.verify(PQC_TRACK, input);
        router.configureTrack(PQC_TRACK, verifier);
        (hash,,,) = router.verify(PQC_TRACK, input);
        assertEq(hash, keccak256(abi.encode(PQC_TRACK, input)));
    }

    function testOnlyOwnerCanConfigureAndExistingTrackCannotBeReplaced() public {
        TrackParetoVerifier router = new TrackParetoVerifier(address(this));
        FixtureTrackOnlyVerifier verifier = new FixtureTrackOnlyVerifier();
        address outsider = makeAddr("outsider");
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, outsider));
        vm.prank(outsider);
        router.configureTrack(MUL_TRACK, verifier);

        vm.expectRevert(TrackParetoVerifier.InvalidVerifier.selector);
        router.configureTrack(MUL_TRACK, IParetoVerifier(outsider));
        vm.expectRevert(TrackParetoVerifier.InvalidVerifier.selector);
        router.configureTrack(MUL_TRACK, router);

        router.configureTrack(MUL_TRACK, verifier);
        FixtureTrackOnlyVerifier replacement = new FixtureTrackOnlyVerifier();
        vm.expectRevert(TrackParetoVerifier.TrackAlreadyConfigured.selector);
        router.configureTrack(MUL_TRACK, replacement);
    }
}
