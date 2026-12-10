// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BLS2} from "./vendor/drand/BLS2.sol";

/// @notice Permissionless registry for genuine League of Entropy Quicknet beacons on X Layer testnet.
/// @dev Verification follows Randamu's MIT QuicknetRegistry at commit 11af179a8287d978659aae07adb66aa60f64b8a6.
contract XLayerQuicknetRegistry {
    bytes32 public constant DRAND_CHAIN_HASH = 0x52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971;
    uint256 private constant GENESIS_TIME = 1_692_803_367;
    uint256 private constant PERIOD = 3;
    string private constant DST = "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";

    mapping(uint64 => bytes32) public roundRandomness;
    mapping(uint64 => uint64) public provenAt;

    error WrongChain();
    error InvalidRound();
    error PrematureRound();
    error AlreadyProven();
    error InvalidSignature();

    event RoundProven(uint64 indexed roundNumber, bytes32 indexed randomness, bytes signature);

    constructor() {
        if (block.chainid != 1952) revert WrongChain();
    }

    function roundPublishTime(uint64 roundNumber) public pure returns (uint256) {
        if (roundNumber == 0) revert InvalidRound();
        return GENESIS_TIME + (uint256(roundNumber) - 1) * PERIOD;
    }

    /// @notice Verify the immutable Quicknet public key and round on EIP-2537 precompiles.
    function proveRound(bytes calldata signature, uint64 roundNumber) external {
        if (block.timestamp < roundPublishTime(roundNumber)) revert PrematureRound();
        if (provenAt[roundNumber] != 0) revert AlreadyProven();
        if (signature.length != 48) revert InvalidSignature();

        (bool pairingSuccess, bool callSuccess) = BLS2.verifySingle(
            BLS2.g1UnmarshalCompressed(signature),
            _publicKey(),
            BLS2.hashToPoint(bytes(DST), abi.encodePacked(sha256(abi.encodePacked(roundNumber))))
        );
        if (!pairingSuccess || !callSuccess) revert InvalidSignature();

        bytes32 randomness = sha256(signature);
        roundRandomness[roundNumber] = randomness;
        provenAt[roundNumber] = uint64(block.timestamp);
        emit RoundProven(roundNumber, randomness, signature);
    }

    function _publicKey() private pure returns (BLS2.PointG2 memory) {
        return BLS2.PointG2(
            0x03cf0f2896adee7eb8b5f01fcad39122,
            0x12c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d106451,
            0x0d1fec758c921cc22b0e17e63aaf4bcb,
            0x5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a,
            0x01a714f2edb74119a2f2b0d5a7c75ba9,
            0x02d163700a61bc224ededd8e63aef7be1aaf8e93d7a9718b047ccddb3eb5d68b,
            0x0e5db2b6bfbb01c867749cadffca88b3,
            0x6c24f3012ba09fc4d3022c5c37dce0f977d3adb5d183c7477c442b1f04515273
        );
    }
}
