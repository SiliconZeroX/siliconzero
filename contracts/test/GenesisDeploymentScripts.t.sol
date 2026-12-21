// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ActivateGenesis} from "../script/ActivateGenesis.s.sol";
import {DeployXLayer} from "../script/DeployXLayer.s.sol";
import {DrandQuicknetEntropy} from "../src/DrandQuicknetEntropy.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {PreLaunchNetlistScore, XLAYER_TEST1_COLLECTION} from "../src/PreLaunchNetlistScore.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";
import {SILToken} from "../src/SILToken.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {ITapeSwarmBemCustody, TapeSwarmBemEligibility} from "../src/TapeSwarmBemEligibility.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {IPolV2Router, UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";
import {FixtureDex, FixtureERC20, FixtureTest1, FixtureVerification} from "./ProtocolFixture.sol";

contract GenesisDeploymentScriptsTest is Test {
    address private constant MAINNET_REGISTRY = address(bytes20(hex"21f89cf1622a10e4795d689e81109b558118c09b"));
    address private constant MAINNET_SCORE = address(bytes20(hex"42af8fa79c199ac2f641d60fba0d020b7bcdc214"));
    address private constant MAINNET_BEM = address(bytes20(hex"60e62efa9405d6873c5deabd4e6cc91c25363952"));
    address private constant MAINNET_MUL_VERIFIER = 0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df;
    address private constant MAINNET_AES_VERIFIER = 0xEbd5c1464a4ab6F48c44925112450C01a3fc4249;
    address private constant MAINNET_TRACK_ROUTER = 0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2;
    address private constant MAINNET_ELIGIBILITY = 0x522f5CcF6c8D16e840AD064b221972DA56762053;
    address private constant MAINNET_QUICKNET = 0x192BD07159f7EaDf83B49dAae23285d50b67a6e0;
    address private constant MAINNET_CUSTODY = 0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776;
    address private constant MAINNET_V2_ROUTER = 0x182a927119D56008d921126764bF884221b10f59;
    address private constant MAINNET_V2_FACTORY = 0xDf38F24fE153761634Be942F9d859f3DBA857E95;
    address private constant MAINNET_WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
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
        vm.expectRevert(GenesisEmissionVault.GenesisMilestoneNotMet.selector);
        activation.announce();
        vm.mockCall(MAINNET_REGISTRY, countCall, abi.encode(uint256(1)));
        vm.expectRevert(ActivateGenesis.InvalidWiring.selector);
        activation.announce();
        _simulateReviewedBindings(deployed);
        vm.expectRevert(GenesisEmissionVault.InvalidLaunchRegistry.selector);
        vm.prank(deployer);
        genesis.setGenesisStartTime(launch);
        _installSnapshot(1, genesis.boardRules());
        vm.mockCall(MAINNET_REGISTRY, TCT1MotherboardRegistry.activeHolder.selector, abi.encode(address(0)));
        vm.expectRevert(GenesisEmissionVault.GenesisMilestoneNotMet.selector);
        vm.prank(deployer);
        genesis.setGenesisStartTime(launch);
        vm.mockCall(MAINNET_REGISTRY, TCT1MotherboardRegistry.activeHolder.selector, abi.encode(otherSigner));
        assertEq(genesis.announcedGenesisTime(), 0);
        launch = vm.getBlockTimestamp() + 60;
        _setUint("GENESIS_TIMESTAMP", launch);
        vm.mockCall(MAINNET_QUICKNET, abi.encodeWithSignature("arena()"), abi.encode(address(0)));
        vm.expectRevert(ActivateGenesis.InvalidWiring.selector);
        activation.run();
        vm.mockCall(MAINNET_QUICKNET, abi.encodeWithSignature("arena()"), abi.encode(address(deployed.iris)));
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

    function testVoluntaryAnnouncementCanBeReplacedButLockMustMatch() public {
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer.Deployment memory d = _configureDeployment().run();
        _simulateReviewedBindings(d);
        vm.mockCall(MAINNET_REGISTRY, abi.encodeWithSignature("registeredCount()"), abi.encode(uint256(1)));
        _installSnapshot(1, d.genesis.boardRules());
        ActivateGenesis activation = new ActivateGenesis();
        _setAddress("GENESIS_VAULT_ADDRESS", address(d.genesis));
        uint256 launch = vm.getBlockTimestamp() + 120;
        vm.expectRevert();
        vm.prank(otherSigner);
        d.genesis.announceGenesisStartTime(launch);
        _setUint("GENESIS_TIMESTAMP", launch);
        assertEq(activation.announce(), launch);
        assertFalse(d.genesis.genesisLocked());
        assertEq(d.genesis.genesisStartTime(), 0);
        _setUint("GENESIS_TIMESTAMP", launch + 60);
        vm.expectRevert(GenesisEmissionVault.GenesisNoticeNotMet.selector);
        activation.run();
        vm.expectRevert(GenesisEmissionVault.GenesisNoticeNotMet.selector);
        vm.prank(deployer);
        d.materials.setGenesisStartTime(launch + 60);
        assertEq(activation.announce(), launch + 60);
        assertEq(activation.run(), launch + 60);
        assertTrue(d.genesis.genesisLocked());
        assertFalse(d.genesis.isGenesisLive());
        vm.expectRevert(GenesisEmissionVault.GenesisAlreadyLocked.selector);
        vm.prank(deployer);
        d.genesis.announceGenesisStartTime(launch + 120);
    }

    function _simulateReviewedBindings(DeployXLayer.Deployment memory d) private {
        vm.startPrank(deployer);
        d.boards.setArena(address(d.iris));
        d.boards.setRewardPools(d.mining, d.dividends, d.vault);
        vm.stopPrank();
    }

    function _installSnapshot(uint256 size, Test1BoardRulesV2 rules) private {
        // The activation fixture must contain eligible IDs, with the same catalog as production.
        bytes memory bitmap = new bytes(1250);
        vm.mockCall(MAINNET_REGISTRY, TCT1MotherboardRegistry.activeHolder.selector, abi.encode(otherSigner));
        uint256 id;
        for (uint256 i; i < size; i += 100) {
            uint256[] memory batch = new uint256[](size - i > 100 ? 100 : size - i);
            for (uint256 j; j < batch.length;) {
                ++id;
                (uint16 gates,) = rules.profileOf(id);
                if (gates == 0) continue;
                bitmap[(id - 1) / 8] |= bytes1(uint8(1 << ((id - 1) % 8)));
                batch[j++] = id;
            }
            rules.importBoards(batch);
        }
        vm.setEnv("GENESIS_ACTIVE_BITMAP", vm.toString(bitmap));
    }

    function testGenesisReviewRejectsPartialAndStaleSnapshotsAndWrongReverseLink() public {
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer.Deployment memory d = _configureDeployment().run();
        ActivateGenesis activation = new ActivateGenesis();
        _setAddress("GENESIS_VAULT_ADDRESS", address(d.genesis));
        _setUint("GENESIS_TIMESTAMP", vm.getBlockTimestamp() + 3 days);
        _simulateReviewedBindings(d);
        activation.checkBindings();
        vm.mockCall(MAINNET_REGISTRY, abi.encodeWithSignature("registeredCount()"), abi.encode(uint256(1000)));
        _installSnapshot(999, d.genesis.boardRules());
        vm.expectRevert(ActivateGenesis.InvalidRegistrationSnapshot.selector);
        activation.announce();
        _installSnapshot(1000, d.genesis.boardRules());
        vm.mockCall(MAINNET_REGISTRY, abi.encodeWithSignature("activeHolder(uint256)", 421), abi.encode(address(0)));
        vm.expectRevert(abi.encodeWithSelector(ActivateGenesis.StaleBoard.selector, 421));
        activation.announce();
        vm.mockCall(address(d.dividends), abi.encodeWithSignature("registry()"), abi.encode(otherSigner));
        vm.expectRevert(ActivateGenesis.InvalidWiring.selector);
        activation.announce();
        assertEq(d.genesis.announcedGenesisTime(), 0);
        assertFalse(d.genesis.genesisLocked());
    }

    function testMainnetDeploymentReusesStageOneAndKeepsRegistryUnbound() public {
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
        _setUint("STARTER_OKB_WEI", 0.01 ether);
        DeployXLayer.Deployment memory deployed = script.run();

        assertEq(address(deployed.boards), address(registry));
        assertEq(registry.arena(), address(0));
        assertEq(address(registry.miningPool()), address(0));
        assertEq(address(registry.dividendPool()), address(0));
        assertEq(address(registry.externalDividendPool()), address(0));
        assertEq(registry.registeredCount(), 1);
        assertEq(registry.totalRegisteredWeight(), originalWeight);
        assertEq(registry.registrationVersion(421), originalVersion);
        assertFalse(deployed.genesis.boardRules().ready());
        assertEq(deployed.mining.boardWeightOf(421), 100 * 10_000);
        assertEq(address(deployed.mining.boardRules()), address(deployed.genesis.boardRules()));
        assertEq(address(deployed.fab.boardRules()), address(deployed.genesis.boardRules()));
        (address holder,,, uint16 feeBps, bool open) = registry.mpwInfo(421);
        assertEq(holder, otherSigner);
        assertEq(feeBps, 1200);
        assertTrue(open);
        assertEq(deployed.genesis.genesisStartTime(), 0);
        assertEq(address(deployed.pareto.verifier()), MAINNET_TRACK_ROUTER);
        assertEq(address(deployed.bounty.trackVerifier()), MAINNET_TRACK_ROUTER);
        assertTrue(deployed.bounty.trackSupported(keccak256("PoD-Mul4x6")));
        assertTrue(deployed.bounty.trackSupported(keccak256("PoD-AES-SBox")));
        assertEq(address(deployed.materials.staking()), MAINNET_ELIGIBILITY);
        assertEq(address(deployed.fab.entropy()), MAINNET_QUICKNET);
        DrandQuicknetEntropy entropy = DrandQuicknetEntropy(MAINNET_QUICKNET);
        assertEq(entropy.fab(), address(deployed.fab));
        assertEq(entropy.arena(), address(deployed.iris));
        assertTrue(entropy.streamActive());
        assertEq(deployed.materials.starterOkb(), 0.02 ether);
        assertEq(deployed.materials.starterBem(), 23_300_000);
        assertEq(deployed.fab.nativeLicense(0), 0.04 ether);
        assertEq(deployed.fab.nativeLicense(1), 0.08 ether);
        assertEq(deployed.fab.bemLicense(0), 46_600_000);
        assertEq(deployed.fab.bemLicense(1), 93_200_000);
        UniswapV2PolExecutor executor = UniswapV2PolExecutor(address(deployed.vault.executor()));
        assertEq(address(executor.router()), MAINNET_V2_ROUTER);
        assertEq(address(executor.factory()), MAINNET_V2_FACTORY);
        assertEq(address(executor.wrappedNative()), MAINNET_WOKB);
        assertEq(address(executor.vault()), address(deployed.vault));
        _expectScriptRevert(script, "Unexpected stage 1 Quicknet wiring");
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

        vm.mockCall(
            MAINNET_ELIGIBILITY, abi.encodeCall(TapeSwarmBemEligibility.isStaking, (deployer)), abi.encode(uint256(2))
        );
        _expectScriptRevert(script, "Invalid BEM staking adapter");
    }

    function testMainnetRejectsStageOneVerifierCodeAndTrackDrift() public {
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer script = _configureDeployment();

        bytes memory runtime = MAINNET_MUL_VERIFIER.code;
        vm.etch(MAINNET_MUL_VERIFIER, hex"00");
        _expectScriptRevert(script, "Unexpected stage 1 verifier code");
        vm.etch(MAINNET_MUL_VERIFIER, runtime);

        vm.mockCall(
            MAINNET_TRACK_ROUTER,
            abi.encodeWithSignature("verifiers(bytes32)", keccak256("PoD-Mul4x6")),
            abi.encode(MAINNET_AES_VERIFIER)
        );
        _expectScriptRevert(script, "Unexpected stage 1 verifier wiring");
    }

    function testMainnetRejectsStageOneEligibilityAndQuicknetDrift() public {
        vm.chainId(196);
        _installMainnetRegistry();
        DeployXLayer script = _configureDeployment();

        bytes memory custodyRuntime = MAINNET_CUSTODY.code;
        vm.etch(MAINNET_CUSTODY, hex"6000");
        _expectScriptRevert(script, "Unexpected stage 1 eligibility wiring");
        vm.etch(MAINNET_CUSTODY, custodyRuntime);

        vm.mockCall(MAINNET_QUICKNET, abi.encodeWithSignature("fab()"), abi.encode(MAINNET_SCORE));
        _expectScriptRevert(script, "Unexpected stage 1 Quicknet wiring");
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
        assertEq(deployed.boards.arena(), address(deployed.iris));
        assertEq(address(deployed.boards.miningPool()), address(deployed.mining));
        assertEq(address(deployed.boards.dividendPool()), address(deployed.dividends));
        assertEq(address(deployed.boards.externalDividendPool()), address(deployed.vault));
    }

    function _configureDeployment() private returns (DeployXLayer script) {
        // Foundry scripts can exceed the EVM deployment size limit; install the script runner in the local VM.
        address localScript = makeAddr("Local deployment script");
        vm.etch(localScript, vm.getDeployedCode("DeployXLayer.s.sol:DeployXLayer"));
        script = DeployXLayer(localScript);

        // The script tests run only in memory. No RPC or signing identity is supplied.
        vm.deal(deployer, 100 ether);
        vm.setEnv("ALLOW_MAINNET_DEPLOY", "true");
        _setAddress("DEPLOYER_ADDRESS", deployer);
        _setAddress("EXISTING_REGISTRY_ADDRESS", address(0));
        if (block.chainid == 196) _installMainnetAdapters();
        else _configureTestnet();
    }

    function _configureTestnet() private {
        FixtureVerification checks = new FixtureVerification();
        FixtureERC20 bem = new FixtureERC20("Fixture BEM", "F-BEM");
        FixtureDex dex = new FixtureDex(SILToken(address(0)));
        vm.setEnv("DEPLOY_XLAYER_ADAPTERS", "false");
        vm.setEnv("DEPLOY_EDA_BOUNTY", "false");
        vm.setEnv("BIND_UNISWAP_V2_POL_EXECUTOR", "false");
        vm.setEnv("BIND_ENTROPY", "false");
        _setAddress("NETLIST_SCORE_ADDRESS", address(checks));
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
    }

    function _installMainnetAdapters() private {
        // vm.setEnv persists after the testnet fixture within the same Foundry process.
        _setAddress("BEM_ADDRESS", MAINNET_BEM);
        TapMul4x6Verifier mul = new TapMul4x6Verifier();
        TapAesSboxVerifier aes = new TapAesSboxVerifier();
        TrackParetoVerifier router = new TrackParetoVerifier(deployer);
        vm.etch(MAINNET_MUL_VERIFIER, address(mul).code);
        vm.etch(MAINNET_AES_VERIFIER, address(aes).code);
        vm.etch(MAINNET_TRACK_ROUTER, address(router).code);
        bytes32 ownerSlot = bytes32(0);
        vm.store(MAINNET_TRACK_ROUTER, ownerSlot, vm.load(address(router), ownerSlot));
        vm.startPrank(deployer);
        TrackParetoVerifier(MAINNET_TRACK_ROUTER).configureTrack(mul.TRACK(), TapMul4x6Verifier(MAINNET_MUL_VERIFIER));
        TrackParetoVerifier(MAINNET_TRACK_ROUTER).configureTrack(aes.TRACK(), TapAesSboxVerifier(MAINNET_AES_VERIFIER));
        vm.stopPrank();

        FixtureERC20 bem = new FixtureERC20("Fixture BEM", "F-BEM");
        vm.etch(MAINNET_BEM, address(bem).code);
        vm.mockCall(MAINNET_BEM, IERC20Metadata.decimals.selector, abi.encode(uint8(8)));
        vm.etch(MAINNET_CUSTODY, hex"00");
        vm.mockCall(MAINNET_CUSTODY, ITapeSwarmBemCustody.bem.selector, abi.encode(MAINNET_BEM));
        vm.mockCall(MAINNET_CUSTODY, ITapeSwarmBemCustody.slots.selector, abi.encode(uint256(0)));
        vm.mockCall(MAINNET_CUSTODY, ITapeSwarmBemCustody.totalSlots.selector, abi.encode(uint256(0)));
        TapeSwarmBemEligibility eligibility = new TapeSwarmBemEligibility(MAINNET_CUSTODY, IERC20(MAINNET_BEM));
        vm.etch(MAINNET_ELIGIBILITY, address(eligibility).code);

        // Nonces 2–5 already belong to the stage-1 contracts installed above.
        vm.setNonce(deployer, 6);
        // Use an explicit scoped sender. Foundry may dynamically link the fixture creation.
        vm.startPrank(deployer);
        DrandQuicknetEntropy entropy = new DrandQuicknetEntropy();
        vm.stopPrank();
        assertEq(address(entropy), MAINNET_QUICKNET);
        vm.etch(MAINNET_V2_ROUTER, hex"00");
        vm.etch(MAINNET_V2_FACTORY, hex"00");
        vm.etch(MAINNET_WOKB, hex"00");
        vm.mockCall(MAINNET_V2_ROUTER, IPolV2Router.factory.selector, abi.encode(MAINNET_V2_FACTORY));
        vm.mockCall(MAINNET_V2_ROUTER, IPolV2Router.WETH.selector, abi.encode(MAINNET_WOKB));
        vm.setNonce(deployer, 9);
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
