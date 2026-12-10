// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {TrackParetoVerifier} from "./TrackParetoVerifier.sol";
import {POLBuybackVault} from "./POLBuybackVault.sol";
import {TapMul4x6Verifier} from "./TapMul4x6Verifier.sol";
import {TapAesSboxVerifier} from "./TapAesSboxVerifier.sol";

/// @notice Sponsors fund a fixed verification track in native OKB or the vault's BEM token.
contract EDABountyMarket is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant PROTOCOL_FEE_BPS = 1_500;
    uint256 public constant MAX_NETLIST_BYTES = 16 + 768 * 7;

    enum Status {
        None,
        Open,
        Solved,
        Refunded
    }

    struct Bounty {
        address sponsor;
        uint64 deadline;
        Status status;
        address asset;
        uint32 maxGates;
        uint32 maxDepth;
        uint32 maxArea;
        bytes32 track;
        uint256 amount;
        address winner;
        bytes32 netlistHash;
    }

    struct Commitment {
        bytes32 digest;
        uint256 blockNumber;
    }

    TrackParetoVerifier public immutable trackVerifier;
    POLBuybackVault public immutable polVault;
    IERC20 public immutable bem;
    bytes32 public immutable mulVerifierCodeHash;
    bytes32 public immutable aesVerifierCodeHash;
    uint256 public nextBountyId = 1;

    mapping(uint256 => Bounty) private bounties;
    mapping(uint256 => mapping(address => Commitment)) public commitments;

    error InvalidConfiguration();
    error InvalidBounty();
    error InvalidAsset();
    error InvalidTrack();
    error BountyNotOpen();
    error InvalidCommitment();
    error RevealTooEarly();
    error InvalidSolution();
    error RefundUnavailable();
    error InvalidRecipient();
    error InexactTransfer();

    event BountyCreated(
        uint256 indexed bountyId,
        address indexed sponsor,
        bytes32 indexed track,
        address asset,
        uint256 amount,
        uint32 maxGates,
        uint32 maxDepth,
        uint32 maxArea,
        uint64 deadline
    );
    event SolutionCommitted(uint256 indexed bountyId, address indexed solver, bytes32 digest);
    event BountySolved(
        uint256 indexed bountyId,
        address indexed solver,
        bytes32 indexed netlistHash,
        bytes32 structuralHash,
        uint32 gates,
        uint32 depth,
        uint32 area,
        address payoutRecipient,
        uint256 reward,
        uint256 protocolFee,
        bytes netlist
    );
    event BountyRefunded(uint256 indexed bountyId, address indexed sponsor, address indexed recipient, uint256 amount);

    constructor(TrackParetoVerifier verifierRouter, POLBuybackVault vault) {
        if (address(verifierRouter).codehash != keccak256(type(TrackParetoVerifier).runtimeCode)
            || address(vault).code.length == 0) {
            revert InvalidConfiguration();
        }
        IERC20 token = vault.bem();
        if (address(token).code.length == 0) revert InvalidConfiguration();
        trackVerifier = verifierRouter;
        polVault = vault;
        bem = token;
        // Embed the reviewed non-proxy verifier identities at construction, where their runtime
        // bytes can be hashed without adding them to the deployed market's runtime.
        mulVerifierCodeHash = keccak256(type(TapMul4x6Verifier).runtimeCode);
        aesVerifierCodeHash = keccak256(type(TapAesSboxVerifier).runtimeCode);
    }

    function getBounty(uint256 bountyId) external view returns (Bounty memory) {
        return bounties[bountyId];
    }

    function trackSupported(bytes32 track) public view returns (bool) {
        bytes32 expected;
        if (track == keccak256("PoD-Mul4x6")) expected = mulVerifierCodeHash;
        else if (track == keccak256("PoD-AES-SBox")) expected = aesVerifierCodeHash;
        else return false;
        return address(trackVerifier.verifiers(track)).codehash == expected;
    }

    function createBounty(
        bytes32 track,
        address asset,
        uint256 amount,
        uint32 maxGates,
        uint32 maxDepth,
        uint32 maxArea,
        uint64 deadline
    ) external payable nonReentrant returns (uint256 bountyId) {
        if (amount == 0 || deadline <= block.timestamp || maxGates == 0 || maxDepth == 0 || maxArea == 0) {
            revert InvalidBounty();
        }
        if (asset == address(0) ? msg.value != amount : asset != address(bem) || msg.value != 0) {
            revert InvalidAsset();
        }
        if (!trackSupported(track)) revert InvalidTrack();

        bountyId = nextBountyId++;
        bounties[bountyId] = Bounty({
            sponsor: msg.sender,
            deadline: deadline,
            status: Status.Open,
            asset: asset,
            maxGates: maxGates,
            maxDepth: maxDepth,
            maxArea: maxArea,
            track: track,
            amount: amount,
            winner: address(0),
            netlistHash: bytes32(0)
        });

        if (asset != address(0)) {
            uint256 balanceBefore = bem.balanceOf(address(this));
            bem.safeTransferFrom(msg.sender, address(this), amount);
            if (bem.balanceOf(address(this)) != balanceBefore + amount) revert InexactTransfer();
        }
        emit BountyCreated(bountyId, msg.sender, track, asset, amount, maxGates, maxDepth, maxArea, deadline);
    }

    function solutionCommitment(uint256 bountyId, address solver, bytes32 netlistHash, bytes32 salt)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), bountyId, solver, netlistHash, salt));
    }

    function commitSolution(uint256 bountyId, bytes32 digest) external nonReentrant {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open || block.timestamp >= bounty.deadline) revert BountyNotOpen();
        if (digest == bytes32(0)) revert InvalidCommitment();
        commitments[bountyId][msg.sender] = Commitment(digest, block.number);
        emit SolutionCommitted(bountyId, msg.sender, digest);
    }

    function revealSolution(uint256 bountyId, bytes calldata netlist, bytes32 salt, address payable payoutRecipient)
        external
        nonReentrant
    {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open || block.timestamp >= bounty.deadline) revert BountyNotOpen();
        _checkRecipient(payoutRecipient);
        if (netlist.length == 0 || netlist.length > MAX_NETLIST_BYTES) revert InvalidSolution();

        bytes32 netlistHash = keccak256(netlist);
        Commitment memory submitted = commitments[bountyId][msg.sender];
        if (submitted.digest != solutionCommitment(bountyId, msg.sender, netlistHash, salt)) {
            revert InvalidCommitment();
        }
        if (block.number <= submitted.blockNumber) revert RevealTooEarly();
        if (!trackSupported(bounty.track)) revert InvalidTrack();
        (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area) = trackVerifier.verify(bounty.track, netlist);
        if (structuralHash == bytes32(0) || gates == 0 || depth == 0 || area == 0
            || gates > bounty.maxGates || depth > bounty.maxDepth || area > bounty.maxArea) {
            revert InvalidSolution();
        }

        bounty.status = Status.Solved;
        bounty.winner = msg.sender;
        bounty.netlistHash = netlistHash;
        delete commitments[bountyId][msg.sender];

        uint256 fee = Math.mulDiv(bounty.amount, PROTOCOL_FEE_BPS, 10_000);
        uint256 reward = bounty.amount - fee;
        if (fee != 0) _pay(bounty.asset, payable(address(polVault)), fee);
        _pay(bounty.asset, payoutRecipient, reward);
        emit BountySolved(
            bountyId, msg.sender, netlistHash, structuralHash, gates, depth, area, payoutRecipient, reward, fee, netlist
        );
    }

    function refundBounty(uint256 bountyId, address payable recipient) external nonReentrant {
        Bounty storage bounty = bounties[bountyId];
        if (bounty.status != Status.Open || block.timestamp < bounty.deadline || msg.sender != bounty.sponsor) {
            revert RefundUnavailable();
        }
        _checkRecipient(recipient);
        bounty.status = Status.Refunded;
        _pay(bounty.asset, recipient, bounty.amount);
        emit BountyRefunded(bountyId, msg.sender, recipient, bounty.amount);
    }

    function _checkRecipient(address recipient) private view {
        if (recipient == address(0) || recipient == address(this)) revert InvalidRecipient();
    }

    function _pay(address asset, address payable recipient, uint256 amount) private {
        if (asset == address(0)) {
            (bool ok,) = recipient.call{value: amount}("");
            if (!ok) revert InexactTransfer();
        } else {
            uint256 contractBalanceBefore = bem.balanceOf(address(this));
            uint256 recipientBalanceBefore = bem.balanceOf(recipient);
            bem.safeTransfer(recipient, amount);
            if (bem.balanceOf(address(this)) != contractBalanceBefore - amount
                || bem.balanceOf(recipient) != recipientBalanceBefore + amount) revert InexactTransfer();
        }
    }
}
