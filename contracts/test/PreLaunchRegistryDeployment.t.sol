// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {DeployPreLaunchRegistry} from "../script/DeployPreLaunchRegistry.s.sol";
import {PreLaunchNetlistScore} from "../src/PreLaunchNetlistScore.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {FixtureTest1, FixtureVerification} from "./ProtocolFixture.sol";

contract PreLaunchRegistryDeploymentTest is Test {
    address private constant TEST1 = address(bytes20(hex"0e91460d6823c711643e650a9a4c0cc21de41614"));
    uint256 private constant CREATION_BLOCK = 77_800_001;

    function testRejectsBothEntrypointsOutsideXLayerMainnet() public {
        vm.chainId(1952);
        DeployPreLaunchRegistry script = new DeployPreLaunchRegistry();
        bytes memory wrongNetwork = abi.encodeWithSelector(DeployPreLaunchRegistry.WrongNetwork.selector, uint256(1952));
        vm.expectRevert(wrongNetwork);
        script.run();
        vm.expectRevert(wrongNetwork);
        script.report(address(0));
    }

    function testStandaloneDeployCreatesOnlyTwoContractsAndReportUsesCreationBlock() public {
        // This executes both script entrypoints in the local VM without an RPC or a signing key.
        vm.chainId(196);
        vm.roll(CREATION_BLOCK);
        address deployer = makeAddr("Standalone registration administrator");
        address holder = makeAddr("Standalone Test1 holder");
        DeployPreLaunchRegistry script = new DeployPreLaunchRegistry();
        vm.setEnv("ALLOW_MAINNET_PRELAUNCH_DEPLOY", "false");
        vm.expectRevert(DeployPreLaunchRegistry.MainnetDisabled.selector);
        script.run();

        vm.setEnv("ALLOW_MAINNET_PRELAUNCH_DEPLOY", "true");
        vm.setEnv("PRELAUNCH_DEPLOYER_ADDRESS", vm.toString(address(0)));
        vm.expectRevert(DeployPreLaunchRegistry.InvalidDeployer.selector);
        script.run();
        vm.setEnv("PRELAUNCH_DEPLOYER_ADDRESS", vm.toString(deployer));
        vm.expectRevert(DeployPreLaunchRegistry.MissingTest1.selector);
        script.run();

        FixtureTest1 fixture = new FixtureTest1();
        vm.etch(TEST1, address(fixture).code);
        FixtureTest1(TEST1).mint(holder, 421);
        uint64 firstNonce = vm.getNonce(deployer);
        DeployPreLaunchRegistry.Deployment memory deployment = script.run();
        assertEq(vm.getNonce(deployer), firstNonce + 2);

        TCT1MotherboardRegistry registry = deployment.registry;
        assertEq(address(registry.collection()), TEST1);
        assertEq(registry.administrator(), deployer);
        assertEq(address(registry.netlist()), address(deployment.score));
        assertEq(registry.deploymentBlock(), CREATION_BLOCK);
        assertEq(address(registry.miningPool()), address(0));
        assertEq(address(registry.dividendPool()), address(0));
        assertEq(address(registry.externalDividendPool()), address(0));
        assertEq(registry.arena(), address(0));
        assertEq(deployment.score.scoreBps(TEST1, 421), 10_000);
        assertEq(deployment.score.scoreBps(TEST1, 1000), 10_000);
        vm.expectRevert(abi.encodeWithSelector(PreLaunchNetlistScore.UnsupportedCollection.selector, address(fixture)));
        deployment.score.scoreBps(address(fixture), 421);

        vm.startPrank(holder);
        registry.softStake(421);
        registry.setMpwConfig(421, true, 1200);
        vm.stopPrank();
        assertEq(registry.registeredCount(), 1);
        assertEq(registry.activeHolder(421), holder);
        assertEq(FixtureTest1(TEST1).ownerOf(421), holder);

        vm.roll(CREATION_BLOCK + 40);
        vm.setEnv("ALLOW_MAINNET_PRELAUNCH_DEPLOY", "false");
        (address envRegistry, uint256 envBlock) = script.report(address(registry));
        assertEq(envRegistry, address(registry));
        assertEq(envBlock, CREATION_BLOCK);
        assertEq(vm.getNonce(deployer), firstNonce + 2);

        FixtureVerification otherScore = new FixtureVerification();
        TCT1MotherboardRegistry otherRegistry = new TCT1MotherboardRegistry(TEST1, otherScore, deployer);
        vm.expectRevert(
            abi.encodeWithSelector(DeployPreLaunchRegistry.InvalidPreLaunchRegistry.selector, address(otherRegistry))
        );
        script.report(address(otherRegistry));
    }
}
