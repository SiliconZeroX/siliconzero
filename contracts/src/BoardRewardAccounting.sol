// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev A weighted token ledger. Keep fractional amounts in each position until claim or removal.
library BoardRewardAccounting {
    uint256 internal constant PRECISION = 1e27;

    struct Position {
        uint256 paidIndex;
        uint256 scaledCredit;
        uint32 version;
    }

    struct Ledger {
        uint256 accRewardPerWeight;
        uint256 scaledReserve;
        uint256 scaledLiability;
        mapping(uint256 => Position) positions;
    }

    function balance(Ledger storage self) internal view returns (uint256) {
        return (self.scaledReserve + self.scaledLiability) / PRECISION;
    }

    function liability(Ledger storage self) internal view returns (uint256) {
        return self.scaledLiability / PRECISION;
    }

    function spread(Ledger storage self, uint256 amount, uint256 totalWeight) internal {
        self.scaledReserve += amount * PRECISION;
        if (totalWeight == 0) return;
        uint256 increment = self.scaledReserve / totalWeight;
        uint256 assigned = increment * totalWeight;
        self.scaledReserve -= assigned;
        self.scaledLiability += assigned;
        self.accRewardPerWeight += increment;
    }

    function credit(Ledger storage self, uint256 tokenId, uint256 amount) internal {
        uint256 scaled = amount * PRECISION;
        self.positions[tokenId].scaledCredit += scaled;
        self.scaledLiability += scaled;
    }

    function changePosition(
        Ledger storage self,
        uint256 tokenId,
        uint32 nextVersion,
        uint256 oldWeight,
        uint256 remainingWeight
    ) internal {
        uint256 forfeited = _scaledPending(self, self.positions[tokenId], oldWeight);
        self.scaledLiability -= forfeited;
        self.scaledReserve += forfeited;
        // Reallocate forfeitures to already enrolled boards before opening the new position.
        spread(self, 0, remainingWeight);
        self.positions[tokenId] = Position(self.accRewardPerWeight, 0, nextVersion);
    }

    function pending(Ledger storage self, uint256 tokenId, uint32 version, uint256 weight)
        internal
        view
        returns (uint256)
    {
        Position storage position = self.positions[tokenId];
        if (version == 0 || weight == 0 || (position.version != 0 && position.version != version)) return 0;
        return _scaledPending(self, position, weight) / PRECISION;
    }

    function take(Ledger storage self, uint256 tokenId, uint32 version, uint256 weight)
        internal
        returns (uint256 amount)
    {
        Position storage position = self.positions[tokenId];
        if (version == 0 || weight == 0 || (position.version != 0 && position.version != version)) return 0;
        // Boards enrolled before pool binding start at index zero and initialize on their first claim.
        uint256 scaled = _scaledPending(self, position, weight);
        amount = scaled / PRECISION;
        position.scaledCredit = scaled % PRECISION;
        position.paidIndex = self.accRewardPerWeight;
        position.version = version;
        self.scaledLiability -= amount * PRECISION;
    }

    function _scaledPending(Ledger storage self, Position storage position, uint256 weight)
        private
        view
        returns (uint256)
    {
        return position.scaledCredit + (self.accRewardPerWeight - position.paidIndex) * weight;
    }
}
