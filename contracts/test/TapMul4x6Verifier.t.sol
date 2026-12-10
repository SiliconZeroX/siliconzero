// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";

abstract contract TapMul4x6CircuitFixture {
    struct Circuit {
        bytes encoded;
        uint16 count;
    }

    function _referenceMultiplier() internal pure returns (bytes memory netlist) {
        Circuit memory circuit = Circuit(new bytes(16 + 384 * 7), 0);
        netlist = circuit.encoded;
        bytes16 header = 0x5441504e455401000000000a0000000a;
        for (uint256 i; i < 16; ++i) {
            netlist[i] = header[i];
        }
        uint16[10][11] memory columns;
        uint8[11] memory sizes;
        for (uint16 a; a < 4; ++a) {
            for (uint16 b; b < 6; ++b) {
                uint16 notProduct = _nand(circuit, 2 + a, 6 + b);
                columns[a + b][sizes[a + b]++] = _nand(circuit, notProduct, notProduct);
            }
        }

        uint16[10] memory invertedOutputs;
        for (uint256 column; column < 10; ++column) {
            while (sizes[column] > 1) {
                uint16 a = columns[column][--sizes[column]];
                uint16 b = columns[column][--sizes[column]];
                uint16 ab = _nand(circuit, a, b);
                uint16 abXor = _xor(circuit, a, b, ab);
                if (sizes[column] == 0) {
                    columns[column][sizes[column]++] = abXor;
                    columns[column + 1][sizes[column + 1]++] = _nand(circuit, ab, ab);
                    continue;
                }
                uint16 carryIn = columns[column][--sizes[column]];
                uint16 incoming = _nand(circuit, abXor, carryIn);
                uint16 result = _xor(circuit, abXor, carryIn, incoming);
                columns[column][sizes[column]++] = result;
                columns[column + 1][sizes[column + 1]++] = _nand(circuit, ab, incoming);
            }
            uint16 output = sizes[column] == 0 ? 0 : columns[column][0];
            invertedOutputs[column] = _nand(circuit, output, output);
        }
        for (uint256 i; i < 10; ++i) {
            _nand(circuit, invertedOutputs[i], invertedOutputs[i]);
        }

        uint256 usedBytes = 16 + uint256(circuit.count) * 7;
        assembly ("memory-safe") { mstore(netlist, usedBytes) }
    }

    function _xor(Circuit memory circuit, uint16 a, uint16 b, uint16 ab) private pure returns (uint16) {
        uint16 left = _nand(circuit, a, ab);
        uint16 right = _nand(circuit, b, ab);
        return _nand(circuit, left, right);
    }

    function _nand(Circuit memory circuit, uint16 a, uint16 b) private pure returns (uint16 signal) {
        uint256 offset = 16 + uint256(circuit.count) * 7;
        circuit.encoded[offset + 2] = bytes1(uint8(a >> 8));
        circuit.encoded[offset + 3] = bytes1(uint8(a));
        circuit.encoded[offset + 5] = bytes1(uint8(b >> 8));
        circuit.encoded[offset + 6] = bytes1(uint8(b));
        signal = 12 + circuit.count++;
    }
}

contract TapMul4x6VerifierTest is Test, TapMul4x6CircuitFixture {
    TapMul4x6Verifier private verifier;

    function setUp() public {
        verifier = new TapMul4x6Verifier();
    }

    function testAcceptsAFullMultiplierAndCanonicalizesCommutativeOperands() public view {
        bytes memory netlist = _referenceMultiplier();
        (bytes32 hash, uint32 gates, uint32 depth, uint32 area) = verifier.verify(verifier.TRACK(), netlist);
        assertGt(gates, 10);
        assertLt(depth, 100);
        assertEq(area, gates * 4);
        assertNotEq(hash, bytes32(0));

        (netlist[19], netlist[22]) = (netlist[22], netlist[19]);
        (bytes32 permutedHash,,,) = verifier.verify(verifier.TRACK(), netlist);
        assertEq(hash, permutedHash);
    }

    function testRejectsAValidCircuitWithTheWrongTruthTable() public {
        bytes memory netlist = _referenceMultiplier();
        bytes32 track = verifier.TRACK();
        netlist[netlist.length - 3] = 0;
        netlist[netlist.length - 2] = 0;
        netlist[netlist.length - 1] = 0;
        vm.expectRevert(abi.encodeWithSelector(TapMul4x6Verifier.WrongTruthTable.selector, 9));
        verifier.verify(track, netlist);
    }

    function testRejectsRefAndOtherTracks() public {
        bytes memory netlist = _referenceMultiplier();
        bytes32 track = verifier.TRACK();
        vm.expectRevert(TapMul4x6Verifier.UnsupportedTrack.selector);
        verifier.verify(keccak256("PQC-Dilithium/NTT"), netlist);
        netlist[16] = 0x02;
        vm.expectRevert(TapMul4x6Verifier.InvalidNetlist.selector);
        verifier.verify(track, netlist);
    }
}
