// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {FixtureDex, FixtureERC20, FixtureTest1, FixtureVerification} from "./ProtocolFixture.sol";
import {TCT1MotherboardRegistry, IBoardSettlement} from "../src/TCT1MotherboardRegistry.sol";
import {ActiveHashratePool, IHashrateSource} from "../src/ActiveHashratePool.sol";
import {GenesisEmissionVault} from "../src/GenesisEmissionVault.sol";
import {TCT1DividendPool} from "../src/TCT1DividendPool.sol";
import {POLBuybackVault} from "../src/POLBuybackVault.sol";
import {SILToken} from "../src/SILToken.sol";

contract RegistrationSettlementRecorder is IBoardSettlement {
    uint256 public calls;
    uint256 public oldWeight;
    uint32 public nextVersion;

    function onBoardChanged(uint256, uint32 version, uint256 weight) external {
        ++calls;
        oldWeight = weight;
        nextVersion = version;
    }
}

contract EmptyPrelaunchRigSource is IHashrateSource {
    function rigCount() external pure returns (uint256) {
        return 0;
    }

    function rigAt(uint256) external pure returns (uint256) {
        revert();
    }

    function miningTerms(uint256) external pure returns (uint256, address, uint256, uint16, address, uint64, uint64) {
        revert();
    }
}

