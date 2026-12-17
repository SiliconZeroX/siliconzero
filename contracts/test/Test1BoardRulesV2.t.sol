// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {FixtureTest1} from "./ProtocolFixture.sol";
import {XLAYER_TEST1_COLLECTION, PreLaunchNetlistScore} from "../src/PreLaunchNetlistScore.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";

contract Test1BoardRulesV2Test is Test {
    FixtureTest1 private constant NFT = FixtureTest1(XLAYER_TEST1_COLLECTION);
    TCT1MotherboardRegistry private constant REGISTRY =
        TCT1MotherboardRegistry(0x21f89cF1622a10E4795D689E81109B558118c09B);
    address private alice = makeAddr("alice");
    address private bob = makeAddr("bob");
    Test1BoardRulesV2 private rules;

    function setUp() public {
        // Isolated Foundry VM. The canonical addresses use local fixture code, with no RPC or signer.
        vm.chainId(196);
        vm.etch(address(NFT), address(new FixtureTest1()).code);
        TCT1MotherboardRegistry original =
            new TCT1MotherboardRegistry(address(NFT), new PreLaunchNetlistScore(), address(this));
        vm.etch(address(REGISTRY), address(original).code);

        // Existing V1 registration and MPW listing predate the independent V2 view.
        NFT.mint(alice, 2089);
        vm.startPrank(alice);
        REGISTRY.softStake(2089);
        REGISTRY.setMpwConfig(2089, true, 1240);
        vm.stopPrank();
        rules = new Test1BoardRulesV2();
    }

    function testExistingRegistrationUsesV2WithoutResigningOrResettingMpw() public view {
        assertEq(address(rules.REGISTRY()), address(REGISTRY));
        assertEq(rules.DIRECTORY_HASH(), 0x1ac12328e579f247b66594163f0fcd833d08c3d15304f4ea4c7237c5390ad1a8);
        assertEq(rules.genesisHashrate(2089), 161 * 10_000);
        _assertMpw(2089, alice, 1, 1240, true);
        (, uint8 oldSlots,,,) = REGISTRY.mpwInfo(2089);
        assertEq(oldSlots, 3);
        assertEq(REGISTRY.genesisHashrate(2089), 150 * 10_000);
        assertEq(REGISTRY.totalRegisteredWeight(), 150 * 10_000);
        assertEq(REGISTRY.registrationVersion(2089), 1);
        assertEq(REGISTRY.registeredCount(), 1);
        assertEq(address(REGISTRY.miningPool()), address(0));
        assertEq(address(REGISTRY.arena()), address(0));
        assertLt(address(rules).code.length, 24_576);
    }

    function testNewRegistrationUsesSameCatalogAndLiveSettings() public {
        NFT.mint(alice, 87);
        _assertProfile(87, 131, 5);
        _assertInactive(87);
        vm.prank(alice);
        REGISTRY.softStake(87);
        assertEq(rules.genesisHashrate(87), 131 * 10_000);
        _assertMpw(87, alice, 5, 1000, false);
        vm.prank(alice);
        REGISTRY.setMpwConfig(87, true, 1500);
        _assertMpw(87, alice, 5, 1500, true);
        vm.prank(alice);
        REGISTRY.unregister(87);
        _assertInactive(87);
        assertEq(rules.genesisHashrate(2089), 161 * 10_000);
    }

    function testTransferStopsWeightAndListingUntilNewHolderRegisters() public {
        vm.prank(alice);
        NFT.transferFrom(alice, bob, 2089);
        assertTrue(REGISTRY.isKnown(2089));
        _assertInactive(2089);
        vm.prank(bob);
        REGISTRY.softStake(2089);
        assertEq(REGISTRY.registeredCount(), 1);
        assertEq(REGISTRY.registrationVersion(2089), 2);
        assertEq(rules.genesisHashrate(2089), 161 * 10_000);
        _assertMpw(2089, bob, 1, 1000, false);
    }

    function testExcludedAndOutOfRangeIdsNeverContribute() public {
        NFT.mint(alice, 4692);
        vm.prank(alice);
        REGISTRY.softStake(4692);
        assertEq(REGISTRY.activeHolder(4692), alice);
        _assertInactive(4692);
        _assertInactive(0);
        _assertInactive(10_001);
        _assertInactive(type(uint256).max);
        _assertProfile(0, 0, 0);
        _assertProfile(4692, 0, 0);
        _assertProfile(type(uint256).max, 0, 0);
    }

    function testAllRaritiesAndRealCards() public view {
        _assertProfile(1, 100, 1);
        _assertProfile(5, 100, 2);
        _assertProfile(2, 100, 3);
        _assertProfile(43, 100, 4);
        _assertProfile(87, 131, 5);
        _assertProfile(1817, 163, 1);
        _assertProfile(2089, 161, 1);
        _assertProfile(2104, 209, 1);
        _assertProfile(6182, 938, 1);
        _assertProfile(10_000, 256, 2);
    }

    function testAllTenThousandPositionsMatchVerifiedCatalog() public view {
        uint256[6] memory counts;
        uint256 weight;
        uint256 capacity;
        bytes memory packed = new bytes(20_000);
        for (uint256 id = 1; id <= 10_000; ++id) {
            (uint16 gates, uint8 slots) = rules.profileOf(id);
            ++counts[slots];
            weight += gates;
            capacity += slots;
            uint16 row = (gates << 3) | slots;
            packed[2 * id - 2] = bytes1(uint8(row >> 8));
            packed[2 * id - 1] = bytes1(uint8(row));
        }
        assertEq(sha256(packed), 0x9b6957467f9bfc3abe59f2e37668544327048a95e855d4477a55c8aa1cbcac8c);
        assertEq(weight, 861_431);
        assertEq(capacity, 11_292);
        assertEq(counts[0], 3000);
        assertEq(counts[1], 4380);
        assertEq(counts[2], 1400);
        assertEq(counts[3], 850);
        assertEq(counts[4], 288);
        assertEq(counts[5], 82);
    }

    function testRejectsWrongNetworkAndCollection() public {
        vm.chainId(1952);
        vm.expectRevert(Test1BoardRulesV2.InvalidRegistry.selector);
        new Test1BoardRulesV2();
        vm.chainId(196);
        TCT1MotherboardRegistry another =
            new TCT1MotherboardRegistry(address(new FixtureTest1()), new PreLaunchNetlistScore(), address(this));
        vm.etch(address(REGISTRY), address(another).code);
        vm.expectRevert(Test1BoardRulesV2.InvalidRegistry.selector);
        new Test1BoardRulesV2();
    }

    function _assertInactive(uint256 id) private view {
        assertEq(rules.genesisHashrate(id), 0);
        _assertMpw(id, address(0), 0, 0, false);
    }

    function _assertMpw(uint256 id, address holder, uint8 slots, uint16 fee, bool open) private view {
        (address current, uint8 capacity, uint16 bonus, uint16 feeBps, bool marketOpen) = rules.mpwInfo(id);
        (,, uint16 originalBonus,,) = REGISTRY.mpwInfo(id);
        assertEq(current, holder);
        assertEq(capacity, slots);
        assertEq(bonus, holder == address(0) ? 0 : originalBonus);
        assertEq(feeBps, fee);
        assertEq(marketOpen, open);
    }

    function _assertProfile(uint256 id, uint16 gates, uint8 slots) private view {
        (uint16 raw, uint8 capacity) = rules.profileOf(id);
        assertEq(raw, gates);
        assertEq(capacity, slots);
    }
}
