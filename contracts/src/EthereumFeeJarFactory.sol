// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ICircleDeliveryMessenger} from "./TreasuryDeliveryPermission.sol";

contract EthereumFeeJar is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public constant usdc = IERC20(0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238);
    ICircleDeliveryMessenger public constant messenger =
        ICircleDeliveryMessenger(0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA);
    address public immutable owner;
    address public immutable vault;

    error InvalidDelivery();
    event JarDelivery(address indexed owner, address indexed vault, uint256 amount, uint256 maxFee);

    constructor(address collector, address destination) {
        owner = collector;
        vault = destination;
    }

    function deliver(uint256 amount, uint256 maxFee, uint48 deadline) external nonReentrant {
        if (msg.sender != owner || block.timestamp >= deadline || amount == 0 || maxFee >= amount) {
            revert InvalidDelivery();
        }
        usdc.forceApprove(address(messenger), amount);
        messenger.depositForBurnWithHook(
            amount, 6, bytes32(uint256(uint160(vault))), address(usdc), bytes32(0),
            maxFee, 2000, abi.encodePacked(bytes32("cctp-forward"))
        );
        usdc.forceApprove(address(messenger), 0);
        emit JarDelivery(owner, vault, amount, maxFee);
    }
}

contract EthereumFeeJarFactory {
    mapping(address collector => address[]) private jars;
    mapping(address jar => address) public collectorOf;

    error InvalidJar();
    event JarCreated(address indexed owner, address indexed jar, address indexed vault);

    function createJar(address vault) external returns (address jar) {
        if (block.chainid != 11155111 || vault == address(0) || jars[msg.sender].length >= 16) revert InvalidJar();
        jar = address(new EthereumFeeJar(msg.sender, vault));
        jars[msg.sender].push(jar);
        collectorOf[jar] = msg.sender;
        emit JarCreated(msg.sender, jar, vault);
    }

    function jarsOf(address collector) external view returns (address[] memory) {
        return jars[collector];
    }
}
