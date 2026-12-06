// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IManagedJarVaultRegistry {
    function asset() external view returns (IERC20);
    function vaultOf(address owner) external view returns (address);
}

contract ManagedFeeJar {
    using SafeERC20 for IERC20;

    address public immutable owner;
    address public immutable vault;
    address private immutable factory;
    IERC20 private immutable asset;
    bool private immutable canSettle;

    error Unauthorized();

    constructor(address collector, address payoutVault, IERC20 settlementAsset, bool autoSettle) {
        owner = collector;
        vault = payoutVault;
        asset = settlementAsset;
        canSettle = autoSettle;
        factory = msg.sender;
    }

    function settle(uint256 amount) external {
        if (msg.sender != factory || !canSettle) revert Unauthorized();
        asset.safeTransfer(vault, amount);
    }

    function recover(IERC20 token, uint256 amount) external {
        if (msg.sender != owner) revert Unauthorized();
        token.safeTransfer(owner, amount);
    }
}

contract ManagedFeeJarFactory {
    struct Portfolio {
        address settleJar;
        address holdJar;
        address vault;
        uint64 createdBlock;
    }

    struct Rule {
        uint128 remaining;
        uint128 minimum;
        uint48 expiresAt;
        uint64 revision;
        uint64 sequence;
    }

    IManagedJarVaultRegistry public immutable registry;
    IERC20 public immutable asset;
    address public immutable operator;
    mapping(address => Portfolio) public portfolios;
    mapping(address => Rule) public rules;

    error InvalidConfiguration();
    error InvalidRule();
    error InvalidSettlement();

    event JarsCreated(address indexed owner, address indexed settleJar, address indexed holdJar, address vault);
    event RuleChanged(address indexed owner, uint64 revision, uint128 budget, uint128 minimum, uint48 expiresAt);
    event Settled(address indexed owner, address indexed jar, address indexed vault, uint256 amount, uint64 revision, uint64 sequence);

    constructor(IManagedJarVaultRegistry vaultRegistry, address executor) {
        if (block.chainid != 84532 || address(vaultRegistry).code.length == 0 || executor == address(0)) {
            revert InvalidConfiguration();
        }
        registry = vaultRegistry;
        asset = vaultRegistry.asset();
        if (address(asset).code.length == 0) revert InvalidConfiguration();
        operator = executor;
    }

    function createJars() external {
        if (portfolios[msg.sender].settleJar != address(0)) revert InvalidConfiguration();
        address vault = registry.vaultOf(msg.sender);
        if (vault == address(0)) revert InvalidConfiguration();
        address settleJar = address(new ManagedFeeJar(msg.sender, vault, asset, true));
        address holdJar = address(new ManagedFeeJar(msg.sender, vault, asset, false));
        portfolios[msg.sender] = Portfolio(settleJar, holdJar, vault, uint64(block.number));
        emit JarsCreated(msg.sender, settleJar, holdJar, vault);
    }

    function authorize(uint128 budget, uint128 minimum, uint48 expiresAt, uint64 expectedRevision) external {
        Rule storage rule = rules[msg.sender];
        if (portfolios[msg.sender].settleJar == address(0) || rule.revision != expectedRevision ||
            minimum == 0 || budget < minimum || expiresAt <= block.timestamp || expiresAt > block.timestamp + 7 days) {
            revert InvalidRule();
        }
        rules[msg.sender] = Rule(budget, minimum, expiresAt, rule.revision + 1, rule.sequence);
        emit RuleChanged(msg.sender, rule.revision, budget, minimum, expiresAt);
    }

    function revoke() external {
        Rule storage rule = rules[msg.sender];
        rules[msg.sender] = Rule(0, 0, 0, rule.revision + 1, rule.sequence);
        emit RuleChanged(msg.sender, rule.revision, 0, 0, 0);
    }

    function settle(address owner, uint128 amount, uint64 revision, uint64 sequence, uint48 deadline) external {
        Rule storage rule = rules[owner];
        Portfolio memory portfolio = portfolios[owner];
        if (msg.sender != operator || portfolio.settleJar == address(0) || block.timestamp >= deadline ||
            block.timestamp >= rule.expiresAt || revision != rule.revision || sequence != rule.sequence ||
            amount == 0 || amount < rule.minimum || amount > rule.remaining) revert InvalidSettlement();
        rule.remaining -= amount;
        ++rule.sequence;
        ManagedFeeJar(portfolio.settleJar).settle(amount);
        emit Settled(owner, portfolio.settleJar, portfolio.vault, amount, revision, sequence);
    }
}
