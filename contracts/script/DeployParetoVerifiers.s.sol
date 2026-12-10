// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";

/// @notice Prepare the multiplier and AES S-Box verification tracks.
contract DeployParetoVerifiers is Script {
    TCT1MotherboardRegistry private constant MAINNET_REGISTRY =
        TCT1MotherboardRegistry(0x21f89cF1622a10E4795D689E81109B558118c09B);
    bytes32 private constant MUL_TRACK = keccak256("PoD-Mul4x6");
    bytes32 private constant PQC_TRACK = keccak256("PQC-Dilithium/NTT");

    function run()
        external returns (TrackParetoVerifier router, TapMul4x6Verifier multiplier, TapAesSboxVerifier aes)
    {
        require(block.chainid == 196 || block.chainid == 1952, "Expected X Layer 196 or 1952");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        if (block.chainid == 196) {
            require(vm.envOr("ALLOW_MAINNET_DEPLOY", false), "Mainnet disabled");
            if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
                require(vm.envOr("ALLOW_CORE_V12_BROADCAST", false), "Core release approval required");
            }
            require(MAINNET_REGISTRY.administrator() == deployer, "Wrong Registry administrator");
        }

        vm.startBroadcast(deployer);
        multiplier = new TapMul4x6Verifier();
        aes = new TapAesSboxVerifier();
        router = new TrackParetoVerifier(deployer);
        router.configureTrack(MUL_TRACK, multiplier);
        router.configureTrack(aes.TRACK(), aes);
        vm.stopBroadcast();

        require(address(router.verifiers(MUL_TRACK)) == address(multiplier), "Wrong PoD verifier");
        require(address(router.verifiers(aes.TRACK())) == address(aes), "Wrong AES S-Box verifier");
        require(address(router.verifiers(PQC_TRACK)) == address(0), "PQC must remain unset");
        console2.log("PARETO_VERIFIER_ADDRESS", address(router));
        console2.log("NEXT_PUBLIC_MUL_VERIFIER_ADDRESS", address(multiplier));
        console2.log("NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH");
        console2.logBytes32(address(multiplier).codehash);
        console2.log("AES_SBOX_VERIFIER_ADDRESS", address(aes));
        console2.log("AES_SBOX_VERIFIER_CODE_HASH");
        console2.logBytes32(address(aes).codehash);
    }
}
