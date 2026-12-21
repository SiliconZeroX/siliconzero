// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SILToken} from "../src/SILToken.sol";
import {TCT1MotherboardRegistry, IBoardSettlement} from "../src/TCT1MotherboardRegistry.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";
import {ActiveHashratePool} from "../src/ActiveHashratePool.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {IRISHuntArena} from "../src/IRISHuntArena.sol";
import {PoADParetoAndIP} from "../src/PoADParetoAndIP.sol";
import {POLBuybackVault, IPolExecutor} from "../src/POLBuybackVault.sol";
import {INetlistScore, IBemStaking, IEntropy, IParetoVerifier} from "../src/interfaces/IProtocolAdapters.sol";
import {ITapeSwarmAdapter} from "../src/interfaces/ITapeSwarmAdapter.sol";

contract FixtureTest1 is ERC721 {
    address public immutable owner = msg.sender;
    constructor() ERC721("Fixture Test1", "F-TCT1") {}

    function mint(address account, uint256 tokenId) external {
        require(msg.sender == owner);
        _mint(account, tokenId);
    }
}

contract FixtureERC20 is ERC20 {
    address public immutable issuer = msg.sender;
    constructor(string memory title, string memory symbol) ERC20(title, symbol) {}

    function mint(address account, uint256 amount) external {
        require(msg.sender == issuer);
        _mint(account, amount);
    }
}

