// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ProtocolFixture} from "./ProtocolFixture.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {LithoFabEngine} from "../src/LithoFabEngine.sol";
import {SILToken} from "../src/SILToken.sol";
import {SiliconMaterials1155} from "../src/SiliconMaterials1155.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";

contract MaterialReceiverFixture is ERC1155Holder {
    SiliconMaterials1155 private immutable materials;
    SILToken private immutable sil;
    bytes4 public callbackError;
    bool private checked;

    constructor(SiliconMaterials1155 market, SILToken token) {
        materials = market;
        sil = token;
    }

    function buyOne(uint256 materialId) external {
        sil.approve(address(materials), type(uint256).max);
        materials.buy(materialId, type(uint256).max, false);
    }

    function onERC1155Received(address, address, uint256 id, uint256, bytes memory)
        public override returns (bytes4)
    {
        if (!checked) {
            checked = true;
            try materials.buy(id, type(uint256).max, false) {} catch (bytes memory revertData) {
                callbackError = bytes4(revertData);
            }
        }
        return this.onERC1155Received.selector;
    }
}

contract CorePrivilegeSafetyTest is ProtocolFixture {
    function testCashAndReforgeMaterialPaymentsBurnWithoutRecyclingOrMiningFees() public {
        uint256 id = _startJob(alice, 3, false, 0, true);
        fab.resolveFabrication(id);
        vm.prank(alice);
        fab.meltForReforge(id);
        uint256 reserve = sil.balanceOf(address(genesis));
        uint256 miningBalance = sil.balanceOf(address(mining));
        uint256 supply = sil.totalSupply();
        uint256 cells = materials.STANDARD_CELL();

        uint256 creditPrice = materials.quote(cells, alice);
        vm.prank(alice);
        materials.buy(cells, creditPrice, true);
        assertEq(sil.totalSupply(), supply - creditPrice);
        uint256 cashPrice = materials.quote(cells, alice);
        vm.prank(alice);
        materials.buy(cells, cashPrice, false);
        assertEq(sil.totalSupply(), supply - creditPrice - cashPrice);
        assertEq(sil.balanceOf(address(genesis)), reserve);
        assertEq(sil.balanceOf(address(mining)), miningBalance);

        vm.prank(alice);
        vm.expectRevert(SILToken.NoGenesisRecycling.selector);
        sil.transfer(address(genesis), 1);
    }

    function testMaterialCallbackCannotSettleASecondPurchase() public {
        MaterialReceiverFixture buyer = new MaterialReceiverFixture(materials, sil);
        uint256 cells = materials.STANDARD_CELL();
        vm.prank(alice);
        sil.transfer(address(buyer), 100 ether);
        uint256 beforeSupply = sil.totalSupply();
        uint256 price = materials.quote(cells, address(buyer));
        buyer.buyOne(cells);
        assertEq(buyer.callbackError(), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(materials.sold(cells), 1);
        assertEq(materials.balanceOf(address(buyer), cells), 1);
        assertEq(sil.totalSupply(), beforeSupply - price);
    }

    function testContractRefundsDoNotCallUntrustedReceiverAndStayWithTheirOwner() public {
        // This fixture deliberately has no ERC-1155 receiver interface.
        address contractOwner = address(pareto);
        uint256 mask = materials.PHOTO_MASK();
        vm.prank(address(fab));
        materials.restoreFailedMasks(contractOwner, 6);
        assertEq(materials.balanceOf(contractOwner, mask), 0);
        assertEq(materials.materialRefunds(contractOwner, mask), 6);

        vm.prank(bob);
        vm.expectRevert(SiliconMaterials1155.InvalidPurchase.selector);
        materials.claimMaterialRefund(mask, bob);

        vm.prank(contractOwner);
        materials.claimMaterialRefund(mask, alice);
        assertEq(materials.materialRefunds(contractOwner, mask), 0);
        assertEq(materials.balanceOf(alice, mask), 6);
    }

    function testNonPayableOwnerCanCancelBlackboxAndPullLicenseFee() public {
        address buyer = address(new MaterialReceiverFixture(materials, sil));
        vm.deal(buyer, 1 ether);
        deal(address(sil), buyer, 1_000 ether);
        vm.startPrank(buyer);
        sil.approve(address(fab), type(uint256).max);
        sil.approve(address(materials), type(uint256).max);
        vm.stopPrank();

        uint256 chipId = _startJob(buyer, 4, false, 0, false);
        vm.warp(block.timestamp + 1 days);
        vm.prank(buyer);
        fab.cancelUnfulfilled(chipId);
        assertEq(uint256(fab.getChip(chipId).status), uint256(LithoFabEngine.Status.Cancelled));
        assertEq(fab.nativeFeeRefunds(buyer), LICENSE_7NM);
        assertEq(materials.materialRefunds(buyer, materials.PHOTO_MASK()), 4);

        vm.prank(bob);
        vm.expectRevert(LithoFabEngine.InvalidFabrication.selector);
        fab.claimNativeFeeRefund(payable(bob));

        uint256 before = alice.balance;
        vm.prank(buyer);
        fab.claimNativeFeeRefund(payable(alice));
        assertEq(alice.balance - before, LICENSE_7NM);
        assertEq(fab.nativeFeeRefunds(buyer), 0);
    }

    function testAdministratorCannotMintSilOrTouchAnotherWalletsNftOrChipBacking() public {
        uint256 tokenId = 421;
        _board(alice, tokenId);
        uint256 id = _startJob(alice, 3, false, 0, true);
        fab.resolveFabrication(id);
        LithoFabEngine.Chip memory row = fab.getChip(id);
        uint256 supply = sil.totalSupply();
        (bool minted,) = address(sil).call(abi.encodeWithSignature("mint(address,uint256)", address(this), 1));
        assertFalse(minted);
        assertEq(sil.totalSupply(), supply);

        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, address(this), tokenId));
        nft.transferFrom(alice, address(this), tokenId);
        assertEq(nft.ownerOf(tokenId), alice);

        vm.expectRevert();
        fab.instantWithdrawMelt(id);
        vm.expectRevert();
        fab.meltForReforge(id);
        assertEq(fab.getChip(id).lockedSil, row.lockedSil);
        assertEq(fab.getChip(id).owner, alice);
    }

    function testStaleHolderHasNoPayableDividendAfterNftMovesToSink() public {
        uint256 id = 421;
        _board(alice, id);
        vm.prank(bob);
        sil.transfer(address(dividends), 10 ether);
        dividends.checkpoint();
        assertGt(dividends.pendingDividend(id), 0);
        vm.prank(alice);
        nft.transferFrom(alice, address(0xdead), id);
        assertEq(dividends.pendingDividend(id), 0);
        vm.prank(alice);
        vm.expectRevert(TCT1DividendPool.Unauthorized.selector);
        dividends.claimDividend(id);
    }
}
