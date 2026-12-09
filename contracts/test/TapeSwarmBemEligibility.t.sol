// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ITapeSwarmBemCustody, TapeSwarmBemEligibility} from "../src/TapeSwarmBemEligibility.sol";

contract TapeSwarmBemFixtureToken is ERC20 {
    constructor() ERC20("Fixture BEM", "F-BEM") {}

    function decimals() public pure override returns (uint8) {
        return 8;
    }
}

contract TapeSwarmCustodyFixture {
    address public bem;
    uint256 public totalSlots;
    mapping(address => uint256) public slots;
    mapping(address => uint256) public unbonding;

    constructor(address asset) {
        bem = asset;
    }

    function setSlots(address account, uint256 active, uint256 waiting) external {
        totalSlots = totalSlots - slots[account] + active;
        slots[account] = active;
        unbonding[account] = waiting;
    }

    function setBem(address asset) external {
        bem = asset;
    }
}

contract TapeSwarmBemEligibilityTest is Test {
    address private holder = makeAddr("TapeSwarm active slot holder");
    TapeSwarmBemFixtureToken private bem;
    TapeSwarmCustodyFixture private custody;
    TapeSwarmBemEligibility private staking;

    function setUp() public {
        bem = new TapeSwarmBemFixtureToken();
        custody = new TapeSwarmCustodyFixture(address(bem));
        staking = new TapeSwarmBemEligibility(address(custody), bem);
    }

    function testReadsOnlyActiveSlotsAndExcludesUnbonding() public {
        assertEq(staking.custody(), address(custody));
        assertEq(staking.custodyCodeHash(), address(custody).codehash);
        assertEq(address(staking.bem()), address(bem));
        assertFalse(staking.isStaking(holder));

        custody.setSlots(holder, 2, 0);
        assertTrue(staking.isStaking(holder));
        custody.setSlots(holder, 1, 1);
        assertTrue(staking.isStaking(holder));
        custody.setSlots(holder, 0, 2);
        assertFalse(staking.isStaking(holder));
        assertFalse(staking.isStaking(address(0)));
    }

    function testReturnsFalseIfUpstreamTokenOrTotalChangesInconsistently() public {
        custody.setSlots(holder, 2, 0);
        vm.mockCall(address(custody), abi.encodeCall(ITapeSwarmBemCustody.totalSlots, ()), abi.encode(uint256(1)));
        assertFalse(staking.isStaking(holder));
        vm.clearMockedCalls();
        assertTrue(staking.isStaking(holder));
        custody.setBem(makeAddr("Unexpected upstream token"));
        assertFalse(staking.isStaking(holder));
    }

    function testReturnsFalseOnRevertedAndMalformedUpstreamReads() public {
        custody.setSlots(holder, 1, 0);
        bytes memory slotsCall = abi.encodeCall(ITapeSwarmBemCustody.slots, (holder));
        vm.mockCallRevert(address(custody), slotsCall, hex"");
        assertFalse(staking.isStaking(holder));
        vm.clearMockedCalls();
        vm.mockCall(address(custody), slotsCall, abi.encode(uint256(1), uint256(0)));
        assertFalse(staking.isStaking(holder));
        vm.clearMockedCalls();
        vm.mockCall(address(custody), abi.encodeCall(ITapeSwarmBemCustody.bem, ()), hex"ffff");
        assertFalse(staking.isStaking(holder));
        vm.clearMockedCalls();
        vm.mockCall(address(custody), abi.encodeCall(ITapeSwarmBemCustody.totalSlots, ()), hex"");
        assertFalse(staking.isStaking(holder));
    }

    function testReturnsFalseIfCustodyRuntimeChanges() public {
        custody.setSlots(holder, 1, 0);
        assertTrue(staking.isStaking(holder));
        vm.etch(address(custody), hex"6000");
        assertFalse(staking.isStaking(holder));
    }

    function testRejectsUnverifiedSourceAtConstruction() public {
        custody.setBem(makeAddr("Unexpected custody BEM"));
        vm.expectRevert(TapeSwarmBemEligibility.InvalidConfiguration.selector);
        new TapeSwarmBemEligibility(address(custody), bem);
        custody.setBem(address(bem));

        vm.mockCall(address(custody), abi.encodeCall(ITapeSwarmBemCustody.totalSlots, ()), hex"01");
        vm.expectRevert(TapeSwarmBemEligibility.InvalidConfiguration.selector);
        new TapeSwarmBemEligibility(address(custody), bem);
    }

    function testMainnetPinsCanonicalCustodyAndBem() public {
        vm.chainId(196);
        vm.expectRevert(TapeSwarmBemEligibility.InvalidConfiguration.selector);
        new TapeSwarmBemEligibility(address(custody), bem);
    }
}
