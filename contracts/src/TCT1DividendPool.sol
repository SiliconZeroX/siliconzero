// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {SILToken} from "./SILToken.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {IBoardSettlement, TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {BoardRewardAccounting} from "./BoardRewardAccounting.sol";

/// @notice Custody and weighted accrual for SIL shares reserved for registered motherboards.
contract TCT1DividendPool is IBoardSettlement {
    using BoardRewardAccounting for BoardRewardAccounting.Ledger;

    SILToken public immutable sil;
    GenesisEmissionVault public immutable genesis;
    TCT1MotherboardRegistry public immutable registry;
    BoardRewardAccounting.Ledger private dividends;

    error Unauthorized();
    event DividendFunded(uint256 amount);
    event DividendClaimed(uint256 indexed tokenId, address indexed holder, uint256 amount);

    constructor(SILToken token, TCT1MotherboardRegistry boards) {
        sil = token;
        genesis = GenesisEmissionVault(token.genesis());
        registry = boards;
    }

    function checkpoint() public {
        if (address(registry.dividendPool()) != address(this) || !genesis.isGenesisLive()) return;
        uint256 amount = sil.balanceOf(address(this)) - dividends.balance();
        dividends.spread(amount, registry.totalRegisteredWeight());
        if (amount != 0) emit DividendFunded(amount);
    }

    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external {
        if (msg.sender != address(registry)) revert Unauthorized();
        checkpoint();
        dividends.changePosition(tokenId, nextVersion, oldWeight, registry.totalRegisteredWeight() - oldWeight);
    }

    function claimDividend(uint256 tokenId) external returns (uint256 amount) {
        genesis.requireGenesisStarted();
        if (registry.activeHolder(tokenId) != msg.sender) revert Unauthorized();
        if (address(registry.dividendPool()) != address(this)) return 0;
        checkpoint();
        amount = dividends.take(tokenId, registry.registrationVersion(tokenId), registry.genesisHashrate(tokenId));
        if (amount != 0) {
            sil.transfer(msg.sender, amount);
            emit DividendClaimed(tokenId, msg.sender, amount);
        }
    }

    function pendingDividend(uint256 tokenId) external view returns (uint256) {
        return dividends.pending(tokenId, registry.registrationVersion(tokenId), registry.genesisHashrate(tokenId));
    }

    function accRewardPerWeight() external view returns (uint256) {
        return dividends.accRewardPerWeight;
    }

    function dividendReserve() external view returns (uint256) {
        return sil.balanceOf(address(this)) - dividends.liability();
    }

    function dividendLiability() external view returns (uint256) {
        return dividends.liability();
    }
}
