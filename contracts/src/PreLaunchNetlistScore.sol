// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {INetlistScore} from "./interfaces/IProtocolAdapters.sol";

address constant XLAYER_TEST1_COLLECTION = address(bytes20(hex"0e91460d6823c711643e650a9a4c0cc21de41614"));

/// @notice Neutral, deterministic registration score for a single pre-launch collection.
/// @dev This baseline does not attest to individual netlists. The registry checks live NFT ownership.
contract PreLaunchNetlistScore is INetlistScore {
    uint16 public constant NEUTRAL_SCORE_BPS = 10_000;
    address public constant collection = XLAYER_TEST1_COLLECTION;

    error UnsupportedCollection(address candidate);

    function scoreBps(address candidate, uint256) external pure returns (uint16) {
        if (candidate != collection) revert UnsupportedCollection(candidate);
        return NEUTRAL_SCORE_BPS;
    }
}
