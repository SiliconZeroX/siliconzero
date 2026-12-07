// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";

contract ActivateGenesis is Script {
    uint256 private constant XLAYER_MAINNET = 196;

    error WrongNetwork(uint256 chainId);
    error InvalidGenesisVault(address vault);
    error InvalidGenesisAdministrator(address provided, address expected);
    error GenesisAlreadyScheduled();
    error InvalidGenesisTimestamp(uint256 timestamp);
    error GenesisLockFailed();

    function run() external returns (uint256 launchTimestamp) {
        if (block.chainid != XLAYER_MAINNET) revert WrongNetwork(block.chainid);

        address target = vm.envAddress("GENESIS_VAULT_ADDRESS");
        if (target.code.length == 0) revert InvalidGenesisVault(target);
        GenesisEmissionVault genesis = GenesisEmissionVault(target);
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        address administrator = genesis.genesisAdministrator();
        if (deployer != administrator) revert InvalidGenesisAdministrator(deployer, administrator);
        if (genesis.genesisLocked() || genesis.genesisStartTime() != 0) revert GenesisAlreadyScheduled();

        launchTimestamp = vm.envUint("GENESIS_TIMESTAMP");
        if (launchTimestamp <= block.timestamp) revert InvalidGenesisTimestamp(launchTimestamp);

        vm.startBroadcast(deployer);
        genesis.setGenesisStartTime(launchTimestamp);
        vm.stopBroadcast();

        if (!genesis.genesisLocked() || genesis.genesisStartTime() != launchTimestamp) revert GenesisLockFailed();
        console2.log(string.concat("GENESIS_VAULT_ADDRESS=", vm.toString(target)));
        console2.log(string.concat("DEPLOYER_ADDRESS=", vm.toString(deployer)));
        console2.log(string.concat("NEXT_PUBLIC_GENESIS_TIMESTAMP=", vm.toString(launchTimestamp)));
        console2.log("Genesis locked:", genesis.genesisLocked());
    }
}
