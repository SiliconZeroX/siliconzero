// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";
import {TEST1_DIRECTORY_HASH} from "../src/Test1BoardTable.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {POLBuybackVault} from "../src/POLBuybackVault.sol";
import {UniswapV2PolExecutor} from "../src/UniswapV2PolExecutor.sol";
import {DrandQuicknetEntropy} from "../src/DrandQuicknetEntropy.sol";
import {PoADParetoAndIP} from "../src/PoADParetoAndIP.sol";

contract ActivateGenesis is Script {
    uint256 private constant XLAYER_MAINNET = 196;
    address private constant REGISTRY = 0x21f89cF1622a10E4795D689E81109B558118c09B;
    address private constant QUICKNET = 0x192BD07159f7EaDf83B49dAae23285d50b67a6e0;

    error WrongNetwork(uint256 chainId);
    error InvalidGenesisVault(address vault);
    error InvalidGenesisAdministrator(address provided, address expected);
    error GenesisAlreadyScheduled();
    error InvalidGenesisTimestamp(uint256 timestamp);
    error GenesisLockFailed();
    error InvalidWiring();
    error StaleBoard(uint256 tokenId);
    error InvalidRegistrationSnapshot();

    /// @dev Foundry simulation only. Fail closed on either a stale ID or a missing active board.
    /// Bit zero of byte zero represents Test1 #1. The bitmap cannot encode duplicate IDs.
    function _checkActive(TCT1MotherboardRegistry registry, uint256 count) private view {
        bytes memory bitmap = vm.envBytes("GENESIS_ACTIVE_BITMAP");
        if (bitmap.length != 1250) revert InvalidRegistrationSnapshot();
        uint256 active;
        for (uint256 i; i < bitmap.length; ++i) {
            uint8 bits = uint8(bitmap[i]);
            for (uint256 bit; bits != 0; ++bit) {
                if ((bits & 1) != 0) {
                    uint256 id = 8 * i + bit + 1;
                    if (registry.activeHolder(id) == address(0)) revert StaleBoard(id);
                    ++active;
                }
                bits >>= 1;
            }
        }
        if (active != count) revert InvalidRegistrationSnapshot();
    }

    /// @notice Read-only reciprocal checks can also run before the milestone.
    function checkBindings() external view {
        (GenesisEmissionVault genesis,) = _inputs();
        _checkBindings(genesis);
    }

    function _checkBindings(GenesisEmissionVault genesis) private view {
        TCT1MotherboardRegistry registry = TCT1MotherboardRegistry(REGISTRY);
        if (address(genesis.launchRegistry()) != REGISTRY || registry.administrator() != genesis.genesisAdministrator()
            || registry.arena().code.length == 0 || address(registry.miningPool()).code.length == 0
            || address(registry.dividendPool()).code.length == 0 || address(registry.externalDividendPool()).code.length == 0)
            revert InvalidWiring();
        IRISHuntArena iris = IRISHuntArena(registry.arena());
        LithoFabEngine fab = iris.fab();
        POLBuybackVault vault = POLBuybackVault(payable(address(registry.externalDividendPool())));
        Test1BoardRulesV2 rules = genesis.boardRules();
        if (address(rules).code.length == 0 || rules.REGISTRY() != registry
            || rules.DIRECTORY_HASH() != TEST1_DIRECTORY_HASH || fab.boardRules() != rules
            || fab.mining().boardRules() != rules || fab.dividends().boardRules() != rules
            || vault.boardRules() != rules) revert InvalidWiring();
        if (address(iris.boards()) != REGISTRY || address(iris.genesis()) != address(genesis)
            || address(iris.sil()) != address(genesis.sil()) || fab.arena() != address(iris)
            || address(fab.boards()) != REGISTRY || address(fab.sil()) != address(genesis.sil())
            || address(fab.mining()) != address(registry.miningPool()) || iris.mining() != address(fab.mining())
            || address(fab.dividends()) != address(registry.dividendPool())
            || address(iris.dividends()) != address(fab.dividends()) || fab.externalVault() != address(vault))
            revert InvalidWiring();
        if (genesis.miners() != address(fab.mining()) || address(fab.mining().source()) != address(fab)
            || address(fab.mining().genesis()) != address(genesis) || address(fab.mining().registry()) != REGISTRY
            || address(fab.dividends().registry()) != REGISTRY || address(fab.dividends().genesis()) != address(genesis)
            || address(vault.registry()) != REGISTRY || address(vault.genesis()) != address(genesis)
            || address(UniswapV2PolExecutor(address(vault.executor())).vault()) != address(vault))
            revert InvalidWiring();
        if (genesis.genesisScheduleRelay() != address(fab.materials()) || address(iris.materials()) != address(fab.materials())
            || address(fab.materials().genesis()) != address(genesis) || fab.materials().engine() != address(fab)
            || fab.materials().arena() != address(iris) || fab.materials().externalVault() != address(vault)
            || genesis.pareto() != address(fab.pareto()) || address(PoADParetoAndIP(genesis.pareto()).fab()) != address(fab)
            || address(fab.entropy()) != QUICKNET || DrandQuicknetEntropy(QUICKNET).fab() != address(fab)
            || DrandQuicknetEntropy(QUICKNET).arena() != address(iris) || genesis.releasedEpochs() != 0
            || genesis.sil().balanceOf(address(genesis)) != genesis.sil().CAP())
            revert InvalidWiring();
    }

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
        TCT1MotherboardRegistry registry = TCT1MotherboardRegistry(address(genesis.launchRegistry()));
        if (address(registry) != REGISTRY) revert GenesisEmissionVault.InvalidLaunchRegistry();
        uint256 count = registry.registeredCount();
        if (count < genesis.GENESIS_BOARD_MILESTONE()) {
            revert GenesisEmissionVault.GenesisMilestoneNotMet();
        }
        _checkBindings(genesis);
        _checkActive(registry, count);
        Test1BoardRulesV2 rules = genesis.boardRules();
        (uint256 tracked, uint256 eligible, uint256 weight) = rules.totals();
        if (!rules.ready() || tracked != count || eligible < genesis.GENESIS_BOARD_MILESTONE()
            || weight == 0) revert InvalidRegistrationSnapshot();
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
