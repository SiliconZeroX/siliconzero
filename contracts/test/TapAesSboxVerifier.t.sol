// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";

abstract contract TapAesSboxCircuitFixture {
    /*
     * The reference fixture's operation data is derived from BearSSL's translation of
     * the Boyar–Peralta circuit, https://eprint.iacr.org/2009/191.
     * https://www.bearssl.org/gitweb/?p=BearSSL;a=blob;f=src/symcipher/aes_ct.c
     * Copyright (c) 2016 Thomas Pornin <pornin@bolet.org>
     *
     * Permission is hereby granted, free of charge, to any person obtaining
     * a copy of this software and associated documentation files (the
     * "Software"), to deal in the Software without restriction, including
     * without limitation the rights to use, copy, modify, merge, publish,
     * distribute, sublicense, and/or sell copies of the Software, and to
     * permit persons to whom the Software is furnished to do so, subject to
     * the following conditions:
     *
     * The above copyright notice and this permission notice shall be
     * included in all copies or substantial portions of the Software.
     *
     * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
     * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
     * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
     * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS
     * BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
     * ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
     * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
     * SOFTWARE.
     */

    // (opcode, input wire, input wire). 0 = XOR, 1 = AND, 2 = XNOR.
    bytes private constant PROGRAM =
        hex"000604000903000906000904000807000e02000f06000b0a000f09000f03"
        hex"00130d00051100150400150800160200160e00170c00021a00191a00190d"
        hex"000e1a000b1e00091e011116011418002221011002002421010b1e01130f"
        hex"00272601121b002926010c1a010a1c002c2b010d19002e2b00232d00252f"
        hex"00282d002a2f00301700311d00321f00332000343501343600373901383a"
        hex"003b35003637003539013e3d003f37003640003a40013742004341003a43"
        hex"013c45003846004744003c40003c47004044004948014b16014418014002"
        hex"014a1e01470f013c1b01491a014c1c014819014b11014414014010014a0b"
        hex"014713013c1201490c014c0a01480d005c5d00575800525a005657004f59"
        hex"004f52005455004d50005354005d5e00596100636600515f005067005f6a"
        hex"005b6a00656b00626b00516c006e6f004e70006c7002696f02616d007172"
        hex"006673006473006072027178026877";

    bytes16 internal constant HEADER = 0x5441504e455401000000000800000008;
    uint32 internal constant REFERENCE_GATES = 416;

    struct SboxCircuit {
        bytes encoded;
        uint16 count;
    }

    function _referenceSbox(bool flipOutputForFf) internal pure returns (bytes memory netlist) {
        SboxCircuit memory circuit = SboxCircuit(new bytes(16 + (REFERENCE_GATES + 18) * 7), 0);
        for (uint256 i; i < 16; ++i) circuit.encoded[i] = HEADER[i];
        uint16[125] memory wires;
        for (uint16 i; i < 10; ++i) wires[i] = i;
        bytes memory program = PROGRAM;
        for (uint256 i; i < program.length; i += 3) {
            uint16 a = wires[uint8(program[i + 1])];
            uint16 b = wires[uint8(program[i + 2])];
            uint16 output;
            if (program[i] == 0x01) {
                output = _and(circuit, a, b);
            } else {
                output = _xor(circuit, a, b);
                if (program[i] == 0x02) output = _nand(circuit, output, output);
            }
            wires[10 + i / 3] = output;
        }

        uint8[8] memory outputIds = [uint8(118), 117, 122, 121, 120, 124, 123, 116];
        if (flipOutputForFf) {
            uint16 inputIsFf = 2;
            for (uint16 pin = 3; pin < 10; ++pin) inputIsFf = _and(circuit, inputIsFf, pin);
            wires[outputIds[0]] = _xor(circuit, wires[outputIds[0]], inputIsFf);
        }

        uint16[8] memory inverses;
        for (uint256 i; i < 8; ++i) {
            uint16 output = wires[outputIds[i]];
            inverses[i] = _nand(circuit, output, output);
        }
        for (uint256 i; i < 8; ++i) _nand(circuit, inverses[i], inverses[i]);

        netlist = circuit.encoded;
        uint256 usedBytes = 16 + uint256(circuit.count) * 7;
        assembly ("memory-safe") {
            mstore(netlist, usedBytes)
        }
    }

    function _setFirstOperand(bytes memory netlist, uint256 gate, uint24 inputWire) internal pure {
        uint256 offset = 16 + gate * 7;
        netlist[offset + 1] = bytes1(uint8(inputWire >> 16));
        netlist[offset + 2] = bytes1(uint8(inputWire >> 8));
        netlist[offset + 3] = bytes1(uint8(inputWire));
    }

    function _and(SboxCircuit memory circuit, uint16 a, uint16 b) private pure returns (uint16) {
        uint16 inverse = _nand(circuit, a, b);
        return _nand(circuit, inverse, inverse);
    }

    function _xor(SboxCircuit memory circuit, uint16 a, uint16 b) private pure returns (uint16) {
        uint16 both = _nand(circuit, a, b);
        uint16 left = _nand(circuit, a, both);
        uint16 right = _nand(circuit, b, both);
        return _nand(circuit, left, right);
    }

    function _nand(SboxCircuit memory circuit, uint16 a, uint16 b) private pure returns (uint16 signal) {
        uint256 offset = 16 + uint256(circuit.count) * 7;
        circuit.encoded[offset + 2] = bytes1(uint8(a >> 8));
        circuit.encoded[offset + 3] = bytes1(uint8(a));
        circuit.encoded[offset + 5] = bytes1(uint8(b >> 8));
        circuit.encoded[offset + 6] = bytes1(uint8(b));
        signal = 10 + circuit.count++;
    }
}

