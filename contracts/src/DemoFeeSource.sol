// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Test fee sender. Each caller pays its own test assets directly into the configured jar.
contract DemoFeeSource {
    using SafeERC20 for IERC20;

    address public immutable jar;
    IERC20 public immutable tokenA;
    IERC20 public immutable tokenB;
    error InvalidConfiguration();
    error InvalidDeposit();
    event FeeDeposited(address indexed payer, address indexed jar, IERC20 indexed token, uint256 amount);

    constructor(address targetJar, IERC20 firstAsset, IERC20 secondAsset) {
        if (targetJar.code.length == 0 || address(firstAsset).code.length == 0 ||
            address(secondAsset).code.length == 0 || firstAsset == secondAsset) revert InvalidConfiguration();
        jar = targetJar;
        tokenA = firstAsset;
        tokenB = secondAsset;
    }

    function payFee(IERC20 token, uint256 amount) external {
        if ((token != tokenA && token != tokenB) || amount == 0) revert InvalidDeposit();
        token.safeTransferFrom(msg.sender, jar, amount);
        emit FeeDeposited(msg.sender, jar, token, amount);
    }
}
