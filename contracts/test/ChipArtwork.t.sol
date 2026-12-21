// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ChipArtwork} from "../src/ChipArtwork.sol";

contract ChipArtworkTest is Test {
    ChipArtwork internal art = new ChipArtwork();

    /// @dev Decoding is intentionally test-only. Require a canonical Base64 round trip.
    function _decode(string memory data, string memory prefix) private pure returns (string memory) {
        bytes memory input = bytes(data);
        uint256 offset = bytes(prefix).length;
        uint256 n = (input.length - offset) / 4 * 3;
        if (input[input.length - 1] == "=") --n;
        if (input[input.length - 2] == "=") --n;
        bytes memory decoded = new bytes(n);
        uint256 bits;
        uint256 acc;
        uint256 j;
        for (uint256 i = offset; i < input.length && j < n; ++i) {
            uint256 c = uint8(input[i]);
            uint256 v = c >= 97 ? c - 71 : c >= 65 ? c - 65 : c >= 48 ? c + 4 : c == 43 ? 62 : 63;
            acc = (acc << 6) | v;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                decoded[j++] = bytes1(uint8(acc >> bits));
            }
        }
        assertEq(data, string.concat(prefix, vm.toBase64(decoded)));
        return string(decoded);
    }

    function _metadata(string memory token) private pure returns (string memory json, string memory svg) {
        json = _decode(token, "data:application/json;base64,");
        svg = _decode(vm.parseJsonString(json, ".image"), "data:image/svg+xml;base64,");
        assertEq(vm.indexOf(svg, "<svg "), 0);
        assertEq(vm.indexOf(svg, "</svg>"), bytes(svg).length - 6);
    }

    function testSerialAndGenerationArePinnedWithoutWalletOrNetworkDependencies() public view {
        string memory token = art.uri(421, 3, 2, 1, 2104, 625600);
        assertEq(token, art.uri(421, 3, 2, 1, 2104, 625600));
        assertNotEq(keccak256(bytes(token)), keccak256(bytes(art.uri(422, 3, 2, 1, 2104, 625600))));
        assertNotEq(keccak256(bytes(token)), keccak256(bytes(art.uri(421, 3, 2, 2, 2104, 625600))));
        (string memory json, string memory svg) = _metadata(token);
        assertEq(vm.parseJsonString(json, ".name"), "SiliconZero Chip #421");
        assertEq(vm.parseJsonString(json, ".attributes[0].value"), "25nm");
        assertEq(vm.parseJsonString(json, ".attributes[1].value"), "M");
        assertEq(vm.parseJsonUint(json, ".attributes[2].value"), 1);
        assertEq(vm.parseJsonString(json, ".attributes[3].value"), "OPEN");
        assertEq(vm.parseJsonString(json, ".attributes[4].value"), "2104");
        assertLt(vm.indexOf(json, '"value":625.6}'), type(uint256).max);
        assertLt(vm.indexOf(svg, ">625.6</text>"), type(uint256).max);
        assertEq(vm.indexOf(svg, "<script"), type(uint256).max);
        assertEq(vm.indexOf(svg, 'href="http'), type(uint256).max);
    }

    function testOpenBlackboxAndLegacyLabels() public view {
        (string memory json, string memory svg) = _metadata(art.uri(17, 5, 0, 2, 0, 1000004));
        assertEq(vm.parseJsonString(json, ".attributes[0].value"), "2nm");
        assertEq(vm.parseJsonString(json, ".attributes[1].value"), "Legacy");
        assertEq(vm.parseJsonString(json, ".attributes[4].value"), "Standalone");
        assertLt(vm.indexOf(svg, "BLACKBOX / Legacy / G2"), type(uint256).max);
        assertLt(vm.indexOf(svg, ">1000.004</text>"), type(uint256).max);
        (, svg) = _metadata(art.uri(42, 0, 1, 1, 421, 100000));
        assertLt(vm.indexOf(svg, "OPEN / S / G1"), type(uint256).max);
        assertLt(vm.indexOf(svg, ">100</text>"), type(uint256).max);
    }

    function testInvalidProcessAndEdition() public {
        vm.expectRevert(ChipArtwork.UnknownRecipe.selector);
        art.uri(1, 6, 1, 1, 1, 1);
        vm.expectRevert(ChipArtwork.UnknownRecipe.selector);
        art.uri(1, 0, 3, 1, 1, 1);
    }

    /// @dev Set SHOW_CHIP_PREVIEWS=true and run forge test --match-test testRenderSamples -vv.
    function testRenderSamples() public {
        string memory small = art.uri(421, 3, 1, 1, 2104, 320000);
        string memory medium = art.uri(422, 3, 2, 1, 2104, 625600);
        string memory dark = art.uri(423, 4, 1, 1, 2089, 600000);
        assertNotEq(keccak256(bytes(small)), keccak256(bytes(medium)));
        assertNotEq(keccak256(bytes(medium)), keccak256(bytes(dark)));
        if (vm.envOr("SHOW_CHIP_PREVIEWS", false)) {
            emit log_named_string("CHIP_25_S", small);
            emit log_named_string("CHIP_25_M", medium);
            emit log_named_string("CHIP_7_S", dark);
        }
    }
}
