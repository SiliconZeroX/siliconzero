// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ProtocolFixture, FixtureTest1} from "./ProtocolFixture.sol";
import {TCT1MotherboardRegistry} from "../src/TCT1MotherboardRegistry.sol";
import {XLAYER_TEST1_COLLECTION, PreLaunchNetlistScore} from "../src/PreLaunchNetlistScore.sol";
import {Test1BoardRulesV2} from "../src/Test1BoardRulesV2.sol";

abstract contract Test1V2Fixture is ProtocolFixture {
    address internal constant V2_REGISTRY = 0x21f89cF1622a10E4795D689E81109B558118c09B;
    Test1BoardRulesV2 internal rules;

    function setUp() public virtual override {
        vm.chainId(196);
        vm.etch(XLAYER_TEST1_COLLECTION, address(new FixtureTest1()).code);
        TCT1MotherboardRegistry template =
            new TCT1MotherboardRegistry(XLAYER_TEST1_COLLECTION, new PreLaunchNetlistScore(), address(this));
        vm.etch(V2_REGISTRY, address(template).code);
        _deployProtocol();
        _afterPoolBinding();
        // Unit fixtures exercise accounting independently of the 1,000-board launch ceremony.
        vm.chainId(31337);
        _startGenesisFixture();
        vm.chainId(196);
    }

    function _installBoards() internal override {
        nft = FixtureTest1(XLAYER_TEST1_COLLECTION);
        boards = TCT1MotherboardRegistry(V2_REGISTRY);
        rules = genesis.boardRules();
        _beforePoolBinding();
    }

    function _beforePoolBinding() internal virtual {}
    function _afterPoolBinding() internal virtual {}

    function _enrollV2(uint256 tokenId, address who) internal {
        _board(who, tokenId);
    }
}
