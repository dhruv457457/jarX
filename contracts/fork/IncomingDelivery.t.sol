// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TreasuryDeliveryPermission, ICircleDeliveryMessenger} from "../src/TreasuryDeliveryPermission.sol";
import {EthereumFeeJar, EthereumFeeJarFactory, SourceFeeJar} from "../src/EthereumFeeJarFactory.sol";

interface IncomingForkVm {
    struct Log { bytes32[] topics; bytes data; address emitter; }
    function prank(address sender) external;
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
}

interface ForkUSDC is IERC20 {
    function masterMinter() external view returns (address);
    function configureMinter(address minter, uint256 amount) external returns (bool);
    function mint(address recipient, uint256 amount) external returns (bool);
}

contract IncomingDeliveryForkTest {
    IncomingForkVm constant vm = IncomingForkVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ForkUSDC constant usdc = ForkUSDC(0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238);
    ICircleDeliveryMessenger constant messenger = ICircleDeliveryMessenger(0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA);
    address constant collector = address(0xCAFE);
    address constant baseVault = 0xe7312CFECfe8f234C75696E845399941D0155962;

    function testEthereumJarBurnAgainstCircleSepolia() public {
        EthereumFeeJarFactory factory = new EthereumFeeJarFactory();
        vm.prank(collector);
        address payable jar = payable(address(factory.createJar(baseVault)));
        require(factory.collectorOf(jar) == collector);
        require(factory.jarsOf(collector)[0] == jar);
        require(EthereumFeeJar(jar).vault() == baseVault);
        vm.prank(usdc.masterMinter());
        require(usdc.configureMinter(address(this), 6_000_000));
        require(usdc.mint(jar, 6_000_000));

        uint48 deadline = uint48(block.timestamp + 5 minutes);
        (bool accepted,) = jar.call(abi.encodeCall(SourceFeeJar.deliver, (5_000_000, 90_000, deadline)));
        require(!accepted && usdc.balanceOf(jar) == 6_000_000);

        vm.recordLogs();
        vm.prank(collector);
        EthereumFeeJar(jar).deliver(5_000_000, 90_000, deadline);
        require(usdc.balanceOf(jar) == 1_000_000);
        require(usdc.allowance(jar, address(messenger)) == 0);
        assertCircleBurn(jar);
    }

    function testAuthorizedIncomingBurnAgainstCircleSepolia() public {
        require(block.chainid == 11155111);
        vm.prank(usdc.masterMinter());
        require(usdc.configureMinter(address(this), 5_000_000));
        require(usdc.mint(collector, 5_000_000));
        TreasuryDeliveryPermission grant = new TreasuryDeliveryPermission(usdc, messenger, address(this));
        uint256 start = usdc.balanceOf(collector);
        vm.prank(collector);
        grant.authorize(baseVault, 5_000_000, uint48(block.timestamp + 1 hours), 200);
        vm.prank(collector);
        require(usdc.approve(address(grant), 5_000_000));

        vm.recordLogs();
        grant.deliver(collector, baseVault, 5_000_000, 90_000, 1, uint48(block.timestamp + 5 minutes));
        require(start - usdc.balanceOf(collector) == 5_000_000);
        require(usdc.balanceOf(address(grant)) == 0);
        assertCircleBurn(address(grant));
    }

    function assertCircleBurn(address depositor) private {
        bytes32 deposit = keccak256("DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)");
        IncomingForkVm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(messenger) || logs[i].topics[0] != deposit) continue;
            (uint256 amount, bytes32 recipient, uint32 domain,,,,) =
                abi.decode(logs[i].data, (uint256, bytes32, uint32, bytes32, bytes32, uint256, bytes));
            require(amount == 5_000_000 && recipient == bytes32(uint256(uint160(baseVault))) && domain == 6);
            require(logs[i].topics[2] == bytes32(uint256(uint160(depositor))));
            return;
        }
        revert("Missing Circle burn");
    }
}
