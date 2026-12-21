// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {DeployXLayer} from "../script/DeployXLayer.s.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {SILToken} from "../src/SILToken.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {TapeSwarmBemEligibility} from "../src/TapeSwarmBemEligibility.sol";
import {DrandQuicknetEntropy} from "../src/DrandQuicknetEntropy.sol";
import {UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";
import {TapMul4x6CircuitFixture} from "./TapMul4x6Verifier.t.sol";
import {TapAesSboxCircuitFixture} from "./TapAesSboxVerifier.t.sol";

interface ITapeSwarmRehearsal {
    function slots(address holder) external view returns (uint256);
    function totalSlots() external view returns (uint256);
    function unbonding(address holder) external view returns (uint128 pending, uint64 unlockAt);
    function stake(uint256 count) external payable;
    function requestUnstake(uint256 count) external;
}

/// @dev Mainnet reads come from the configured fork. All deployments and actions run in Forge memory.
contract XLayerPreLaunchRehearsalTest is Test, DeployXLayer, TapMul4x6CircuitFixture, TapAesSboxCircuitFixture {
    address private constant REGISTRY = address(bytes20(hex"21f89cf1622a10e4795d689e81109b558118c09b"));
    address private constant TEST1_COLLECTION = address(bytes20(hex"0e91460d6823c711643e650a9a4c0cc21de41614"));
    address private constant BEM = address(bytes20(hex"60e62efa9405d6873c5deabd4e6cc91c25363952"));
    address private constant TAPEOUT_TREASURY = 0x571d447f4f24688eC35Ccf07f1D6993655F6aF15;
    uint256 private constant REGISTRY_DEPLOYMENT_BLOCK = 77_843_145;
    uint256 private constant TEST1_ID = 1884;
    uint256 private constant INITIAL_RESERVE = 21_000_000 ether;
    uint256 private constant IP_PRICE = 10 ether;

    function testXLayerForkReusesStageOneWithoutWiringRegistryOrSchedulingGenesis() public {
        vm.skip(!_hasFork() || block.chainid != 196 || block.number < 78_062_065, "Run with the xlayer196 profile on a post-stage-1 mainnet fork");
        assertEq(block.chainid, 196, "X Layer mainnet chain ID");
        emit log_named_uint("Pinned X Layer fork block", block.number);

        TCT1MotherboardRegistry registry = TCT1MotherboardRegistry(REGISTRY);
        assertGt(REGISTRY.code.length, 0);
        assertEq(address(registry.collection()), TEST1_COLLECTION);
        assertEq(registry.deploymentBlock(), REGISTRY_DEPLOYMENT_BLOCK);
        assertEq(registry.arena(), address(0));
        assertEq(address(registry.miningPool()), address(0));
        assertEq(address(registry.dividendPool()), address(0));
        assertEq(address(registry.externalDividendPool()), address(0));
        assertEq(IERC20Metadata(BEM).symbol(), "BEM");
        assertEq(IERC20Metadata(BEM).decimals(), 8);
        address holder = registry.collection().ownerOf(TEST1_ID);
        assertNotEq(holder, address(0));

        vm.startPrank(holder);
        registry.softStake(TEST1_ID);
        registry.setMpwConfig(TEST1_ID, true, 1200);
        vm.stopPrank();
        uint256 priorCount = registry.registeredCount();
        uint256 priorWeight = registry.genesisHashrate(TEST1_ID);
        uint32 priorVersion = registry.registrationVersion(TEST1_ID);
        assertGt(priorWeight, 0);

        Deployment memory deployed = _deployWithVerifiedAdapters(registry);
        _assertLinks(deployed);
        _assertLaunchLockedOut(deployed, holder);
        assertEq(registry.collection().ownerOf(TEST1_ID), holder);
        assertEq(registry.registeredCount(), priorCount);
        assertEq(registry.genesisHashrate(TEST1_ID), priorWeight);
        assertEq(registry.registrationVersion(TEST1_ID), priorVersion);
        (address landlord, uint8 slots,, uint16 feeBps, bool marketOpen) = registry.mpwInfo(TEST1_ID);
        assertEq(landlord, holder);
        assertGt(slots, 0);
        assertEq(feeBps, 1200);
        assertTrue(marketOpen);

        _assertPreLaunchFabAndIP(deployed);
        _assertTapeSwarmDiscount(deployed);
        _assertNativeAndBemBounties(deployed);
        assertEq(deployed.genesis.releasedEpochs(), 0);
        assertEq(deployed.genesis.sil().balanceOf(address(deployed.genesis)), INITIAL_RESERVE);
    }

    /// @dev A live registration is read before and after staging the core. No softStake,
    ///      MPW change, Registry wiring or clock change, even on the fork.
    function testForkExtensionRespectsExistingRegistration() public {
        uint256 sample = vm.envOr("EXTENSION_SAMPLE_TEST1", uint256(0));
        vm.skip(!_hasFork() || block.chainid != 196 || sample == 0, "Set EXTENSION_SAMPLE_TEST1 on a 196 fork");
        TCT1MotherboardRegistry registry = TCT1MotherboardRegistry(REGISTRY);
        address holder = registry.activeHolder(sample);
        assertNotEq(holder, address(0));
        uint32 version = registry.registrationVersion(sample);
        uint256 count = registry.registeredCount();
        (, , uint16 bonus, uint16 rent, bool listed) = registry.mpwInfo(sample);

        Deployment memory d = _deployWithVerifiedAdapters(registry);
        assertEq(address(d.boards), REGISTRY);
        assertEq(registry.arena(), address(0));
        assertEq(address(registry.miningPool()), address(0));
        assertEq(address(registry.dividendPool()), address(0));
        assertEq(address(registry.externalDividendPool()), address(0));
        assertEq(registry.registeredCount(), count);
        assertEq(registry.registrationVersion(sample), version);
        (uint16 gates, uint8 capacity) = d.fab.boardRules().profileOf(sample);
        assertGt(gates, 0);
        assertGt(capacity, 0);
        assertLe(capacity, 5);
        assertEq(d.fab.boardRules().genesisHashrate(sample), uint256(gates) * 10_000);
        (address landlord, uint8 slots, uint16 y, uint16 fee, bool open) = d.fab.mpwInfo(sample);
        assertEq(landlord, holder);
        assertEq(slots, capacity);
        assertEq(y, bonus);
        assertEq(fee, rent);
        assertEq(open, listed);
        assertFalse(d.fab.boardRules().ready());
        assertEq(d.genesis.genesisStartTime(), 0);
        assertEq(d.materials.genesisStartTime(), 0);
        assertFalse(d.genesis.genesisLocked() || d.materials.genesisLocked());
        assertEq(d.genesis.releasedEpochs(), 0);
        assertEq(d.genesis.sil().balanceOf(address(d.genesis)), INITIAL_RESERVE);
        (uint256 cost, uint64 policyVersion, uint32 rate) = d.fab.quoteGeneration(16, 0, 1);
        assertEq(cost, 40 ether);
        assertEq(rate, 10_000);
        assertEq(policyVersion, 1);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.mounted = true;
        order.motherboard = sample;
        vm.prank(holder);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.fab.requestGeneration(order, cost, 1, policyVersion);
        assertEq(d.fab.nextChipId(), 1);
    }

    function checkAuthority(address authority) external view {
        _checkGovernance(authority, address(this));
    }

    function testExtensionSigningThresholdGuard() public {
        address safe = makeAddr("extension governance interface fixture");
        vm.expectRevert("Separate multisig required");
        this.checkAuthority(safe);
        vm.etch(safe, hex"00");
        address[] memory owners = new address[](2);
        owners[0] = makeAddr("signer A");
        owners[1] = makeAddr("signer B");
        bytes memory list = abi.encodeWithSignature("getOwners()");
        bytes memory threshold = abi.encodeWithSignature("getThreshold()");
        vm.mockCall(safe, list, abi.encode(owners));
        vm.mockCall(safe, threshold, abi.encode(uint256(1)));
        vm.expectRevert("Invalid governance threshold");
        this.checkAuthority(safe);
        vm.mockCall(safe, threshold, abi.encode(uint256(2)));
        this.checkAuthority(safe);
        owners[1] = safe;
        vm.mockCall(safe, list, abi.encode(owners));
        vm.expectRevert("Self signer");
        this.checkAuthority(safe);
        owners[1] = owners[0];
        vm.mockCall(safe, list, abi.encode(owners));
        vm.expectRevert("Duplicate signer");
        this.checkAuthority(safe);
    }

    function _hasFork() private view returns (bool) {
        try vm.activeFork() returns (uint256) {
            return true;
        } catch {
            return false;
        }
    }

    function _deployWithVerifiedAdapters(TCT1MotherboardRegistry registry) private returns (Deployment memory deployed) {
        address administrator = registry.administrator();
        Adapters memory adapters = _mainnetAdapters(administrator);
        vm.startPrank(administrator);
        adapters.pol = _deployMainnetPolExecutor(adapters.bem, administrator);
        deployed = _deploy(administrator, adapters, _mainnetParameters());
        vm.stopPrank();
        _checkMainnetTracks(deployed);
        TapeSwarmBemEligibility staking = TapeSwarmBemEligibility(address(adapters.staking));
        DrandQuicknetEntropy entropy = DrandQuicknetEntropy(address(adapters.entropy));
        TapMul4x6Verifier verifier = TapMul4x6Verifier(MAINNET_MUL_VERIFIER);
        TapAesSboxVerifier aes = TapAesSboxVerifier(MAINNET_AES_VERIFIER);
        TrackParetoVerifier router = TrackParetoVerifier(address(adapters.pareto));
        UniswapV2PolExecutor pol = UniswapV2PolExecutor(address(adapters.pol));
        assertEq(address(deployed.vault.bem()), BEM);
        assertEq(address(deployed.fab.entropy()), MAINNET_QUICKNET);
        assertEq(entropy.fab(), address(deployed.fab));
        assertEq(entropy.arena(), address(deployed.iris));
        assertTrue(entropy.streamActive());
        assertEq(address(deployed.materials.staking()), address(staking));
        assertEq(address(staking), MAINNET_BEM_ELIGIBILITY);
        assertFalse(staking.isStaking(address(1)), "Inactive wallet receives full price");
        assertEq(address(deployed.pareto.verifier()), address(router));
        assertEq(address(router.verifiers(verifier.TRACK())), address(verifier));
        assertEq(address(router.verifiers(aes.TRACK())), address(aes));
        assertGt(address(deployed.bounty).code.length, 0);
        assertEq(address(deployed.vault.executor()), address(pol));
        assertEq(address(pol.vault()), address(deployed.vault));
        assertEq(deployed.fab.openRedlineNode(), 3);
        assertEq(address(deployed.pareto.tapeSwarm()), address(0));
    }

    function _assertNativeAndBemBounties(Deployment memory d) private {
        address sponsor = makeAddr("Fork-only EDA sponsor");
        address engineer = makeAddr("Fork-only EDA engineer");
        bytes memory multiplier = _referenceMultiplier();
        bytes memory sbox = _referenceSbox(false);
        IERC20Metadata bem = IERC20Metadata(BEM);
        uint64 deadline = uint64(block.timestamp + 1 days);
        uint256 nativeAmount = 1 ether;
        uint256 bemAmount = 1e8;
        vm.deal(sponsor, nativeAmount);

        vm.prank(sponsor);
        uint256 nativeId = d.bounty.createBounty{value: nativeAmount}(
            d.pareto.MUL_TRACK(), address(0), nativeAmount, 1000, 256, 4000, deadline
        );
        vm.startPrank(TAPEOUT_TREASURY);
        bem.approve(address(d.bounty), bemAmount);
        uint256 bemId = d.bounty.createBounty(keccak256("PoD-AES-SBox"), BEM, bemAmount, 416, 81, 1664, deadline);
        vm.stopPrank();

        bytes32 salt = keccak256("X Layer fork EDA solution");
        vm.startPrank(engineer);
        d.bounty.commitSolution(nativeId, _edaCommitment(address(d.bounty), nativeId, engineer, multiplier, salt));
        d.bounty.commitSolution(bemId, _edaCommitment(address(d.bounty), bemId, engineer, sbox, salt));
        vm.roll(block.number + 1);
        d.bounty.revealSolution(nativeId, multiplier, salt, payable(engineer));
        d.bounty.revealSolution(bemId, sbox, salt, payable(engineer));
        vm.stopPrank();

        assertEq(engineer.balance, 0.85 ether);
        assertEq(bem.balanceOf(engineer), 85_000_000);
        assertEq(d.vault.availableRevenue(address(0)), 0.15 ether);
        assertEq(d.vault.availableRevenue(BEM), 15_000_000);
        assertEq(d.vault.genesisPolReserve(address(0)), 0);
        assertEq(d.vault.genesisPolReserve(BEM), 0);
    }

    function _edaCommitment(address market, uint256 id, address engineer, bytes memory netlist, bytes32 salt)
        private view returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, market, id, engineer, keccak256(netlist), salt));
    }

    function _assertLinks(Deployment memory d) private view {
        assertEq(address(d.boards), REGISTRY);
        assertEq(d.genesis.genesisAdministrator(), d.boards.administrator());
        assertEq(d.genesis.miners(), address(d.mining));
        assertEq(d.genesis.pareto(), address(d.pareto));
        assertEq(d.genesis.genesisScheduleRelay(), address(d.materials));
        assertEq(address(d.mining.source()), address(d.fab));
        assertEq(address(d.boards.miningPool()), address(0));
        assertEq(address(d.boards.dividendPool()), address(0));
        assertEq(address(d.boards.externalDividendPool()), address(0));
        assertEq(d.boards.arena(), address(0));
        assertEq(d.materials.engine(), address(d.fab));
        assertEq(d.materials.arena(), address(d.iris));
        assertEq(d.fab.arena(), address(d.iris));
        assertEq(address(d.fab.pareto()), address(d.pareto));
    }

    function _assertLaunchLockedOut(Deployment memory d, address holder) private {
        assertEq(d.genesis.genesisStartTime(), 0);
        assertEq(d.materials.genesisStartTime(), 0);
        assertFalse(d.genesis.genesisLocked());
        assertFalse(d.materials.genesisLocked());
        assertFalse(d.genesis.isGenesisLive());
        assertFalse(d.materials.isGenesisLive());
        assertEq(d.genesis.releasedEpochs(), 0);
        assertEq(d.genesis.sil().totalSupply(), INITIAL_RESERVE);
        assertEq(d.genesis.sil().balanceOf(address(d.genesis)), INITIAL_RESERVE);
        (uint256 miningEmission, uint256 aiEmission) = d.genesis.release();
        assertEq(miningEmission + aiEmission, 0);

        vm.startPrank(holder);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.mining.claimBoard(TEST1_ID);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.mining.claimChip(1);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.mining.claimLiquid();
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.dividends.claimDividend(TEST1_ID);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.vault.claimDividend(address(0), TEST1_ID);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.vault.claimDividend(BEM, TEST1_ID);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.iris.claimVested(1);
        vm.expectRevert(SiliconMaterials1155.InvalidPurchase.selector);
        d.materials.mintGenesisStarterPack(false);
        vm.expectRevert(SiliconMaterials1155.InvalidPurchase.selector);
        d.materials.mintGenesisStarterPack(true);
        vm.stopPrank();
    }

    function _assertPreLaunchFabAndIP(Deployment memory d) private {
        uint256 cost = d.fab.fabricationCost(100, 3);
        assertEq(cost, 220 ether);
        assertEq(d.fab.photoMaskCost(3), 2);
        assertEq(d.fab.photoMaskCost(4), 4);
        assertEq(d.fab.photoMaskCost(5), 6);
        assertEq(d.fab.quoteExternalFee(4, true, false, false), 0.04 ether);
        assertEq(d.fab.quoteExternalFee(5, true, false, true), 93_200_000);
        assertEq(d.fab.rigCount(), 0);

        address author = makeAddr("Fork-only PoD designer");
        address buyer = makeAddr("Fork-only unfunded IP buyer");
        SILToken sil = d.genesis.sil();
        LithoFabEngine.Fabrication memory order;
        order.gates = 100;
        order.node = 3;
        order.mounted = true;
        order.motherboard = TEST1_ID;
        vm.startPrank(buyer);
        sil.approve(address(d.fab), cost);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.fab.requestFabrication(order, cost);
        vm.stopPrank();
        assertEq(d.fab.pendingRigCount(), 0);
        assertEq(d.fab.nextChipId(), 1);
        assertEq(sil.balanceOf(address(d.fab)), 0);

        bytes32 track = d.pareto.MUL_TRACK();
        bytes32 pqcTrack = d.pareto.PQC_TRACK();
        bytes memory netlist = _referenceMultiplier();
        vm.startPrank(author);
        vm.expectRevert(TrackParetoVerifier.UnsupportedTrack.selector);
        d.pareto.verifyAndSubmit(pqcTrack, netlist);
        bytes32 fingerprint = d.pareto.verifyAndSubmit(track, netlist);
        d.pareto.listBlueprint(fingerprint, IP_PRICE, true);
        bytes32 aesTrack = d.pareto.AES_TRACK();
        bytes32 aesFingerprint = d.pareto.verifyAndSubmit(aesTrack, _referenceSbox(false));
        d.pareto.listBlueprint(aesFingerprint, IP_PRICE, true);
        vm.stopPrank();
        assertNotEq(fingerprint, bytes32(0));
        assertEq(d.pareto.frontierOf(track).length, 1);
        assertNotEq(aesFingerprint, fingerprint);
        assertEq(d.pareto.frontierOf(aesTrack).length, 1);
        assertTrue(d.pareto.usableBlueprint(aesFingerprint, author, 416));
        assertEq(sil.balanceOf(author), 0);
        assertEq(sil.balanceOf(address(d.pareto)), 0);

        vm.startPrank(buyer);
        sil.approve(address(d.pareto), IP_PRICE);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, buyer, 0, IP_PRICE));
        d.pareto.buyBlueprint(fingerprint, IP_PRICE);
        vm.stopPrank();
        assertFalse(d.pareto.licensed(fingerprint, buyer));
    }

    function _assertTapeSwarmDiscount(Deployment memory d) private {
        ITapeSwarmRehearsal custody = ITapeSwarmRehearsal(MAINNET_TAPE_SWARM_STAKING);
        uint256 pack = d.materials.IRIS_PACK();
        uint256 probe = d.materials.HIGH_VOLTAGE_PROBE();
        uint256 packPrice = d.materials.quote(pack, TAPEOUT_TREASURY);
        uint256 probePrice = d.materials.quote(probe, TAPEOUT_TREASURY);
        assertEq(custody.totalSlots(), 0);
        assertGe(IERC20Metadata(BEM).balanceOf(TAPEOUT_TREASURY), 10_000_000_000);

        // The funded address is impersonated only in this isolated fork.
        vm.startPrank(TAPEOUT_TREASURY);
        IERC20Metadata(BEM).approve(address(custody), 10_000_000_000);
        custody.stake{value: 0.1 ether}(1);
        assertEq(custody.slots(TAPEOUT_TREASURY), 1);
        assertTrue(d.materials.staking().isStaking(TAPEOUT_TREASURY));
        assertEq(d.materials.quote(pack, TAPEOUT_TREASURY), packPrice * 80 / 100);
        assertEq(d.materials.quote(probe, TAPEOUT_TREASURY), probePrice * 80 / 100);
        custody.requestUnstake(1);
        vm.stopPrank();

        (uint128 pending, uint64 unlockAt) = custody.unbonding(TAPEOUT_TREASURY);
        assertEq(pending, 1);
        assertEq(unlockAt, block.timestamp + 7 days);
        assertEq(custody.slots(TAPEOUT_TREASURY), 0);
        assertFalse(d.materials.staking().isStaking(TAPEOUT_TREASURY));
        assertEq(d.materials.quote(pack, TAPEOUT_TREASURY), packPrice);
        assertEq(d.materials.quote(probe, TAPEOUT_TREASURY), probePrice);
    }
}
