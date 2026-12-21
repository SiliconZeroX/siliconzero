// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IChipOperations} from "./interfaces/IChipOperations.sol";
import {SiliconChip} from "./SiliconChip.sol";

interface IFactoryCollection {
    function chipNFT() external view returns (SiliconChip);
}

/// @notice Optional Season 0 simulation only. No token spending, custody or change to the mining curve.
/// @dev Inputs are hypothetical and fees are in thousandths of non-redeemable pilot points.
contract ChipOperationsPreview is IChipOperations {
    bytes32 public constant MODULE_ID = keccak256("siliconzero.chip-operations.preview");
    uint64 public constant REVISION = 1;
    address public immutable fab;
    SiliconChip public immutable collection;
    error NotEligible();
    error InvalidCondition();

    constructor(address factory) {
        fab = factory;
        collection = IFactoryCollection(factory).chipNFT();
        if (collection.factory() != factory) revert NotEligible();
    }

    function moduleInfo() external view returns (address, bytes32, uint64) {
        return (fab, MODULE_ID, REVISION);
    }

    function context(uint256 id) public view returns (address holder, bytes32 checkpoint) {
        bytes32 trade = collection.tradeState(id);
        if (trade == bytes32(0)) revert NotEligible();
        holder = collection.ownerOf(id);
        checkpoint = keccak256(abi.encode(block.chainid, address(this), MODULE_ID, REVISION, fab, trade));
    }

    function preview(uint256 id, Condition calldata state, Mode requested) external view returns (Forecast memory f) {
        context(id);
        (,, uint8 node, uint8 lanes,, uint32 generation,,,) = collection.recipes(id);
        if (generation != 1 || !((node == 0 && lanes == 1) || (node == 3 && lanes != 0))) revert NotEligible();
        uint16 daysRated = node == 0 ? 45 : 120;
        uint256 price = node == 0 ? 60_000 : lanes == 1 ? 305_000 : 567_000;
        uint256 locked = node == 0 ? 24_000 : lanes == 1 ? 132_000 : 264_000;
        if (state.heat > 6 || state.health > daysRated * 100 || state.health == 0) revert InvalidCondition();
        f.next = state;
        if (requested == Mode.Repair) {
            if (state.repaired || state.health > daysRated * 40) revert InvalidCondition();
            f.applied = requested;
            f.next.repaired = true;
            f.next.health += daysRated * 20;
            f.next.heat = state.heat > 3 ? state.heat - 3 : 0;
            f.expenseMilli = price * 7 / 100;
            return f;
        }
        uint16[5] memory wear = [uint16(0), 68, 100, 145, 230];
        uint32[5] memory speed = [uint32(0), 7800, 10_000, 12_500, 15_500];
        uint8[5] memory charge = [uint8(0), 12, 20, 46, 105];
        int16[5] memory heat = [int16(-3), -3, -2, 1, 3];
        uint8 k = uint8(requested);
        if (int16(uint16(state.heat)) + heat[k] > 6) k = uint8(Mode.Standard);
        int16 nextHeat = int16(uint16(state.heat)) + heat[k];
        f.applied = Mode(k);
        f.next.heat = nextHeat > 0 ? uint8(uint16(nextHeat)) : 0;
        if (k == 0) return f;
        uint16 debit = state.health < wear[k] ? state.health : wear[k];
        f.next.health -= debit;
        f.effectiveBps = speed[k] * debit / wear[k];
        f.expenseMilli = Math.mulDiv((price - locked) * charge[k], debit, uint256(daysRated) * 100 * wear[k], Math.Rounding.Ceil);
    }
}
