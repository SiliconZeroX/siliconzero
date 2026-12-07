// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ActivateGenesis} from "../script/ActivateGenesis.s.sol";
import {DeployXLayer} from "../script/DeployXLayer.s.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SILToken} from "../src/SILToken.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {FixtureDex, FixtureERC20, FixtureTest1, FixtureVerification} from "./ProtocolFixture.sol";

contract GenesisDeploymentScriptsTest is Test {
    address private constant TEST1 = address(bytes20(hex"0e91460d6823c711643e650a9a4c0cc21de41614"));
    address private deployer = makeAddr("Local deployment signer");
    address private otherSigner = makeAddr("Unprivileged activation signer");

    function testDeploymentLeavesGenesisUnscheduledAndSeparateActivationLocksOnce() public {
        vm.warp(1_800_000_000);
        vm.chainId(196);
        DeployXLayer.Deployment memory deployed = _deployOnLocalMainnet(address(0));
        GenesisEmissionVault genesis = deployed.genesis;

        assertEq(genesis.genesisAdministrator(), deployer);
        assertEq(genesis.genesisStartTime(), 0);
        assertEq(deployed.materials.genesisStartTime(), 0);
        assertFalse(genesis.genesisLocked());
        assertFalse(deployed.materials.genesisLocked());
        assertFalse(genesis.isGenesisLive());
        assertEq(address(deployed.boards.collection()), TEST1);
        assertEq(genesis.genesisScheduleRelay(), address(deployed.materials));
        assertEq(genesis.miners(), address(deployed.mining));
        assertEq(genesis.pareto(), address(deployed.pareto));
        assertEq(genesis.sil().balanceOf(address(genesis)), 21_000_000 ether);

        ActivateGenesis activation = new ActivateGenesis();
        uint256 launch = vm.getBlockTimestamp() + 1 days;
        _assertActivationRejectsInvalidInputs(activation, genesis, launch);
        assertEq(genesis.genesisStartTime(), 0);
        assertFalse(genesis.genesisLocked());

        _setUint("GENESIS_TIMESTAMP", launch);
        vm.expectEmit(true, false, false, true, address(genesis));
        emit GenesisEmissionVault.GenesisScheduled(launch);
        assertEq(activation.run(), launch);
        assertEq(genesis.genesisStartTime(), launch);
        assertEq(deployed.materials.genesisStartTime(), launch);
        assertTrue(genesis.genesisLocked());
        assertTrue(deployed.materials.genesisLocked());
        assertFalse(genesis.isGenesisLive());
        _setUint("GENESIS_TIMESTAMP", launch + 1 days);
        vm.expectRevert(ActivateGenesis.GenesisAlreadyScheduled.selector);
        activation.run();
        assertEq(genesis.genesisStartTime(), launch);
        vm.warp(launch);
        assertTrue(deployed.materials.isGenesisLive());
        assertEq(genesis.releasedEpochs(), 0);
    }

    function testFullDeploymentReusesStandaloneRegistryAndKeepsPreactivatedBoards() public {
        vm.chainId(196);
        FixtureTest1 collection = _installLocalTest1();
        FixtureVerification score = new FixtureVerification();
        TCT1MotherboardRegistry registry = new TCT1MotherboardRegistry(TEST1, score, deployer);
        collection.mint(otherSigner, 421);
        vm.startPrank(otherSigner);
        registry.softStake(421);
        registry.setMpwConfig(421, true, 1200);
        vm.stopPrank();
        uint256 originalWeight = registry.totalRegisteredWeight();
        uint32 originalVersion = registry.registrationVersion(421);

        DeployXLayer.Deployment memory deployed = _deployOnLocalMainnet(address(registry));

        assertEq(address(deployed.boards), address(registry));
        assertEq(address(registry.miningPool()), address(deployed.mining));
        assertEq(address(registry.dividendPool()), address(deployed.dividends));
        assertEq(address(registry.externalDividendPool()), address(deployed.vault));
        assertEq(registry.registeredCount(), 1);
        assertEq(registry.totalRegisteredWeight(), originalWeight);
        assertEq(registry.registrationVersion(421), originalVersion);
        (address holder,,, uint16 feeBps, bool open) = registry.mpwInfo(421);
        assertEq(holder, otherSigner);
        assertEq(feeBps, 1200);
        assertTrue(open);
        assertEq(deployed.genesis.genesisStartTime(), 0);
    }

    function _deployOnLocalMainnet(address existingRegistry) private returns (DeployXLayer.Deployment memory) {
        // Foundry scripts can exceed the EVM deployment size limit; install the script runner in the local VM.
        address localScript = makeAddr("Local deployment script");
        vm.etch(localScript, vm.getDeployedCode("DeployXLayer.s.sol:DeployXLayer"));
        DeployXLayer script = DeployXLayer(localScript);
        vm.setEnv("ALLOW_MAINNET_DEPLOY", "false");
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "Mainnet disabled"));
        script.run();

        // This test changes only its in-memory EVM; no fork, RPC or signing identity is supplied.
        if (TEST1.code.length == 0) _installLocalTest1();
        FixtureVerification checks = new FixtureVerification();
        FixtureERC20 bem = new FixtureERC20("Fixture BEM", "F-BEM");
        FixtureDex dex = new FixtureDex(SILToken(address(0)));
        vm.deal(deployer, 100 ether);
        vm.setEnv("ALLOW_MAINNET_DEPLOY", "true");
        _setAddress("DEPLOYER_ADDRESS", deployer);
        _setAddress("EXISTING_REGISTRY_ADDRESS", existingRegistry);
        _setAddress("NETLIST_SCORE_ADDRESS", existingRegistry == address(0) ? address(checks) : address(0));
        _setAddress("BEM_ADDRESS", address(bem));
        _setAddress("BEM_STAKING_ADDRESS", address(checks));
        _setAddress("ENTROPY_ADDRESS", address(checks));
        _setAddress("PARETO_VERIFIER_ADDRESS", address(checks));
        _setAddress("POL_EXECUTOR_ADDRESS", address(dex));
        _setAddress("TAPE_SWARM_ADDRESS", address(0));
        _setUint("STARTER_OKB_WEI", 0.01 ether);
        _setUint("STARTER_BEM_UNITS", 1 ether);
        _setUint("LICENSE_7NM_OKB_WEI", 0.02 ether);
        _setUint("LICENSE_2NM_OKB_WEI", 0.05 ether);
        _setUint("LICENSE_7NM_BEM_UNITS", 2 ether);
        _setUint("LICENSE_2NM_BEM_UNITS", 5 ether);
        _setUint("REDLINE_QUORUM", 1);
        return script.run();
    }

    function _installLocalTest1() private returns (FixtureTest1 collection) {
        FixtureTest1 implementation = new FixtureTest1();
        vm.etch(TEST1, address(implementation).code);
        return FixtureTest1(TEST1);
    }

    function _assertActivationRejectsInvalidInputs(ActivateGenesis script, GenesisEmissionVault genesis, uint256 launch)
        private
    {
        vm.chainId(1952);
        vm.expectRevert(abi.encodeWithSelector(ActivateGenesis.WrongNetwork.selector, uint256(1952)));
        script.run();
        vm.chainId(196);

        address missingContract = makeAddr("Missing Genesis vault");
        _setAddress("GENESIS_VAULT_ADDRESS", missingContract);
        vm.expectRevert(abi.encodeWithSelector(ActivateGenesis.InvalidGenesisVault.selector, missingContract));
        script.run();

        _setAddress("GENESIS_VAULT_ADDRESS", address(genesis));
        _setUint("GENESIS_TIMESTAMP", launch);
        _setAddress("DEPLOYER_ADDRESS", otherSigner);
        vm.expectRevert(
            abi.encodeWithSelector(ActivateGenesis.InvalidGenesisAdministrator.selector, otherSigner, deployer)
        );
        script.run();
        _setAddress("DEPLOYER_ADDRESS", deployer);

        uint256 current = vm.getBlockTimestamp();
        _setUint("GENESIS_TIMESTAMP", current - 1);
        vm.expectRevert(abi.encodeWithSelector(ActivateGenesis.InvalidGenesisTimestamp.selector, current - 1));
        script.run();
        _setUint("GENESIS_TIMESTAMP", current);
        vm.expectRevert(abi.encodeWithSelector(ActivateGenesis.InvalidGenesisTimestamp.selector, current));
        script.run();
    }

    function _setAddress(string memory key, address value) private {
        vm.setEnv(key, vm.toString(value));
    }

    function _setUint(string memory key, uint256 value) private {
        vm.setEnv(key, vm.toString(value));
    }
}
