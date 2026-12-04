// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {CollectorVault, IERC20} from "./CollectorVault.sol";

contract CollectorVaultFactory {
    IERC20 public immutable asset;
    mapping(address collector => CollectorVault vault) public vaultOf;
    event VaultCreated(address indexed collector, address indexed vault);
    error InvalidAsset();

    constructor(IERC20 settlementAsset) {
        if (address(settlementAsset).code.length == 0) revert InvalidAsset();
        asset = settlementAsset;
    }

    function createVault() public returns (CollectorVault vault) {
        vault = vaultOf[msg.sender];
        if (address(vault) != address(0)) return vault;
        vault = new CollectorVault(msg.sender, asset);
        vaultOf[msg.sender] = vault;
        emit VaultCreated(msg.sender, address(vault));
    }
}
