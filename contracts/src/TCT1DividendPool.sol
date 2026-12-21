// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SILToken} from "./SILToken.sol";
import {GenesisEmissionVault} from "./GenesisEmissionVault.sol";
import {IBoardSettlement, TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {BoardWeightSource} from "./BoardWeightSource.sol";
import {BoardRewardAccounting} from "./BoardRewardAccounting.sol";

/// @notice Custody and weighted accrual for SIL shares reserved for registered motherboards.
contract TCT1DividendPool is IBoardSettlement, ReentrancyGuard, BoardWeightSource {
    using SafeERC20 for IERC20;
    using BoardRewardAccounting for BoardRewardAccounting.Ledger;

    SILToken public immutable sil;
    GenesisEmissionVault public immutable genesis;
    BoardRewardAccounting.Ledger private dividends;

    error Unauthorized();
    event DividendFunded(uint256 amount);
    event DividendClaimed(uint256 indexed tokenId, address indexed holder, uint256 amount);

    constructor(SILToken token, TCT1MotherboardRegistry boards) BoardWeightSource(GenesisEmissionVault(token.genesis()), boards) {
        sil = token;
        genesis = GenesisEmissionVault(token.genesis());
    }

    function checkpoint() external nonReentrant {
        _checkpoint();
    }

    function _checkpoint() private {
        if (address(registry.dividendPool()) != address(this) || !genesis.isGenesisLive()) return;
        uint256 amount = sil.balanceOf(address(this)) - dividends.balance();
        _spread(dividends, amount, totalBoardWeight());
        if (amount != 0) emit DividendFunded(amount);
    }

    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external nonReentrant {
        if (msg.sender != address(registry)) revert Unauthorized();
        _checkpoint();
        oldWeight = genesis.isGenesisLive() ? _priorWeight(tokenId, oldWeight) : 0;
        dividends.changePosition(tokenId, nextVersion, oldWeight, totalBoardWeight() - oldWeight, address(boardRules) != address(0));
    }

    function claimDividend(uint256 tokenId) external nonReentrant returns (uint256 amount) {
        genesis.requireGenesisStarted();
        if (registry.activeHolder(tokenId) != msg.sender) revert Unauthorized();
        if (address(registry.dividendPool()) != address(this)) return 0;
        _checkpoint();
        amount = dividends.take(tokenId, registry.registrationVersion(tokenId), boardWeightOf(tokenId));
        if (amount != 0) {
            IERC20(address(sil)).safeTransfer(msg.sender, amount);
            emit DividendClaimed(tokenId, msg.sender, amount);
        }
    }

    function pendingDividend(uint256 tokenId) external view returns (uint256) {
        if (registry.activeHolder(tokenId) == address(0)) return 0;
        return dividends.pending(tokenId, registry.registrationVersion(tokenId), boardWeightOf(tokenId));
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
