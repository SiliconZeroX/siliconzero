// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @notice Stateless nameplate for a chip's immutable production terms.
/// @dev The artwork is a stylized die, not a netlist proof or a report of live earnings.
contract ChipArtwork {
    using Strings for uint256;

    error UnknownRecipe();

    function uri(uint256 id, uint8 node, uint8 lanes, uint32 generation, uint256 board, uint256 baseHashMilli)
        external
        pure
        returns (string memory)
    {
        if (node > 5 || lanes > 2) revert UnknownRecipe();
        uint8[6] memory nm = [180, 130, 55, 25, 7, 2];
        string memory process = string.concat(uint256(nm[node]).toString(), "nm");
        string memory edition = lanes == 0 ? "Legacy" : lanes == 1 ? "S" : "M";
        string memory serial = id.toString();
        string memory gen = uint256(generation).toString();
        string memory kind = node < 4 ? "OPEN" : "BLACKBOX";
        string memory svg = string.concat(
            _plate(node < 4),
            _die(lanes, uint256(keccak256(abi.encode(id, board, generation)))),
            _label(process, edition, gen, kind, serial, baseHashMilli)
        );
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(
                bytes(
                    string.concat(
                        '{"name":"SiliconZero Chip #',
                        serial,
                        '","description":"SiliconZero production record. Base H/s is game weight, not current output.",',
                        '"attributes":[{"trait_type":"Process","value":"',
                        process,
                        '"},{"trait_type":"Edition","value":"',
                        edition,
                        '"},{"trait_type":"Generation","value":',
                        gen,
                        '},{"trait_type":"Design","value":"',
                        kind,
                        '"},{"trait_type":"Test1","value":"',
                        board == 0 ? "Standalone" : board.toString(),
                        '"},{"trait_type":"Base H/s","value":',
                        _rate(baseHashMilli),
                        '}],"image":"data:image/svg+xml;base64,',
                        Base64.encode(bytes(svg)),
                        '"}'
                    )
                )
            )
        );
    }

    function _rate(uint256 milli) private pure returns (string memory) {
        uint256 rem = milli % 1000;
        string memory integer = (milli / 1000).toString();
        if (rem == 0) return integer;
        string memory point = rem < 10 ? ".00" : rem < 100 ? ".0" : ".";
        if (rem % 100 == 0) rem /= 100;
        else if (rem % 10 == 0) rem /= 10;
        return string.concat(integer, point, rem.toString());
    }

    function _plate(bool open) private pure returns (string memory) {
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="768" height="768" viewBox="0 0 768 768" color="',
            open ? "#62e2f6" : "#ff9461",
            '"><defs><radialGradient id="a"><stop stop-color="currentColor" stop-opacity=".26"/><stop offset="1" stop-opacity="0"/></radialGradient>',
            '<linearGradient id="b"><stop stop-color="#34526b"/><stop offset=".56" stop-color="#0b1520"/><stop offset=".565" stop-color="#698095"/><stop offset="1" stop-color="#122130"/></linearGradient>',
            '<pattern id="c" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 1H6V6H0Z" fill="currentColor" opacity=".32"/></pattern>',
            '<pattern id="d" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#283d51"/></pattern>',
            '<g id="p"><path d="M12 13H328" stroke="#f9c674" stroke-width="10" stroke-dasharray="6 4"/>',
            '<path d="M55 19V34L82 61V71M85 19V30L99 44H135L151 60V80M195 19V58L180 73M225 19V41L240 56H275M285 19V32L302 49V88" stroke="currentColor" fill="none" stroke-width="2"/>',
            '<path d="M20 26H320" stroke="currentColor" stroke-width="3" stroke-dasharray="1 4"/></g></defs>',
            '<path fill="#060d17" d="M0 0H768V768H0Z"/><path fill="url(#d)" opacity=".4" d="M0 96H768V592H0Z"/>',
            '<ellipse cx="384" cy="352" rx="384" ry="320" fill="url(#a)"/>',
            '<path fill="url(#b)" stroke="#6888a1" d="M82 386V410L422 553 687 288V264L422 529Z"/>',
            '<g transform="matrix(1 .42 -.78 .78 347 121)"><path d="M0 0H340V340H0Z" fill="#0d1c2b" stroke="currentColor" stroke-width="2"/>',
            '<use xlink:href="#p"/><use xlink:href="#p" transform="rotate(90 170 170)"/><use xlink:href="#p" transform="rotate(180 170 170)"/><use xlink:href="#p" transform="rotate(270 170 170)"/>'
        );
    }

    function _die(uint8 lanes, uint256 seed) private pure returns (string memory) {
        return string.concat(
            '<g stroke="currentColor"><path d="M46 46H294V294H46Z" fill="url(#c)"/>',
            '<path d="M60 164H277M92 46V294M250 46V294" stroke="#060d17" stroke-width="7"/>',
            '<path d="M92 46V136L108 152H234L250 136V46M170 294V247L186 231" stroke-width="2" fill="none"/>',
            '<path d="M57 62H82V133H57ZM261 189H283V276H261Z" fill="#20394c"/>',
            '<path d="M104 103V85H121M220 85H237V103M104 236V254H121M220 254H237V236" stroke-width="2" fill="none"/>',
            '<path d="M112 266H229" stroke="#ffd185" stroke-width="8" stroke-dasharray="',
            (seed % 12 + 2).toString(),
            ' 4 2 3" stroke-dashoffset="',
            (seed % 29).toString(),
            '"/><rect x="111" y="94" width="119" height="152" fill="#081520"/>',
            '<path fill="url(#c)" d="M120 104H221V236H120Z"/>',
            lanes == 2 ? '<path d="M118 170H223" stroke="#081520" stroke-width="12"/><path d="M118 170H223"/>' : "",
            '<path d="M70 170H38V135M275 158V87H303" fill="none" stroke="#ffc16a" stroke-width="2"/>',
            '<path d="M60 185V254M276 58V130" stroke-width="13" stroke-dasharray="',
            (seed >> 8 & 7).toString(),
            ' 2 3 3"/></g></g>'
        );
    }

    function _label(
        string memory process,
        string memory edition,
        string memory gen,
        string memory kind,
        string memory serial,
        uint256 rate
    ) private pure returns (string memory) {
        return string.concat(
            '<g font-family="Consolas,monospace" fill="#eaf6ff">',
            '<g transform="translate(44 32)" stroke-width="3.6" fill="none"><path d="M5 24V11L12 4H26M30 11V24L23 31H9" stroke="#eaf6ff"/><path d="M1 33L11 23H19L21 21L13 13L15 11H23L33 1" stroke="currentColor"/></g>',
            '<text x="88" y="61" font-family="Arial,sans-serif" letter-spacing="-1" font-size="33" font-weight="bold">Silicon<tspan fill="currentColor">Zero</tspan></text>',
            '<text x="724" y="63" font-size="25" text-anchor="end">CHIP #',
            serial,
            "</text>",
            '<path d="M44 120V96H68M700 96H724V120M44 568V592H68M700 592H724V568" stroke="currentColor" stroke-width="2" fill="none"/>',
            '<text x="44" y="672" font-family="Arial,sans-serif" letter-spacing="-2" font-size="68" font-weight="bold">',
            process,
            '</text><text x="44" y="720" font-size="25" fill="currentColor">',
            kind,
            " / ",
            edition,
            " / G",
            gen,
            '</text><text x="724" y="672" font-size="48" text-anchor="end">',
            _rate(rate),
            '</text><text x="724" y="720" font-size="24" text-anchor="end" fill="#94abbd">BASE H/s</text></g></svg>'
        );
    }
}
