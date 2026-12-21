// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {DeployXLayer} from "../script/DeployXLayer.s.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";

/// @dev A disposable fork only. No broadcast context, no activation, no owner signature or live writes.
contract Test1BoardSettlementForkTest is Test, DeployXLayer {
    address private constant LIVE_REGISTRY = 0x21f89cF1622a10E4795D689E81109B558118c09B;

    function testForkIndexExistingHoldersAndSettleWithClockLocked() public {
        uint256 height = vm.envOr("TEST1_FORK_HEIGHT", uint256(0));
        vm.skip(block.chainid != 196 || height == 0 || block.number != height, "Requires a pinned Test1 snapshot");
        vm.activeFork();
        TCT1MotherboardRegistry live = TCT1MotherboardRegistry(LIVE_REGISTRY);
        uint256[] memory ids = vm.envUint("TEST1_FORK_IDS", ",");
        assertEq(live.registeredCount(), ids.length);
        address admin = live.administrator();
        uint256 snapshot = vm.snapshotState();
        Adapters memory a = _mainnetAdapters(admin);
        vm.startPrank(admin);
        a.pol = _deployMainnetPolExecutor(a.bem, admin);
        Deployment memory d = _deploy(admin, a, _mainnetParameters());
        vm.stopPrank();
        Test1BoardRulesV2 rules = d.genesis.boardRules();
        assertFalse(rules.ready());
        assertEq(address(live.miningPool()), address(0));

        // This rehearsal is separate from Step 1. The test reverts the entire fork snapshot below.
        vm.prank(admin);
        live.setRewardPools(d.mining, d.dividends, d.vault);
        uint256 sample = _indexAndAudit(d, ids);
        (uint256 count, uint256 valid, uint256 weight) = rules.totals();
        assertTrue(rules.ready());
        assertEq(count, valid);
        assertEq(count, live.registeredCount());
        assertEq(weight, vm.envUint("TEST1_FORK_WEIGHT") * 10_000);
        assertEq(d.mining.totalBoardWeight(), weight);
        assertEq(d.dividends.totalBoardWeight(), weight);
        assertEq(d.vault.totalBoardWeight(), weight);
        assertEq(d.genesis.genesisStartTime(), 0);
        assertFalse(d.genesis.genesisLocked());
        assertEq(d.genesis.releasedEpochs(), 0);
        assertEq(d.genesis.sil().balanceOf(address(d.genesis)), 21_000_000 ether);
        vm.expectRevert(GenesisEmissionVault.GenesisNotStarted.selector);
        d.mining.claimBoard(sample);
        _exerciseWithoutIssuance(d, sample, weight);
        assertTrue(vm.revertToState(snapshot));
        assertEq(live.registeredCount(), ids.length);
        assertEq(address(live.miningPool()), address(0));
        assertEq(address(live.dividendPool()), address(0));
        assertEq(address(live.externalDividendPool()), address(0));
        assertEq(live.arena(), address(0));
        emit log_named_uint("Pinned block", height);
        emit log_named_uint("Verified aggregate H/s", weight / 10_000);
    }

    function _indexAndAudit(Deployment memory d, uint256[] memory ids) private returns (uint256 sample) {
        Test1BoardRulesV2 rules = d.genesis.boardRules();
        uint256 slots;
        uint256 gasUsed;
        uint32 version;
        for (uint256 i; i < ids.length; i += 64) {
            uint256[] memory batch = new uint256[](ids.length - i > 64 ? 64 : ids.length - i);
            for (uint256 j; j < batch.length; ++j) {
                uint256 id = ids[i + j];
                if (i + j > 0) assertGt(id, ids[i + j - 1]);
                batch[j] = id;
                address owner = d.boards.activeHolder(id);
                if (owner == address(0)) {
                    assertTrue(d.boards.syncBoard(id));
                    continue;
                }
                (uint16 gates, uint8 capacity) = rules.profileOf(id);
                (address holder, uint8 observed,, uint16 fee, bool listed) = d.fab.mpwInfo(id);
                (,,, uint16 originalFee, bool originalListed) = d.boards.mpwInfo(id);
                assertEq(owner, holder);
                assertEq(capacity, observed);
                assertEq(fee, originalFee);
                assertEq(listed, originalListed);
                assertEq(d.mining.boardWeightOf(id), uint256(gates) * 10_000);
                slots += capacity;
                if (sample == 0 && owner.code.length == 0 && gates > 0) {
                    sample = id;
                    version = d.boards.registrationVersion(id);
                }
            }
            uint256 before = gasleft();
            rules.importBoards(batch);
            gasUsed += before - gasleft();
        }
        assertEq(slots, vm.envUint("TEST1_FORK_SLOT_COUNT"));
        assertNotEq(sample, 0);
        assertEq(d.boards.registrationVersion(sample), version);
        emit log_named_uint("Import gas (warm)", gasUsed);
    }

    function _exerciseWithoutIssuance(Deployment memory d, uint256 id, uint256 weight) private {
        // Feed the accounting entry points from fixture balances. The actual emission clock stays
        // locked and release() pays zero. Unit tests separately exercise the real epoch scheduler.
        vm.mockCall(address(d.genesis), abi.encodeCall(GenesisEmissionVault.isGenesisLive, ()), abi.encode(true));
        vm.mockCall(address(d.genesis), abi.encodeCall(GenesisEmissionVault.requireGenesisStarted, ()), bytes(""));
        address holder = d.boards.activeHolder(id);
        uint256 share = d.mining.boardWeightOf(id);
        address sil = address(d.genesis.sil());
        deal(sil, address(d.mining), weight * 1 ether);
        deal(sil, address(d.dividends), weight * 1 ether);
        d.mining.checkpoint();
        d.dividends.checkpoint();
        vm.startPrank(holder);
        assertEq(d.mining.claimBoard(id), share * 1 ether);
        assertEq(d.dividends.claimDividend(id), share * 1 ether);
        d.genesis.sil().approve(address(d.materials), type(uint256).max);
        d.genesis.sil().approve(address(d.fab), type(uint256).max);
        d.materials.buy(1, type(uint256).max, false);
        d.materials.buy(2, type(uint256).max, false);
        d.materials.buy(3, type(uint256).max, false);
        LithoFabEngine.Fabrication memory order;
        order.gates = 16;
        order.mounted = true;
        order.motherboard = id;
        order.calibrated = true;
        uint256 chipId = d.fab.requestFabrication(order, type(uint256).max);
        vm.stopPrank();
        assertEq(d.fab.usedSlots(id), 1);
        vm.expectRevert(LithoFabEngine.Unready.selector);
        d.fab.resolveFabrication(chipId);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertTrue(d.fab.resolveFabrication(chipId));
        assertEq(d.fab.usedSlots(id), 0);
        assertGt(d.mining.rigHashrate(chipId), 0);
        vm.clearMockedCalls();
        assertFalse(d.genesis.isGenesisLive());
        assertEq(d.genesis.releasedEpochs(), 0);
        assertEq(d.genesis.genesisStartTime(), 0);
    }
}
