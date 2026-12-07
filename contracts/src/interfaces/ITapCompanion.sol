// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev Endorsement extension from the draft netlist-bound NFT proposal.
interface ITapCompanion {
    function endorse() external;
    function endorsedBy() external view returns (address);
    event Endorsed(address by);
}
