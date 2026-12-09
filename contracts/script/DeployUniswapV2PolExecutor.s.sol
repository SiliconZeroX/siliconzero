// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";

contract DeployUniswapV2PolExecutor is Script {
    TCT1MotherboardRegistry private constant REGISTRY =
        TCT1MotherboardRegistry(0x21f89cF1622a10E4795D689E81109B558118c09B);
    address private constant ROUTER = address(bytes20(hex"182a927119d56008d921126764bf884221b10f59"));
    address private constant FACTORY = address(bytes20(hex"df38f24fe153761634be942f9d859f3dba857e95"));
    address private constant WOKB = address(bytes20(hex"e538905cf8410324e03a5a23c1c177a474d59b2b"));
    IERC20 private constant BEM = IERC20(address(bytes20(hex"60e62efa9405d6873c5deabd4e6cc91c25363952")));

    function run() external returns (UniswapV2PolExecutor executor) {
        require(block.chainid == 196, "Expected X Layer 196");
        require(vm.envOr("ALLOW_MAINNET_DEPLOY", false), "Mainnet disabled");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(REGISTRY.administrator() == deployer, "Wrong Registry administrator");

        vm.startBroadcast(deployer);
        executor = new UniswapV2PolExecutor(ROUTER, FACTORY, WOKB, BEM, deployer);
        vm.stopBroadcast();

        console2.log("POL_EXECUTOR_ADDRESS", address(executor));
        console2.log("BIND_UNISWAP_V2_POL_EXECUTOR=true");
    }
}
