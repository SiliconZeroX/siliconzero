// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {SupraFabricationEntropy, ISupraV3Deposit, ISupraV3Router} from "../src/SupraFabricationEntropy.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";

interface ISupraV3Enrollment is ISupraV3Deposit {
    function addClientToWhitelist(uint128 maxGasPrice, uint128 maxGasLimit) external;
    function addContractToWhitelist(address consumer, uint128 callbackGasPrice, uint128 callbackGasLimit) external;
    function depositFundClient() external payable;
    function getMinBalanceLimit(uint128 maxGasPrice, uint128 maxGasLimit) external view returns (uint128);
}

contract TestSupraFab {
    SupraFabricationEntropy public immutable entropy;
    address public arena;
    mapping(uint256 => LithoFabEngine.Chip) private chips;

    constructor(SupraFabricationEntropy adapter) { entropy = adapter; }

    function setArena(address hunt) external { arena = hunt; }

    function getChip(uint256 id) external view returns (LithoFabEngine.Chip memory) { return chips[id]; }

    function request(uint256 id, bool blackbox) external {
        chips[id].status = LithoFabEngine.Status.Pending;
        chips[id].startedAt = uint64(block.timestamp);
        chips[id].blackbox = blackbox;
        entropy.request(id);
    }
}

contract TestSupraArena {
    address public immutable fab;
    SupraFabricationEntropy public immutable entropy;

    constructor(TestSupraFab factory, SupraFabricationEntropy adapter) {
        fab = address(factory);
        entropy = adapter;
    }

    function request(bytes32 id) external returns (uint64) { return entropy.requestProbe(id); }
}

contract TestSupraRouter is ISupraV3Router {
    uint256 private next;

    function generateRequest(string calldata callback, uint8 count, uint256 confirmations, address client)
        external returns (uint256)
    {
        require(keccak256(bytes(callback)) == keccak256("supraCallback(uint256,uint256[])"));
        require(count == 1 && confirmations == 3 && client != address(0));
        return next++;
    }
}

contract TestSupraDeposit is ISupraV3Deposit {
    uint128 internal configuredFund;
    uint128 internal configuredMin;
    address internal enrolled;

    function configure(address consumer, uint128 minimum, uint128 fund) external {
        enrolled = consumer;
        configuredMin = minimum;
        configuredFund = fund;
    }

    function getContractDetails(address consumer) external view returns (uint128, uint128) {
        require(consumer == enrolled);
        return (1 gwei, 200_000);
    }
    function checkClientFund(address) external view returns (uint128) { return configuredFund; }
    function checkMinBalanceClient(address) external view returns (uint128) { return configuredMin; }
}

abstract contract SupraAdapterHarness is Test {
    address internal constant ROUTER = 0x7c569Db6da9955001779b99580CC70c557DFD509;
    address internal constant DEPOSIT = 0xAf5Ed99C6Bc898B6b8009caA86bda27218a80A36;

    function wire(address client) internal returns (SupraFabricationEntropy adapter, TestSupraFab fab, TestSupraArena arena) {
        adapter = new SupraFabricationEntropy(client);
        fab = new TestSupraFab(adapter);
        arena = new TestSupraArena(fab, adapter);
        fab.setArena(address(arena));
        adapter.bindFab(address(fab));
        adapter.bindArena(address(arena));
    }
}

