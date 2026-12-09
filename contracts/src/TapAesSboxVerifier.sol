// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IParetoVerifier} from "./interfaces/IProtocolAdapters.sol";

/// @notice Exhaustive verifier for the FIPS 197 AES forward S-box, encoded as tapnet/1 NAND records.
/// @dev Each signal is one word: bit x holds the output for byte x, covering all 256 assignments.
contract TapAesSboxVerifier is IParetoVerifier {
    bytes32 public constant TRACK = keccak256("PoD-AES-SBox");
    uint256 public constant MAX_GATES = 768;
    uint256 private constant PINS = 8;
    uint256 private constant FIRST_GATE = PINS + 2;
    uint256 private constant HEADER_SIZE = 16;
    uint256 private constant RECORD_SIZE = 7;
    bytes16 private constant HEADER = 0x5441504e455401000000000800000008;

    error UnsupportedTrack();
    error InvalidNetlist();
    error WrongTruthTable(uint256 outputPin);

    function verify(bytes32 track, bytes calldata netlist)
        external
        pure
        returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area)
    {
        if (track != TRACK) revert UnsupportedTrack();
        if (netlist.length < HEADER_SIZE || bytes16(netlist[:HEADER_SIZE]) != HEADER
            || (netlist.length - HEADER_SIZE) % RECORD_SIZE != 0) revert InvalidNetlist();
        uint256 gateCount = (netlist.length - HEADER_SIZE) / RECORD_SIZE;
        if (gateCount < PINS || gateCount > MAX_GATES) revert InvalidNetlist();

        uint256 signalCount = FIRST_GATE + gateCount;
        uint256[] memory signals = new uint256[](signalCount);
        uint32[] memory depths = new uint32[](signalCount);
        bytes32[] memory hashes = new bytes32[](signalCount);
        signals[1] = type(uint256).max;
        uint256[PINS] memory inputs = _inputMasks();
        for (uint256 pin; pin < PINS; ++pin) signals[pin + 2] = inputs[pin];
        for (uint256 i; i < FIRST_GATE; ++i) hashes[i] = keccak256(abi.encode(uint8(0), i));

        for (uint256 i = FIRST_GATE; i < signalCount; ++i) {
            uint256 offset = HEADER_SIZE + (i - FIRST_GATE) * RECORD_SIZE;
            uint256 opcode;
            uint256 a;
            uint256 b;
            assembly ("memory-safe") {
                // Only the first seven bytes, a complete record, enter the decoder.
                let record := shr(200, calldataload(add(netlist.offset, offset)))
                opcode := shr(48, record)
                a := and(shr(24, record), 0xffffff)
                b := and(record, 0xffffff)
            }
            if (opcode != 0 || a >= i || b >= i) revert InvalidNetlist();

            // Gate and source IDs are now in bounds, and no depth exceeds MAX_GATES.
            assembly ("memory-safe") {
                let dst := add(0x20, shl(5, i))
                let left := add(0x20, shl(5, a))
                let right := add(0x20, shl(5, b))
                mstore(add(signals, dst), not(and(mload(add(signals, left)), mload(add(signals, right)))))

                let depthA := mload(add(depths, left))
                let depthB := mload(add(depths, right))
                if lt(depthA, depthB) { depthA := depthB }
                mstore(add(depths, dst), add(1, depthA))

                let hashA := mload(add(hashes, left))
                let hashB := mload(add(hashes, right))
                if gt(hashA, hashB) {
                    let swap := hashA
                    hashA := hashB
                    hashB := swap
                }
                // Temporary memory encodes the NAND tag and the canonical operand order.
                let scratch := mload(0x40)
                mstore(scratch, 1)
                mstore(add(scratch, 0x20), hashA)
                mstore(add(scratch, 0x40), hashB)
                mstore(add(hashes, dst), keccak256(scratch, 0x60))
            }
        }

        uint256[PINS] memory expected = _sboxMasks();
        bytes32[PINS] memory outputs;
        uint256 firstOutput = signalCount - PINS;
        for (uint256 pin; pin < PINS; ++pin) {
            uint256 index = firstOutput + pin;
            if (signals[index] != expected[pin]) revert WrongTruthTable(pin);
            outputs[pin] = hashes[index];
            if (depths[index] > depth) depth = depths[index];
        }

        structuralHash = keccak256(abi.encode(TRACK, outputs));
        gates = uint32(gateCount);
        // Four transistors per two-input CMOS NAND is the track's area proxy.
        area = uint32(gateCount * 4);
    }

    function _inputMasks() private pure returns (uint256[PINS] memory) {
        return [
            uint256(0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa),
            0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc,
            0xf0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0,
            0xff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00ff00,
            0xffff0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff0000ffff0000,
            0xffffffff00000000ffffffff00000000ffffffff00000000ffffffff00000000,
            0xffffffffffffffff0000000000000000ffffffffffffffff0000000000000000,
            0xffffffffffffffffffffffffffffffff00000000000000000000000000000000
        ];
    }

    // FIPS 197-upd1, Table 4. Mask i has the ith (LSB-first) output bit of SBox(x) at bit x.
    function _sboxMasks() private pure returns (uint256[PINS] memory) {
        return [
            uint256(0x4f1ead396f247a0410bdb210c006eab568ab4bfa8acb7a13b14ede67096c6eed),
            0xc870974094ead8a96a450b2ef33486b4e61a4c5e97816f7a7bae007d4c53fc7d,
            0xac39b6c0d6ce2efc577d64e03b0c3ffb23a869a2a428c424a16387fb3b48b4c6,
            0x4e9ddb76c892fb1be9da849cf6ac6c1b2568ea2effa8527d109020a2193d586a,
            0xf210a3aece472e532624b286bc48ecb4f7f17a494ce30f58c2b0f97752b8b11e,
            0x54b248130b4f256f7d8dcc4706319e086bc2aa4e0d787aa4f8045f7b6d98dd7f,
            0x21e0b833255917823f6bcb91b30db559e4851b3bf3ab2560980a3cc2c2fdb4ff,
            0x52379de7b844e3e14cb3770196ca0329e7bac28f866aac825caa2ec7bf977090
        ];
    }
}
