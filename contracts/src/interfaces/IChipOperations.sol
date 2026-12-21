// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IGameplayModule} from "../GameplayModuleRegistry.sol";

/// @notice Read-only contract between future operating modules and clients.
/// @dev A quote is NOT a grant of settlement rights. Use module id + revision and bind
/// the observed chip context to any later action. No user-supplied state is authoritative.
interface IChipOperations is IGameplayModule {
    enum Mode { Off, Eco, Standard, Performance, Extreme, Repair }

    struct Condition {
        uint16 health; // Hundredths of a standard day.
        uint8 heat;
        bool repaired;
    }

    struct Forecast {
        Condition next;
        Mode applied;
        uint32 effectiveBps;
        uint256 expenseMilli;
    }

    function context(uint256 chipId) external view returns (address holder, bytes32 checkpoint);
    function preview(uint256 chipId, Condition calldata state, Mode requested) external view returns (Forecast memory);
}
