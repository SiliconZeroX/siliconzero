// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {SILToken} from "../src/SILToken.sol";

contract EmissionRecipient {}

contract TokenomicsInvariantsTest is Test {
    uint256 private constant CAP = 21_000_000 ether;
    uint256 private constant PERIOD = 52_500;
    uint256 private constant EPOCH = 600;

    GenesisEmissionVault private vault;
    SILToken private sil;
    address private mining;
    address private pareto;

    function setUp() public {
        vault = new GenesisEmissionVault(address(this));
        sil = vault.sil();
        mining = address(new EmissionRecipient());
        pareto = address(new EmissionRecipient());
        vault.setPools(mining, pareto);
        vault.setGenesisStartTime(block.timestamp + 1 days);
    }

    function testGenesisStartsWithExactlyOneReserve() public view {
        assertEq(sil.totalSupply(), CAP);
        assertEq(sil.balanceOf(address(vault)), CAP);
        assertEq(sil.balanceOf(address(this)), 0);
        assertEq(sil.balanceOf(mining) + sil.balanceOf(pareto), 0);
        assertEq(sil.genesis(), address(vault));
    }

    function testFirstDayAndHalvingBoundary() public {
        vm.warp(vault.startAt() + 1 days);
        (uint256 dayMining, uint256 dayPareto) = vault.release();
        assertEq(dayMining, 24_480 ether);
        assertEq(dayPareto, 4_320 ether);

        vm.warp(vault.startAt() + PERIOD * EPOCH);
        vault.release();
        assertEq(sil.balanceOf(mining), 8_925_000 ether);
        assertEq(sil.balanceOf(pareto), 1_575_000 ether);
        assertEq(vault.rewardAt(PERIOD - 1), 200 ether);
        assertEq(vault.rewardAt(PERIOD), 100 ether);

        vm.warp(block.timestamp + EPOCH);
        (uint256 nextMining, uint256 nextPareto) = vault.release();
        assertEq(nextMining, 85 ether);
        assertEq(nextPareto, 15 ether);
        (uint256 repeatedMining, uint256 repeatedPareto) = vault.release();
        assertEq(repeatedMining + repeatedPareto, 0);
    }

    function testBurnsCannotRefillTheReserve() public {
        vm.warp(vault.startAt() + EPOCH);
        vault.release();
        uint256 reserveBefore = sil.balanceOf(address(vault));

        vm.startPrank(mining);
        vm.expectRevert(SILToken.NoGenesisRecycling.selector);
        sil.transfer(address(vault), 1 ether);
        sil.approve(address(this), 1 ether);
        sil.burn(1 ether);
        vm.stopPrank();

        vm.expectRevert(SILToken.NoGenesisRecycling.selector);
        sil.transferFrom(mining, address(vault), 1 ether);
        assertEq(sil.balanceOf(address(vault)), reserveBefore);
        assertEq(sil.totalSupply(), CAP - 1 ether);
        assertEq(sil.balanceOf(mining), 169 ether);
    }

    function testFuzzEpochDeltaAndSplit(uint256 seed) public view {
        uint256 epoch = bound(seed, 0, PERIOD * 300);
        (uint256 beforeMining, uint256 beforePareto) = vault.scheduled(epoch);
        (uint256 afterMining, uint256 afterPareto) = vault.scheduled(epoch + 1);
        uint256 reward = vault.rewardAt(epoch);
        assertEq(afterMining - beforeMining, reward * 85 / 100);
        assertEq(afterPareto - beforePareto, reward - reward * 85 / 100);
        assertLe(afterMining + afterPareto, CAP);
    }

    function testFuzzReleaseConservesSupply(uint256 firstSeed, uint256 intervalSeed, uint256 burnSeed) public {
        uint256 first = bound(firstSeed, 0, PERIOD * 300);
        uint256 interval = bound(intervalSeed, 0, PERIOD * 300);
        vm.warp(vault.startAt() + first * EPOCH);
        vault.release();

        uint256 burn = bound(burnSeed, 0, sil.balanceOf(mining));
        vm.prank(mining);
        sil.burn(burn);
        uint256 reserveBefore = sil.balanceOf(address(vault));

        uint256 completed = first + interval;
        vm.warp(vault.startAt() + completed * EPOCH);
        vault.release();
        (uint256 scheduledMining, uint256 scheduledPareto) = vault.scheduled(completed);
        uint256 remaining = sil.balanceOf(address(vault));
        assertLe(remaining, reserveBefore);
        assertEq(remaining + scheduledMining + scheduledPareto, CAP);
        assertEq(sil.balanceOf(mining), scheduledMining - burn);
        assertEq(sil.balanceOf(pareto), scheduledPareto);
        assertEq(remaining + sil.balanceOf(mining) + sil.balanceOf(pareto), sil.totalSupply());
        assertEq(sil.totalSupply(), CAP - burn);
    }

    function testInfiniteScheduleTerminatesAtCapWithWeiRoundingOnly() public view {
        (uint256 miningTotal, uint256 paretoTotal) = vault.scheduled(type(uint256).max);
        uint256 distributed = miningTotal + paretoTotal;
        assertLe(distributed, CAP);
        assertLt(CAP - distributed, PERIOD * 256);
        assertEq(vault.rewardAt(type(uint256).max), 0);
    }
}
