// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PreLaunchNetlistScore, XLAYER_TEST1_COLLECTION} from "../src/PreLaunchNetlistScore.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";

contract DeployPreLaunchRegistry is Script {
    uint256 internal constant XLAYER_MAINNET = 196;

    struct Deployment {
        TCT1MotherboardRegistry registry;
        PreLaunchNetlistScore score;
    }

    error WrongNetwork(uint256 chainId);
    error MainnetDisabled();
    error InvalidDeployer();
    error MissingTest1();
    error InvalidPreLaunchRegistry(address candidate);

    function run() external returns (Deployment memory deployment) {
        _requireMainnet();
        if (!vm.envOr("ALLOW_MAINNET_PRELAUNCH_DEPLOY", false)) revert MainnetDisabled();
        address deployer = _deployer();
        if (XLAYER_TEST1_COLLECTION.code.length == 0) revert MissingTest1();

        vm.startBroadcast(deployer);
        deployment.score = new PreLaunchNetlistScore();
        deployment.registry = new TCT1MotherboardRegistry(XLAYER_TEST1_COLLECTION, deployment.score, deployer);
        vm.stopBroadcast();

        console2.log(string.concat("PRELAUNCH_REGISTRY_CANDIDATE=", vm.toString(address(deployment.registry))));
        console2.log(string.concat("PRELAUNCH_NETLIST_SCORE_CANDIDATE=", vm.toString(address(deployment.score))));
        console2.log("Use report(address) on X Layer with the confirmed registry CREATE receipt address.");
    }

    /// @notice Resolve production frontend values from the registry's mined constructor block.
    function report(address confirmedRegistry)
        external
        view
        returns (address registryAddress, uint256 deploymentBlock)
    {
        _requireMainnet();
        address deployer = _deployer();
        if (confirmedRegistry.code.length == 0) revert InvalidPreLaunchRegistry(confirmedRegistry);

        TCT1MotherboardRegistry registry = TCT1MotherboardRegistry(confirmedRegistry);
        address scorer = address(registry.netlist());
        deploymentBlock = registry.deploymentBlock();
        if (
            address(registry.collection()) != XLAYER_TEST1_COLLECTION || registry.administrator() != deployer
                || deploymentBlock == 0 || deploymentBlock > block.number
                || scorer.codehash != keccak256(type(PreLaunchNetlistScore).runtimeCode)
        ) revert InvalidPreLaunchRegistry(confirmedRegistry);

        registryAddress = confirmedRegistry;
        console2.log(string.concat("NEXT_PUBLIC_REGISTRY_ADDRESS=", vm.toString(registryAddress)));
        console2.log(string.concat("NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK=", vm.toString(deploymentBlock)));
    }

    function _requireMainnet() private view {
        if (block.chainid != XLAYER_MAINNET) revert WrongNetwork(block.chainid);
    }

    function _deployer() private view returns (address deployer) {
        deployer = vm.envAddress("PRELAUNCH_DEPLOYER_ADDRESS");
        if (deployer == address(0)) revert InvalidDeployer();
    }
}
