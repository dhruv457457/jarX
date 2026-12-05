// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TreasuryDeliveryPermission, ICircleDeliveryMessenger} from "../src/TreasuryDeliveryPermission.sol";

interface VmTime {
    function warp(uint256) external;
    function chainId(uint256) external;
}

contract DeliveryAsset is ERC20 {
    constructor() ERC20("Test USDC", "USDC") { _mint(msg.sender, 100_000_000); }
}

contract MessengerFixture is ICircleDeliveryMessenger {
    uint32 immutable expectedDomain;
    constructor(uint32 domain) { expectedDomain = domain; }
    function depositForBurnWithHook(uint256 amount, uint32 domain, bytes32 recipient, address token, bytes32 caller,
        uint256 maxFee, uint32 finality, bytes calldata hook) external
    {
        require(domain == expectedDomain && finality == 2000 && caller == bytes32(0) && recipient != bytes32(0) && maxFee < amount);
        require(keccak256(hook) == keccak256(abi.encodePacked(bytes32("cctp-forward"))));
        require(IERC20(token).transferFrom(msg.sender, address(this), amount));
    }
}

contract PermissionOperator {
    function perform(TreasuryDeliveryPermission permission, address owner, address recipient, uint128 amount, uint128 fee,
        uint64 sequence, uint48 deadline) external
    { permission.deliver(owner, recipient, amount, fee, sequence, deadline); }
}

contract TreasuryDeliveryPermissionTest {
    VmTime constant vm = VmTime(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant recipient = address(0x1234);
    DeliveryAsset token = new DeliveryAsset();
    MessengerFixture messenger = new MessengerFixture(0);
    PermissionOperator operator = new PermissionOperator();
    TreasuryDeliveryPermission permission = new TreasuryDeliveryPermission(token, messenger, address(operator));

    function setUp() public {
        permission.authorize(recipient, 10_000_000, uint48(block.timestamp + 100), 200);
        require(token.approve(address(permission), 10_000_000));
    }

    function reject(address target, uint128 amount, uint128 fee, uint64 sequence, uint48 deadline) private {
        (bool ok,) = address(operator).call(abi.encodeCall(operator.perform,
            (permission, address(this), target, amount, fee, sequence, deadline)));
        require(!ok);
    }

    function testBoundRecipientCumulativeCapAndReplay() public {
        uint48 deadline = uint48(block.timestamp + 95);
        reject(address(0x5678), 6_000_000, 100_000, 1, deadline);
        reject(recipient, 6_000_000, 120_001, 1, deadline);
        (bool ok,) = address(permission).call(abi.encodeCall(permission.deliver,
            (address(this), recipient, 6_000_000, 100_000, 1, deadline)));
        require(!ok);
        operator.perform(permission, address(this), recipient, 6_000_000, 100_000, 1, deadline);
        reject(recipient, 1_000_000, 10_000, 1, deadline);
        reject(recipient, 4_000_001, 30_000, 2, deadline);
        operator.perform(permission, address(this), recipient, 4_000_000, 70_000, 2, deadline);
        (,uint128 remaining,,,) = permission.permissions(address(this));
        require(remaining == 0 && token.balanceOf(address(messenger)) == 10_000_000);
        require(token.balanceOf(address(permission)) == 0 && token.allowance(address(permission), address(messenger)) == 0);
    }

    function testRevocationStopsSpendingWithRemainingAllowance() public {
        permission.revoke();
        require(token.allowance(address(this), address(permission)) == 10_000_000);
        reject(recipient, 1_000_000, 10_000, 2, uint48(block.timestamp + 95));
    }

    function testExpiryAndQuoteDeadline() public {
        reject(recipient, 1_000_000, 10_000, 1, uint48(block.timestamp));
        vm.warp(block.timestamp + 100);
        reject(recipient, 1_000_000, 10_000, 1, uint48(block.timestamp + 95));
    }

    function testIncomingPermissionBurnsToBaseDomain() public {
        vm.chainId(11155111);
        MessengerFixture baseMessenger = new MessengerFixture(6);
        TreasuryDeliveryPermission incoming = new TreasuryDeliveryPermission(token, baseMessenger, address(operator));
        require(incoming.destinationDomain() == 6);
        uint48 deadline = uint48(block.timestamp + 95);
        incoming.authorize(recipient, 5_000_000, uint48(block.timestamp + 100), 200);
        require(token.approve(address(incoming), 5_000_000));
        operator.perform(incoming, address(this), recipient, 5_000_000, 75_000, 1, deadline);
        (,uint128 remaining,,,) = incoming.permissions(address(this));
        require(remaining == 0 && token.balanceOf(address(baseMessenger)) == 5_000_000);
    }
}
