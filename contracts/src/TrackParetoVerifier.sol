// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IParetoVerifier} from "./interfaces/IProtocolAdapters.sol";

/// @notice Enables independently reviewed tracks without changing existing validation rules or the PoAD contract.
contract TrackParetoVerifier is IParetoVerifier, Ownable {
    mapping(bytes32 => IParetoVerifier) public verifiers;

    error InvalidVerifier();
    error TrackAlreadyConfigured();
    error UnsupportedTrack();

    event TrackVerifierConfigured(bytes32 indexed track, address indexed verifier);

    constructor(address administrator) Ownable(administrator) {}

    function configureTrack(bytes32 track, IParetoVerifier verifier) external onlyOwner {
        if (track == bytes32(0) || address(verifier) == address(this) || address(verifier).code.length == 0) {
            revert InvalidVerifier();
        }
        if (address(verifiers[track]) != address(0)) revert TrackAlreadyConfigured();
        verifiers[track] = verifier;
        emit TrackVerifierConfigured(track, address(verifier));
    }

    function verify(bytes32 track, bytes calldata netlist)
        external
        view
        returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area)
    {
        IParetoVerifier verifier = verifiers[track];
        if (address(verifier) == address(0)) revert UnsupportedTrack();
        return verifier.verify(track, netlist);
    }
}
