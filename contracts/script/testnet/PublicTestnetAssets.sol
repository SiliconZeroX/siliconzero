// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {INetlistScore} from "../../src/interfaces/IProtocolAdapters.sol";

abstract contract PublicXLayerTestnetOnly {
    error WrongChain();

    constructor() {
        if (block.chainid != 1952) revert WrongChain();
    }
}

/// @notice Uncollateralized Test1 fixtures for testing board enrollment on X Layer testnet.
contract PublicTestnetTest1 is PublicXLayerTestnetOnly, ERC721, INetlistScore {
    uint256 public constant MAX_SUPPLY = 7_000;
    uint16 public constant NEUTRAL_SCORE_BPS = 10_000;
    address public immutable owner;
    uint256 public totalSupply;
    mapping(address => uint256) public tokenIdByClaimant;

    error AlreadyClaimed();
    error FaucetExhausted();
    error UnsupportedCollection(address candidate);

    constructor() ERC721("SiliconZero Testnet Test1", "tTEST1") {
        owner = msg.sender;
    }

    function claim() external returns (uint256 tokenId) {
        if (tokenIdByClaimant[msg.sender] != 0) revert AlreadyClaimed();
        if (totalSupply == MAX_SUPPLY) revert FaucetExhausted();
        tokenId = ++totalSupply;
        tokenIdByClaimant[msg.sender] = tokenId;
        _safeMint(msg.sender, tokenId);
    }

    function scoreBps(address candidate, uint256) external view returns (uint16) {
        if (candidate != address(this)) revert UnsupportedCollection(candidate);
        return NEUTRAL_SCORE_BPS;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(
                abi.encodePacked(
                    '{"name":"SiliconZero Testnet Test1 #',
                    Strings.toString(tokenId),
                    '","description":"X Layer chain 1952 board enrollment test fixture."}'
                )
            )
        );
    }
}

/// @notice Open test BEM faucet with one claim per rolling 24 hours per address.
contract PublicTestnetBEM is PublicXLayerTestnetOnly, ERC20 {
    uint256 public constant FAUCET_AMOUNT = 1_000e8;
    mapping(address => uint256) public nextClaimAt;

    error ClaimTooEarly(uint256 nextTime);

    constructor() ERC20("SiliconZero Testnet BEM", "tBEM") {}

    function decimals() public pure override returns (uint8) {
        return 8;
    }

    function claim() external {
        uint256 nextTime = nextClaimAt[msg.sender];
        if (block.timestamp < nextTime) revert ClaimTooEarly(nextTime);
        nextClaimAt[msg.sender] = block.timestamp + 1 days;
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}

/// @notice Escrows test BEM per slot so the real TapeSwarm eligibility adapter can observe active test stakes.
/// @dev Immediate unstaking on testnet lets testers exercise both sides of eligibility.
contract PublicTestnetTapeSwarm is PublicXLayerTestnetOnly, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant SLOT_COST = 100e8;
    IERC20 public immutable bem;
    uint256 public totalSlots;
    mapping(address => uint256) public slots;

    error InvalidToken();
    error InvalidSlots();
    error InexactTransfer();

    event Staked(address indexed account, uint256 slots);
    event Unstaked(address indexed account, uint256 slots);

    constructor(IERC20 bemToken) {
        if (address(bemToken).code.length == 0 || IERC20Metadata(address(bemToken)).decimals() != 8) {
            revert InvalidToken();
        }
        bem = bemToken;
    }

    function stake(uint256 count) external nonReentrant {
        if (count == 0) revert InvalidSlots();
        uint256 amount = count * SLOT_COST;
        slots[msg.sender] += count;
        totalSlots += count;

        uint256 balanceBefore = bem.balanceOf(address(this));
        bem.safeTransferFrom(msg.sender, address(this), amount);
        if (bem.balanceOf(address(this)) != balanceBefore + amount) revert InexactTransfer();
        emit Staked(msg.sender, count);
    }

    function unstake(uint256 count) external nonReentrant {
        uint256 held = slots[msg.sender];
        if (count == 0 || count > held) revert InvalidSlots();
        uint256 amount = count * SLOT_COST;
        slots[msg.sender] = held - count;
        totalSlots -= count;

        uint256 balanceBefore = bem.balanceOf(address(this));
        uint256 recipientBefore = bem.balanceOf(msg.sender);
        bem.safeTransfer(msg.sender, amount);
        if (
            bem.balanceOf(address(this)) != balanceBefore - amount
                || bem.balanceOf(msg.sender) != recipientBefore + amount
        ) {
            revert InexactTransfer();
        }
        emit Unstaked(msg.sender, count);
    }
}

/// @notice Standard ERC20 wrapper for native test OKB, redeemable 1:1.
contract PublicTestnetWOKB is PublicXLayerTestnetOnly, ERC20, ReentrancyGuard {
    error NativeTransferFailed();

    event Deposit(address indexed account, uint256 amount);
    event Withdrawal(address indexed account, uint256 amount);

    constructor() ERC20("SiliconZero Testnet Wrapped OKB", "tWOKB") {}

    receive() external payable {
        deposit();
    }

    function deposit() public payable {
        _mint(msg.sender, msg.value);
        emit Deposit(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external nonReentrant {
        _burn(msg.sender, amount);
        (bool success,) = payable(msg.sender).call{value: amount}("");
        if (!success) revert NativeTransferFailed();
        emit Withdrawal(msg.sender, amount);
    }
}
