// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ChipExchange} from "../src/ChipExchange.sol";

contract ExchangeTestCurrency is ERC20 {
    bool public fee;
    constructor() ERC20("Test credit", "TEST") {}

    function mint(address who, uint256 amount) external {
        _mint(who, amount);
    }

    function chargeFee(bool enabled) external {
        fee = enabled;
    }

    function _update(address from, address to, uint256 amount) internal override {
        if (fee && amount != 0 && from != address(0) && to != address(0)) {
            super._update(from, address(0), 1);
            --amount;
        }
        super._update(from, to, amount);
    }
}

contract ExchangeTestChip is ERC721 {
    mapping(uint256 => bytes32) public designOf;
    mapping(uint256 => uint64) public orderedAt;
    mapping(uint256 => uint64) public issuedAt;
    mapping(uint256 => address) public manufacturerOf;
    mapping(uint256 => uint256) public revision;
    mapping(uint256 => bool) public frozen;

    constructor() ERC721("Chip fixture", "Fixture") {}

    function begin(uint256 id) external {
        orderedAt[id] = uint64(block.timestamp);
    }

    function mint(uint256 id, address maker, bytes32 design) external {
        if (orderedAt[id] == 0) orderedAt[id] = uint64(block.timestamp);
        issuedAt[id] = uint64(block.timestamp);
        manufacturerOf[id] = maker;
        designOf[id] = design;
        _mint(maker, id);
    }

    function useChip(uint256 id) external {
        ++revision[id];
    }

    function lock(uint256 id) external {
        frozen[id] = true;
    }

    function deliveryReady(uint256 id) external view returns (bool) {
        return revision[id] == 1;
    }

    function tradeState(uint256 id) external view returns (bytes32) {
        return frozen[id] ? bytes32(0) : keccak256(abi.encode(ownerOf(id), revision[id]));
    }

    function _update(address to, uint256 id, address auth) internal override returns (address previous) {
        previous = super._update(to, id, auth);
        ++revision[id];
    }
}

contract ExchangeTestReceiver is IERC721Receiver {
    ChipExchange private immutable exchange;
    bytes4 public errorCode;
    bool public decline;
    error Rejected();

    constructor(ChipExchange market) {
        exchange = market;
    }

    function rejectChip() external {
        decline = true;
    }

    function onERC721Received(address, address, uint256 id, bytes calldata) external returns (bytes4) {
        if (decline) revert Rejected();
        try exchange.buy(id, 1, type(uint256).max) {
            revert();
        } catch (bytes memory why) {
            errorCode = bytes4(why);
        }
        return IERC721Receiver.onERC721Received.selector;
    }
}

