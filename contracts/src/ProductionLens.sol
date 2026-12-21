// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IGameplayModule} from "./GameplayModuleRegistry.sol";

interface IProductionFab {
    function mpwInfo(uint256 tokenId) external view returns (address, uint8, uint16, uint16, bool);
    function usedSlots(uint256 tokenId) external view returns (uint256);
}

/// @notice Read-only production availability. Outputs do not override checks performed by the fab.
contract ProductionLens is IGameplayModule {
    bytes32 public constant MODULE_ID = keccak256("siliconzero.production-lens");
    address public immutable fab;
    uint64 public immutable version;
    bytes32 private immutable fabCodeHash;

    error InvalidContext();

    constructor(address engine, uint64 revision) {
        if (engine.code.length == 0 || revision == 0) revert InvalidContext();
        fab = engine;
        fabCodeHash = engine.codehash;
        version = revision;
    }

    function moduleInfo() external view override returns (address, bytes32, uint64) {
        if (fab.codehash != fabCodeHash) revert InvalidContext();
        return (fab, MODULE_ID, version);
    }

    function utilization(uint256 tokenId)
        external
        view
        returns (uint8 capacity, uint256 used, uint256 available, bool rentable)
    {
        if (fab.codehash != fabCodeHash) revert InvalidContext();
        (address holder, uint8 slots,,, bool open) = IProductionFab(fab).mpwInfo(tokenId);
        capacity = holder == address(0) ? 0 : slots;
        used = IProductionFab(fab).usedSlots(tokenId);
        // Transfer can invalidate the board while an earlier order still occupies its slot.
        available = capacity > used ? capacity - used : 0;
        rentable = open && available != 0;
    }
}
