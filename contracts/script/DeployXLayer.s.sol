// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";
import {ActiveHashratePool, IHashrateSource} from "../src/ActiveHashratePool.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {LithoFabEngine, IParetoStatus} from "../src/LithoFabEngine.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {PoADParetoAndIP} from "../src/PoADParetoAndIP.sol";
import {POLBuybackVault, IPolExecutor} from "../src/POLBuybackVault.sol";
import {INetlistScore, IBemStaking, IEntropy, IParetoVerifier} from "../src/interfaces/IProtocolAdapters.sol";
import {ITapeSwarmAdapter} from "../src/interfaces/ITapeSwarmAdapter.sol";

contract DeployXLayer is Script {
    address internal constant TEST1 = address(bytes20(hex"0e91460d6823c711643e650a9a4c0cc21de41614"));

    struct Adapters {
        address tct1;
        TCT1MotherboardRegistry existingRegistry;
        INetlistScore score;
        IERC20 bem;
        IBemStaking staking;
        IEntropy entropy;
        IParetoVerifier pareto;
        IPolExecutor pol;
        ITapeSwarmAdapter swarm;
    }

    struct Parameters {
        uint256 starterOkb;
        uint256 starterBem;
        uint256[2] licenseOkb;
        uint256[2] licenseBem;
        uint256 quorum;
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
    }

    function run() external returns (Deployment memory deployment) {
        bool mainnet = block.chainid == 196;
        require(mainnet || block.chainid == 1952, "Expected X Layer 196 or 1952");
        if (mainnet) require(vm.envOr("ALLOW_MAINNET_DEPLOY", false), "Mainnet disabled");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        Adapters memory adapters;
        adapters.tct1 = mainnet ? TEST1 : vm.envAddress("TCT1_ADDRESS");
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
        address swarm = vm.envOr("TAPE_SWARM_ADDRESS", address(0));
        require(swarm == address(0) || swarm.code.length != 0, "Missing TapeSwarm adapter");
        adapters.swarm = ITapeSwarmAdapter(swarm);

        Parameters memory parameters;
        parameters.starterOkb = vm.envUint("STARTER_OKB_WEI");
        parameters.starterBem = vm.envUint("STARTER_BEM_UNITS");
        parameters.licenseOkb = [vm.envUint("LICENSE_7NM_OKB_WEI"), vm.envUint("LICENSE_2NM_OKB_WEI")];
        parameters.licenseBem = [vm.envUint("LICENSE_7NM_BEM_UNITS"), vm.envUint("LICENSE_2NM_BEM_UNITS")];
        parameters.quorum = vm.envUint("REDLINE_QUORUM");
        require(
            parameters.starterOkb != 0 && parameters.starterBem != 0 && parameters.licenseOkb[0] != 0
                && parameters.licenseOkb[1] > parameters.licenseOkb[0] && parameters.licenseBem[0] != 0
                && parameters.licenseBem[1] > parameters.licenseBem[0] && parameters.quorum > 0
                && parameters.quorum <= type(uint32).max,
            "Invalid policy parameters"
        );

        vm.startBroadcast(deployer);
        deployment = _deploy(deployer, adapters, parameters);
        vm.stopBroadcast();
        _printFrontendEnv(deployment);
        console2.log("Genesis locked:", deployment.genesis.genesisLocked());
        console2.log("Genesis unscheduled. Use ActivateGenesis.s.sol when the UTC launch time is approved.");
    }

    function _printFrontendEnv(Deployment memory d) private view {
        console2.log("# frontend/.env.production");
        _printAddress("NEXT_PUBLIC_TCT1_ADDRESS", address(d.boards.collection()));
        _printAddress("NEXT_PUBLIC_REGISTRY_ADDRESS", address(d.boards));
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

    function _printAddress(string memory key, address value) private pure {
        console2.log(string.concat(key, "=", vm.toString(value)));
    }

    function _required(string memory name) private view returns (address target) {
        target = vm.envAddress(name);
        require(target.code.length != 0, string.concat("Missing adapter: ", name));
    }

    function _unwiredRegistry(address target, address collection, address admin)
        private
        view
        returns (TCT1MotherboardRegistry registry)
    {
        require(target.code.length != 0, "Missing existing Registry");
        registry = TCT1MotherboardRegistry(target);
        require(address(registry.collection()) == collection && registry.administrator() == admin, "Wrong Registry");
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
        d.pareto = new PoADParetoAndIP(d.fab, a.pareto, a.swarm, p.quorum, admin);
        d.genesis.setGenesisScheduleRelay(address(d.materials));
        d.genesis.setPools(address(d.mining), address(d.pareto));
        d.mining.setSource(IHashrateSource(address(d.fab)));
        d.boards.setArena(address(d.iris));
        d.boards.setRewardPools(d.mining, d.dividends, d.vault);
        d.materials.wire(address(d.fab), address(d.iris));
        d.fab.wire(address(d.iris), IParetoStatus(address(d.pareto)));
    }
}
