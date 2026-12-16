// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {PoADParetoAndIP} from "../src/PoADParetoAndIP.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {IParetoVerifier} from "../src/interfaces/IProtocolAdapters.sol";
import {ProtocolFixture} from "./ProtocolFixture.sol";
import {TapAesSboxCircuitFixture} from "./TapAesSboxVerifier.t.sol";

contract PoADAesSboxTest is ProtocolFixture, TapAesSboxCircuitFixture {
    TrackParetoVerifier private router;

    function _paretoVerifier() internal override returns (IParetoVerifier) {
        TapAesSboxVerifier aes = new TapAesSboxVerifier();
        router = new TrackParetoVerifier(address(this));
        router.configureTrack(aes.TRACK(), aes);
        return router;
    }

    function testAesRewardAndLicensedBlueprintCanBeFabricated() public {
        bytes32 track = pareto.AES_TRACK();
        bytes memory netlist = _referenceSbox(false);
        (bytes32 structure, uint32 gates, uint32 depth, uint32 area) = router.verify(track, netlist);
        assertEq(gates, REFERENCE_GATES);
        assertEq(depth, 81);
        assertEq(area, 1_664);

        (, uint256 firstEpochPoAD) = genesis.scheduled(1);
        uint256 authorBeforeReward = sil.balanceOf(alice);
        vm.prank(alice);
        bytes32 fingerprint = pareto.verifyAndSubmit(track, netlist);
        assertEq(fingerprint, keccak256(abi.encode(track, structure)));
        assertEq(pareto.frontierOf(track)[0], fingerprint);
        assertEq(sil.balanceOf(alice) - authorBeforeReward, firstEpochPoAD / 4);

        uint256 price = 10 ether;
        vm.prank(alice);
        pareto.listBlueprint(fingerprint, price, true);
        assertFalse(pareto.usableBlueprint(fingerprint, bob, gates));
        uint256 beforeRoyalty = sil.balanceOf(alice);
        uint256 beforeBurn = sil.totalSupply();
        uint256 beforeDividends = sil.balanceOf(address(dividends));
        vm.prank(bob);
        pareto.buyBlueprint(fingerprint, price);
        assertEq(sil.balanceOf(alice) - beforeRoyalty, 8 ether);
        assertEq(beforeBurn - sil.totalSupply(), 1.5 ether);
        assertEq(sil.balanceOf(address(dividends)) - beforeDividends, 0.5 ether);
        assertTrue(pareto.usableBlueprint(fingerprint, bob, gates));
        assertFalse(pareto.usableBlueprint(fingerprint, bob, gates - 1));

        // The Genesis Starter Pack used by startFixtureJob supplies four Standard Cells.
        uint256 cell = materials.STANDARD_CELL();
        uint256 requiredCells = Math.ceilDiv(gates, 16);
        vm.startPrank(bob);
        for (uint256 cells = 4; cells < requiredCells; ++cells) {
            materials.buy(cell, type(uint256).max, false);
        }
        vm.stopPrank();
        LithoFabEngine.Fabrication memory order;
        order.gates = gates;
        order.calibrated = true;
        order.blueprint = fingerprint;
        uint256 chipId = this.startFixtureJob(bob, order);
        assertTrue(fab.resolveFabrication(chipId));
        assertEq(fab.getChip(chipId).blueprint, fingerprint);
    }

    function testAesRejectsIncorrectTruthTableAndDuplicateSubmissions() public {
        bytes32 track = pareto.AES_TRACK();
        uint256 balance = sil.balanceOf(alice);
        vm.expectRevert(abi.encodeWithSelector(TapAesSboxVerifier.WrongTruthTable.selector, 0));
        vm.prank(alice);
        pareto.verifyAndSubmit(track, _referenceSbox(true));
        assertEq(pareto.frontierOf(track).length, 0);
        assertEq(sil.balanceOf(alice), balance);

        bytes memory circuit = _referenceSbox(false);
        vm.prank(alice);
        pareto.verifyAndSubmit(track, circuit);
        vm.expectRevert(PoADParetoAndIP.InvalidDesign.selector);
        vm.prank(bob);
        pareto.verifyAndSubmit(track, circuit);
    }

    function testAesAcceptsAnImprovedEquivalentCircuit() public {
        bytes32 track = pareto.AES_TRACK();
        bytes memory circuit = _referenceSbox(false);
        bytes memory buffered = _withOutputBuffers(circuit);

        vm.prank(alice);
        bytes32 first = pareto.verifyAndSubmit(track, buffered);
        vm.prank(bob);
        bytes32 improved = pareto.verifyAndSubmit(track, circuit);

        assertNotEq(first, improved);
        assertTrue(pareto.superseded(first));
        assertEq(pareto.frontierOf(track).length, 1);
        assertEq(pareto.frontierOf(track)[0], improved);
    }

    function _withOutputBuffers(bytes memory circuit) private pure returns (bytes memory buffered) {
        // Add two reachable NAND inversions before the final eight output records.
        // They preserve the truth table while increasing the NAND count.
        uint256 firstOutput = circuit.length - 8 * 7;
        bytes3 input = bytes3(
            bytes.concat(circuit[firstOutput + 1], circuit[firstOutput + 2], circuit[firstOutput + 3])
        );
        uint24 firstBuffer = uint24(10 + (firstOutput - 16) / 7);
        bytes memory newRecords = abi.encodePacked(
            uint8(0), input, input, uint8(0), firstBuffer, firstBuffer,
            uint8(0), firstBuffer + 1, firstBuffer + 1
        );

        buffered = new bytes(circuit.length + 14);
        for (uint256 i; i < firstOutput; ++i) buffered[i] = circuit[i];
        for (uint256 i; i < newRecords.length; ++i) buffered[firstOutput + i] = newRecords[i];
        for (uint256 i = firstOutput + 7; i < circuit.length; ++i) buffered[i + 14] = circuit[i];
    }
}
