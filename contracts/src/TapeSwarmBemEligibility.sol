// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IBemStaking} from "./interfaces/IProtocolAdapters.sol";

interface ITapeSwarmBemCustody {
    function bem() external view returns (address);
    function slots(address account) external view returns (uint256);
    function totalSlots() external view returns (uint256);
}

/// @notice Reads active TapeSwarm BEM slots for the SiliconZero materials discount.
/// @dev The upstream contract can change implementation. A failed or inconsistent read returns false.
contract TapeSwarmBemEligibility is IBemStaking {
    address public constant XLAYER_CUSTODY = 0x255d987a9FDE29dE6Cd8517ea5877AB0Eb253776;
    address public constant XLAYER_BEM = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    uint256 private constant GETTER_GAS = 35_000;

    address public immutable custody;
    IERC20 public immutable bem;
    bytes32 public immutable custodyCodeHash;

    error InvalidConfiguration();

    constructor(address tapeSwarmCustody, IERC20 bemToken) {
        address token = address(bemToken);
        if (
            tapeSwarmCustody.code.length == 0 || token.code.length == 0
                || (block.chainid == 196 && (tapeSwarmCustody != XLAYER_CUSTODY || token != XLAYER_BEM))
                || IERC20Metadata(token).decimals() != 8
        ) revert InvalidConfiguration();

        (bool validBem, uint256 upstreamBem) = _readWord(tapeSwarmCustody, abi.encodeCall(ITapeSwarmBemCustody.bem, ()));
        (bool validSlots, uint256 activeSlots) =
            _readWord(tapeSwarmCustody, abi.encodeCall(ITapeSwarmBemCustody.slots, (address(this))));
        (bool validTotal, uint256 totalActive) =
            _readWord(tapeSwarmCustody, abi.encodeCall(ITapeSwarmBemCustody.totalSlots, ()));
        if (
            !validBem || upstreamBem != uint256(uint160(token)) || !validSlots || !validTotal
                || activeSlots > totalActive
        ) {
            revert InvalidConfiguration();
        }

        custody = tapeSwarmCustody;
        bem = bemToken;
        custodyCodeHash = tapeSwarmCustody.codehash;
    }

    function isStaking(address account) external view override returns (bool) {
        address source = custody;
        if (account == address(0) || source.codehash != custodyCodeHash) return false;
        (bool validSlots, uint256 activeSlots) =
            _readWord(source, abi.encodeCall(ITapeSwarmBemCustody.slots, (account)));
        if (!validSlots || activeSlots == 0) return false;
        (bool validBem, uint256 upstreamBem) = _readWord(source, abi.encodeCall(ITapeSwarmBemCustody.bem, ()));
        if (!validBem || upstreamBem != uint256(uint160(address(bem)))) return false;
        (bool validTotal, uint256 totalActive) = _readWord(source, abi.encodeCall(ITapeSwarmBemCustody.totalSlots, ()));
        return validTotal && activeSlots <= totalActive;
    }

    function _readWord(address source, bytes memory data) private view returns (bool success, uint256 value) {
        // Copy only one ABI word and bound gas so a failing upstream read retains the ordinary price path.
        assembly ("memory-safe") {
            let output := mload(0x40)
            success := staticcall(GETTER_GAS, source, add(data, 0x20), mload(data), output, 0x20)
            success := and(success, eq(returndatasize(), 0x20))
            value := mload(output)
        }
    }
}
