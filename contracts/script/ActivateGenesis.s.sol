// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {GenesisEmissionVault, IGenesisRegistry} from "../src/GenesisEmissionVault.sol";

contract ActivateGenesis is Script {
    uint256 private constant XLAYER_MAINNET = 196;

    error WrongNetwork(uint256 chainId);
    error InvalidGenesisVault(address vault);
    error InvalidGenesisAdministrator(address provided, address expected);
    error GenesisAlreadyScheduled();
    error InvalidGenesisTimestamp(uint256 timestamp);
    error GenesisLockFailed();

    function announce() external returns (uint256 launchTimestamp) {
        (GenesisEmissionVault genesis, address deployer) = _inputs();
        launchTimestamp = vm.envUint("GENESIS_TIMESTAMP");
        if (launchTimestamp <= block.timestamp + genesis.GENESIS_NOTICE_PERIOD()) {
            revert InvalidGenesisTimestamp(launchTimestamp);
        }
        _checkMilestone(genesis);
        vm.broadcast(deployer);
        genesis.announceGenesisStartTime(launchTimestamp);
        if (genesis.announcedGenesisTime() != launchTimestamp || genesis.genesisStartTime() != 0) {
            revert GenesisLockFailed();
        }
        console2.log("ANNOUNCED_GENESIS_TIMESTAMP", launchTimestamp);
        console2.log("GENESIS_LOCK_EARLIEST", genesis.genesisAnnouncedAt() + genesis.GENESIS_NOTICE_PERIOD());
    }

    function run() external returns (uint256 launchTimestamp) {
        (GenesisEmissionVault genesis, address deployer) = _inputs();
        launchTimestamp = vm.envUint("GENESIS_TIMESTAMP");
        if (launchTimestamp <= block.timestamp) revert InvalidGenesisTimestamp(launchTimestamp);
        _checkMilestone(genesis);
        if (genesis.announcedGenesisTime() != launchTimestamp
            || block.timestamp - genesis.genesisAnnouncedAt() < genesis.GENESIS_NOTICE_PERIOD()) {
            revert GenesisEmissionVault.GenesisNoticeNotMet();
        }

        vm.broadcast(deployer);
        genesis.setGenesisStartTime(launchTimestamp);

        if (!genesis.genesisLocked() || genesis.genesisStartTime() != launchTimestamp) revert GenesisLockFailed();
        console2.log(string.concat("GENESIS_VAULT_ADDRESS=", vm.toString(address(genesis))));
        console2.log(string.concat("DEPLOYER_ADDRESS=", vm.toString(deployer)));
        console2.log(string.concat("NEXT_PUBLIC_GENESIS_TIMESTAMP=", vm.toString(launchTimestamp)));
        console2.log("Genesis locked:", genesis.genesisLocked());
    }

    function _checkMilestone(GenesisEmissionVault genesis) private view {
        IGenesisRegistry registry = genesis.launchRegistry();
        if (address(registry) == address(0)) revert GenesisEmissionVault.InvalidLaunchRegistry();
        if (registry.registeredCount() < genesis.GENESIS_BOARD_MILESTONE()) {
            revert GenesisEmissionVault.GenesisMilestoneNotMet();
        }
    }

    function _inputs() private view returns (GenesisEmissionVault genesis, address deployer) {
        if (block.chainid != XLAYER_MAINNET) revert WrongNetwork(block.chainid);
        address target = vm.envAddress("GENESIS_VAULT_ADDRESS");
        if (target.code.length == 0) revert InvalidGenesisVault(target);
        genesis = GenesisEmissionVault(target);
        deployer = vm.envAddress("DEPLOYER_ADDRESS");
        address administrator = genesis.genesisAdministrator();
        if (deployer != administrator) revert InvalidGenesisAdministrator(deployer, administrator);
        if (genesis.genesisLocked() || genesis.genesisStartTime() != 0) revert GenesisAlreadyScheduled();
    }
}