contract FixtureVerification is INetlistScore, IBemStaking, IEntropy, IParetoVerifier {
    struct FixtureResult {
        bool ready;
        uint256 roll;
        bytes32 trojanSeed;
    }
    address public immutable operator = msg.sender;
    address public fabricator;
    mapping(uint256 => FixtureResult) public resolved;
    mapping(uint256 => bool) public requested;
    mapping(address => bool) public override isStaking;
    mapping(bytes32 => uint64) public probeDeadlines;
    mapping(bytes32 => FixtureResult) private probeResults;

    function wire(address engine) external {
        require(msg.sender == operator && fabricator == address(0));
        fabricator = engine;
    }

    function scoreBps(address, uint256) external pure returns (uint16) {
        return 12_500;
    }

    function markBEMStaker(address account) external {
        require(msg.sender == operator);
        isStaking[account] = true;
    }

    function request(uint256 jobId) external {
        require(msg.sender == fabricator && !requested[jobId]);
        requested[jobId] = true;
    }

    function deliver(uint256 jobId, uint256 roll, bytes32 trojanSeed) external {
        require(msg.sender == operator && requested[jobId] && !resolved[jobId].ready);
        resolved[jobId] = FixtureResult(true, roll, trojanSeed);
    }

    function result(uint256 jobId) external view returns (bool ready, uint256 roll, bytes32 trojanSeed) {
        FixtureResult memory fixture = resolved[jobId];
        return (fixture.ready, fixture.roll, fixture.trojanSeed);
    }

    function requestProbe(bytes32 jobId) external returns (uint64 deadline) {
        require(msg.sender == LithoFabEngine(fabricator).arena() && probeDeadlines[jobId] == 0);
        deadline = uint64(block.timestamp + 1 days);
        probeDeadlines[jobId] = deadline;
    }

    function deliverProbe(bytes32 jobId, uint256 roll) external {
        require(msg.sender == operator && block.timestamp < probeDeadlines[jobId] && !probeResults[jobId].ready);
        probeResults[jobId] = FixtureResult(true, roll, bytes32(0));
    }

    function probeEntropyResult(bytes32 jobId) external view returns (bool ready, uint256 roll) {
        FixtureResult memory fixture = probeResults[jobId];
        return (fixture.ready, fixture.roll);
    }

    function verify(bytes32 track, bytes calldata payload) external pure returns (bytes32, uint32, uint32, uint32) {
        (uint32 gates, uint32 depth, uint32 area) = abi.decode(payload, (uint32, uint32, uint32));
        return (keccak256(abi.encode(track, gates, depth, area)), gates, depth, area);
    }
}

    contract FixtureDex is IPolExecutor {
        SILToken public immutable sil;
        FixtureERC20 public immutable lp;

        constructor(SILToken token) {
            sil = token;
            lp = new FixtureERC20("Fixture LP", "F-LP");
        }

        function guardedBuybackMinimum(address, uint256) external pure returns (uint256) {
            return 1;
        }

        function guardedLiquidityMinimum(address, uint256, uint256) external pure returns (uint256) {
            return 1;
        }

        function buySIL(address asset, uint256 input, uint256 minOut, uint256) external payable {
            _in(asset, input);
            require(sil.transfer(msg.sender, minOut));
        }

        function addLockedLiquidity(address asset, uint256 input, uint256 pairSil, uint256 minLp, uint256)
            external
            payable
            returns (IERC20, uint256)
        {
            _in(asset, input);
            require(sil.transferFrom(msg.sender, address(this), pairSil));
            lp.mint(msg.sender, minLp);
            return (lp, minLp);
        }

        function _in(address asset, uint256 input) internal {
            if (asset == address(0)) require(msg.value == input);
            else require(msg.value == 0 && IERC20(asset).transferFrom(msg.sender, address(this), input));
        }
    }

    abstract contract ProtocolFixture is Test {
        uint256 internal constant STARTER_OKB = 0.01 ether;
        uint256 internal constant STARTER_BEM = 1 ether;
        uint256 internal constant LICENSE_7NM = 0.02 ether;
        bytes32 internal constant TEST_AUDIT_SEED = keccak256("SiliconZero test-only fault-vector seed");
        address internal alice = makeAddr("Alice");
        address internal bob = makeAddr("Bob");
        GenesisEmissionVault internal genesis;
        SILToken internal sil;
        FixtureERC20 internal bem;
        FixtureTest1 internal nft;
        FixtureVerification internal fixtures;
        FixtureDex internal dex;
        TCT1MotherboardRegistry internal boards;
        ActiveHashratePool internal mining;
        TCT1DividendPool internal dividends;
        POLBuybackVault internal vault;
        SiliconMaterials1155 internal materials;
        LithoFabEngine internal fab;
        IRISHuntArena internal iris;
        PoADParetoAndIP internal pareto;

        function setUp() public virtual {
            _deployProtocol();
            _startGenesisFixture();
        }

        function _startGenesisFixture() internal {
            uint256 launch = block.timestamp + 1 days;
            genesis.setGenesisStartTime(launch);
            vm.warp(launch + genesis.EPOCH_DURATION());
        }

        function _createArena(LithoFabEngine engine) internal virtual returns (IRISHuntArena) {
            return new IRISHuntArena(engine);
        }

        function _paretoVerifier() internal virtual returns (IParetoVerifier) {
            return fixtures;
        }

        function _deployProtocol() internal {
            vm.warp(1_800_000_000);
            genesis = new GenesisEmissionVault(address(this));
            sil = genesis.sil();
            bem = new FixtureERC20("Fixture BEM", "F-BEM");
            nft = new FixtureTest1();
            fixtures = new FixtureVerification();
            dex = new FixtureDex(sil);
            _installBoards();
            mining = new ActiveHashratePool(genesis, boards, address(this));
            dividends = new TCT1DividendPool(sil, boards);
            vault = new POLBuybackVault(sil, bem, dex, boards, address(this));
            materials = new SiliconMaterials1155(
                genesis, bem, fixtures, address(vault), address(mining), STARTER_OKB, STARTER_BEM, address(this), address(this)
            );
            genesis.setGenesisScheduleRelay(address(materials));
            fab = new LithoFabEngine(
                sil,
                materials,
                boards,
                mining,
                dividends,
                bem,
                address(vault),
                fixtures,
                [uint256(LICENSE_7NM), 0.05 ether],
                [uint256(2 ether), 5 ether],
                address(this)
            );
            iris = _createArena(fab);
            pareto = new PoADParetoAndIP(fab, _paretoVerifier(), ITapeSwarmAdapter(address(0)), address(this));
            genesis.setPools(address(mining), address(pareto));
            mining.setSource(fab);
            boards.setArena(address(iris));
            boards.setRewardPools(
                IBoardSettlement(address(mining)), IBoardSettlement(address(dividends)), IBoardSettlement(address(vault))
            );
            materials.wire(address(fab), address(iris));
            fab.wire(address(iris), pareto);
            fixtures.wire(address(fab));

            vm.deal(alice, 100 ether);
            vm.deal(bob, 100 ether);
            bem.mint(alice, 20 ether);
            bem.mint(bob, 20 ether);
            // Fund integration scenarios without disturbing the production emission balances.
            deal(address(sil), alice, 10_000 ether);
            deal(address(sil), bob, 10_000 ether);
            vm.startPrank(alice);
            sil.approve(address(fab), type(uint256).max);
            sil.approve(address(materials), type(uint256).max);
            sil.approve(address(iris), type(uint256).max);
            sil.approve(address(pareto), type(uint256).max);
            bem.approve(address(materials), type(uint256).max);
            bem.approve(address(fab), type(uint256).max);
            vm.stopPrank();
            vm.startPrank(bob);
            sil.approve(address(fab), type(uint256).max);
            sil.approve(address(materials), type(uint256).max);
            sil.approve(address(iris), type(uint256).max);
            sil.approve(address(pareto), type(uint256).max);
            bem.approve(address(materials), type(uint256).max);
            vm.stopPrank();
        }

        function _installBoards() internal virtual {
            boards = new TCT1MotherboardRegistry(address(nft), fixtures, address(this));
        }

        function _board(address holder, uint256 tokenId) internal {
            nft.mint(holder, tokenId);
            vm.prank(holder);
            boards.softStake(tokenId);
        }

        function _startJob(address creator, uint8 node, bool mounted, uint256 tokenId, bool calibrated)
            internal
            returns (uint256 id)
        {
            LithoFabEngine.Fabrication memory order;
            order.gates = 16;
            order.node = node;
            order.calibrated = calibrated;
            order.mounted = mounted;
            order.motherboard = tokenId;
            id = this.startFixtureJob(creator, order);
        }

        function startFixtureJob(address creator, LithoFabEngine.Fabrication calldata order)
            external
            returns (uint256 id)
        {
            vm.startPrank(creator);
            materials.mintGenesisStarterPack{value: STARTER_OKB}(false);
            if (address(fab.boardRules()) != address(0)) {
                // S batches reserve a complete lane, including unused gates.
                uint256[6] memory cells = [uint256(1), 2, 4, 7, 12, 20];
                for (uint256 i = 4; i < cells[order.node]; ++i) {
                    materials.buy(1, type(uint256).max, false);
                }
            }
            for (uint256 masks = 1; masks < fab.photoMaskCost(order.node); ++masks) {
                materials.buy(2, type(uint256).max, false);
            }
            if (order.calibrated) materials.buy(3, type(uint256).max, false);
            bool blackbox = order.node > fab.openRedlineNode();
            bool rented = order.mounted && boards.activeHolder(order.motherboard) != creator;
            uint256 fee = fab.quoteExternalFee(order.node, blackbox, rented, false);
            if (rented && address(fab.boardRules()) != address(0)) {
                (address holder,,, uint16 rent,) = fab.mpwInfo(order.motherboard);
                bytes32 lease = keccak256(abi.encode(order.motherboard, holder, rent, boards.registrationVersion(order.motherboard)));
                id = fab.requestSpecPinned{value: fee}(order, 1, 10_000 ether, 1, fab.policy().version(), lease);
            } else {
                id = fab.requestFabrication{value: fee}(order, 10_000 ether);
            }
            vm.stopPrank();
        }

        function _chip(address creator, uint8 node, bool mounted, uint256 tokenId) internal returns (uint256 id) {
            id = _startJob(creator, node, mounted, tokenId, true);
            if (fixtures.requested(id)) fixtures.deliver(id, 0, TEST_AUDIT_SEED);
            if (address(fab.boardRules()) != address(0)) {
                vm.warp(vm.getBlockTimestamp() + (node == 5 ? 3 days : node == 4 ? 2 days : 1 days));
            }
            require(fab.resolveFabrication(id));
        }
    }
