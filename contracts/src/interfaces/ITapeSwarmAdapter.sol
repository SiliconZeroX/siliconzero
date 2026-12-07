// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev SiliconZero adapter boundary for a verified external BEM source.
interface ITapeSwarmAdapter {
    function submitExternalSwarmBounty(bytes32 externalId, bytes32 trackId, bytes calldata proof) external;
    function routeExternalBemToVault(uint256 amount) external;
}
