// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SILToken} from "../src/SILToken.sol";
import {TCT1MotherboardRegistry, IBoardSettlement} from "../src/TCT1MotherboardRegistry.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {LithoFabEngine, IParetoStatus} from "../src/LithoFabEngine.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {INetlistScore, IBemStaking} from "../src/interfaces/IProtocolAdapters.sol";
import {XLayerTestnetEntropy} from "../src/XLayerTestnetEntropy.sol";
import {XLayerQuicknetRegistry} from "../src/XLayerQuicknetRegistry.sol";

/// @dev Test credit has a fixed initial allocation and no subsequent issuance path.
contract XLayerAuditTestCredit is ERC20Burnable {
    address public immutable genesis;

    constructor(address fabricator, address hunter) ERC20("SiliconZero 1952 audit test credit", "SZQA") {
        require(block.chainid == 1952, "X Layer testnet only");
        genesis = msg.sender;
        _mint(fabricator, 10_000 ether);
        _mint(hunter, 1_000 ether);
    }
}

/// @dev Shared test-only stubs for the permanently closed Genesis clock and unused integrations.
contract XLayerAuditFixture is INetlistScore, IParetoStatus {
    XLayerAuditTestCredit public immutable sil;
    address public immutable fabricator;
    address public immutable hunter;
    uint256 public constant genesisStartTime = 0;
    uint256 public constant releasedEpochs = 0;
    bool public constant genesisLocked = false;
    bool public constant isGenesisLive = false;

    constructor(address maker, address auditor) {
        require(block.chainid == 1952, "X Layer testnet only");
        require(maker != address(0) && auditor != address(0) && maker != auditor, "Use separate test wallets");
        fabricator = maker;
        hunter = auditor;
        sil = new XLayerAuditTestCredit(maker, auditor);
    }

    receive() external payable {}

    function requireGenesisStarted() external pure {
        revert GenesisEmissionVault.GenesisNotStarted();
    }

    function genesisAdministrator() external pure returns (address) {
        return address(0);
    }

    function completedEpochsAt(uint256) external pure returns (uint256) {
        return 0;
    }

    function scoreBps(address, uint256) external pure returns (uint16) {
        return 10_000;
    }

    function ownerOf(uint256 tokenId) external view returns (address) {
        require(tokenId != 0 && tokenId <= 7_000, "Unknown test board");
        return fabricator;
    }

    function onBoardChanged(uint256, uint32, uint256) external pure {}

    function superseded(bytes32) external pure returns (bool) {
        return false;
    }

    function usableBlueprint(bytes32, address, uint32) external pure returns (bool) {
        return false;
    }
}

/// @notice Deploy and rehearse actual blackbox and paid IRIS contracts on chain 1952 only.
contract RehearseBlackboxXLayer is Script {
    struct Stack {
        XLayerAuditFixture fixture;
        TCT1MotherboardRegistry boards;
        ActiveHashratePool mining;
        TCT1DividendPool dividends;
        SiliconMaterials1155 materials;
        XLayerQuicknetRegistry registry;
        XLayerTestnetEntropy entropy;
        LithoFabEngine fab;
        IRISHuntArena iris;
    }

    uint256 public constant TESTNET_LICENSE = 1 wei;

    modifier testnetOnly() {
        require(block.chainid == 1952, "X Layer testnet only");
        _;
    }

    function run() external testnetOnly returns (Stack memory stack) {
        address maker = vm.envAddress("TESTNET_FABRICATOR");
        address hunter = vm.envAddress("TESTNET_HUNTER");
        address existing = vm.envOr("TESTNET_QUICKNET_REGISTRY", address(0));
        vm.startBroadcast(maker);
        XLayerQuicknetRegistry registry = existing == address(0)
            ? new XLayerQuicknetRegistry() : XLayerQuicknetRegistry(existing);
        stack = _deploy(maker, maker, hunter, registry);
        vm.stopBroadcast();
        console2.log("TESTNET_CLOCK", address(stack.fixture));
        console2.log("TESTNET_SIL_CREDIT", address(stack.fixture.sil()));
        console2.log("TESTNET_QUICKNET_REGISTRY", address(registry));
        console2.log("TESTNET_ENTROPY", address(stack.entropy));
        console2.log("TESTNET_MATERIALS", address(stack.materials));
        console2.log("TESTNET_FAB", address(stack.fab));
        console2.log("TESTNET_IRIS", address(stack.iris));
        console2.log("genesisStartTime", stack.fixture.genesisStartTime());
        console2.log("releasedEpochs", stack.fixture.releasedEpochs());
    }

    function _deploy(address administrator, address maker, address hunter, XLayerQuicknetRegistry registry)
        internal returns (Stack memory stack)
    {
        stack.fixture = new XLayerAuditFixture(maker, hunter);
        SILToken sil = SILToken(address(stack.fixture.sil()));
        GenesisEmissionVault clock = GenesisEmissionVault(address(stack.fixture));
        stack.boards = new TCT1MotherboardRegistry(address(stack.fixture), stack.fixture, administrator);
        stack.mining = new ActiveHashratePool(clock, stack.boards, administrator);
        stack.dividends = new TCT1DividendPool(sil, stack.boards);
        stack.materials = new SiliconMaterials1155(
            clock, IERC20(address(0)), IBemStaking(address(0)), address(stack.fixture), address(stack.mining), 0, 0, administrator, administrator
        );
        stack.registry = registry;
        stack.entropy = new XLayerTestnetEntropy(registry);
        stack.fab = new LithoFabEngine(
            sil, stack.materials, stack.boards, stack.mining, stack.dividends, IERC20(address(0)), address(stack.fixture),
            stack.entropy, [TESTNET_LICENSE, TESTNET_LICENSE], [uint256(0), 0], administrator
        );
        stack.iris = new IRISHuntArena(stack.fab);
        stack.mining.setSource(stack.fab);
        stack.materials.wire(address(stack.fab), address(stack.iris));
        stack.fab.wire(address(stack.iris), stack.fixture);
        stack.boards.setArena(address(stack.iris));
        stack.boards.setRewardPools(stack.mining, stack.dividends, IBoardSettlement(address(stack.fixture)));
        stack.entropy.bindFab(address(stack.fab));
        stack.entropy.bindArena(address(stack.iris));
    }
}
