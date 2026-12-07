// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev Optional evaluation extension from the draft netlist-bound NFT proposal.
interface ITapNetlistEval {
    function evalOf(uint256 tokenId, bytes calldata inputs) external view returns (bytes memory outputs);
    function stepOf(uint256 tokenId, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);
    function evalFile(bytes32 netlistHash, bytes calldata inputs) external view returns (bytes memory outputs);
    function stepFile(bytes32 netlistHash, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);
}
