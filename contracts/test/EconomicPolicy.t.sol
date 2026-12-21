// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {EconomicPolicy} from "../src/EconomicPolicy.sol";

contract EconomicPolicyTest is Test {
    address private constant GOVERNANCE = address(0xABCD);
    address private constant KEEPER = address(0xBEEF);
    uint256 private constant START = 1_900_000_000;
    EconomicPolicy private policy;

    function setUp() public {
        vm.warp(START);
        policy = new EconomicPolicy(GOVERNANCE);
    }

    function _flat(uint16 bps) private pure returns (uint16[6] memory values) {
        for (uint256 i; i < 6; ++i) values[i] = bps;
    }

    function _propose(uint16[6] memory materials, uint16[6] memory fabrication) private {
        vm.prank(GOVERNANCE);
        policy.propose(materials, fabrication);
    }

    function _reject(uint16[6] memory materials, uint16[6] memory fabrication, bytes4 reason) private {
        vm.expectRevert(reason);
        _propose(materials, fabrication);
    }

    function _checkLive(uint16[6] memory materials, uint16[6] memory fabrication) private view {
        for (uint8 i; i < 6; ++i) {
            assertEq(policy.materialBps(i + 1), materials[i]);
            assertEq(policy.fabricationBps(i), fabrication[i]);
        }
    }

    function testNeutralBaselineAndInputDomains() public {
        vm.expectRevert(EconomicPolicy.InvalidGovernance.selector);
        new EconomicPolicy(address(0));
        assertEq(policy.governance(), GOVERNANCE);
        assertEq(policy.version(), 1);
        _checkLive(_flat(10_000), _flat(10_000));
        vm.expectRevert(EconomicPolicy.InvalidIndex.selector);
        policy.materialBps(0);
        vm.expectRevert(EconomicPolicy.InvalidIndex.selector);
        policy.materialBps(7);
        vm.expectRevert(EconomicPolicy.InvalidIndex.selector);
        policy.fabricationBps(6);
        vm.expectRevert(EconomicPolicy.UnknownVersion.selector);
        policy.snapshot(0);
        vm.expectRevert(EconomicPolicy.UnknownVersion.selector);
        policy.snapshot(2);
        _reject(_flat(10_000), _flat(10_000), EconomicPolicy.NoChange.selector);
        vm.deal(KEEPER, 1 ether);
        vm.prank(KEEPER);
        (bool accepted,) = address(policy).call{value: 1 ether}("");
        assertFalse(accepted);
    }

    function testOnlyGovernanceCanProposeOrCancelAndReplacementRequiresFreshNotice() public {
        uint16[6] memory m = _flat(10_500);
        uint16[6] memory f = _flat(9_500);
        vm.expectRevert(EconomicPolicy.Unauthorized.selector);
        policy.propose(m, f);
        vm.expectEmit(address(policy));
        emit EconomicPolicy.PolicyProposed(2, m, f, START + 7 days);
        _propose(m, f);
        vm.expectRevert(EconomicPolicy.Unauthorized.selector);
        vm.prank(KEEPER);
        policy.cancel();
        _reject(f, m, EconomicPolicy.PendingProposal.selector);
        (uint64 number, uint16[6] memory pm, uint16[6] memory pf, uint256 at) = policy.pending();
        assertEq(number, 2);
        assertEq(keccak256(abi.encode(pm, pf)), keccak256(abi.encode(m, f)));
        assertEq(at, START + 7 days);
        vm.expectRevert(EconomicPolicy.UnknownVersion.selector);
        policy.snapshot(2);

        vm.warp(at);
        vm.expectEmit(address(policy));
        emit EconomicPolicy.PolicyCancelled(2);
        vm.prank(GOVERNANCE);
        policy.cancel();
        vm.expectRevert(EconomicPolicy.NoProposal.selector);
        policy.execute();
        vm.expectRevert(EconomicPolicy.NoProposal.selector);
        vm.prank(GOVERNANCE);
        policy.cancel();
        _propose(f, m);
        vm.warp(at + 7 days - 1);
        vm.expectRevert(EconomicPolicy.TooEarly.selector);
        policy.execute();
        _checkLive(_flat(10_000), _flat(10_000));
        vm.warp(at + 7 days);
        vm.expectEmit(address(policy));
        emit EconomicPolicy.PolicyExecuted(2, f, m, at + 7 days);
        vm.prank(KEEPER);
        policy.execute();
        _checkLive(f, m);
        assertEq(policy.version(), 2);
        (number,,, at) = policy.pending();
        assertEq(number, 0);
        assertEq(at, 0);
        vm.expectRevert(EconomicPolicy.NoProposal.selector);
        policy.execute();
        _reject(f, m, EconomicPolicy.NoChange.selector);
    }

    function testCooldownStartsAtActualExecutionAndStepUsesLiveVersion() public {
        _propose(_flat(10_500), _flat(9_500));
        vm.warp(START + 42 days);
        _checkLive(_flat(10_000), _flat(10_000));
        policy.execute();
        _reject(_flat(9_999), _flat(9_500), EconomicPolicy.StepTooLarge.selector);
        _reject(_flat(10_500), _flat(10_001), EconomicPolicy.StepTooLarge.selector);
        _propose(_flat(11_000), _flat(9_000));
        (,,, uint256 when) = policy.pending();
        assertEq(when, START + 70 days);
        vm.warp(when - 1);
        vm.expectRevert(EconomicPolicy.TooEarly.selector);
        policy.execute();
        vm.warp(when);
        policy.execute();
        assertEq(policy.version(), 3);
        _checkLive(_flat(11_000), _flat(9_000));
        vm.warp(when + 27 days);
        _propose(_flat(10_500), _flat(9_500));
        (,,, uint256 next) = policy.pending();
        assertEq(next, when + 34 days);
    }

    function testAbsoluteLimitsHoldEvenForOneBasisPointChanges() public {
        uint16[6] memory m = _flat(10_000);
        uint16[6] memory f = _flat(10_000);
        for (uint16 i = 1; i <= 4; ++i) {
            m[0] -= 500;
            m[5] += 500;
            if (i <= 2) {
                f[0] += 500;
                f[5] -= 500;
            }
            _propose(m, f);
            vm.warp(START + uint256(i) * 28 days);
            policy.execute();
            _checkLive(m, f);
        }
        m[0] = 7_999;
        _reject(m, f, EconomicPolicy.OutOfBounds.selector);
        m[0] = 8_000;
        m[5] = 12_001;
        _reject(m, f, EconomicPolicy.OutOfBounds.selector);
        m[5] = 12_000;
        f[0] = 11_001;
        _reject(m, f, EconomicPolicy.OutOfBounds.selector);
        f[0] = 11_000;
        f[5] = 8_999;
        _reject(m, f, EconomicPolicy.OutOfBounds.selector);
        assertEq(policy.version(), 5);
    }

    function testFuzzEveryPriceIndexAndFirstStep(uint8 seed, uint16 value, bool material, bool nearBase) public {
        uint8 index = seed % 6;
        if (nearBase) value = 9_400 + value % 1_201;
        uint16[6] memory m = _flat(10_000);
        uint16[6] memory f = _flat(10_000);
        if (material) m[index] = value;
        else f[index] = value;

        if (value < (material ? 8_000 : 9_000) || value > (material ? 12_000 : 11_000)) {
            _reject(m, f, EconomicPolicy.OutOfBounds.selector);
        } else if (value < 9_500 || value > 10_500) {
            _reject(m, f, EconomicPolicy.StepTooLarge.selector);
        } else if (value == 10_000) {
            _reject(m, f, EconomicPolicy.NoChange.selector);
        } else {
            _propose(m, f);
            vm.warp(START + 7 days);
            policy.execute();
            assertEq(policy.version(), 2);
            _checkLive(m, f);
            return;
        }
        assertEq(policy.version(), 1);
        (uint64 pendingVersion,,,) = policy.pending();
        assertEq(pendingVersion, 0);
        _checkLive(_flat(10_000), _flat(10_000));
    }

    function testFiveYearsOfSnapshotsRemainReadableAndImmutable() public {
        // 65 changes fit in five years, starting at day 7 and then every 28 days.
        for (uint64 i = 1; i <= 65; ++i) {
            _propose(_flat(uint16(10_000 + i)), _flat(uint16(10_000 - i)));
            vm.warp(START + 7 days + (uint256(i) - 1) * 28 days);
            policy.execute();
            assertEq(policy.version(), i + 1);
        }
        vm.warp(START + 365 days * 5);
        for (uint64 i; i <= 65; ++i) {
            (uint16[6] memory m, uint16[6] memory f, uint256 effectiveAt) = policy.snapshot(i + 1);
            assertEq(effectiveAt, i == 0 ? START : START + 7 days + (uint256(i) - 1) * 28 days);
            for (uint256 j; j < 6; ++j) {
                assertEq(m[j], 10_000 + i);
                assertEq(f[j], 10_000 - i);
            }
        }
        vm.expectRevert(EconomicPolicy.UnknownVersion.selector);
        policy.snapshot(67);
    }
}