contract TapAesSboxVerifierTest is Test, TapAesSboxCircuitFixture {
    TapAesSboxVerifier private verifier;
    bytes32 private constant TRACK = keccak256("PoD-AES-SBox");

    function setUp() public {
        verifier = new TapAesSboxVerifier();
    }

    function testAcceptsFullNistAesSboxWithBoundedVerificationGas() public {
        bytes memory netlist = _referenceSbox(false);
        uint256 gasBefore = gasleft();
        (bytes32 hash, uint32 gates, uint32 depth, uint32 area) = verifier.verify(TRACK, netlist);
        uint256 verifyGas = gasBefore - gasleft();
        assertEq(gates, REFERENCE_GATES);
        assertGt(depth, 8);
        assertLt(depth, 100);
        assertEq(area, gates * 4);
        assertNotEq(hash, bytes32(0));
        assertLt(verifyGas, 700_000);
        emit log_named_uint("AES S-box full truth table verification gas", verifyGas);
        emit log_named_uint("AES reference NAND depth", depth);
        emit log_named_uint("AES verifier deployed bytecode size", address(verifier).code.length);
    }

    function testCanonicalHashTreatsNandOperandsAsCommutative() public view {
        bytes memory netlist = _referenceSbox(false);
        (bytes32 beforeHash, uint32 beforeGates, uint32 beforeDepth, uint32 beforeArea) = verifier.verify(TRACK, netlist);
        (netlist[19], netlist[22]) = (netlist[22], netlist[19]);
        (bytes32 afterHash, uint32 afterGates, uint32 afterDepth, uint32 afterArea) = verifier.verify(TRACK, netlist);
        assertEq(afterHash, beforeHash);
        assertEq(afterGates, beforeGates);
        assertEq(afterDepth, beforeDepth);
        assertEq(afterArea, beforeArea);
    }

    function testRejectsWrongTruthTableInOnlyTheFinalInputLane() public {
        bytes memory netlist = _referenceSbox(true);
        vm.expectRevert(abi.encodeWithSelector(TapAesSboxVerifier.WrongTruthTable.selector, 0));
        verifier.verify(TRACK, netlist);
    }

    function testRejectsWrongTrackHeaderOpcodeAndTrailingBytes() public {
        bytes memory netlist = _referenceSbox(false);
        vm.expectRevert(TapAesSboxVerifier.UnsupportedTrack.selector);
        verifier.verify(keccak256("PoD-Mul4x6"), netlist);

        netlist[15] = 0x07;
        vm.expectRevert(TapAesSboxVerifier.InvalidNetlist.selector);
        verifier.verify(TRACK, netlist);

        netlist[15] = 0x08;
        netlist[16] = 0x01;
        vm.expectRevert(TapAesSboxVerifier.InvalidNetlist.selector);
        verifier.verify(TRACK, netlist);

        netlist[16] = 0x00;
        bytes memory trailing = abi.encodePacked(netlist, bytes1(0));
        vm.expectRevert(TapAesSboxVerifier.InvalidNetlist.selector);
        verifier.verify(TRACK, trailing);
    }

    function testRejectsOversizeAndInsufficientOutputs() public {
        bytes memory oversized = abi.encodePacked(HEADER, new bytes((verifier.MAX_GATES() + 1) * 7));
        vm.expectRevert(TapAesSboxVerifier.InvalidNetlist.selector);
        verifier.verify(TRACK, oversized);

        bytes memory undersized = abi.encodePacked(HEADER, new bytes(7 * 7));
        vm.expectRevert(TapAesSboxVerifier.InvalidNetlist.selector);
        verifier.verify(TRACK, undersized);
    }

    function testFuzzRejectsCyclicOrForwardReferences(uint16 chosenGate, uint24 distance) public {
        uint256 gate = bound(chosenGate, 0, REFERENCE_GATES - 1);
        uint24 self = uint24(10 + gate);
        uint24 invalid = uint24(bound(distance, self, type(uint24).max));
        bytes memory netlist = _referenceSbox(false);
        _setFirstOperand(netlist, gate, invalid);
        vm.expectRevert(TapAesSboxVerifier.InvalidNetlist.selector);
        verifier.verify(TRACK, netlist);
    }
}
