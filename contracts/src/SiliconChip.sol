// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ChipArtwork} from "./ChipArtwork.sol";

interface IChipIssuer {
    function moveChip(uint256 id, address previous, address next) external;
    function chipAvailable(uint256 id) external view returns (bool);
}

/// @notice Finished devices only. No admin, independent mint or holder-side burn.
contract SiliconChip is ERC721 {
    struct Recipe {
        address manufacturer;
        uint64 orderedAt;
        uint8 node;
        uint8 lanes;
        bool encumbered;
        uint32 generation;
        uint64 issuedAt;
        uint256 board;
        uint256 baseHashMilli;
    }

    address public immutable factory;
    ChipArtwork public immutable artwork;
    mapping(uint256 => Recipe) public recipes;
    mapping(uint256 => uint256) public transferNonce;
    error OnlyFactory();
    error InvalidChip();

    constructor() ERC721("SiliconZero Chip", "SIL-CHIP") {
        factory = msg.sender;
        artwork = new ChipArtwork();
    }

    function issue(uint256 id, Recipe calldata recipe) external {
        if (msg.sender != factory) revert OnlyFactory();
        if (recipes[id].manufacturer != address(0)) revert InvalidChip();
        recipes[id] = recipe;
        // A permissionless finalizer must not be blocked by a hostile renter's callback.
        _mint(recipe.manufacturer, id);
    }

    function retire(uint256 id) external {
        if (msg.sender != factory) revert OnlyFactory();
        _burn(id);
    }

    function _update(address to, uint256 id, address auth) internal override returns (address previous) {
        previous = _ownerOf(id);
        if (previous != address(0) && to != address(0)) {
            if (auth != address(0)) _checkAuthorized(previous, auth, id);
            if (to == factory || to == address(this)) revert InvalidChip();
            IChipIssuer(factory).moveChip(id, previous, to);
            ++transferNonce[id];
        }
        super._update(to, id, auth);
    }

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        Recipe storage r = recipes[id];
        return artwork.uri(id, r.node, r.lanes, r.generation, r.board, r.baseHashMilli);
    }

    function orderedAt(uint256 id) external view returns (uint64) { return recipes[id].orderedAt; }
    function issuedAt(uint256 id) external view returns (uint64) { return recipes[id].issuedAt; }
    function manufacturerOf(uint256 id) external view returns (address) { return recipes[id].manufacturer; }

    function design(uint8 node, uint8 lanes, uint32 generation) public pure returns (bytes32) {
        if (node > 5 || lanes > 2 || generation == 0) revert InvalidChip();
        return keccak256(abi.encode("SiliconZero.Chip.v1", node, lanes, generation));
    }

    function designOf(uint256 id) public view returns (bytes32) {
        Recipe storage r = recipes[id];
        return design(r.node, r.lanes, r.generation);
    }

    function tradeState(uint256 id) external view returns (bytes32) {
        address owner = _ownerOf(id);
        if (owner == address(0) || !IChipIssuer(factory).chipAvailable(id)) return bytes32(0);
        Recipe storage r = recipes[id];
        if (block.timestamp / 1 days >= r.issuedAt / 1 days + 540) return bytes32(0);
        return keccak256(abi.encode(address(this), id, owner, transferNonce[id], r));
    }

    function deliveryReady(uint256 id) external view returns (bool) {
        Recipe storage r = recipes[id];
        return _ownerOf(id) != address(0) && r.lanes != 0 && !r.encumbered && transferNonce[id] == 0
            && block.timestamp / 1 days == r.issuedAt / 1 days && IChipIssuer(factory).chipAvailable(id);
    }
}
