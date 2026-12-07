// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC165} from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ITapCompanion} from "./interfaces/ITapCompanion.sol";
import {INetlistScore} from "./interfaces/IProtocolAdapters.sol";

interface ICollectionOwner {
    function owner() external view returns (address);
}

interface IBoardSettlement {
    function onBoardChanged(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) external;
}

contract TCT1MotherboardRegistry is ERC165, ITapCompanion {
    struct Registration {
        address holder;
        uint64 lastFreeIrisAt;
        uint32 version;
        uint16 scoreBps;
        uint16 feeBps;
        uint8 tier;
        bool marketOpen;
    }

    IERC721 public immutable collection;
    INetlistScore public immutable netlist;
    address public immutable administrator;
    uint256 public immutable deploymentBlock;
    address public override endorsedBy;
    address public arena;
    IBoardSettlement public miningPool;
    IBoardSettlement public dividendPool;
    IBoardSettlement public externalDividendPool;
    uint256 public registeredCount;
    uint256 public totalRegisteredWeight;

    mapping(uint256 => Registration) public registrations;

    error Unauthorized();
    error InvalidConfig();
    error TicketUnavailable();

    event Registered(uint256 indexed tokenId, address indexed holder, uint8 tier, uint16 scoreBps);
    event Unregistered(uint256 indexed tokenId, uint32 version);
    event MarketConfigured(uint256 indexed tokenId, bool open, uint16 feeBps);
    event RewardPoolsSet(address indexed mining, address indexed dividend, address indexed externalDividend);

    constructor(address tct1, INetlistScore score, address admin) {
        if (tct1.code.length == 0 || address(score).code.length == 0 || admin == address(0)) revert InvalidConfig();
        collection = IERC721(tct1);
        netlist = score;
        administrator = admin;
        deploymentBlock = block.number;
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == type(ITapCompanion).interfaceId || super.supportsInterface(interfaceId);
    }

    function endorse() external {
        if (msg.sender != ICollectionOwner(address(collection)).owner()) revert Unauthorized();
        if (endorsedBy == address(0)) {
            endorsedBy = msg.sender;
            emit Endorsed(msg.sender);
        }
    }

    function setArena(address nextArena) external {
        if (msg.sender != administrator || arena != address(0) || nextArena.code.length == 0) revert Unauthorized();
        arena = nextArena;
    }

    function setRewardPools(IBoardSettlement mining, IBoardSettlement dividend, IBoardSettlement externalDividend)
        external
    {
        if (
            msg.sender != administrator || address(miningPool) != address(0) || address(mining).code.length == 0
                || address(dividend).code.length == 0 || address(externalDividend).code.length == 0
                || mining == dividend || mining == externalDividend || dividend == externalDividend
        ) {
            revert Unauthorized();
        }
        miningPool = mining;
        dividendPool = dividend;
        externalDividendPool = externalDividend;
        emit RewardPoolsSet(address(mining), address(dividend), address(externalDividend));
    }

    function tierOf(uint256 tokenId) public view returns (uint8) {
        uint256 roll = uint256(keccak256(abi.encode(block.chainid, collection, tokenId))) % 100;
        if (roll < 60) return 0;
        if (roll < 85) return 1;
        if (roll < 97) return 2;
        return 3;
    }

    function softStake(uint256 tokenId) external {
        if (collection.ownerOf(tokenId) != msg.sender) revert Unauthorized();
        Registration storage row = registrations[tokenId];
        if (row.holder == msg.sender) return;
        uint16 score = netlist.scoreBps(address(collection), tokenId);
        if (score < 10_000 || score > 15_000) revert InvalidConfig();
        uint8 tier = tierOf(tokenId);
        uint256 oldWeight = row.holder == address(0) ? 0 : _weight(row.scoreBps, row.tier);
        uint32 nextVersion = row.version + 1;
        _settleBoard(tokenId, nextVersion, oldWeight);
        if (oldWeight == 0) ++registeredCount;
        totalRegisteredWeight = totalRegisteredWeight - oldWeight + _weight(score, tier);
        row.holder = msg.sender;
        row.version = nextVersion;
        row.scoreBps = score;
        row.tier = tier;
        row.marketOpen = false;
        row.feeBps = 1000;
        emit Registered(tokenId, msg.sender, row.tier, score);
    }

    function activeHolder(uint256 tokenId) public view returns (address) {
        address registered = registrations[tokenId].holder;
        if (registered == address(0)) return address(0);
        try collection.ownerOf(tokenId) returns (address holder) {
            return holder == registered ? holder : address(0);
        } catch {
            return address(0);
        }
    }

    function unregister(uint256 tokenId) external {
        Registration storage row = registrations[tokenId];
        address holder = activeHolder(tokenId);
        if (row.holder == address(0) || (holder != address(0) && holder != msg.sender)) revert Unauthorized();
        _removeBoard(tokenId, row);
    }

    /// @notice Record a transfer or burn observed via the original collection's live ownership.
    function syncBoard(uint256 tokenId) external returns (bool deactivated) {
        Registration storage row = registrations[tokenId];
        if (row.holder == address(0) || activeHolder(tokenId) != address(0)) return false;
        _removeBoard(tokenId, row);
        return true;
    }

    function _removeBoard(uint256 tokenId, Registration storage row) internal {
        uint256 oldWeight = _weight(row.scoreBps, row.tier);
        uint32 nextVersion = row.version + 1;
        _settleBoard(tokenId, nextVersion, oldWeight);
        --registeredCount;
        totalRegisteredWeight -= oldWeight;
        row.holder = address(0);
        row.marketOpen = false;
        row.version = nextVersion;
        emit Unregistered(tokenId, nextVersion);
    }

    function _settleBoard(uint256 tokenId, uint32 nextVersion, uint256 oldWeight) internal {
        if (address(miningPool) != address(0)) miningPool.onBoardChanged(tokenId, nextVersion, oldWeight);
        if (address(dividendPool) != address(0)) dividendPool.onBoardChanged(tokenId, nextVersion, oldWeight);
        if (address(externalDividendPool) != address(0)) {
            externalDividendPool.onBoardChanged(tokenId, nextVersion, oldWeight);
        }
    }

    function isKnown(uint256 tokenId) external view returns (bool) {
        return registrations[tokenId].holder != address(0);
    }

    function registrationVersion(uint256 tokenId) external view returns (uint32) {
        return registrations[tokenId].version;
    }

    /// @notice Genesis weight scaled by 10,000 to preserve fractional hashrate.
    function genesisHashrate(uint256 tokenId) public view returns (uint256) {
        if (activeHolder(tokenId) == address(0)) return 0;
        Registration storage row = registrations[tokenId];
        return _weight(row.scoreBps, row.tier);
    }

    function _weight(uint16 score, uint8 tier) internal pure returns (uint256) {
        uint256[4] memory multiplier = [uint256(10_000), 12_500, 15_000, 18_000];
        return uint256(score) * multiplier[tier] / 100;
    }

    function setMpwConfig(uint256 tokenId, bool open, uint16 feeBps) external {
        if (activeHolder(tokenId) != msg.sender) revert Unauthorized();
        if (feeBps < 1000 || feeBps > 1500) revert InvalidConfig();
        Registration storage row = registrations[tokenId];
        row.marketOpen = open;
        row.feeBps = feeBps;
        emit MarketConfigured(tokenId, open, feeBps);
    }

    function mpwInfo(uint256 tokenId)
        external
        view
        returns (address holder, uint8 slots, uint16 yieldBps, uint16 feeBps, bool open)
    {
        holder = activeHolder(tokenId);
        if (holder == address(0)) return (holder, 0, 0, 0, false);
        Registration storage row = registrations[tokenId];
        slots = row.tier == 3 ? 5 : row.tier + 1;
        yieldBps = (uint16(row.tier) + 1) * 500;
        feeBps = row.feeBps;
        open = row.marketOpen;
    }

    function consumeFreeIris(uint256 tokenId, address hunter) external {
        if (msg.sender != arena || activeHolder(tokenId) != hunter) revert Unauthorized();
        Registration storage row = registrations[tokenId];
        if (row.tier < 2 || (row.lastFreeIrisAt != 0 && block.timestamp < row.lastFreeIrisAt + 1 days)) {
            revert TicketUnavailable();
        }
        row.lastFreeIrisAt = uint64(block.timestamp);
    }
}