contract SupraFabricationEntropyTest is SupraAdapterHarness {
    SupraFabricationEntropy internal entropy;
    TestSupraFab internal fab;
    TestSupraArena internal arena;

    function setUp() public {
        vm.chainId(1952);
        vm.etch(ROUTER, address(new TestSupraRouter()).code);
        // etch replaces code only. The mock's first nonce must not inherit the real router's slot 0.
        vm.store(ROUTER, bytes32(0), bytes32(0));
        vm.etch(DEPOSIT, address(new TestSupraDeposit()).code);
        (entropy, fab, arena) = wire(makeAddr("supra-subscription"));
    }

    function testMainnetCannotDeployThe1952Adapter() public {
        vm.chainId(196);
        vm.expectRevert(SupraFabricationEntropy.UnsupportedChain.selector);
        new SupraFabricationEntropy(makeAddr("mainnet-client"));
    }

    function testReportsEnrolledFundedSubscription() public {
        assertFalse(entropy.streamActive());
        TestSupraDeposit(DEPOSIT).configure(address(entropy), 100, 99);
        assertFalse(entropy.streamActive());
        TestSupraDeposit(DEPOSIT).configure(address(entropy), 100, 100);
        assertTrue(entropy.streamActive());
    }

    function testBlackboxRequiresFixedFutureAnchorAndCanPin() public {
        fab.request(1, true);
        (bool ready,, bytes32 seed) = entropy.result(1);
        assertFalse(ready);
        _callback(0, 0);
        uint256 target = entropy.auditAnchorBlock(1);
        assertEq(target, vm.getBlockNumber() + entropy.AUDIT_ANCHOR_DELAY());
        (ready,, seed) = entropy.result(1);
        assertTrue(ready);
        assertEq(seed, bytes32(0));
        vm.expectRevert(SupraFabricationEntropy.InvalidAuditAnchor.selector);
        entropy.pinAuditAnchor(1);

        vm.roll(target + 1);
        vm.setBlockhash(target, keccak256("fixed future block"));
        assertEq(entropy.pinAuditAnchor(1), keccak256("fixed future block"));
        (ready,, seed) = entropy.result(1);
        assertTrue(ready);
        assertTrue(seed != bytes32(0));

        _callback(0, 123);
        vm.roll(target + 257);
        (,, bytes32 unchanged) = entropy.result(1);
        assertEq(unchanged, seed);
    }

    function testProbeAuthenticatesCallbackAndRejectsLateResults() public {
        bytes32 first = keccak256("first probe");
        bytes32 second = keccak256("unanswered probe");
        assertEq(arena.request(first), block.timestamp + 1 days);
        uint64 deadline = arena.request(second);
        vm.expectRevert(SupraFabricationEntropy.InvalidJob.selector);
        arena.request(first);

        uint256[] memory words = new uint256[](1);
        vm.expectRevert(SupraFabricationEntropy.Unauthorized.selector);
        entropy.supraCallback(0, words);
        vm.expectRevert(SupraFabricationEntropy.InvalidCallback.selector);
        vm.prank(ROUTER);
        entropy.supraCallback(42, words);
        _callback(0, 987);

        (bool ready, uint256 roll) = entropy.probeEntropyResult(first);
        assertTrue(ready);
        assertGt(roll, 0);
        vm.warp(deadline);
        _callback(1, 987);
        (ready, roll) = entropy.probeEntropyResult(second);
        assertFalse(ready);
        assertEq(roll, 0);
    }

    function _callback(uint256 nonce, uint256 value) private {
        uint256[] memory words = new uint256[](1);
        words[0] = value;
        vm.prank(ROUTER);
        entropy.supraCallback(nonce, words);
    }
}

contract XLAYERTestnetSupraPreflight is SupraAdapterHarness {
    function testFork1952SelfEnrollmentAndAuthenticRouterRequest() public {
        if (block.chainid != 1952 || ROUTER.code.length == 0 || DEPOSIT.code.length == 0) {
            vm.skip(true);
            return;
        }
        address client = makeAddr("supra-1952-preflight-only");
        vm.deal(client, 1 ether);
        (SupraFabricationEntropy adapter, TestSupraFab fab,) = wire(client);
        assertFalse(adapter.streamActive());

        ISupraV3Enrollment deposit = ISupraV3Enrollment(DEPOSIT);
        uint128 maxGasPrice = 1 gwei;
        uint128 maxGasLimit = 200_000;
        uint128 minimum = deposit.getMinBalanceLimit(maxGasPrice, maxGasLimit);
        assertGt(minimum, 0);
        vm.startPrank(client);
        deposit.addClientToWhitelist(maxGasPrice, maxGasLimit);
        deposit.addContractToWhitelist(address(adapter), maxGasPrice, maxGasLimit);
        deposit.depositFundClient{value: uint256(minimum) * 2}();
        vm.stopPrank();

        assertTrue(adapter.streamActive());
        fab.request(1, true);
        (bool ready,, bytes32 seed) = adapter.result(1);
        assertFalse(ready);
        assertEq(seed, bytes32(0));
    }
}
