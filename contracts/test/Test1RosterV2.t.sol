// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test1V2Fixture} from "./Test1V2Fixture.sol";
import {FixtureTest1} from "./ProtocolFixture.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {XLAYER_TEST1_COLLECTION, PreLaunchNetlistScore} from "../src/PreLaunchNetlistScore.sol";
import {TEST1_BOARD_TABLE} from "../src/Test1BoardTable.sol";

/// @dev Capacity test only. All registrations are synthetic. No Genesis announcement or start.
contract Test1RosterV2Test is Test1V2Fixture {
    function setUp() public override {
        vm.chainId(196);
        vm.etch(XLAYER_TEST1_COLLECTION, address(new FixtureTest1()).code);
        TCT1MotherboardRegistry template =
            new TCT1MotherboardRegistry(XLAYER_TEST1_COLLECTION, new PreLaunchNetlistScore(), address(this));
        vm.etch(V2_REGISTRY, address(template).code);
        _deployProtocol();
        genesis.setLaunchRegistry(V2_REGISTRY);
        assertFalse(rules.ready());
        bytes memory table = TEST1_BOARD_TABLE;
        uint256 id;
        for (uint256 offset; offset < 7000; offset += 64) {
            uint256[] memory batch = new uint256[](7000 - offset > 64 ? 64 : 7000 - offset);
            for (uint256 j; j < batch.length;) {
                ++id;
                if (uint8(table[2 * id - 1]) & 7 != 0) batch[j++] = id;
            }
            rules.importBoards(batch);
        }
    }

    function _beforePoolBinding() internal override {
        bytes memory table = TEST1_BOARD_TABLE;
        vm.pauseGasMetering();
        for (uint256 id = 1; id <= 10_000; ++id) {
            if (uint8(table[2 * id - 1]) & 7 == 0) continue;
            nft.mint(address(this), id);
            boards.softStake(id);
        }
        vm.resumeGasMetering();
        assertEq(boards.registeredCount(), 7000);
    }

    function testEntireCatalogImportsBeforeGenesisAndMilestoneFitsGasBudget() public {
        assertTrue(rules.ready());
        (uint256 tracked, uint256 eligible, uint256 weight) = rules.totals();
        assertEq(tracked, 7000);
        assertEq(eligible, 7000);
        assertEq(weight, 861_431 * 10_000);
        assertEq(mining.totalBoardWeight(), weight);
        assertEq(dividends.totalBoardWeight(), weight);
        assertEq(vault.totalBoardWeight(), weight);
        uint256 before = gasleft();
        assertTrue(rules.hasActiveBoards(1000));
        uint256 used = before - gasleft();
        emit log_named_uint("Live milestone check gas (fixture collection)", used);
        assertLt(used, 16_000_000);
        assertEq(genesis.genesisStartTime(), 0);
        assertEq(genesis.releasedEpochs(), 0);
        assertFalse(genesis.genesisLocked());
    }
}
