// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CollectorTreasuryFactory} from "../src/CollectorTreasuryFactory.sol";
import {CollectorVault} from "../src/CollectorVault.sol";

/// @dev Emulates a one-transaction relayed creation in the browser test.
contract TestSponsoredSetup {
    address private immutable sponsor;
    IERC20 private immutable feeToken;
    CollectorTreasuryFactory private immutable factory;

    constructor(IERC20 token, CollectorTreasuryFactory target) {
        sponsor = msg.sender;
        feeToken = token;
        factory = target;
    }

    function createWithFee() external {
        require(msg.sender == sponsor, "Wrong sponsor");
        require(feeToken.transfer(sponsor, 1_000_000), "Fee transfer failed");
        factory.createTreasury();
    }

    function claimVault(CollectorVault vault, uint256 amount) external {
        require(msg.sender == sponsor, "Wrong sponsor");
        vault.withdraw(amount);
    }
}
