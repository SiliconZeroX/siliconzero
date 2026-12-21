// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {XLAYER_TEST1_COLLECTION} from "./PreLaunchNetlistScore.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {TEST1_BOARD_TABLE, TEST1_DIRECTORY_HASH} from "./Test1BoardTable.sol";

interface IV2Consumer {
    function boardRules() external view returns (address);
}

/// @notice Immutable Test1 catalog and shared V2 weight index for the original X Layer Registry.
/// @dev The Registry calls the three pools *before* writing a registration. Its last callback
///      stages one ID. Observe its final state on the next read, including in the same block.
contract Test1BoardRulesV2 {
    TCT1MotherboardRegistry public constant REGISTRY =
        TCT1MotherboardRegistry(0x21f89cF1622a10E4795D689E81109B558118c09B);
    bytes32 public constant DIRECTORY_HASH = TEST1_DIRECTORY_HASH;

    error InvalidRegistry();
    error InvalidBatch();
    error InvalidCallback();

    // A nonzero entry represents a known registration, even for a zero-weight excluded ID.
    mapping(uint256 => uint256) private indexedPlusOne;
    mapping(uint256 => uint256) private eligibleBits;
    uint256 private tracked;
    uint256 private eligible;
    uint256 private total;
    uint256 private pendingId;
    uint32 private pendingVersion;
    uint64 private pendingWeight;

    event BoardsImported(uint256 added, uint256 indexedCount, uint256 registeredWeight);

    constructor() {
        if (
            block.chainid != 196 || address(REGISTRY).code.length == 0
                || address(REGISTRY.collection()) != XLAYER_TEST1_COLLECTION
        ) revert InvalidRegistry();
    }

    /// @notice Catalog values before any registration check. Zeroes mean no eligible design.
    function profileOf(uint256 tokenId) public pure returns (uint16 gates, uint8 slots) {
        if (tokenId == 0 || tokenId > 10_000) return (0, 0);
        return _profile(TEST1_BOARD_TABLE, tokenId);
    }

    function _profile(bytes memory table, uint256 tokenId) private pure returns (uint16 gates, uint8 slots) {
        if (tokenId == 0 || tokenId > 10_000) return (0, 0);
        uint256 offset = (tokenId - 1) * 2;
        uint16 entry = uint16(uint8(table[offset])) << 8 | uint8(table[offset + 1]);
        return (entry >> 3, uint8(entry & 7));
    }

    // A transfer does not notify the Registry. A stale registration is unclaimable immediately,
    // and its reserved weight is removed by syncBoard, unregister or the next owner's softStake.
    function totals() public view returns (uint256 count, uint256 valid, uint256 weight) {
        (count, valid, weight) = (tracked, eligible, total);
        if (_pendingKnown()) {
            ++count;
            if (pendingWeight != 0) ++valid;
            weight += pendingWeight;
        }
    }

    function _wired() private view returns (bool) {
        address m = address(REGISTRY.miningPool());
        address d = address(REGISTRY.dividendPool());
        address v = address(REGISTRY.externalDividendPool());
        return m != address(0) && d != address(0) && v != address(0)
            && IV2Consumer(m).boardRules() == address(this) && IV2Consumer(d).boardRules() == address(this)
            && IV2Consumer(v).boardRules() == address(this);
    }

    function ready() external view returns (bool) {
        (uint256 count,,) = totals();
        return _wired() && count == REGISTRY.registeredCount();
    }

    /// @dev A launch-only check. Transfers do not notify the Registry, so the registered
    ///      denominator alone cannot prove that a threshold of distinct boards is still active.
    function hasActiveBoards(uint256 minimum) external view returns (bool) {
        if (minimum == 0) return true;
        if (_pendingKnown() && pendingWeight != 0 && REGISTRY.activeHolder(pendingId) != address(0)) {
            if (--minimum == 0) return true;
        }
        for (uint256 word; word < 40; ++word) {
            uint256 bits = eligibleBits[word];
            while (bits != 0) {
                uint256 bit = Math.log2(bits);
                if (REGISTRY.activeHolder((word << 8) + bit + 1) != address(0) && --minimum == 0) return true;
                bits ^= uint256(1) << bit;
            }
        }
        return false;
    }

    function _pendingKnown() private view returns (bool) {
        return pendingVersion != 0 && REGISTRY.registrationVersion(pendingId) == pendingVersion
            && REGISTRY.isKnown(pendingId);
    }

    function _add(uint256 id, uint256 weight) private {
        indexedPlusOne[id] = weight + 1;
        ++tracked;
        if (weight != 0) {
            ++eligible;
            eligibleBits[(id - 1) >> 8] |= uint256(1) << ((id - 1) & 255);
        }
        total += weight;
    }

    function _flush() private {
        if (_pendingKnown()) _add(pendingId, pendingWeight);
        pendingVersion = 0;
    }

    /// @notice Anyone can import pre-binding registrations in bounded batches. No owner signatures.
    /// @dev Only the Registry is authoritative. Duplicate, unknown and stale IDs cannot inflate totals.
    function importBoards(uint256[] calldata ids) external {
        if (!_wired()) revert InvalidRegistry();
        if (ids.length == 0 || ids.length > 128) revert InvalidBatch();
        _flush();
        uint256 beforeCount = tracked;
        bytes memory table = TEST1_BOARD_TABLE;
        for (uint256 i; i < ids.length; ++i) {
            uint256 id = ids[i];
            if (indexedPlusOne[id] != 0 || REGISTRY.activeHolder(id) == address(0)) continue;
            (uint16 gates,) = _profile(table, id);
            _add(id, uint256(gates) * 10_000);
        }
        emit BoardsImported(tracked - beforeCount, tracked, total);
    }

    /// @notice Called last, after all three ledgers have settled against the same old denominator.
    function stageChange(uint256 id, uint32 nextVersion) external {
        if (msg.sender != address(REGISTRY.externalDividendPool()) || nextVersion == 0) revert InvalidCallback();
        _flush();
        uint256 entry = indexedPlusOne[id];
        if (entry != 0) {
            delete indexedPlusOne[id];
            --tracked;
            if (entry > 1) {
                --eligible;
                eligibleBits[(id - 1) >> 8] &= ~(uint256(1) << ((id - 1) & 255));
            }
            total -= entry - 1;
        }
        (uint16 gates,) = profileOf(id);
        pendingId = id;
        pendingVersion = nextVersion;
        pendingWeight = uint64(gates) * 10_000;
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
