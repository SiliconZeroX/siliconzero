// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ActivateGenesis} from "../script/ActivateGenesis.s.sol";
import {DeployXLayer} from "../script/DeployXLayer.s.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {PreLaunchNetlistScore, XLAYER_TEST1_COLLECTION} from "../src/PreLaunchNetlistScore.sol";
import {SILToken} from "../src/SILToken.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {FixtureDex, FixtureERC20, FixtureTest1, FixtureVerification} from "./ProtocolFixture.sol";

contract GenesisDeploymentScriptsTest is Test {
    address private constant MAINNET_REGISTRY = address(bytes20(hex"21f89cf1622a10e4795d689e81109b558118c09b"));
    address private constant MAINNET_SCORE = address(bytes20(hex"42af8fa79c199ac2f641d60fba0d020b7bcdc214"));
    address private constant MAINNET_BEM = address(bytes20(hex"60e62efa9405d6873c5deabd4e6cc91c25363952"));
    uint256 private constant MAINNET_REGISTRY_BLOCK = 77_843_145;
    address private constant deployer = address(bytes20(hex"b83e1b50d38e1eb310e32e382a735371ff48b8aa"));
    address private otherSigner = makeAddr("Unprivileged activation signer");

    function testDeploymentLeavesGenesisUnscheduledAndSeparateActivationLocksOnce() public {
        vm.warp(1_800_000_000);
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer script = _configureDeployment();
        _setUint("GENESIS_TIMESTAMP", vm.getBlockTimestamp() + 1 days);
        DeployXLayer.Deployment memory deployed = script.run();
        GenesisEmissionVault genesis = deployed.genesis;

        assertEq(genesis.genesisAdministrator(), deployer);
        assertEq(genesis.genesisStartTime(), 0);
        assertEq(deployed.materials.genesisStartTime(), 0);
        assertFalse(genesis.genesisLocked());
        assertFalse(deployed.materials.genesisLocked());
        assertFalse(genesis.isGenesisLive());
        assertEq(address(deployed.boards), MAINNET_REGISTRY);
        assertEq(address(deployed.boards.collection()), XLAYER_TEST1_COLLECTION);
        assertEq(deployed.boards.deploymentBlock(), MAINNET_REGISTRY_BLOCK);
        assertEq(genesis.genesisScheduleRelay(), address(deployed.materials));
        assertEq(genesis.miners(), address(deployed.mining));
        assertEq(genesis.pareto(), address(deployed.pareto));
        assertEq(address(deployed.vault.bem()), MAINNET_BEM);
        assertEq(genesis.sil().balanceOf(address(genesis)), 21_000_000 ether);

        ActivateGenesis activation = new ActivateGenesis();
        uint256 launch = vm.getBlockTimestamp() + 3 days;
        _assertActivationRejectsInvalidInputs(activation, genesis, launch);
        assertEq(genesis.genesisStartTime(), 0);
        assertFalse(genesis.genesisLocked());

        _setUint("GENESIS_TIMESTAMP", launch);
        bytes memory countCall = abi.encodeWithSignature("registeredCount()");
        vm.mockCall(MAINNET_REGISTRY, countCall, abi.encode(uint256(999)));
        vm.expectRevert(GenesisEmissionVault.GenesisMilestoneNotMet.selector);
        activation.announce();
        vm.mockCall(MAINNET_REGISTRY, countCall, abi.encode(uint256(1000)));
        vm.expectRevert(GenesisEmissionVault.GenesisNoticeNotMet.selector);
        activation.run();
        assertEq(activation.announce(), launch);
        assertEq(genesis.genesisStartTime(), 0);
        assertEq(genesis.GENESIS_NOTICE_PERIOD(), 48 hours);
        vm.warp(vm.getBlockTimestamp() + 48 hours - 1);
        vm.expectRevert(GenesisEmissionVault.GenesisNoticeNotMet.selector);
        activation.run();
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.mockCall(MAINNET_REGISTRY, countCall, abi.encode(uint256(999)));
        vm.expectRevert(GenesisEmissionVault.GenesisMilestoneNotMet.selector);
        activation.run();
        vm.mockCall(MAINNET_REGISTRY, countCall, abi.encode(uint256(1000)));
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
        (FixtureTest1 collection, TCT1MotherboardRegistry registry) = _installMainnetRegistry();
        collection.mint(otherSigner, 421);
        vm.startPrank(otherSigner);
        registry.softStake(421);
        registry.setMpwConfig(421, true, 1200);
        vm.stopPrank();
        uint256 originalWeight = registry.totalRegisteredWeight();
        uint32 originalVersion = registry.registrationVersion(421);

        DeployXLayer script = _configureDeployment();
        _setAddress("EXISTING_REGISTRY_ADDRESS", MAINNET_REGISTRY);
        DeployXLayer.Deployment memory deployed = script.run();

        assertEq(address(deployed.boards), address(registry));
        assertEq(registry.arena(), address(deployed.iris));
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
        _expectScriptRevert(script, "Registry already wired");
    }

    function testMainnetRejectsDisabledRunUnexpectedRegistryAndWrongAdministrator() public {
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer script = _configureDeployment();

        vm.setEnv("ALLOW_MAINNET_DEPLOY", "false");
        _expectScriptRevert(script, "Mainnet disabled");
        vm.setEnv("ALLOW_MAINNET_DEPLOY", "true");

        _setAddress("EXISTING_REGISTRY_ADDRESS", makeAddr("Wrong Registry address"));
        _expectScriptRevert(script, "Wrong mainnet Registry");
        _setAddress("EXISTING_REGISTRY_ADDRESS", MAINNET_REGISTRY);

        _setAddress("DEPLOYER_ADDRESS", otherSigner);
        _expectScriptRevert(script, "Wrong Registry");
    }

    function testMainnetRejectsUnverifiedRegistryOrScoreAndPartiallyBoundRegistry() public {
        vm.chainId(196);
        (, TCT1MotherboardRegistry registry) = _installMainnetRegistry();
        DeployXLayer script = _configureDeployment();
        bytes memory registryRuntime = address(registry).code;
        bytes memory scorerRuntime = MAINNET_SCORE.code;

        vm.etch(MAINNET_REGISTRY, hex"");
        _expectScriptRevert(script, "Unexpected mainnet Registry code");
        vm.etch(MAINNET_REGISTRY, registryRuntime);

        vm.etch(MAINNET_SCORE, hex"6000");
        _expectScriptRevert(script, "Unexpected mainnet score");
        vm.etch(MAINNET_SCORE, scorerRuntime);

        vm.prank(deployer);
        registry.setArena(MAINNET_SCORE);
        _expectScriptRevert(script, "Registry already wired");
    }

    function testMainnetRejectsWrongBemAndIncompatibleStakingAdapter() public {
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer script = _configureDeployment();

        _setAddress("BEM_ADDRESS", MAINNET_SCORE);
        _expectScriptRevert(script, "Wrong X Layer BEM");
        _setAddress("BEM_ADDRESS", MAINNET_BEM);

        _setAddress("BEM_STAKING_ADDRESS", MAINNET_BEM);
        _expectScriptRevert(script, "Invalid BEM staking adapter");
    }

    function testTestnetAllowsFreshUnscheduledDeployment() public {
        vm.chainId(1952);
        FixtureTest1 collection = new FixtureTest1();
        DeployXLayer script = _configureDeployment();
        _setAddress("TCT1_ADDRESS", address(collection));
        DeployXLayer.Deployment memory deployed = script.run();

        assertEq(address(deployed.boards.collection()), address(collection));
        assertEq(deployed.boards.administrator(), deployer);
        assertEq(deployed.genesis.genesisStartTime(), 0);
        assertFalse(deployed.genesis.genesisLocked());
    }

    function _configureDeployment() private returns (DeployXLayer script) {
        // Foundry scripts can exceed the EVM deployment size limit; install the script runner in the local VM.
        address localScript = makeAddr("Local deployment script");
        vm.etch(localScript, vm.getDeployedCode("DeployXLayer.s.sol:DeployXLayer"));
        script = DeployXLayer(localScript);

        // The script tests run only in memory. No RPC or signing identity is supplied.
        FixtureVerification checks = new FixtureVerification();
        FixtureERC20 bem = new FixtureERC20("Fixture BEM", "F-BEM");
        FixtureDex dex = new FixtureDex(SILToken(address(0)));
        vm.deal(deployer, 100 ether);
        vm.setEnv("ALLOW_MAINNET_DEPLOY", "true");
        _setAddress("DEPLOYER_ADDRESS", deployer);
        _setAddress("EXISTING_REGISTRY_ADDRESS", address(0));
        _setAddress("NETLIST_SCORE_ADDRESS", address(checks));
        if (block.chainid == 196) vm.etch(MAINNET_BEM, address(bem).code);
        _setAddress("BEM_ADDRESS", block.chainid == 196 ? MAINNET_BEM : address(bem));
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
    }

    function _expectScriptRevert(DeployXLayer script, string memory reason) private {
        vm.expectRevert(abi.encodeWithSignature("Error(string)", reason));
        script.run();
    }

    function _installMainnetRegistry() private returns (FixtureTest1 collection, TCT1MotherboardRegistry registry) {
        FixtureTest1 implementation = new FixtureTest1();
        vm.etch(XLAYER_TEST1_COLLECTION, address(implementation).code);
        _installVerifiedRuntime(
            MAINNET_SCORE,
            address(new PreLaunchNetlistScore()).code,
            0x76f49e5e574645561c1d3a865b83bdbc143728c59bd4004a6a5cdf19e7493be1
        );
        vm.roll(MAINNET_REGISTRY_BLOCK);
        TCT1MotherboardRegistry built =
            new TCT1MotherboardRegistry(XLAYER_TEST1_COLLECTION, PreLaunchNetlistScore(MAINNET_SCORE), deployer);
        _installVerifiedRuntime(
            MAINNET_REGISTRY, address(built).code, 0x9989eb4affe78b4c5d3589ffb88cfaec25be84467d377459c99d1cc6356b7d48
        );
        vm.setNonce(deployer, 2);
        collection = FixtureTest1(XLAYER_TEST1_COLLECTION);
        registry = TCT1MotherboardRegistry(MAINNET_REGISTRY);
    }

    function _installVerifiedRuntime(address at, bytes memory runtime, bytes32 metadataDigest) private {
        // The public checkout and the reviewed deployment use different Solidity metadata hashes.
        // Reproduce the published CBOR IPFS digest while retaining the compiled code and immutables.
        uint256 digestOffset = runtime.length - 43;
        for (uint256 i; i < 32; ++i) {
            runtime[digestOffset + i] = metadataDigest[i];
        }
        vm.etch(at, runtime);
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
