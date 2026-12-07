// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IParetoVerifier} from "./interfaces/IProtocolAdapters.sol";

/// @notice Exhaustive verifier for an unsigned 4-by-6 multiplier encoded as tapnet/1 NAND records.
/// @dev Four 256-bit words carry all 1,024 input assignments in parallel. Area is a NAND transistor-count proxy.
contract TapMul4x6Verifier is IParetoVerifier {
    bytes32 public constant TRACK = keccak256("PoD-Mul4x6");
    uint256 public constant MAX_GATES = 384;
    uint256 private constant PINS = 10;
    uint256 private constant FIRST_GATE = PINS + 2;
    bytes8 private constant HEADER = 0x5441504e45540100;

    error UnsupportedTrack();
    error InvalidNetlist();
    error WrongTruthTable(uint256 outputPin);

    function verify(bytes32 track, bytes calldata netlist)
        external pure returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area)
    {
        if (track != TRACK) revert UnsupportedTrack();
        if (netlist.length < 16 || bytes8(netlist[0:8]) != HEADER || bytes4(netlist[8:12]) != bytes4(uint32(PINS))
            || bytes4(netlist[12:16]) != bytes4(uint32(PINS)) || (netlist.length - 16) % 7 != 0) {
            revert InvalidNetlist();
        }
        uint256 gateCount = (netlist.length - 16) / 7;
        if (gateCount < PINS || gateCount > MAX_GATES) revert InvalidNetlist();

        uint256 signalCount = FIRST_GATE + gateCount;
        uint256[4][] memory signals = new uint256[4][](signalCount);
        uint32[] memory depths = new uint32[](signalCount);
        bytes32[] memory hashes = new bytes32[](signalCount);
        for (uint256 word; word < 4; ++word) signals[1][word] = type(uint256).max;
        for (uint256 pin; pin < PINS; ++pin) {
            signals[pin + 2] = _inputPin(pin);
        }
        for (uint256 i; i < FIRST_GATE; ++i) {
            hashes[i] = keccak256(abi.encode(uint8(0), i));
        }

        for (uint256 i = FIRST_GATE; i < signalCount; ++i) {
            uint256 offset = 16 + (i - FIRST_GATE) * 7;
            if (netlist[offset] != 0x00) revert InvalidNetlist();
            uint24 a = uint24(bytes3(netlist[offset + 1:offset + 4]));
            uint24 b = uint24(bytes3(netlist[offset + 4:offset + 7]));
            if (a >= i || b >= i) revert InvalidNetlist();
            for (uint256 word; word < 4; ++word) signals[i][word] = ~(signals[a][word] & signals[b][word]);
            depths[i] = 1 + (depths[a] > depths[b] ? depths[a] : depths[b]);
            (bytes32 left, bytes32 right) = hashes[a] < hashes[b] ? (hashes[a], hashes[b]) : (hashes[b], hashes[a]);
            hashes[i] = keccak256(abi.encode(uint8(1), left, right));
        }

        uint256[4][PINS] memory expected = _products();
        bytes32[PINS] memory outputs;
        uint256 firstOutput = signalCount - PINS;
        for (uint256 pin; pin < PINS; ++pin) {
            uint256 index = firstOutput + pin;
            for (uint256 word; word < 4; ++word) {
                if (signals[index][word] != expected[pin][word]) revert WrongTruthTable(pin);
            }
            outputs[pin] = hashes[index];
            if (depths[index] > depth) depth = depths[index];
        }

        structuralHash = keccak256(abi.encode(TRACK, outputs));
        gates = uint32(gateCount);
        area = uint32(gateCount * 4);
    }

    function _inputPin(uint256 pin) private pure returns (uint256[4] memory mask) {
        if (pin < 8) {
            uint256 run = 1 << pin;
            uint256 ones = (1 << run) - 1;
            uint256 pattern;
            for (uint256 offset = run; offset < 256; offset += 2 * run) pattern |= ones << offset;
            return [pattern, pattern, pattern, pattern];
        }
        for (uint256 word; word < 4; ++word) {
            if (word & (1 << (pin - 8)) != 0) mask[word] = type(uint256).max;
        }
    }

    function _products() private pure returns (uint256[4][PINS] memory outputs) {
        for (uint256 input; input < 1 << PINS; ++input) {
            uint256 product = (input & 15) * (input >> 4);
            uint256 word = input >> 8;
            uint256 bit = 1 << (input & 255);
            for (uint256 pin; pin < PINS; ++pin) {
                if (product & (1 << pin) != 0) outputs[pin][word] |= bit;
            }
        }
    }
}
