// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Local integration fixture. Public setup always uses Circle's Base Sepolia token.
contract TestSettlementAsset is ERC20 {
    constructor() ERC20("Local test dollar", "tUSD") { _mint(msg.sender, 1_000_000_000); }
    function decimals() public pure override returns (uint8) { return 6; }
}
