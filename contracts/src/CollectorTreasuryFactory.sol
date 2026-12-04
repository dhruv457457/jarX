// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {CollectorVaultFactory} from "./CollectorVaultFactory.sol";
import {IERC20} from "./CollectorVault.sol";

interface ITokenJarFactory {
    function deploy(address resource, address recipient, uint256 threshold, address owner,
        address configSetter, bytes32 salt) external returns (address jar, address releaser);
}

/// @notice One collector transaction creates the vault and its upstream TJAR pair.
contract CollectorTreasuryFactory is CollectorVaultFactory {
    struct Treasury { address jar; address releaser; uint256 createdBlock; }
    mapping(address collector => Treasury treasury) public treasuries;
    ITokenJarFactory public immutable jarFactory;
    uint256 public immutable releasePrice;
    event TreasuryCreated(address indexed collector, address vault, address jar, address releaser);
    error InvalidSetup();

    constructor(IERC20 token, ITokenJarFactory factory, uint256 price) CollectorVaultFactory(token) {
        if (address(factory).code.length == 0 || price == 0) revert InvalidSetup();
        jarFactory = factory;
        releasePrice = price;
    }

    function createTreasury() external returns (Treasury memory treasury) {
        treasury = treasuries[msg.sender];
        if (treasury.jar != address(0)) return treasury;
        address vault = address(createVault());
        // The upstream factory scopes salts to this factory, so include the collector.
        (address jar, address releaser) = jarFactory.deploy(
            address(asset), vault, releasePrice, msg.sender, msg.sender, bytes32(uint256(uint160(msg.sender)))
        );
        treasury = Treasury(jar, releaser, block.number);
        treasuries[msg.sender] = treasury;
        emit TreasuryCreated(msg.sender, vault, jar, releaser);
    }
}
