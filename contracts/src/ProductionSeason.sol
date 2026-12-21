// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IGameplayModule} from "./GameplayModuleRegistry.sol";
import {LithoFabEngine} from "./LithoFabEngine.sol";

/// @notice Optional 28-day production record. No payout, operator approval or core callback.
/// @dev One independent version per contest. No submissions are accepted until the version
///      is published, and publication of a later contest cannot redirect earlier submissions.
contract ProductionSeason is IGameplayModule {
    bytes32 public constant MODULE_ID = keccak256("siliconzero.production-season");
    LithoFabEngine public immutable fab;
    uint64 public immutable version;
    uint256 public immutable opens;
    uint256 public immutable closes;

    mapping(uint256 => address) public entrant;
    mapping(address => uint256) public deliveries;
    mapping(address => uint8) public processBitmap;

    error InvalidContest();
    error OutsideSeason();
    error NotEligible();
    event DeliveryRecorded(address indexed player, uint256 indexed chipId, uint32 generation, uint8 node);

    constructor(LithoFabEngine engine, uint64 revision, uint256 start) {
        if (address(engine).code.length == 0 || revision == 0 || start <= block.timestamp) revert InvalidContest();
        fab = engine;
        version = revision;
        opens = start;
        closes = start + 28 days;
    }

    function moduleInfo() external view returns (address, bytes32, uint64) {
        return (address(fab), MODULE_ID, version);
    }

    function record(uint256 chipId) external {
        if (block.timestamp < opens || block.timestamp >= closes) revert OutsideSeason();
        if (fab.materials().modules().lookup(MODULE_ID, version) != address(this)) revert InvalidContest();
        LithoFabEngine.Chip memory chip = fab.getChip(chipId);
        if (
            fab.chipNFT().manufacturerOf(chipId) != msg.sender || chip.status != LithoFabEngine.Status.Active || chip.startedAt < opens
                || entrant[chipId] != address(0)
        ) revert NotEligible();
        (, uint32 generation,) = fab.orderTerms(chipId);
        entrant[chipId] = msg.sender;
        ++deliveries[msg.sender];
        processBitmap[msg.sender] |= uint8(1 << chip.node);
        emit DeliveryRecorded(msg.sender, chipId, generation, chip.node);
    }
}
