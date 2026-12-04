// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {CollectorVaultFactory, CollectorVault} from "../src/CollectorVaultFactory.sol";
import {DemoFeeSource} from "../src/DemoFeeSource.sol";

interface ITjarFactory {
    function deploy(address resource, address recipient, uint256 threshold, address owner,
        address configSetter, bytes32 salt) external returns (address jar, IReleaser releaser);
}
interface IReleaser {
    function releaseCost() external view returns (uint256 total, uint256 fee);
    function nonce() external view returns (uint256);
    function release(uint256 expectedNonce, address[] calldata assets, address recipient, uint256 maxFee) external;
}
contract ForkAsset is ERC20 {
    constructor(string memory symbol) ERC20(symbol, symbol) { _mint(msg.sender, 1_000 ether); }
}
contract DemoBuyer {
    function buy(IReleaser releaser, ERC20 payment, address asset) external {
        (uint256 total, uint256 fee) = releaser.releaseCost();
        payment.approve(address(releaser), total);
        address[] memory assets = new address[](1);
        assets[0] = asset;
        releaser.release(releaser.nonce(), assets, address(this), fee);
    }
}
contract TjarIntegrationTest {
    function testARealTjarReleasePaysVaultAndLeavesUnselectedToken() public {
        require(block.chainid == 8453, "Run on Base fork");
        ForkAsset payment = new ForkAsset("PAY");
        ForkAsset first = new ForkAsset("A");
        ForkAsset second = new ForkAsset("B");
        CollectorVault vault = new CollectorVaultFactory(payment).createVault();
        ITjarFactory factory = ITjarFactory(0xfAc70EEEE259F2140CBbB8e3157b75A52ce39fee);
        (address jar, IReleaser releaser) = factory.deploy(address(payment), address(vault), 10 ether,
            address(this), address(this), keccak256("jarx-fork-demo"));
        DemoFeeSource source = new DemoFeeSource(jar, first, second);
        first.approve(address(source), 3 ether);
        second.approve(address(source), 5 ether);
        source.payFee(first, 3 ether);
        source.payFee(second, 5 ether);
        DemoBuyer buyer = new DemoBuyer();
        (uint256 cost,) = releaser.releaseCost();
        payment.transfer(address(buyer), cost);
        buyer.buy(releaser, payment, address(first));
        require(payment.balanceOf(address(vault)) == 10 ether, "Missing proceeds");
        require(first.balanceOf(address(buyer)) == 3 ether, "Missing bought asset");
        require(second.balanceOf(jar) == 5 ether, "Changed unselected asset");
    }
}
