// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {DeployXLayer} from "./DeployXLayer.s.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {TapeSwarmBemEligibility} from "../src/TapeSwarmBemEligibility.sol";
import {UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";
import {DrandQuicknetTestnetEntropy} from "../src/DrandQuicknetEntropy.sol";
import {
    PublicTestnetTest1,
    PublicTestnetBEM,
    PublicTestnetTapeSwarm,
    PublicTestnetWOKB
} from "./testnet/PublicTestnetAssets.sol";

/// @notice Isolated public beta for X Layer 1952, using test assets and published Uniswap V2 bytecode.
contract DeployXLayerPublicTestnet is DeployXLayer {
    string private constant FACTORY_ARTIFACT =
        "lib/testnet-dex/node_modules/@uniswap/v2-core/build/UniswapV2Factory.json";
    string private constant ROUTER_ARTIFACT =
        "lib/testnet-dex/node_modules/@uniswap/v2-periphery/build/UniswapV2Router02.json";
    bytes32 private constant FACTORY_CREATION_HASH =
        0x8716c49c3c982e1d8b8beaab0a95d88cc5ec06681dded0f951fa1f3059c1e32a;
    bytes32 private constant ROUTER_CREATION_HASH =
        0x60ed3c9563fab19baceb6555668bf136db1f18d96b3b177f3726fccdb254f94b;

    function run() external override returns (Deployment memory deployment) {
        require(block.chainid == 1952, "X Layer testnet only");
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
            require(vm.envOr("ALLOW_PUBLIC_TESTNET_BROADCAST", false), "Public testnet approval required");
        }
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(deployer != address(0), "Missing deployer");
        bytes memory factoryCode = _loadCreationCode(FACTORY_ARTIFACT, FACTORY_CREATION_HASH);
        bytes memory routerCode = _loadCreationCode(ROUTER_ARTIFACT, ROUTER_CREATION_HASH);

        vm.startBroadcast(deployer);
        PublicTestnetTest1 test1 = new PublicTestnetTest1();
        PublicTestnetBEM bem = new PublicTestnetBEM();
        PublicTestnetTapeSwarm custody = new PublicTestnetTapeSwarm(bem);
        PublicTestnetWOKB wrapped = new PublicTestnetWOKB();
        address v2Factory = _createV2(factoryCode, abi.encode(deployer));
        address v2Router = _createV2(routerCode, abi.encode(v2Factory, address(wrapped)));

        TapMul4x6Verifier multiplier = new TapMul4x6Verifier();
        TapAesSboxVerifier aes = new TapAesSboxVerifier();
        TrackParetoVerifier trackRouter = new TrackParetoVerifier(deployer);
        trackRouter.configureTrack(multiplier.TRACK(), multiplier);
        trackRouter.configureTrack(aes.TRACK(), aes);
        DrandQuicknetTestnetEntropy entropy = new DrandQuicknetTestnetEntropy();

        Adapters memory adapters;
        adapters.tct1 = address(test1);
        adapters.score = test1;
        adapters.bem = bem;
        adapters.staking = new TapeSwarmBemEligibility(address(custody), bem);
        adapters.entropy = entropy;
        adapters.pareto = trackRouter;
        adapters.bountyVerifier = trackRouter;
        adapters.pol = new UniswapV2PolExecutor(v2Router, v2Factory, address(wrapped), bem, deployer);
        adapters.bindUniswapV2Pol = true;
        adapters.bindEntropy = true;

        // Testnet only. All six values use the corresponding asset's smallest units.
        Parameters memory parameters = Parameters({
            starterOkb: 0.02 ether,
            starterBem: 23_300_000,
            licenseOkb: [uint256(0.04 ether), uint256(0.08 ether)],
            licenseBem: [uint256(46_600_000), uint256(93_200_000)]
        });
        deployment = _deploy(deployer, adapters, parameters);
        _bindTestnetRegistry(deployment);
        vm.stopBroadcast();

        require(address(deployment.boards.collection()) == address(test1), "Expected isolated test collection");
        require(entropy.streamActive(), "Quicknet wiring incomplete");
        require(address(deployment.bounty.trackVerifier()) == address(trackRouter)
            && address(deployment.bounty.polVault()) == address(deployment.vault), "Bounty wiring incomplete");

        console2.log("X Layer 1952 public beta candidate. Genesis remains unscheduled.");
        _printFrontendEnv(deployment);
        _printAddress("TESTNET_TAPE_SWARM_CUSTODY", address(custody));
        _printAddress("TESTNET_BEM_STAKING", address(adapters.staking));
        _printAddress("TESTNET_WRAPPED_OKB", address(wrapped));
        _printAddress("TESTNET_V2_FACTORY", v2Factory);
        _printAddress("TESTNET_V2_ROUTER", v2Router);
        _printAddress("TESTNET_POL_EXECUTOR", address(adapters.pol));
        _printAddress("TESTNET_MUL_VERIFIER", address(multiplier));
        _printAddress("TESTNET_AES_SBOX_VERIFIER", address(aes));
        _printAddress("TESTNET_TRACK_VERIFIER", address(trackRouter));
        _printAddress("TESTNET_QUICKNET_ENTROPY", address(entropy));
        _printAddress("TESTNET_EDA_BOUNTY", address(deployment.bounty));
    }

    function _loadCreationCode(string memory path, bytes32 expectedHash) private view returns (bytes memory code) {
        string memory hexCode = vm.parseJsonString(vm.readFile(path), ".bytecode");
        code = vm.parseBytes(string.concat("0x", hexCode));
        require(keccak256(code) == expectedHash, "Unexpected Uniswap V2 creation code");
    }

    function _createV2(bytes memory code, bytes memory args) private returns (address target) {
        bytes memory initcode = abi.encodePacked(code, args);
        assembly ("memory-safe") {
            target := create(0, add(initcode, 0x20), mload(initcode))
        }
        require(target.code.length != 0, "Uniswap V2 deployment failed");
    }
}
