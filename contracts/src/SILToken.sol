// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";

contract SILToken is ERC20, ERC20Burnable {
    uint256 public constant CAP = 21_000_000 ether;
    address public immutable genesis;

    error NoGenesisRecycling();

    constructor() ERC20("SiliconZero", "SIL") {
        genesis = msg.sender;
        _mint(msg.sender, CAP);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (to == genesis && from != address(0)) revert NoGenesisRecycling();
        super._update(from, to, value);
    }
}
