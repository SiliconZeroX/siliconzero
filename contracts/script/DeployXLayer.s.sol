// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";
import {TEST1_DIRECTORY_HASH} from "../src/Test1BoardTable.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";
import {ActiveHashratePool, IHashrateSource} from "../src/ActiveHashratePool.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {LithoFabEngine, IParetoStatus} from "../src/LithoFabEngine.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {PoADParetoAndIP} from "../src/PoADParetoAndIP.sol";
import {EDABountyMarket} from "../src/EDABountyMarket.sol";
import {POLBuybackVault, IPolExecutor} from "../src/POLBuybackVault.sol";
import {UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";
import {TapeSwarmBemEligibility} from "../src/TapeSwarmBemEligibility.sol";
import {DrandQuicknetEntropy} from "../src/DrandQuicknetEntropy.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {INetlistScore, IBemStaking, IEntropy, IParetoVerifier} from "../src/interfaces/IProtocolAdapters.sol";
import {ITapeSwarmAdapter} from "../src/interfaces/ITapeSwarmAdapter.sol";
import {XLAYER_TEST1_COLLECTION} from "../src/PreLaunchNetlistScore.sol";

interface IBindableXLayerEntropy {
    function bindFab(address fab) external;
    function bindArena(address arena) external;
    function fab() external view returns (address);
    function arena() external view returns (address);
    function streamActive() external view returns (bool);
}

interface IExtensionGovernance {
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
}

contract DeployXLayer is Script {
    address internal constant MAINNET_REGISTRY = address(bytes20(hex"21f89cf1622a10e4795d689e81109b558118c09b"));
    uint256 internal constant MAINNET_REGISTRY_BLOCK = 77_843_145;
    bytes32 private constant MAINNET_REGISTRY_CODEHASH =
        0xf9ef08fd38a9036ed44ffa1da567937c9428f5af15f43638c68f52d0926ac4ae;
    address private constant MAINNET_SCORE = address(bytes20(hex"42af8fa79c199ac2f641d60fba0d020b7bcdc214"));
    address internal constant MAINNET_BEM = address(bytes20(hex"60e62efa9405d6873c5deabd4e6cc91c25363952"));
    address internal constant MAINNET_TAPE_SWARM_STAKING = 0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776;
    address internal constant MAINNET_MUL_VERIFIER = 0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df;
    address internal constant MAINNET_AES_VERIFIER = 0xEbd5c1464a4ab6F48c44925112450C01a3fc4249;
    address internal constant MAINNET_TRACK_ROUTER = 0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2;
    address internal constant MAINNET_BEM_ELIGIBILITY = 0x522f5CcF6c8D16e840AD064b221972DA56762053;
    address internal constant MAINNET_QUICKNET = 0x192BD07159f7EaDf83B49dAae23285d50b67a6e0;
    bytes32 private constant MAINNET_SCORE_CODEHASH =
        0x858fc6058e5d890e1bc4ac0fc77d79a78d6f82f16440cdbc26044fc997b24b97;

    struct Adapters {
        address tct1;
        TCT1MotherboardRegistry existingRegistry;
        INetlistScore score;
        IERC20 bem;
        IBemStaking staking;
        IEntropy entropy;
        IParetoVerifier pareto;
        TrackParetoVerifier bountyVerifier;
        IPolExecutor pol;
        bool bindUniswapV2Pol;
        bool bindEntropy;
        ITapeSwarmAdapter swarm;
        address extensionGovernance;
    }

    struct Parameters {
        uint256 starterOkb;
        uint256 starterBem;
        uint256[2] licenseOkb;
        uint256[2] licenseBem;
    }

    struct Deployment {
        GenesisEmissionVault genesis;
        TCT1MotherboardRegistry boards;
        ActiveHashratePool mining;
        TCT1DividendPool dividends;
        POLBuybackVault vault;
        SiliconMaterials1155 materials;
        LithoFabEngine fab;
        IRISHuntArena iris;
        PoADParetoAndIP pareto;
        EDABountyMarket bounty;
    }

    function run() external virtual returns (Deployment memory deployment) {
        bool mainnet = block.chainid == 196;
        require(mainnet || block.chainid == 1952, "Expected X Layer 196 or 1952");
        if (mainnet) {
            require(vm.envOr("ALLOW_MAINNET_DEPLOY", false), "Mainnet disabled");
            if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
                require(vm.envOr("ALLOW_CORE_V12_BROADCAST", false), "Core release approval required");
                require(vm.envOr("ALLOW_QUICKNET_BIND", false), "Review both irreversible Quicknet links");
            }
        }
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(deployer != address(0), "Missing deployer");
        Adapters memory adapters = mainnet ? _mainnetAdapters(deployer) : _testnetAdapters(deployer);
        Parameters memory parameters = mainnet ? _mainnetParameters() : _readTestnetParameters();
        _checkStakingAdapter(adapters.staking, deployer);

        vm.startBroadcast(deployer);
        if (mainnet) adapters.pol = _deployMainnetPolExecutor(adapters.bem, deployer);
        deployment = _deploy(deployer, adapters, parameters);
        if (!mainnet) _bindTestnetRegistry(deployment);
        vm.stopBroadcast();

        if (mainnet && (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume))) {
            require(
                vm.envAddress("REVIEWED_FAB_ADDRESS") == address(deployment.fab)
                    && vm.envAddress("REVIEWED_IRIS_ADDRESS") == address(deployment.iris),
                "Quicknet targets changed since rehearsal"
            );
        }
        _printFrontendEnv(deployment);
        if (mainnet && adapters.extensionGovernance == deployer) {
            console2.log("PREVIEW ONLY: governance placeholder. Set and review EXTENSION_GOVERNANCE before deployment.");
        }
        _printAddress("EXTENSION_GOVERNANCE", deployment.materials.policy().governance());
        _printAddress("ECONOMIC_POLICY", address(deployment.materials.policy()));
        _printAddress("PROCESS_GENERATIONS", address(deployment.materials.generations()));
        _printAddress("GAMEPLAY_MODULE_REGISTRY", address(deployment.materials.modules()));
        if (mainnet) {
            _checkMainnetTracks(deployment);
            _printAddress("NEXT_PUBLIC_BOARD_RULES_ADDRESS", address(deployment.genesis.boardRules()));
            console2.log("Test1 V2 ready for later Registry binding and permissionless import");
            console2.log("Verified EDA and PoAD/IP tracks: PoD-Mul4x6, PoD-AES-SBox");
            _printAddress("NEXT_PUBLIC_MUL_VERIFIER_ADDRESS", MAINNET_MUL_VERIFIER);
            console2.log(string.concat("NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH=", vm.toString(MAINNET_MUL_VERIFIER.codehash)));
            _printAddress("NEXT_PUBLIC_AES_SBOX_VERIFIER_ADDRESS", MAINNET_AES_VERIFIER);
            console2.log(string.concat("NEXT_PUBLIC_AES_SBOX_VERIFIER_CODE_HASH=", vm.toString(MAINNET_AES_VERIFIER.codehash)));
            console2.log("Step 1 complete. Registry setters and Genesis activation are separate steps.");
        }
        if (address(deployment.bounty) != address(0)) _printAddress("EDA_BOUNTY_ADDRESS", address(deployment.bounty));
        _printAddress("BEM_STAKING_ADDRESS", address(adapters.staking));
        _printAddress("ENTROPY_ADDRESS", address(adapters.entropy));
        _printAddress("POL_EXECUTOR_ADDRESS", address(adapters.pol));
        _printAddress("PARETO_VERIFIER_ADDRESS", address(adapters.pareto));
        if (adapters.bindEntropy) {
            console2.log("Entropy stream active:", IBindableXLayerEntropy(address(adapters.entropy)).streamActive());
        }
        console2.log("Genesis locked:", deployment.genesis.genesisLocked());
        console2.log("Genesis released epochs:", deployment.genesis.releasedEpochs());
        console2.log("Genesis remains unscheduled. Confirm mined receipts before using candidate addresses.");
    }

    function _testnetAdapters(address deployer) private view returns (Adapters memory adapters) {
        adapters.tct1 = vm.envAddress("TCT1_ADDRESS");
        require(adapters.tct1.code.length != 0, "Missing ERC721");
        address registryAddress = vm.envOr("EXISTING_REGISTRY_ADDRESS", address(0));
        if (registryAddress == address(0)) {
            adapters.score = INetlistScore(_required("NETLIST_SCORE_ADDRESS"));
        } else {
            adapters.existingRegistry = _unwiredRegistry(registryAddress, adapters.tct1, deployer);
        }
        adapters.bem = IERC20(_required("BEM_ADDRESS"));
        adapters.staking = IBemStaking(_required("BEM_STAKING_ADDRESS"));
        adapters.entropy = IEntropy(_required("ENTROPY_ADDRESS"));
        adapters.pareto = IParetoVerifier(_required("PARETO_VERIFIER_ADDRESS"));
        adapters.pol = IPolExecutor(_required("POL_EXECUTOR_ADDRESS"));
        adapters.bindUniswapV2Pol = vm.envOr("BIND_UNISWAP_V2_POL_EXECUTOR", false);
        adapters.bindEntropy = vm.envOr("BIND_ENTROPY", vm.envOr("BIND_ORAND_ENTROPY", false));
        if (vm.envOr("DEPLOY_EDA_BOUNTY", false)) {
            adapters.bountyVerifier = TrackParetoVerifier(address(adapters.pareto));
        }
        address swarm = vm.envOr("TAPE_SWARM_ADDRESS", address(0));
        require(swarm == address(0) || swarm.code.length != 0, "Missing TapeSwarm adapter");
        adapters.swarm = ITapeSwarmAdapter(swarm);
    }

    function _mainnetParameters() internal pure returns (Parameters memory) {
        return Parameters({
            starterOkb: 0.02 ether,
            starterBem: 23_300_000,
            licenseOkb: [uint256(0.04 ether), uint256(0.08 ether)],
            licenseBem: [uint256(46_600_000), uint256(93_200_000)]
        });
    }

    function _readTestnetParameters() private view returns (Parameters memory parameters) {
        parameters.starterOkb = vm.envUint("STARTER_OKB_WEI");
        parameters.starterBem = vm.envUint("STARTER_BEM_UNITS");
        parameters.licenseOkb = [vm.envUint("LICENSE_7NM_OKB_WEI"), vm.envUint("LICENSE_2NM_OKB_WEI")];
        parameters.licenseBem = [vm.envUint("LICENSE_7NM_BEM_UNITS"), vm.envUint("LICENSE_2NM_BEM_UNITS")];
        require(
            parameters.starterOkb != 0 && parameters.starterBem != 0 && parameters.licenseOkb[0] != 0
                && parameters.licenseOkb[1] > parameters.licenseOkb[0] && parameters.licenseBem[0] != 0
                && parameters.licenseBem[1] > parameters.licenseBem[0],
            "Invalid policy parameters"
        );
    }

    // Interface checks are a deployment guard, not proof of signer independence or wallet implementation.
    function _checkGovernance(address authority, address deployer) internal view {
        require(authority != deployer && authority.code.length != 0, "Separate multisig required");
        uint256 threshold = IExtensionGovernance(authority).getThreshold();
        address[] memory owners = IExtensionGovernance(authority).getOwners();
        require(threshold >= 2 && threshold <= owners.length, "Invalid governance threshold");
        for (uint256 i; i < owners.length; ++i) {
            require(owners[i] != address(0), "Zero signer");
            require(owners[i] != authority, "Self signer");
            for (uint256 j; j < i; ++j) require(owners[i] != owners[j], "Duplicate signer");
        }
    }

    function _mainnetAdapters(address deployer) internal view returns (Adapters memory a) {
        a.extensionGovernance = vm.envOr("EXTENSION_GOVERNANCE", deployer);
        if (
            a.extensionGovernance != deployer || vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)
                || vm.isContext(VmSafe.ForgeContext.ScriptResume)
        ) _checkGovernance(a.extensionGovernance, deployer);
        address registry = vm.envOr("EXISTING_REGISTRY_ADDRESS", address(0));
        require(registry == address(0) || registry == MAINNET_REGISTRY, "Wrong mainnet Registry");
        a.existingRegistry = _mainnetRegistry(deployer);
        a.tct1 = XLAYER_TEST1_COLLECTION;
        require(a.tct1.code.length != 0, "Missing ERC721");
        address bem = vm.envOr("BEM_ADDRESS", MAINNET_BEM);
        require(bem == MAINNET_BEM && bem.code.length != 0, "Wrong X Layer BEM");
        a.bem = IERC20(bem);
        // The phase-1 build profile must reproduce all three complete runtimes, including metadata.
        require(
            MAINNET_TRACK_ROUTER.codehash == keccak256(type(TrackParetoVerifier).runtimeCode)
                && MAINNET_MUL_VERIFIER.codehash == keccak256(type(TapMul4x6Verifier).runtimeCode)
                && MAINNET_AES_VERIFIER.codehash == keccak256(type(TapAesSboxVerifier).runtimeCode),
            "Unexpected stage 1 verifier code"
        );
        TrackParetoVerifier router = TrackParetoVerifier(MAINNET_TRACK_ROUTER);
        require(
            router.owner() == deployer
                && address(router.verifiers(TapMul4x6Verifier(MAINNET_MUL_VERIFIER).TRACK())) == MAINNET_MUL_VERIFIER
                && address(router.verifiers(TapAesSboxVerifier(MAINNET_AES_VERIFIER).TRACK())) == MAINNET_AES_VERIFIER,
            "Unexpected stage 1 verifier wiring"
        );
        TapeSwarmBemEligibility eligibility = TapeSwarmBemEligibility(MAINNET_BEM_ELIGIBILITY);
        require(
            MAINNET_BEM_ELIGIBILITY.code.length != 0 && MAINNET_TAPE_SWARM_STAKING.code.length != 0
                && eligibility.custody() == MAINNET_TAPE_SWARM_STAKING && address(eligibility.bem()) == bem
                && eligibility.custodyCodeHash() == MAINNET_TAPE_SWARM_STAKING.codehash,
            "Unexpected stage 1 eligibility wiring"
        );
        DrandQuicknetEntropy entropy = DrandQuicknetEntropy(MAINNET_QUICKNET);
        require(
            MAINNET_QUICKNET.code.length != 0 && entropy.deployer() == deployer && entropy.fab() == address(0)
                && entropy.arena() == address(0) && !entropy.streamActive(),
            "Unexpected stage 1 Quicknet wiring"
        );
        a.staking = eligibility;
        a.entropy = entropy;
        a.pareto = router;
        a.bountyVerifier = router;
        a.bindUniswapV2Pol = true;
        a.bindEntropy = true;
    }

    function _deployMainnetPolExecutor(IERC20 bem, address admin) internal returns (UniswapV2PolExecutor) {
        return new UniswapV2PolExecutor(
            0x182a927119D56008d921126764bF884221b10f59,
            0xDf38F24fE153761634Be942F9d859f3DBA857E95,
            0xe538905cf8410324e03A5A23C1c177a474D59b2b,
            bem,
            admin
        );
    }

    function _checkMainnetTracks(Deployment memory d) internal view {
        bytes32 mul = d.pareto.MUL_TRACK();
        bytes32 aes = d.pareto.AES_TRACK();
        (uint32 mulGates,,) = d.pareto.referenceBox(mul);
        (uint32 aesGates,,) = d.pareto.referenceBox(aes);
        require(
            address(d.pareto.verifier()) == MAINNET_TRACK_ROUTER && address(d.bounty.polVault()) == address(d.vault)
                && address(d.bounty.trackVerifier()) == MAINNET_TRACK_ROUTER && d.bounty.trackSupported(mul)
                && d.bounty.trackSupported(aes) && mulGates != 0 && aesGates != 0,
            "EDA or PoAD tracks incomplete"
        );
    }

    function _printFrontendEnv(Deployment memory d) internal view {
        console2.log("# Pre-launch public settings. CANDIDATE_ fields are for receipt review only.");
        _printAddress("NEXT_PUBLIC_TCT1_ADDRESS", address(d.boards.collection()));
        _printAddress("NEXT_PUBLIC_REGISTRY_ADDRESS", address(d.boards));
        console2.log(string.concat("NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK=", vm.toString(d.boards.deploymentBlock())));
        console2.log(string.concat("NEXT_PUBLIC_GENESIS_TIMESTAMP=", vm.toString(d.genesis.genesisStartTime())));
        string memory prefix = block.chainid == 196 ? "CANDIDATE_" : "NEXT_PUBLIC_";
        _printAddress(string.concat(prefix, "GENESIS_VAULT_ADDRESS"), address(d.genesis));
        _printAddress(string.concat(prefix, "MATERIALS_ADDRESS"), address(d.materials));
        _printAddress(string.concat(prefix, "MINING_POOL_ADDRESS"), address(d.mining));
        _printAddress(string.concat(prefix, "TCT1_DIVIDEND_POOL_ADDRESS"), address(d.dividends));
        _printAddress(string.concat(prefix, "FAB_ENGINE_ADDRESS"), address(d.fab));
        _printAddress(string.concat(prefix, "IRIS_ARENA_ADDRESS"), address(d.iris));
        _printAddress(string.concat(prefix, "PARETO_ADDRESS"), address(d.pareto));
        _printAddress(string.concat(prefix, "POL_VAULT_ADDRESS"), address(d.vault));
        _printAddress(string.concat(prefix, "SIL_ADDRESS"), address(d.genesis.sil()));
        _printAddress(string.concat(prefix, "BEM_ADDRESS"), address(d.vault.bem()));
    }

    function _printAddress(string memory key, address value) internal pure {
        console2.log(string.concat(key, "=", vm.toString(value)));
    }

    function _required(string memory name) private view returns (address target) {
        target = vm.envAddress(name);
        require(target.code.length != 0, string.concat("Missing adapter: ", name));
    }

    function _checkStakingAdapter(IBemStaking adapter, address account) private view {
        (bool success, bytes memory response) = address(adapter).staticcall(abi.encodeCall(IBemStaking.isStaking, (account)));
        require(success && response.length == 32 && abi.decode(response, (uint256)) <= 1, "Invalid BEM staking adapter");
    }

    function _mainnetRegistry(address deployer) private view returns (TCT1MotherboardRegistry registry) {
        require(MAINNET_REGISTRY.codehash == MAINNET_REGISTRY_CODEHASH, "Unexpected mainnet Registry code");
        registry = _unwiredRegistry(MAINNET_REGISTRY, XLAYER_TEST1_COLLECTION, deployer);
        require(registry.deploymentBlock() == MAINNET_REGISTRY_BLOCK, "Wrong mainnet Registry block");
        require(
            address(registry.netlist()) == MAINNET_SCORE && MAINNET_SCORE.codehash == MAINNET_SCORE_CODEHASH,
            "Unexpected mainnet score"
        );
    }

    function _unwiredRegistry(address target, address collection, address admin)
        private
        view
        returns (TCT1MotherboardRegistry registry)
    {
        require(target.code.length != 0, "Missing existing Registry");
        registry = TCT1MotherboardRegistry(target);
        require(address(registry.collection()) == collection && registry.administrator() == admin, "Wrong Registry");
        require(registry.deploymentBlock() != 0 && registry.deploymentBlock() <= block.number, "Invalid Registry block");
        require(
            registry.arena() == address(0) && address(registry.miningPool()) == address(0)
                && address(registry.dividendPool()) == address(0)
                && address(registry.externalDividendPool()) == address(0),
            "Registry already wired"
        );
    }

    function _deploy(address admin, Adapters memory a, Parameters memory p) internal returns (Deployment memory d) {
        d.genesis = new GenesisEmissionVault(admin);
        d.boards = a.existingRegistry;
        if (address(d.boards) == address(0)) d.boards = new TCT1MotherboardRegistry(a.tct1, a.score, admin);
        d.mining = new ActiveHashratePool(d.genesis, d.boards, admin);
        d.dividends = new TCT1DividendPool(d.genesis.sil(), d.boards);
        d.vault = new POLBuybackVault(d.genesis.sil(), a.bem, a.pol, d.boards, admin);
        address authority = block.chainid == 196 ? a.extensionGovernance : admin;
        d.materials = new SiliconMaterials1155(
            d.genesis, a.bem, a.staking, address(d.vault), address(d.mining), p.starterOkb, p.starterBem, admin, authority
        );
        d.fab = new LithoFabEngine(
            d.genesis.sil(),
            d.materials,
            d.boards,
            d.mining,
            d.dividends,
            a.bem,
            address(d.vault),
            a.entropy,
            p.licenseOkb,
            p.licenseBem,
            admin
        );
        require(
            d.fab.chipNFT().factory() == address(d.fab) && address(d.fab.chipNFT().artwork()).code.length > 0
                && address(d.fab.exchange().chips()) == address(d.fab.chipNFT())
                && address(d.fab.exchange().currency()) == address(d.genesis.sil()),
            "Chip ownership wiring incomplete"
        );
        d.iris = new IRISHuntArena(d.fab);
        if (block.chainid == 196) {
            Test1BoardRulesV2 rules = d.genesis.boardRules();
            require(
                address(rules).code.length > 0 && rules.REGISTRY() == d.boards
                    && rules.DIRECTORY_HASH() == TEST1_DIRECTORY_HASH && d.mining.boardRules() == rules
                    && d.dividends.boardRules() == rules && d.vault.boardRules() == rules
                    && d.fab.boardRules() == rules && !rules.ready(),
                "Test1 V2 wiring mismatch"
            );
        }
        d.pareto = new PoADParetoAndIP(d.fab, a.pareto, a.swarm, admin);
        if (address(a.bountyVerifier) != address(0)) d.bounty = new EDABountyMarket(a.bountyVerifier, d.vault);
        if (block.chainid == 196) d.genesis.setLaunchRegistry(address(d.boards));
        d.genesis.setGenesisScheduleRelay(address(d.materials));
        d.genesis.setPools(address(d.mining), address(d.pareto));
        d.mining.setSource(IHashrateSource(address(d.fab)));
        d.materials.wire(address(d.fab), address(d.iris));
        d.fab.wire(address(d.iris), IParetoStatus(address(d.pareto)));
        if (a.bindEntropy) {
            IBindableXLayerEntropy entropy = IBindableXLayerEntropy(address(a.entropy));
            entropy.bindFab(address(d.fab));
            entropy.bindArena(address(d.iris));
            require(entropy.fab() == address(d.fab) && entropy.arena() == address(d.iris), "Entropy caller binding incomplete");
        }
        if (a.bindUniswapV2Pol) {
            UniswapV2PolExecutor executor = UniswapV2PolExecutor(address(a.pol));
            executor.bindVault(d.vault);
            require(address(executor.vault()) == address(d.vault), "POL vault binding incomplete");
        }

        require(
            d.materials.policy().governance() == authority && d.materials.policy().version() == 1
                && d.materials.generations().governance() == authority && d.materials.generations().latest() == 1
                && d.materials.generations().genesis() == d.genesis && d.fab.policy() == d.materials.policy()
                && d.fab.generations() == d.materials.generations() && d.materials.modules().fab() == address(d.fab)
                && d.materials.modules().governance() == authority,
            "Extension wiring mismatch"
        );
        _checkNewDeployment(admin, d);
        _checkSettlementBindings(d);
    }

    /// @dev The testnet workflows use an isolated Registry and still wire it in a single run.
    function _bindTestnetRegistry(Deployment memory d) internal {
        require(block.chainid == 1952, "Registry wiring is testnet only");
        d.boards.setArena(address(d.iris));
        d.boards.setRewardPools(d.mining, d.dividends, d.vault);
        require(
            d.boards.arena() == address(d.iris) && address(d.boards.miningPool()) == address(d.mining)
                && address(d.boards.dividendPool()) == address(d.dividends)
                && address(d.boards.externalDividendPool()) == address(d.vault),
            "Registry wiring incomplete"
        );
    }

    function _checkNewDeployment(address admin, Deployment memory d) private view {
        require(
            d.genesis.genesisAdministrator() == admin && d.genesis.genesisStartTime() == 0 && !d.genesis.genesisLocked()
                && !d.genesis.isGenesisLive() && d.genesis.releasedEpochs() == 0 && d.materials.genesisStartTime() == 0
                && !d.materials.genesisLocked() && d.genesis.sil().balanceOf(address(d.genesis)) == d.genesis.sil().CAP()
                && d.genesis.sil().totalSupply() == d.genesis.sil().CAP()
                && d.genesis.announcedGenesisTime() == 0
                && (block.chainid != 196 || address(d.genesis.launchRegistry()) == address(d.boards)),
            "Genesis must remain unscheduled"
        );
        require(
            d.genesis.genesisScheduleRelay() == address(d.materials) && d.genesis.miners() == address(d.mining)
                && d.genesis.pareto() == address(d.pareto) && address(d.mining.source()) == address(d.fab)
                && d.materials.engine() == address(d.fab) && d.materials.arena() == address(d.iris)
                && d.fab.arena() == address(d.iris) && address(d.fab.pareto()) == address(d.pareto),
            "Protocol wiring incomplete"
        );
    }

    /// @dev Validate the reciprocal addresses while the Registry is still unbound.
    function _checkSettlementBindings(Deployment memory d) private view {
        address registry = address(d.boards);
        address token = address(d.genesis.sil());
        require(
            address(d.mining).code.length != 0 && address(d.dividends).code.length != 0
                && address(d.vault).code.length != 0 && address(d.iris).code.length != 0
                && address(d.mining) != address(d.dividends) && address(d.dividends) != address(d.vault)
                && address(d.mining) != address(d.vault),
            "Missing or overlapping settlement contracts"
        );
        require(
            address(d.mining.registry()) == registry && address(d.mining.genesis()) == address(d.genesis)
                && address(d.mining.sil()) == token
                && address(d.dividends.registry()) == registry && address(d.dividends.genesis()) == address(d.genesis)
                && address(d.dividends.sil()) == token
                && address(d.vault.registry()) == registry && address(d.vault.genesis()) == address(d.genesis)
                && address(d.vault.sil()) == token
                && address(d.iris.boards()) == registry && address(d.iris.genesis()) == address(d.genesis)
                && address(d.iris.fab()) == address(d.fab) && address(d.iris.dividends()) == address(d.dividends)
                && d.iris.mining() == address(d.mining) && address(d.iris.materials()) == address(d.materials)
                && address(d.fab.boards()) == registry && address(d.fab.dividends()) == address(d.dividends)
                && d.materials.externalVault() == address(d.vault) && d.materials.mining() == address(d.mining),
            "Settlement interface mismatch"
        );
        require(
            d.boards.arena() == address(0) && address(d.boards.miningPool()) == address(0)
                && address(d.boards.dividendPool()) == address(0) && address(d.boards.externalDividendPool()) == address(0),
            "Registry already wired"
        );
    }
}
