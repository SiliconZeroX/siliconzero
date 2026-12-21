// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {GameplayModuleRegistry} from "../src/GameplayModuleRegistry.sol";
import {ProductionLens} from "../src/ProductionLens.sol";

contract FixtureProductionFab {
    mapping(uint256 => uint256) public usedSlots;
    address private holder;
    bool private open;

    function configure(address owner, bool listed, uint256 occupied) external {
        holder = owner;
        open = listed;
        usedSlots[421] = occupied;
    }

    function mpwInfo(uint256 tokenId) external view returns (address, uint8, uint16, uint16, bool) {
        if (tokenId != 421 || holder == address(0)) return (address(0), 0, 0, 0, false);
        return (holder, 3, 1300, 1200, open);
    }
}

contract FixtureMutableModule {
    address private immutable fab;
    bytes32 private id;
    uint64 private version;

    constructor(address engine) {
        fab = engine;
    }

    function configure(bytes32 moduleId, uint64 revision) external {
        id = moduleId;
        version = revision;
    }

    function moduleInfo() external view returns (address, bytes32, uint64) {
        return (fab, id, version);
    }
}

contract FixtureStatefulMetadata {
    uint256 public calls;
    address private immutable fab;

    constructor(address engine) {
        fab = engine;
    }

    function moduleInfo() external returns (address, bytes32, uint64) {
        ++calls;
        return (fab, keccak256("siliconzero.production-lens"), 1);
    }
}

