// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Single-asset proceeds vault for a collector wallet or a Safe.
/// ERC-20 transfers and bridge mints arrive directly at this address.
contract CollectorVault {
    using SafeERC20 for IERC20;

    address public immutable collector;
    IERC20 public immutable asset;
    error InvalidConfiguration();
    error OnlyCollector();
    event Withdrawn(uint256 amount);

    constructor(address owner, IERC20 settlementAsset) {
        if (owner == address(0) || address(settlementAsset).code.length == 0) revert InvalidConfiguration();
        collector = owner;
        asset = settlementAsset;
    }

    function withdraw(uint256 amount) external {
        if (msg.sender != collector) revert OnlyCollector();
        asset.safeTransfer(collector, amount);
        emit Withdrawn(amount);
    }
}
