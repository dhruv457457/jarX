// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ICircleDeliveryMessenger {
    function depositForBurnWithHook(uint256 amount, uint32 domain, bytes32 recipient, address burnToken,
        bytes32 caller, uint256 maxFee, uint32 finality, bytes calldata hook) external;
}

/// @notice A non-custodial allowance for standard Circle delivery between Base and Ethereum Sepolia.
contract TreasuryDeliveryPermission is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable asset;
    ICircleDeliveryMessenger public immutable messenger;
    address public immutable operator;
    uint32 public immutable destinationDomain;
    bytes32 private constant FORWARD_HOOK = bytes32("cctp-forward");

    struct Permission {
        address recipient;
        uint128 remaining;
        uint48 expiresAt;
        uint16 maxFeeBps;
        uint64 sequence;
    }
    mapping(address owner => Permission) public permissions;

    error InvalidPermission();
    error OnlyOperator();
    event PermissionChanged(address indexed owner, address recipient, uint128 limit, uint48 expiresAt, uint16 maxFeeBps);
    event DeliveryRequested(address indexed owner, address indexed recipient, uint256 amount, uint256 maxFee);

    constructor(IERC20 token, ICircleDeliveryMessenger circle, address executor) {
        if (address(token).code.length == 0 || address(circle).code.length == 0 || executor == address(0)) {
            revert InvalidPermission();
        }
        asset = token;
        messenger = circle;
        operator = executor;
        destinationDomain = block.chainid == 11155111 ? 6 : 0;
    }

    function authorize(address recipient, uint128 limit, uint48 expiresAt, uint16 maxFeeBps) external {
        if (recipient == address(0) || limit == 0 || expiresAt <= block.timestamp || expiresAt > block.timestamp + 7 days
            || maxFeeBps == 0 || maxFeeBps > 10_000) revert InvalidPermission();
        permissions[msg.sender] = Permission(recipient, limit, expiresAt, maxFeeBps, permissions[msg.sender].sequence + 1);
        emit PermissionChanged(msg.sender, recipient, limit, expiresAt, maxFeeBps);
    }

    function revoke() external {
        Permission storage grant = permissions[msg.sender];
        grant.sequence++;
        grant.remaining = 0;
        grant.expiresAt = 0;
        emit PermissionChanged(msg.sender, grant.recipient, 0, 0, grant.maxFeeBps);
    }

    function deliver(address owner, address recipient, uint128 amount, uint128 maxFee, uint64 sequence, uint48 deadline)
        external nonReentrant
    {
        if (msg.sender != operator) revert OnlyOperator();
        Permission storage grant = permissions[owner];
        if (grant.sequence != sequence || grant.recipient != recipient || block.timestamp >= grant.expiresAt ||
            block.timestamp >= deadline || amount == 0 || amount > grant.remaining || maxFee >= amount ||
            uint256(maxFee) * 10_000 > uint256(amount) * grant.maxFeeBps) revert InvalidPermission();
        grant.sequence++;
        grant.remaining -= amount;
        asset.safeTransferFrom(owner, address(this), amount);
        asset.forceApprove(address(messenger), amount);
        messenger.depositForBurnWithHook(amount, destinationDomain, bytes32(uint256(uint160(recipient))), address(asset), bytes32(0),
            maxFee, 2000, abi.encodePacked(FORWARD_HOOK));
        asset.forceApprove(address(messenger), 0);
        emit DeliveryRequested(owner, recipient, amount, maxFee);
    }
}
