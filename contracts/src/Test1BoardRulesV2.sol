// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {XLAYER_TEST1_COLLECTION} from "./PreLaunchNetlistScore.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {TEST1_BOARD_TABLE, TEST1_DIRECTORY_HASH} from "./Test1BoardTable.sol";

/// @notice Read-only Test1 rules for the original X Layer registry. No migration or second stake.
/// @dev The directory fixes design and rarity only. The registry still checks live NFT ownership.
///      This view does not modify legacy totals, settlement callbacks, MPW listings or reward pools.
///      Consumers must account for V2 weights separately from the registry's V1 denominator.
contract Test1BoardRulesV2 {
    TCT1MotherboardRegistry public constant REGISTRY =
        TCT1MotherboardRegistry(0x21f89cF1622a10E4795D689E81109B558118c09B);
    bytes32 public constant DIRECTORY_HASH = TEST1_DIRECTORY_HASH;

    error InvalidRegistry();

    constructor() {
        if (
            block.chainid != 196 || address(REGISTRY).code.length == 0
                || address(REGISTRY.collection()) != XLAYER_TEST1_COLLECTION
        ) revert InvalidRegistry();
    }

    /// @notice Catalog values before any registration check. Zeroes mean no eligible design.
    function profileOf(uint256 tokenId) public pure returns (uint16 gates, uint8 slots) {
        if (tokenId == 0 || tokenId > 10_000) return (0, 0);
        bytes memory table = TEST1_BOARD_TABLE;
        uint256 offset = (tokenId - 1) * 2;
        uint16 entry = uint16(uint8(table[offset])) << 8 | uint8(table[offset + 1]);
        return (entry >> 3, uint8(entry & 7));
    }

    /// @notice Raw NAND + LATCH scaled by 10,000, only while the registered holder owns the NFT.
    function genesisHashrate(uint256 tokenId) external view returns (uint256) {
        (uint16 gates,) = profileOf(tokenId);
        if (gates == 0 || REGISTRY.activeHolder(tokenId) == address(0)) return 0;
        return uint256(gates) * 10_000;
    }

    /// @notice Replace only slot capacity with rarity. Yield, fees and opt-in stay with the registry.
    function mpwInfo(uint256 tokenId)
        external
        view
        returns (address holder, uint8 slots, uint16 yieldBps, uint16 feeBps, bool open)
    {
        (, slots) = profileOf(tokenId);
        if (slots == 0) return (address(0), 0, 0, 0, false);
        (holder,, yieldBps, feeBps, open) = REGISTRY.mpwInfo(tokenId);
        if (holder == address(0)) return (address(0), 0, 0, 0, false);
    }
}
