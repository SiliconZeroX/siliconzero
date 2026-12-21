// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @dev The collection is the authority on ownership, transfer eligibility and production quality.
interface IExchangeChip is IERC721 {
    /// Zero when not tradable. Includes transfer nonce and economic attributes pinned by a listing.
    function tradeState(uint256 tokenId) external view returns (bytes32);
    function designOf(uint256 tokenId) external view returns (bytes32);
    function orderedAt(uint256 tokenId) external view returns (uint64);
    function issuedAt(uint256 tokenId) external view returns (uint64);
    function manufacturerOf(uint256 tokenId) external view returns (address);
    function deliveryReady(uint256 tokenId) external view returns (bool);
}

interface IChipProduction {
    function nextChipId() external view returns (uint256);
    function lockedSilOf(uint256 tokenId) external view returns (uint256);
}

interface IProducedChip {
    function factory() external view returns (IChipProduction);
}

/// @notice Optional market for a fixed chip collection and exact-transfer, non-rebasing ERC20.
/// @dev No administrator, fees, arbitrary call targets or NFT custody. The collection settles
/// earned rewards to the old owner at transfer, including the interval between mint and delivery.
contract ChipExchange is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum OrderStatus {
        None,
        Funded,
        Delivered,
        Refunded
    }

    struct Listing {
        uint256 listingId;
        address seller;
        uint64 expiresAt;
        uint256 price;
        bytes32 state;
    }

    struct Order {
        address buyer;
        uint64 openedAt;
        OrderStatus status;
        address manufacturer;
        uint64 expiresAt;
        bytes32 design;
        uint256 price;
        uint256 deliveredId;
    }

    IExchangeChip public immutable chips;
    IERC20 public immutable currency;
    uint256 public nextListingId = 1;
    uint256 public nextOrderId = 1;
    uint256 public escrowed;
    mapping(uint256 tokenId => Listing) public listings;
    mapping(uint256 orderId => Order) public orders;
    mapping(uint256 orderId => uint256) public minimumLockedSil;
    mapping(uint256 orderId => uint256) public firstEligibleId;

    error InvalidTerms();
    error Unauthorized();
    error NotTradable();
    error StaleListing();
    error OrderUnavailable();
    error WrongProduct();
    error InexactTransfer();

    event Listed(
        uint256 indexed tokenId,
        uint256 indexed listingId,
        address indexed seller,
        uint256 price,
        uint64 expiresAt,
        bytes32 state
    );
    event ListingRemoved(uint256 indexed tokenId, uint256 indexed listingId);
    event Sold(
        uint256 indexed tokenId, uint256 indexed listingId, address indexed buyer, address seller, uint256 price
    );
    event OrderFunded(
        uint256 indexed orderId,
        address indexed buyer,
        address indexed manufacturer,
        bytes32 design,
        uint256 price,
        uint64 expiresAt
    );
    event Delivered(uint256 indexed orderId, uint256 indexed tokenId, address indexed manufacturer, uint256 price);
    event Refunded(uint256 indexed orderId, address indexed buyer, address indexed recipient, uint256 price);

    constructor(IERC721 collection, IERC20 paymentToken) {
        if (
            address(collection).code.length == 0 || address(paymentToken).code.length == 0
                || address(collection) == address(paymentToken)
                || !collection.supportsInterface(type(IERC721).interfaceId)
        ) revert InvalidTerms();
        chips = IExchangeChip(address(collection));
        currency = paymentToken;
    }

    /// @notice Relisting invalidates all purchase quotes against the previous listing ID.
    function list(uint256 tokenId, uint256 price, uint64 expiresAt) external nonReentrant returns (uint256 listingId) {
        if (price == 0 || expiresAt <= block.timestamp) revert InvalidTerms();
        if (chips.ownerOf(tokenId) != msg.sender) revert Unauthorized();
        bytes32 state = chips.tradeState(tokenId);
        if (state == bytes32(0)) revert NotTradable();
        _removeListing(tokenId);
        listingId = nextListingId++;
        listings[tokenId] = Listing(listingId, msg.sender, expiresAt, price, state);
        emit Listed(tokenId, listingId, msg.sender, price, expiresAt, state);
    }

    function cancelListing(uint256 tokenId, uint256 expectedListingId) external nonReentrant {
        Listing storage ask = listings[tokenId];
        if (ask.seller != msg.sender) revert Unauthorized();
        if (ask.listingId != expectedListingId) revert StaleListing();
        _removeListing(tokenId);
    }

    /// @dev A direct transfer, even away and back, must change tradeState on the collection.
    function buy(uint256 tokenId, uint256 expectedListingId, uint256 maxPrice) external nonReentrant {
        Listing memory ask = listings[tokenId];
        if (
            ask.listingId != expectedListingId || block.timestamp >= ask.expiresAt || ask.price > maxPrice
                || chips.ownerOf(tokenId) != ask.seller || chips.tradeState(tokenId) != ask.state
        ) revert StaleListing();
        if (msg.sender == ask.seller) revert Unauthorized();
        _removeListing(tokenId);
        _sendChip(tokenId, ask.seller, msg.sender);
        _pay(msg.sender, ask.seller, ask.price);
        emit Sold(tokenId, expectedListingId, msg.sender, ask.seller, ask.price);
    }

    /// @notice Firm purchase order. No unilateral buyer cancellation while a maker may be producing.
    /// Only the designated manufacturer can deliver. An unfilled order refunds the entire deposit.
    function placeOrder(address manufacturer, bytes32 design, uint256 price, uint64 expiresAt)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        return _placeOrder(manufacturer, design, price, expiresAt, 0);
    }

    /// @notice Require new production after funding, including within the same block, and a backing floor.
    function placeOrderWithFloor(
        address manufacturer, bytes32 design, uint256 price, uint64 expiresAt, uint256 minLocked
    ) external nonReentrant returns (uint256) {
        if (minLocked == 0) revert InvalidTerms();
        return _placeOrder(manufacturer, design, price, expiresAt, minLocked);
    }

    function _placeOrder(address manufacturer, bytes32 design, uint256 price, uint64 expiresAt, uint256 minLocked)
        private returns (uint256 orderId)
    {
        if (
            manufacturer == address(0) || manufacturer == msg.sender || manufacturer == address(this) || price == 0
                || design == bytes32(0) || expiresAt <= block.timestamp
        ) revert InvalidTerms();
        orderId = nextOrderId++;
        orders[orderId] =
            Order(msg.sender, uint64(block.timestamp), OrderStatus.Funded, manufacturer, expiresAt, design, price, 0);
        if (minLocked != 0) {
            minimumLockedSil[orderId] = minLocked;
            firstEligibleId[orderId] = IProducedChip(address(chips)).factory().nextChipId();
        }
        escrowed += price;
        _pay(msg.sender, address(this), price);
        emit OrderFunded(orderId, msg.sender, manufacturer, design, price, expiresAt);
    }

    /// @dev A freshly issued, unencumbered product is required, not a used chip of the same design.
    function deliver(uint256 orderId, uint256 tokenId) external nonReentrant {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.Funded || block.timestamp >= order.expiresAt) revert OrderUnavailable();
        if (msg.sender != order.manufacturer || chips.ownerOf(tokenId) != msg.sender) revert Unauthorized();
        if (
            chips.manufacturerOf(tokenId) != msg.sender || chips.orderedAt(tokenId) < order.openedAt
                || chips.issuedAt(tokenId) <= order.openedAt || chips.designOf(tokenId) != order.design
                || !chips.deliveryReady(tokenId) || chips.tradeState(tokenId) == bytes32(0)
        ) revert WrongProduct();
        uint256 floor = minimumLockedSil[orderId];
        if (floor != 0 && (tokenId < firstEligibleId[orderId]
            || IProducedChip(address(chips)).factory().lockedSilOf(tokenId) < floor)) revert WrongProduct();
        order.status = OrderStatus.Delivered;
        order.deliveredId = tokenId;
        escrowed -= order.price;
        _removeListing(tokenId);
        _sendChip(tokenId, msg.sender, order.buyer);
        _pay(address(this), msg.sender, order.price);
        emit Delivered(orderId, tokenId, msg.sender, order.price);
    }

    function refundExpired(uint256 orderId, address recipient) external nonReentrant {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.Funded || block.timestamp < order.expiresAt) revert OrderUnavailable();
        if (msg.sender != order.buyer) revert Unauthorized();
        _refund(orderId, order, recipient);
    }

    /// @notice Makers may release the deposit early, e.g. after fabrication failed. No redirection.
    function declineOrder(uint256 orderId) external nonReentrant {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.Funded || block.timestamp >= order.expiresAt) revert OrderUnavailable();
        if (msg.sender != order.manufacturer) revert Unauthorized();
        _refund(orderId, order, order.buyer);
    }

    function _refund(uint256 orderId, Order storage order, address recipient) private {
        if (recipient == address(0) || recipient == address(this)) revert InvalidTerms();
        order.status = OrderStatus.Refunded;
        escrowed -= order.price;
        _pay(address(this), recipient, order.price);
        emit Refunded(orderId, order.buyer, recipient, order.price);
    }

    function _removeListing(uint256 tokenId) private {
        uint256 oldId = listings[tokenId].listingId;
        if (oldId == 0) return;
        delete listings[tokenId];
        emit ListingRemoved(tokenId, oldId);
    }

    function _sendChip(uint256 tokenId, address from, address to) private {
        chips.safeTransferFrom(from, to, tokenId);
        if (chips.ownerOf(tokenId) != to) revert InexactTransfer();
    }

    function _pay(address from, address to, uint256 amount) private {
        uint256 beforeFrom = currency.balanceOf(from);
        uint256 beforeTo = currency.balanceOf(to);
        if (from == address(this)) currency.safeTransfer(to, amount);
        else currency.safeTransferFrom(from, to, amount);
        if (currency.balanceOf(to) != beforeTo + amount || currency.balanceOf(from) + amount != beforeFrom) {
            revert InexactTransfer();
        }
    }
}
