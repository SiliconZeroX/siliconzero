// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TapMul4x6Verifier} from "../src/TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "../src/TapAesSboxVerifier.sol";
import {TrackParetoVerifier} from "../src/TrackParetoVerifier.sol";
import {TapeSwarmBemEligibility} from "../src/TapeSwarmBemEligibility.sol";
import {DrandQuicknetEntropy} from "../src/DrandQuicknetEntropy.sol";

/// @notice First mainnet phase. Deploys only independent infrastructure and registers two verifier tracks.
contract DeployMainnetInfra is Script {
    address private constant BEM = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    address private constant TAPE_SWARM_CUSTODY = 0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776;

    struct Infrastructure {
        TapMul4x6Verifier multiplier;
        TapAesSboxVerifier aes;
        TrackParetoVerifier router;
        TapeSwarmBemEligibility eligibility;
        DrandQuicknetEntropy entropy;
    }

    function run() external returns (Infrastructure memory infra) {
        require(block.chainid == 196, "X Layer mainnet only");
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
            require(vm.envOr("ALLOW_MAINNET_INFRA_BROADCAST", false), "Infrastructure approval required");
        }
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(deployer != address(0), "Missing deployer");

        vm.startBroadcast(deployer);
        infra.multiplier = new TapMul4x6Verifier();
        infra.aes = new TapAesSboxVerifier();
        infra.router = new TrackParetoVerifier(deployer);
        infra.eligibility = new TapeSwarmBemEligibility(TAPE_SWARM_CUSTODY, IERC20(BEM));
        infra.entropy = new DrandQuicknetEntropy();
        bytes32 mulTrack = infra.multiplier.TRACK();
        bytes32 aesTrack = infra.aes.TRACK();
        infra.router.configureTrack(mulTrack, infra.multiplier);
        infra.router.configureTrack(aesTrack, infra.aes);
        vm.stopBroadcast();

        require(
            infra.router.owner() == deployer && address(infra.router.verifiers(mulTrack)) == address(infra.multiplier)
                && address(infra.router.verifiers(aesTrack)) == address(infra.aes),
            "Unexpected verifier wiring"
        );
        require(infra.eligibility.custody() == TAPE_SWARM_CUSTODY && address(infra.eligibility.bem()) == BEM,
            "Unexpected eligibility wiring");
        require(infra.entropy.deployer() == deployer && infra.entropy.fab() == address(0)
            && infra.entropy.arena() == address(0) && !infra.entropy.streamActive(), "Entropy must remain unbound");

        console2.log("MUL_VERIFIER", address(infra.multiplier));
        console2.log("AES_SBOX_VERIFIER", address(infra.aes));
        console2.log("PARETO_VERIFIER", address(infra.router));
        console2.log("BEM_STAKING_ADAPTER", address(infra.eligibility));
        console2.log("DRAND_QUICKNET_ENTROPY", address(infra.entropy));
    }
}
