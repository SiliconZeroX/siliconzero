// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SILToken} from "./SILToken.sol";
import {TCT1MotherboardRegistry} from "./TCT1MotherboardRegistry.sol";
import {ActiveHashratePool} from "./ActiveHashratePool.sol";
import {LithoFabEngine, IParetoStatus} from "./LithoFabEngine.sol";
import {IParetoVerifier} from "./interfaces/IProtocolAdapters.sol";
import {ITapeSwarmAdapter} from "./interfaces/ITapeSwarmAdapter.sol";

contract PoADParetoAndIP is Ownable, ReentrancyGuard, IParetoStatus {
    using SafeERC20 for IERC20;
    bytes32 public constant PQC_TRACK = keccak256("PQC-Dilithium/NTT");
    bytes32 public constant SIGNER_TRACK = keccak256("Vitalik-Minimal-Signer");
    bytes32 public constant MUL_TRACK = keccak256("PoD-Mul4x6");
    bytes32 public constant AES_TRACK = keccak256("PoD-AES-SBox");
    bytes32 public constant GAS_TRACK = keccak256("EVM-Gas");
    uint256 public constant MAX_FRONTIER = 12;

    struct Point {
        uint32 gates;
        uint32 depth;
        uint32 area;
    }

    struct Design {
        address author;
        bytes32 track;
        Point point;
        uint256 price;
        bool listed;
    }

    SILToken public immutable sil;
    TCT1MotherboardRegistry public immutable boards;
    LithoFabEngine public immutable fab;
    ActiveHashratePool public immutable mining;
    IParetoVerifier public immutable verifier;
    ITapeSwarmAdapter public immutable tapeSwarm;

    mapping(bytes32 => Point) public referenceBox;
    mapping(bytes32 => bool) public emergency;
    mapping(bytes32 => Design) public blueprints;
    mapping(bytes32 => bool) public override superseded;
    mapping(bytes32 => mapping(address => bool)) public licensed;
    mapping(bytes32 => bytes32[]) private frontiers;

    error InvalidDesign();
    event DesignAccepted(bytes32 indexed track, bytes32 indexed fingerprint, uint256 score, uint256 reward);
    event BlueprintPurchased(bytes32 indexed fingerprint, address indexed buyer, uint256 price);
    event BlueprintPatentShare(bytes32 indexed fingerprint, uint256 amount);

    constructor(LithoFabEngine engine, IParetoVerifier validation, ITapeSwarmAdapter adapter, address admin)
        Ownable(admin)
    {
        fab = engine;
        sil = engine.sil();
        boards = engine.boards();
        mining = engine.mining();
        verifier = validation;
        tapeSwarm = adapter;
        referenceBox[PQC_TRACK] = Point(20_000, 5_000, 50_000);
        referenceBox[SIGNER_TRACK] = Point(10_000, 2_000, 30_000);
        referenceBox[MUL_TRACK] = Point(1_000, 256, 2_000);
        // Bounds are exclusive. The AES verifier allows 768 NAND gates,
        // with depth at most the gate count and area equal to four times it.
        referenceBox[AES_TRACK] = Point(769, 769, 3_073);
        referenceBox[GAS_TRACK] = Point(5_000, 1_000, 20_000);
    }

    function frontierOf(bytes32 track) external view returns (bytes32[] memory) {
        return frontiers[track];
    }

    function setEmergency(bytes32 track, bool enabled) external onlyOwner {
        if (referenceBox[track].gates == 0) revert InvalidDesign();
        emergency[track] = enabled;
    }

    function verifyAndSubmit(bytes32 track, bytes calldata netlist)
        external
        nonReentrant
        returns (bytes32 fingerprint)
    {
        (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area) = verifier.verify(track, netlist);
        if (structuralHash == bytes32(0)) revert InvalidDesign();
        fingerprint = keccak256(abi.encode(track, structuralHash));
        Point memory candidate = Point(gates, depth, area);
        Point memory ref = referenceBox[track];
        if (
            gates == 0 || depth == 0 || area == 0 || gates >= ref.gates || depth >= ref.depth || area >= ref.area
                || blueprints[fingerprint].author != address(0)
        ) revert InvalidDesign();
        bytes32[] storage previous = frontiers[track];
        Point[] memory before = new Point[](previous.length);
        bool replacesIncumbent = previous.length == 0;
        for (uint256 i; i < previous.length; ++i) {
            before[i] = blueprints[previous[i]].point;
            if (_covers(before[i], candidate)) revert InvalidDesign();
            if (_covers(candidate, before[i])) replacesIncumbent = true;
        }
        if (previous.length == MAX_FRONTIER && !replacesIncumbent) revert InvalidDesign();
        uint256 oldVolume = _volume(before, ref);
        mining.checkpoint();
        for (uint256 i = previous.length; i != 0; --i) {
            if (!_covers(candidate, blueprints[previous[i - 1]].point)) continue;
            bytes32 displaced = previous[i - 1];
            superseded[displaced] = true;
            fab.notifyBlueprintSuperseded(displaced);
            previous[i - 1] = previous[previous.length - 1];
            previous.pop();
        }
        blueprints[fingerprint] = Design(msg.sender, track, candidate, 0, false);
        previous.push(fingerprint);
        Point[] memory afterPoints = new Point[](previous.length);
        for (uint256 i; i < previous.length; ++i) {
            afterPoints[i] = blueprints[previous[i]].point;
        }
        uint256 score = _volume(afterPoints, ref) - oldVolume;
        if (score == 0) revert InvalidDesign();
        uint256 reward;
        if (replacesIncumbent && mining.genesis().isGenesisLive()) {
            uint256 cap = sil.balanceOf(address(this)) / 4;
            reward = score * (emergency[track] ? 2e12 : 1e12);
            if (reward > cap) reward = cap;
            if (reward != 0) IERC20(address(sil)).safeTransfer(msg.sender, reward);
        }
        emit DesignAccepted(track, fingerprint, score, reward);
    }

    function _covers(Point memory a, Point memory b) internal pure returns (bool) {
        return a.gates <= b.gates && a.depth <= b.depth && a.area <= b.area;
    }

    /// @dev Exact union volume of dominated boxes against the track's reference vector.
    function _volume(Point[] memory points, Point memory ref) internal pure returns (uint256 result) {
        uint256 length = points.length;
        uint32[] memory xs = new uint32[](length + 1);
        uint32[] memory ys = new uint32[](length + 1);
        xs[length] = ref.gates;
        ys[length] = ref.depth;
        for (uint256 i; i < length; ++i) {
            _insert(xs, i, points[i].gates);
            _insert(ys, i, points[i].depth);
        }
        for (uint256 x; x < length; ++x) {
            if (xs[x] == xs[x + 1]) continue;
            for (uint256 y; y < length; ++y) {
                if (ys[y] == ys[y + 1]) continue;
                uint256 minArea = ref.area;
                for (uint256 i; i < length; ++i) {
                    Point memory point = points[i];
                    if (point.gates <= xs[x] && point.depth <= ys[y] && point.area < minArea) {
                        minArea = point.area;
                    }
                }
                result += uint256(xs[x + 1] - xs[x]) * (ys[y + 1] - ys[y]) * (ref.area - minArea);
            }
        }
    }

    function _insert(uint32[] memory row, uint256 index, uint32 item) internal pure {
        while (index != 0 && row[index - 1] > item) {
            row[index] = row[index - 1];
            --index;
        }
        row[index] = item;
    }

    function listBlueprint(bytes32 fingerprint, uint256 price, bool listed) external {
        Design storage design = blueprints[fingerprint];
        if (design.author != msg.sender || (listed && (price == 0 || superseded[fingerprint]))) revert InvalidDesign();
        design.price = price;
        design.listed = listed;
    }

    function buyBlueprint(bytes32 fingerprint, uint256 maxPrice) external nonReentrant {
        Design storage design = blueprints[fingerprint];
        if (
            !design.listed || design.price > maxPrice || design.author == msg.sender
                || licensed[fingerprint][msg.sender] || superseded[fingerprint]
        ) revert InvalidDesign();
        licensed[fingerprint][msg.sender] = true;
        uint256 amount = design.price;
        IERC20(address(sil)).safeTransferFrom(msg.sender, address(this), amount);
        uint256 royalty = amount * 80 / 100;
        uint256 burned = amount * 15 / 100;
        IERC20(address(sil)).safeTransfer(design.author, royalty);
        sil.burn(burned);
        uint256 patentShare = amount - royalty - burned;
        if (patentShare != 0) {
            IERC20(address(sil)).safeTransfer(address(fab.dividends()), patentShare);
            fab.dividends().checkpoint();
            emit BlueprintPatentShare(fingerprint, patentShare);
        }
        emit BlueprintPurchased(fingerprint, msg.sender, amount);
    }

    function usableBlueprint(bytes32 fingerprint, address consumer, uint32 gates) external view returns (bool) {
        Design storage design = blueprints[fingerprint];
        return design.point.gates == gates && (design.author == consumer || licensed[fingerprint][consumer]);
    }

    function submitExternalSwarmBounty(bytes32 externalId, bytes32 track, bytes calldata proof) external onlyOwner nonReentrant {
        if (address(tapeSwarm) == address(0) || referenceBox[track].gates == 0) revert InvalidDesign();
        tapeSwarm.submitExternalSwarmBounty(externalId, track, proof);
    }

    function routeExternalBemToVault(uint256 amount) external onlyOwner nonReentrant {
        if (address(tapeSwarm) == address(0) || amount == 0) revert InvalidDesign();
        tapeSwarm.routeExternalBemToVault(amount);
    }
}
