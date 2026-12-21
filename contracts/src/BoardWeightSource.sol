// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BoardRewardAccounting} from "./BoardRewardAccounting.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {Test1BoardRulesV2} from "./Test1BoardRulesV2.sol";

/// @dev Only isolated, noncanonical registries (e.g. public testnet fixtures) use legacy weights.
abstract contract BoardWeightSource {
    TCT1MotherboardRegistry public immutable registry;
    Test1BoardRulesV2 public immutable boardRules;

    constructor(GenesisEmissionVault emission, TCT1MotherboardRegistry boards) {
        registry = boards;
        if (block.chainid == 196 && address(boards) == 0x21f89cF1622a10E4795D689E81109B558118c09B) {
            boardRules = emission.boardRules();
            if (address(boardRules) == address(0) || boardRules.REGISTRY() != boards) {
                revert Test1BoardRulesV2.InvalidRegistry();
            }
        }
    }

    function boardWeightOf(uint256 id) public view returns (uint256) {
        return address(boardRules) == address(0) ? registry.genesisHashrate(id) : boardRules.genesisHashrate(id);
    }

    function totalBoardWeight() public view returns (uint256 weight) {
        if (address(boardRules) == address(0)) return registry.totalRegisteredWeight();
        (,, weight) = boardRules.totals();
    }

    function _spread(BoardRewardAccounting.Ledger storage ledger, uint256 amount, uint256 total) internal {
        if (total != 0 && ledger.heldExit != 0) {
            BoardRewardAccounting.releaseExit(ledger, total, _priorWeight(ledger.exitId, 0));
        }
        BoardRewardAccounting.spread(ledger, amount, total);
    }

    // The old owner may no longer hold the NFT. Settle the recorded position using the
    // immutable catalog, never the live eligibility result or the Registry's V1 weight.
    function _priorWeight(uint256 id, uint256 legacyWeight) internal view returns (uint256) {
        if (address(boardRules) == address(0)) return legacyWeight;
        if (!registry.isKnown(id)) return 0;
        (uint16 gates,) = boardRules.profileOf(id);
        return uint256(gates) * 10_000;
    }
}
