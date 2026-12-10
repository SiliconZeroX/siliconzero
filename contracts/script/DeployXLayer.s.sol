// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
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
import {OrandFabricationEntropy} from "../src/OrandFabricationEntropy.sol";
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

contract DeployXLayer is Script {
    address internal constant MAINNET_REGISTRY = address(bytes20(hex"21f89cf1622a10e4795d689e81109b558118c09b"));
    uint256 internal constant MAINNET_REGISTRY_BLOCK = 77_843_145;
    bytes32 private constant MAINNET_REGISTRY_CODEHASH =
        0xf9ef08fd38a9036ed44ffa1da567937c9428f5af15f43638c68f52d0926ac4ae;
    address private constant MAINNET_SCORE = address(bytes20(hex"42af8fa79c199ac2f641d60fba0d020b7bcdc214"));
    address internal constant MAINNET_BEM = address(bytes20(hex"60e62efa9405d6873c5deabd4e6cc91c25363952"));
    address internal constant MAINNET_TAPE_SWARM_STAKING = 0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776;
    address internal constant MAINNET_ORAND = 0x6254c96c3d96653FCD4A7133Ff138F97656522B7;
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
            }
        }
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(deployer != address(0), "Missing deployer");
        Adapters memory adapters;
        adapters.tct1 = mainnet ? XLAYER_TEST1_COLLECTION : vm.envAddress("TCT1_ADDRESS");
        require(adapters.tct1.code.length != 0, "Missing ERC721");
        address registryAddress = vm.envOr("EXISTING_REGISTRY_ADDRESS", address(0));
        if (mainnet) {
            require(registryAddress == address(0) || registryAddress == MAINNET_REGISTRY, "Wrong mainnet Registry");
            adapters.existingRegistry = _mainnetRegistry(deployer);
        } else if (registryAddress == address(0)) {
            adapters.score = INetlistScore(_required("NETLIST_SCORE_ADDRESS"));
        } else {
            adapters.existingRegistry = _unwiredRegistry(registryAddress, adapters.tct1, deployer);
        }
        address bem = mainnet ? vm.envOr("BEM_ADDRESS", MAINNET_BEM) : _required("BEM_ADDRESS");
        if (mainnet) require(bem == MAINNET_BEM && bem.code.length != 0, "Wrong X Layer BEM");
        adapters.bem = IERC20(bem);
        bool deployAdapters = vm.envOr("DEPLOY_XLAYER_ADAPTERS", false);
        if (mainnet && vm.isContext(VmSafe.ForgeContext.ScriptGroup)) {
            require(deployAdapters, "Use verified v1.2 adapters");
        }
        if (deployAdapters) {
            require(mainnet, "Built-in adapters require X Layer 196");
        } else {
            adapters.staking = IBemStaking(_required("BEM_STAKING_ADDRESS"));
            adapters.entropy = IEntropy(_required("ENTROPY_ADDRESS"));
            adapters.pareto = IParetoVerifier(_required("PARETO_VERIFIER_ADDRESS"));
            adapters.pol = IPolExecutor(_required("POL_EXECUTOR_ADDRESS"));
            adapters.bindUniswapV2Pol = vm.envOr("BIND_UNISWAP_V2_POL_EXECUTOR", false);
            adapters.bindEntropy = vm.envOr("BIND_ENTROPY", vm.envOr("BIND_ORAND_ENTROPY", false));
            if (vm.envOr("DEPLOY_EDA_BOUNTY", false)) {
                adapters.bountyVerifier = TrackParetoVerifier(address(adapters.pareto));
            }
        }
        address swarm = vm.envOr("TAPE_SWARM_ADDRESS", address(0));
        require(swarm == address(0) || swarm.code.length != 0, "Missing TapeSwarm adapter");
        adapters.swarm = ITapeSwarmAdapter(swarm);

        Parameters memory parameters = _readParameters();
        TapMul4x6Verifier multiplier;
        TapAesSboxVerifier aes;
        vm.startBroadcast(deployer);
        if (deployAdapters) (adapters, multiplier, aes) = _deployXLayerAdapters(adapters, deployer);
        _checkStakingAdapter(adapters.staking, deployer);
        deployment = _deploy(deployer, adapters, parameters);
        vm.stopBroadcast();
        _printFrontendEnv(deployment);
        if (address(multiplier) != address(0)) {
            _printAddress("NEXT_PUBLIC_MUL_VERIFIER_ADDRESS", address(multiplier));
            console2.log(string.concat("NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH=", vm.toString(address(multiplier).codehash)));
            _printAddress("AES_SBOX_VERIFIER_ADDRESS", address(aes));
            console2.log(string.concat("AES_SBOX_VERIFIER_CODE_HASH=", vm.toString(address(aes).codehash)));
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
        console2.log("Genesis remains unscheduled. Confirm mined receipts before using candidate addresses.");
    }

    function _readParameters() private view returns (Parameters memory parameters) {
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

    function _deployXLayerAdapters(Adapters memory a, address admin)
        internal
        returns (Adapters memory, TapMul4x6Verifier, TapAesSboxVerifier)
    {
        a.staking = new TapeSwarmBemEligibility(MAINNET_TAPE_SWARM_STAKING, a.bem);
        a.entropy = new OrandFabricationEntropy(MAINNET_ORAND);
        TapMul4x6Verifier multiplier = new TapMul4x6Verifier();
        TapAesSboxVerifier aes = new TapAesSboxVerifier();
        TrackParetoVerifier router = new TrackParetoVerifier(admin);
        router.configureTrack(multiplier.TRACK(), multiplier);
        router.configureTrack(aes.TRACK(), aes);
        a.pareto = router;
        a.bountyVerifier = router;
        a.pol = new UniswapV2PolExecutor(
            0x182a927119D56008d921126764bF884221b10f59,
            0xDf38F24fE153761634Be942F9d859f3DBA857E95,
            0xe538905cf8410324e03A5A23C1c177a474D59b2b,
            a.bem,
            admin
        );
        a.bindUniswapV2Pol = true;
        a.bindEntropy = true;
        return (a, multiplier, aes);
    }

    function _printFrontendEnv(Deployment memory d) internal view {
        console2.log("# Candidate frontend/.env.production values");
        _printAddress("NEXT_PUBLIC_TCT1_ADDRESS", address(d.boards.collection()));
        _printAddress("NEXT_PUBLIC_REGISTRY_ADDRESS", address(d.boards));
        console2.log(string.concat("NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK=", vm.toString(d.boards.deploymentBlock())));
        _printAddress("NEXT_PUBLIC_GENESIS_VAULT_ADDRESS", address(d.genesis));
        _printAddress("NEXT_PUBLIC_MATERIALS_ADDRESS", address(d.materials));
        _printAddress("NEXT_PUBLIC_MINING_POOL_ADDRESS", address(d.mining));
        _printAddress("NEXT_PUBLIC_TCT1_DIVIDEND_POOL_ADDRESS", address(d.dividends));
        _printAddress("NEXT_PUBLIC_FAB_ENGINE_ADDRESS", address(d.fab));
        _printAddress("NEXT_PUBLIC_IRIS_ARENA_ADDRESS", address(d.iris));
        _printAddress("NEXT_PUBLIC_PARETO_ADDRESS", address(d.pareto));
        _printAddress("NEXT_PUBLIC_POL_VAULT_ADDRESS", address(d.vault));
        _printAddress("NEXT_PUBLIC_SIL_ADDRESS", address(d.genesis.sil()));
        _printAddress("NEXT_PUBLIC_BEM_ADDRESS", address(d.vault.bem()));
        console2.log(string.concat("NEXT_PUBLIC_GENESIS_TIMESTAMP=", vm.toString(d.genesis.genesisStartTime())));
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
        d.materials = new SiliconMaterials1155(
            d.genesis, a.bem, a.staking, address(d.vault), address(d.mining), p.starterOkb, p.starterBem, admin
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
        d.iris = new IRISHuntArena(d.fab);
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

        _checkNewDeployment(admin, d);
        _checkSettlementBindings(d);

        // The existing Registry's immutable administrator authorizes both one-time links.
        // Record these calls after every new contract has been deployed and wired.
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

    /// @dev The verified Registry's link setters are one-use. Validate every reciprocal contract before either call.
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