contract TCT1RegistryPrelaunchTest is Test {
    uint256 private constant TOKEN_ID = 421;
    address private alice = makeAddr("prelaunch Alice");
    address private bob = makeAddr("prelaunch Bob");
    FixtureTest1 private nft;
    TCT1MotherboardRegistry private boards;

    function setUp() public {
        nft = new FixtureTest1();
        boards = new TCT1MotherboardRegistry(address(nft), new FixtureVerification(), address(this));
        nft.mint(alice, TOKEN_ID);
    }

    function testStandaloneRegistrationMpwAndOwnershipLifecycle() public {
        assertEq(boards.deploymentBlock(), vm.getBlockNumber());
        assertEq(address(boards.miningPool()), address(0));
        assertEq(address(boards.dividendPool()), address(0));
        assertEq(address(boards.externalDividendPool()), address(0));

        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        vm.prank(bob);
        boards.softStake(TOKEN_ID);
        _register(alice);
        _register(alice);
        assertEq(boards.registeredCount(), 1);
        assertEq(boards.registrationVersion(TOKEN_ID), 1);
        assertEq(boards.totalRegisteredWeight(), boards.genesisHashrate(TOKEN_ID));
        assertGt(boards.totalRegisteredWeight(), 0);
        assertEq(nft.ownerOf(TOKEN_ID), alice);

        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        vm.prank(bob);
        boards.setMpwConfig(TOKEN_ID, true, 1200);
        vm.expectRevert(TCT1MotherboardRegistry.InvalidConfig.selector);
        vm.prank(alice);
        boards.setMpwConfig(TOKEN_ID, true, 1501);
        vm.prank(alice);
        boards.setMpwConfig(TOKEN_ID, true, 1200);
        _assertMarket(alice, 1200, true);

        assertFalse(boards.syncBoard(TOKEN_ID));
        vm.prank(alice);
        nft.transferFrom(alice, bob, TOKEN_ID);
        assertEq(boards.activeHolder(TOKEN_ID), address(0));
        assertEq(boards.genesisHashrate(TOKEN_ID), 0);
        assertTrue(boards.syncBoard(TOKEN_ID));
        assertFalse(boards.syncBoard(TOKEN_ID));
        assertEq(boards.registrationVersion(TOKEN_ID), 2);
        assertEq(boards.registeredCount(), 0);
        assertEq(boards.totalRegisteredWeight(), 0);

        _register(bob);
        _assertMarket(bob, 1000, false);
        assertEq(boards.registrationVersion(TOKEN_ID), 3);
        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        vm.prank(alice);
        boards.unregister(TOKEN_ID);
        vm.prank(bob);
        boards.unregister(TOKEN_ID);
        assertEq(boards.registrationVersion(TOKEN_ID), 4);
        assertEq(boards.registeredCount(), 0);
        assertEq(boards.totalRegisteredWeight(), 0);
    }

    function testBindingIsAdminOnlyAndPreservesExistingRegistration() public {
        _register(alice);
        vm.prank(alice);
        boards.setMpwConfig(TOKEN_ID, true, 1300);
        uint256 weight = boards.genesisHashrate(TOKEN_ID);
        RegistrationSettlementRecorder mining = new RegistrationSettlementRecorder();
        RegistrationSettlementRecorder dividend = new RegistrationSettlementRecorder();
        RegistrationSettlementRecorder externalDividend = new RegistrationSettlementRecorder();

        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        vm.prank(alice);
        boards.setRewardPools(mining, dividend, externalDividend);
        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        boards.setRewardPools(mining, mining, externalDividend);
        boards.setRewardPools(mining, dividend, externalDividend);
        _assertMarket(alice, 1300, true);
        assertEq(boards.registrationVersion(TOKEN_ID), 1);
        assertEq(boards.totalRegisteredWeight(), weight);
        assertEq(mining.calls() + dividend.calls() + externalDividend.calls(), 0);
        vm.expectRevert(TCT1MotherboardRegistry.Unauthorized.selector);
        boards.setRewardPools(mining, dividend, externalDividend);

        vm.prank(alice);
        nft.transferFrom(alice, bob, TOKEN_ID);
        _register(bob);
        _assertMarket(bob, 1000, false);
        _assertSettlement(mining, weight);
        _assertSettlement(dividend, weight);
        _assertSettlement(externalDividend, weight);
    }

    function testPreboundBoardEarnsAcrossFourLedgersAfterBinding() public {
        _register(alice);
        GenesisEmissionVault genesis = new GenesisEmissionVault(address(this));
        SILToken sil = genesis.sil();
        FixtureERC20 bem = new FixtureERC20("Fixture BEM", "F-BEM");
        FixtureDex dex = new FixtureDex(sil);
        ActiveHashratePool mining = new ActiveHashratePool(genesis, boards, address(this));
        TCT1DividendPool dividends = new TCT1DividendPool(sil, boards);
        POLBuybackVault vault = new POLBuybackVault(sil, bem, dex, boards, address(this));
        mining.setSource(new EmptyPrelaunchRigSource());
        genesis.setPools(address(mining), address(dex));
        uint256 start = vm.getBlockTimestamp() + 1 days;
        genesis.setGenesisStartTime(start);
        vm.warp(start + genesis.EPOCH_DURATION());

        deal(address(sil), address(dividends), 8 ether);
        deal(address(sil), address(vault), 20 ether);
        deal(address(sil), address(dex), 100 ether);
        vm.deal(address(vault), 5 ether);
        bem.mint(address(vault), 15 ether);
        uint256 deadline = vm.getBlockTimestamp();
        vault.distributeExternalRevenue(address(0), 5 ether, 1 ether, 1 ether, 1 ether, deadline);
        vault.distributeExternalRevenue(address(bem), 15 ether, 1 ether, 1 ether, 1 ether, deadline);
        mining.checkpoint();
        dividends.checkpoint();
        vault.assignDividends(address(0));
        vault.assignDividends(address(bem));
        assertEq(genesis.releasedEpochs(), 0);
        assertEq(dividends.accRewardPerWeight(), 0);
        assertEq(vault.accRewardPerWeight(address(0)), 0);
        assertEq(vault.accRewardPerWeight(address(bem)), 0);
        assertEq(vault.dividendReserve(address(0)), 1 ether);
        assertEq(vault.dividendReserve(address(bem)), 3 ether);

        vm.startPrank(alice);
        assertEq(mining.claimBoard(TOKEN_ID), 0);
        assertEq(dividends.claimDividend(TOKEN_ID), 0);
        assertEq(vault.claimDividend(address(0), TOKEN_ID), 0);
        assertEq(vault.claimDividend(address(bem), TOKEN_ID), 0);
        boards.unregister(TOKEN_ID);
        boards.softStake(TOKEN_ID);
        vm.stopPrank();
        uint32 version = boards.registrationVersion(TOKEN_ID);
        assertEq(version, 3);

        boards.setRewardPools(mining, dividends, vault);
        mining.checkpoint();
        dividends.checkpoint();
        vault.assignDividends(address(0));
        vault.assignDividends(address(bem));
        assertEq(mining.boardCredits(TOKEN_ID, version - 1), 0);
        assertEq(vault.credits(address(0), TOKEN_ID, version - 1), 0);
        assertApproxEqAbs(mining.boardCredits(TOKEN_ID, version), 170 ether, 1);
        assertApproxEqAbs(dividends.pendingDividend(TOKEN_ID), 8 ether, 1);
        assertApproxEqAbs(vault.credits(address(0), TOKEN_ID, version), 1 ether, 1);
        assertApproxEqAbs(vault.credits(address(bem), TOKEN_ID, version), 3 ether, 1);

        vm.startPrank(alice);
        assertApproxEqAbs(mining.claimBoard(TOKEN_ID), 170 ether, 1);
        assertApproxEqAbs(dividends.claimDividend(TOKEN_ID), 8 ether, 1);
        assertApproxEqAbs(vault.claimDividend(address(0), TOKEN_ID), 1 ether, 1);
        assertApproxEqAbs(vault.claimDividend(address(bem), TOKEN_ID), 3 ether, 1);
        assertEq(mining.claimBoard(TOKEN_ID), 0);
        assertEq(dividends.claimDividend(TOKEN_ID), 0);
        assertEq(vault.claimDividend(address(0), TOKEN_ID), 0);
        assertEq(vault.claimDividend(address(bem), TOKEN_ID), 0);
        vm.stopPrank();
    }

    function _register(address holder) private {
        vm.prank(holder);
        boards.softStake(TOKEN_ID);
    }

    function _assertMarket(address expectedHolder, uint16 expectedFee, bool expectedOpen) private view {
        (address holder, uint8 slots,, uint16 fee, bool open) = boards.mpwInfo(TOKEN_ID);
        assertEq(holder, expectedHolder);
        assertGt(slots, 0);
        assertEq(fee, expectedFee);
        assertEq(open, expectedOpen);
    }

    function _assertSettlement(RegistrationSettlementRecorder settlement, uint256 weight) private view {
        assertEq(settlement.calls(), 1);
        assertEq(settlement.nextVersion(), 2);
        assertEq(settlement.oldWeight(), weight);
    }
}
