// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IProbeEntropy {
    /// @notice Queue an arena request for future authenticated randomness and return its certification deadline.
    function requestProbe(bytes32 jobId) external returns (uint64 deadline);

    /// @notice Return a stable derived roll only if the assigned epoch was certified before the deadline.
    function probeEntropyResult(bytes32 jobId) external view returns (bool ready, uint256 roll);
}
