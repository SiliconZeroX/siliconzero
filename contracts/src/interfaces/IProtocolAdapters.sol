// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface INetlistScore {
    function scoreBps(address collection, uint256 tokenId) external view returns (uint16);
}

interface IBemStaking {
    function isStaking(address account) external view returns (bool);
}

interface IParetoVerifier {
    function verify(bytes32 track, bytes calldata netlist)
        external
        view
        returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area);
}

interface IEntropy {
    function request(uint256 jobId) external;
    function result(uint256 jobId) external view returns (bool ready, uint256 roll, bytes32 auditCommitment);
}
