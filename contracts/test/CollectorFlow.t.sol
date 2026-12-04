// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {CollectorVault, IERC20} from "../src/CollectorVault.sol";
import {CollectorVaultFactory} from "../src/CollectorVaultFactory.sol";
import {DemoFeeSource} from "../src/DemoFeeSource.sol";

contract FixtureToken is ERC20 {
    constructor() ERC20("Fixture", "FIX") { _mint(msg.sender, 1000); }
}
contract FixtureJar {}
contract OtherCaller {
    function withdraw(CollectorVault vault) external { vault.withdraw(1); }
    function pay(DemoFeeSource source, IERC20 asset) external { source.payFee(asset, 1); }
    function create(CollectorVaultFactory factory) external returns (CollectorVault) { return factory.createVault(); }
}
contract CollectorFlowTest {
    FixtureToken usdc = new FixtureToken();
    FixtureToken weth = new FixtureToken();
    FixtureJar jar = new FixtureJar();
    OtherCaller other = new OtherCaller();
    CollectorVaultFactory factory = new CollectorVaultFactory(usdc);
    DemoFeeSource source = new DemoFeeSource(address(jar), usdc, weth);

    function testTwoFeesGoToJarAndSenderKeepsNoBalance() public {
        usdc.approve(address(source), 25);
        weth.approve(address(source), 12);
        source.payFee(usdc, 25);
        source.payFee(weth, 12);
        require(usdc.balanceOf(address(jar)) == 25 && weth.balanceOf(address(jar)) == 12);
        require(usdc.balanceOf(address(source)) == 0 && usdc.allowance(address(this), address(source)) == 0);
    }
    function testDepositorCannotUseAnotherPayersAllowance() public {
        usdc.approve(address(source), 1);
        (bool ok,) = address(other).call(abi.encodeCall(other.pay, (source, usdc)));
        require(!ok && usdc.allowance(address(this), address(source)) == 1);
    }
    function testUnsupportedTokenAndZeroRejected() public {
        FixtureToken unsupported = new FixtureToken();
        unsupported.approve(address(source), 1);
        (bool ok,) = address(source).call(abi.encodeCall(source.payFee, (IERC20(address(unsupported)), 1)));
        require(!ok);
        (ok,) = address(source).call(abi.encodeCall(source.payFee, (IERC20(address(usdc)), 0)));
        require(!ok);
    }
    function testRetryAndIsolation() public {
        CollectorVault vault = factory.createVault();
        require(vault == factory.createVault() && vault.collector() == address(this));
        require(other.create(factory) != vault);
    }
    function testCollectorOwnsDirectCredit() public {
        CollectorVault vault = factory.createVault();
        usdc.transfer(address(vault), 100);
        (bool ok,) = address(other).call(abi.encodeCall(other.withdraw, (vault)));
        require(!ok && usdc.balanceOf(address(vault)) == 100);
        vault.withdraw(100);
        require(usdc.balanceOf(address(vault)) == 0 && usdc.balanceOf(address(this)) == 1000);
    }
}