contract GameplayModuleRegistryTest is Test {
    GameplayModuleRegistry private registry;
    FixtureProductionFab private fab;
    ProductionLens private lens;
    bytes32 private constant ID = keccak256("siliconzero.production-lens");
    address private constant USER = address(0xBEEF);

    function setUp() public {
        fab = new FixtureProductionFab();
        registry = new GameplayModuleRegistry(address(this), address(fab));
        lens = new ProductionLens(address(fab), 1);
    }

    function testAuthorityCancellationAndFreshSevenDayDelay() public {
        assertEq(registry.governance(), address(this));
        assertEq(registry.fab(), address(fab));
        assertEq(registry.DELAY(), 7 days);
        vm.expectRevert(GameplayModuleRegistry.Unauthorized.selector);
        vm.prank(USER);
        registry.propose(ID, 1, address(lens));
        registry.propose(ID, 1, address(lens));
        vm.expectRevert(GameplayModuleRegistry.AlreadyPending.selector);
        registry.propose(ID, 1, address(lens));
        vm.expectRevert(GameplayModuleRegistry.Unauthorized.selector);
        vm.prank(USER);
        registry.cancel(ID);
        vm.warp(block.timestamp + 6 days);
        registry.cancel(ID);
        vm.expectRevert(GameplayModuleRegistry.NothingPending.selector);
        registry.execute(ID);
        registry.propose(ID, 1, address(lens));
        (address target, uint64 version, uint256 eta, bytes32 hash) = registry.pending(ID);
        assertEq(target, address(lens));
        assertEq(version, 1);
        assertEq(hash, address(lens).codehash);
        assertEq(eta, block.timestamp + 7 days);
        vm.warp(eta - 1);
        vm.expectRevert(GameplayModuleRegistry.DelayNotElapsed.selector);
        registry.execute(ID);
        vm.expectRevert(GameplayModuleRegistry.InvalidVersion.selector);
        registry.latest(ID);
        vm.warp(eta);
        vm.prank(USER);
        registry.execute(ID);
        assertEq(registry.latest(ID), address(lens));
        vm.expectRevert(GameplayModuleRegistry.NothingPending.selector);
        registry.execute(ID);
    }

    function testVersionsAppendOnlyAndHistoryRemainsPinned() public {
        vm.expectRevert(GameplayModuleRegistry.InvalidVersion.selector);
        registry.propose(ID, 0, address(lens));
        _publish(1, address(lens));
        ProductionLens next = new ProductionLens(address(fab), 2);
        vm.expectRevert(GameplayModuleRegistry.InvalidVersion.selector);
        registry.propose(ID, 3, address(next));
        _publish(2, address(next));
        assertEq(registry.latestVersion(ID), 2);
        assertEq(registry.lookup(ID, 1), address(lens));
        assertEq(registry.runtimeHash(ID, 1), address(lens).codehash);
        assertEq(registry.latest(ID), address(next));
        vm.expectRevert(GameplayModuleRegistry.InvalidVersion.selector);
        registry.propose(ID, 1, address(lens));
        vm.expectRevert(GameplayModuleRegistry.InvalidVersion.selector);
        registry.propose(ID, 2, address(next));
        vm.etch(address(next), hex"00");
        vm.expectRevert(GameplayModuleRegistry.RuntimeChanged.selector);
        registry.latest(ID);
        assertEq(registry.lookup(ID, 1), address(lens));
        vm.etch(address(fab), hex"00");
        vm.expectRevert(GameplayModuleRegistry.RuntimeChanged.selector);
        registry.lookup(ID, 1);
        vm.expectRevert(ProductionLens.InvalidContext.selector);
        lens.utilization(421);
    }

    function testRejectsMissingCodeWrongContextIdentityAndWritableMetadata() public {
        vm.expectRevert(GameplayModuleRegistry.InvalidModule.selector);
        new GameplayModuleRegistry(address(0), address(fab));
        vm.expectRevert(GameplayModuleRegistry.InvalidModule.selector);
        new GameplayModuleRegistry(address(this), USER);
        vm.expectRevert(ProductionLens.InvalidContext.selector);
        new ProductionLens(address(fab), 0);
        ProductionLens other = new ProductionLens(address(new FixtureProductionFab()), 1);
        ProductionLens skip = new ProductionLens(address(fab), 2);
        FixtureStatefulMetadata writer = new FixtureStatefulMetadata(address(fab));
        _invalid(ID, USER);
        _invalid(ID, address(fab));
        _invalid(ID, address(registry));
        _invalid(ID, address(other));
        _invalid(ID, address(skip));
        _invalid(ID, address(writer));
        assertEq(writer.calls(), 0);
        _invalid(bytes32(0), address(lens));
        _invalid(keccak256("other"), address(lens));
    }

    function testRuntimeDriftDuringReviewAndAfterListingRejectsLookup() public {
        registry.propose(ID, 1, address(lens));
        bytes memory code = address(lens).code;
        vm.warp(block.timestamp + 7 days);
        vm.etch(address(lens), hex"00");
        vm.expectRevert(GameplayModuleRegistry.RuntimeChanged.selector);
        registry.execute(ID);
        assertEq(registry.latestVersion(ID), 0);
        vm.etch(address(lens), code);
        registry.execute(ID);
        vm.etch(address(lens), hex"");
        vm.expectRevert(GameplayModuleRegistry.RuntimeChanged.selector);
        registry.lookup(ID, 1);
    }

    function testMetadataDriftWithoutCodeChangeAndDuplicateAddressRejected() public {
        FixtureMutableModule m = new FixtureMutableModule(address(fab));
        m.configure(ID, 1);
        registry.propose(ID, 1, address(m));
        vm.warp(block.timestamp + 7 days);
        m.configure(ID, 2);
        vm.expectRevert(GameplayModuleRegistry.InvalidModule.selector);
        registry.execute(ID);
        m.configure(ID, 1);
        registry.execute(ID);
        m.configure(ID, 2);
        vm.expectRevert(GameplayModuleRegistry.InvalidModule.selector);
        registry.latest(ID);
        vm.expectRevert(GameplayModuleRegistry.InvalidModule.selector);
        registry.propose(ID, 2, address(m));
    }

    function testProductionLensTracksFreeAndRentedSlotsAndPendingWorkAfterTransfer() public {
        _publish(1, address(lens));
        fab.configure(USER, false, 0);
        _assertUtilization(3, 0, 3, false);
        fab.configure(USER, true, 1);
        _assertUtilization(3, 1, 2, true);
        fab.configure(USER, true, 3);
        _assertUtilization(3, 3, 0, false);
        fab.configure(address(0), false, 1);
        _assertUtilization(0, 1, 0, false);
        fab.configure(USER, true, 0);
        _assertUtilization(3, 0, 3, true);
        assertEq(fab.usedSlots(421), 0);
    }

    function _publish(uint64 version, address module) private {
        registry.propose(ID, version, module);
        vm.warp(block.timestamp + 7 days);
        registry.execute(ID);
    }

    function _invalid(bytes32 moduleId, address module) private {
        vm.expectRevert(GameplayModuleRegistry.InvalidModule.selector);
        registry.propose(moduleId, 1, module);
    }

    function _assertUtilization(uint8 slots, uint256 taken, uint256 free, bool open) private view {
        (uint8 capacity, uint256 used, uint256 available, bool rentable) =
            ProductionLens(registry.latest(ID)).utilization(421);
        assertEq(capacity, slots);
        assertEq(used, taken);
        assertEq(available, free);
        assertEq(rentable, open);
    }
}