contract ChipExchangeTest is Test {
    ChipExchange private market;
    ExchangeTestChip private chips;
    ExchangeTestCurrency private token;
    address private maker = makeAddr("manufacturer");
    address private buyer = makeAddr("customer");
    address private outsider = makeAddr("third party");
    bytes32 private constant DESIGN = keccak256("gen1-25nm-M");
    uint256 private constant PRICE = 600 ether;
    uint64 private end;

    function setUp() public {
        chips = new ExchangeTestChip();
        token = new ExchangeTestCurrency();
        market = new ChipExchange(chips, token);
        end = uint64(vm.getBlockTimestamp() + 4 days);
        chips.mint(1, maker, DESIGN);
        vm.prank(maker);
        chips.setApprovalForAll(address(market), true);
        _fund(buyer);
    }

    function _fund(address who) private {
        token.mint(who, PRICE * 2);
        vm.prank(who);
        token.approve(address(market), type(uint256).max);
    }

    function _list() private returns (uint256) {
        vm.prank(maker);
        return market.list(1, PRICE, end);
    }

    function _order() private returns (uint256) {
        vm.prank(buyer);
        return market.placeOrder(maker, DESIGN, PRICE, end);
    }

    function testSecondarySaleWorksWithoutBoardAndCannotReplay() public {
        uint256 ask = _list();
        assertEq(chips.ownerOf(1), maker);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        assertEq(chips.ownerOf(1), buyer);
        assertEq(token.balanceOf(maker), PRICE);
        assertEq(token.balanceOf(buyer), PRICE);
        assertEq(token.balanceOf(address(market)), 0);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
    }

    function testPriceProtectionCancelRelistAndExpiry() public {
        uint256 ask = _list();
        vm.startPrank(buyer);
        vm.expectRevert(ChipExchange.Unauthorized.selector);
        market.cancelListing(1, ask);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        market.buy(1, ask, PRICE - 1);
        vm.stopPrank();
        uint256 replacement = _list();
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        vm.prank(maker);
        market.cancelListing(1, replacement);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, replacement, PRICE);
        ask = _list();
        vm.warp(end);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
    }

    function testRoundTripTransferOrWearInvalidatesOldListing() public {
        uint256 ask = _list();
        vm.prank(maker);
        chips.transferFrom(maker, outsider, 1);
        vm.prank(outsider);
        chips.transferFrom(outsider, maker, 1);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        ask = _list();
        chips.useChip(1);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        ask = _list();
        chips.lock(1);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        vm.expectRevert(ChipExchange.NotTradable.selector);
        vm.prank(maker);
        market.list(1, PRICE, end);
        assertEq(token.balanceOf(buyer), PRICE * 2);
    }

    function testMadeToOrderDeliveryClearsListingAndIsSingleUse() public {
        uint256 order = _order();
        uint256 second = _order();
        assertEq(market.escrowed(), PRICE * 2);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        chips.mint(2, maker, DESIGN);
        vm.startPrank(maker);
        market.list(2, PRICE, end);
        market.deliver(order, 2);
        vm.expectRevert(ChipExchange.OrderUnavailable.selector);
        market.deliver(order, 2);
        vm.stopPrank();
        (uint256 listingId,,,,) = market.listings(2);
        assertEq(listingId, 0);
        assertEq(market.escrowed(), PRICE);
        assertEq(chips.ownerOf(2), buyer);
        assertEq(token.balanceOf(maker), PRICE);
        vm.prank(buyer);
        chips.transferFrom(buyer, maker, 2);
        vm.expectRevert(ChipExchange.WrongProduct.selector);
        vm.prank(maker);
        market.deliver(second, 2);
        vm.prank(maker);
        market.declineOrder(second);
        assertEq(token.balanceOf(buyer), PRICE);
        assertEq(market.escrowed(), 0);
    }

    function testNoOldIncorrectUsedOrFrozenDeliveries() public {
        chips.begin(6);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        uint256 order = _order();
        vm.warp(vm.getBlockTimestamp() + 1 days);
        chips.mint(2, maker, keccak256("cheaper"));
        chips.mint(3, maker, DESIGN);
        chips.useChip(3);
        chips.mint(4, maker, DESIGN);
        chips.lock(4);
        chips.mint(5, outsider, DESIGN);
        vm.prank(outsider);
        chips.transferFrom(outsider, maker, 5);
        chips.mint(6, maker, DESIGN);
        for (uint256 i = 1; i <= 6; ++i) {
            vm.expectRevert(ChipExchange.WrongProduct.selector);
            vm.prank(maker);
            market.deliver(order, i);
        }
        vm.expectRevert(ChipExchange.Unauthorized.selector);
        vm.prank(outsider);
        market.deliver(order, 3);
        assertEq(market.escrowed(), PRICE);
    }

    function testRefundAtExpiryOnlyByBuyerOnceAndToSelectedAccount() public {
        uint256 order = _order();
        vm.expectRevert(ChipExchange.OrderUnavailable.selector);
        vm.prank(buyer);
        market.refundExpired(order, buyer);
        vm.warp(end);
        vm.expectRevert(ChipExchange.OrderUnavailable.selector);
        vm.prank(maker);
        market.deliver(order, 1);
        vm.expectRevert(ChipExchange.Unauthorized.selector);
        vm.prank(outsider);
        market.refundExpired(order, outsider);
        vm.expectRevert(ChipExchange.InvalidTerms.selector);
        vm.prank(buyer);
        market.refundExpired(order, address(0));
        vm.prank(buyer);
        market.refundExpired(order, outsider);
        vm.expectRevert(ChipExchange.OrderUnavailable.selector);
        vm.prank(buyer);
        market.refundExpired(order, buyer);
        assertEq(market.escrowed(), 0);
        assertEq(token.balanceOf(outsider), PRICE);
    }

    function testInexactPaymentRollsBackTransferAndPreservesEscrow() public {
        uint256 order = _order();
        uint256 ask = _list();
        token.chargeFee(true);
        vm.expectRevert(ChipExchange.InexactTransfer.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        assertEq(chips.ownerOf(1), maker);
        vm.expectRevert(ChipExchange.InexactTransfer.selector);
        vm.prank(buyer);
        market.placeOrder(maker, DESIGN, PRICE, end);
        assertEq(token.balanceOf(address(market)), PRICE);
        vm.expectRevert(ChipExchange.InexactTransfer.selector);
        vm.prank(maker);
        market.declineOrder(order);
        assertEq(market.escrowed(), PRICE);
        token.chargeFee(false);
        vm.prank(maker);
        market.declineOrder(order);
        assertEq(market.escrowed(), 0);
    }

    function testNoUnauthorizedListingOrZeroCostOrder() public {
        vm.startPrank(outsider);
        vm.expectRevert(ChipExchange.Unauthorized.selector);
        market.list(1, PRICE, end);
        vm.expectRevert(ChipExchange.InvalidTerms.selector);
        market.placeOrder(maker, DESIGN, 0, end);
        vm.expectRevert(ChipExchange.InvalidTerms.selector);
        market.placeOrder(outsider, DESIGN, PRICE, end);
        vm.expectRevert(ChipExchange.InvalidTerms.selector);
        market.placeOrder(maker, bytes32(0), PRICE, end);
        vm.stopPrank();
        assertEq(market.escrowed(), 0);
    }

    function testRevokedApprovalBlocksPurchaseAndReapprovalCannotResurrectSoldListing() public {
        uint256 ask = _list();
        vm.prank(maker);
        chips.setApprovalForAll(address(market), false);
        vm.expectRevert();
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
        assertEq(token.balanceOf(buyer), PRICE * 2);
        vm.startPrank(maker);
        chips.transferFrom(maker, outsider, 1);
        chips.setApprovalForAll(address(market), true);
        vm.stopPrank();
        vm.prank(outsider);
        chips.transferFrom(outsider, maker, 1);
        vm.expectRevert(ChipExchange.StaleListing.selector);
        vm.prank(buyer);
        market.buy(1, ask, PRICE);
    }

    function testSafeTransferReceiverCannotReenterAndCanReject() public {
        ExchangeTestReceiver wallet = new ExchangeTestReceiver(market);
        _fund(address(wallet));
        uint256 ask = _list();
        vm.prank(address(wallet));
        market.buy(1, ask, PRICE);
        assertEq(wallet.errorCode(), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        wallet.rejectChip();
        vm.prank(address(wallet));
        uint256 order = market.placeOrder(maker, DESIGN, PRICE, end);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        chips.mint(2, maker, DESIGN);
        vm.expectRevert(ExchangeTestReceiver.Rejected.selector);
        vm.prank(maker);
        market.deliver(order, 2);
        assertEq(chips.ownerOf(2), maker);
        assertEq(market.escrowed(), PRICE);
        vm.warp(end);
        vm.prank(address(wallet));
        market.refundExpired(order, address(wallet));
        assertEq(market.escrowed(), 0);
    }

    function testFuzzPrepaidOrderNeverLocksExcess(uint128 amount, bool deliver) public {
        uint256 payment = bound(amount, 1, PRICE * 2);
        vm.prank(buyer);
        uint256 order = market.placeOrder(maker, DESIGN, payment, end);
        assertEq(market.escrowed(), payment);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        if (deliver) {
            chips.mint(2, maker, DESIGN);
            vm.prank(maker);
            market.deliver(order, 2);
            assertEq(chips.ownerOf(2), buyer);
        } else {
            vm.warp(end);
            vm.prank(buyer);
            market.refundExpired(order, buyer);
        }
        assertEq(token.balanceOf(buyer) + token.balanceOf(maker), PRICE * 2);
        assertEq(token.balanceOf(maker), deliver ? payment : 0);
        assertEq(token.balanceOf(address(market)), 0);
        assertEq(market.escrowed(), 0);
    }
}
