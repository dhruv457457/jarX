// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CollectorVaultFactory} from "../src/CollectorVaultFactory.sol";
import {ManagedFeeJarFactory,ManagedFeeJar,IManagedJarVaultRegistry} from "../src/ManagedFeeJarFactory.sol";
interface ManagedVm {function chainId(uint256) external;function warp(uint256) external;function prank(address) external;}
contract ManagedToken is ERC20 {constructor() ERC20("Fixture","FIX") {_mint(msg.sender,100_000_000);} function decimals() public pure override returns(uint8){return 6;}}
contract ManagedFeeJarFactoryTest {
    ManagedVm constant vm=ManagedVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant operator=address(0x1234);
    ManagedToken token;ManagedToken unknown;ManagedFeeJarFactory factory;address vault;address autoJar;address holdJar;
    function setUp() public {
        vm.chainId(84532);
        token=new ManagedToken();unknown=new ManagedToken();
        CollectorVaultFactory registry=new CollectorVaultFactory(IERC20(address(token)));
        vault=address(registry.createVault());
        factory=new ManagedFeeJarFactory(IManagedJarVaultRegistry(address(registry)),operator);
        factory.createJars();(autoJar,holdJar,,)=factory.portfolios(address(this));
        token.transfer(autoJar,12_000_000);token.transfer(holdJar,2_000_000);unknown.transfer(holdJar,3_000_000);
        factory.authorize(10_000_000,2_000_000,uint48(block.timestamp+100),0);
    }
    function attempt(address caller,uint128 amount,uint64 revision,uint64 sequence,uint48 deadline) private returns(bool ok){
        vm.prank(caller);(ok,)=address(factory).call(abi.encodeCall(factory.settle,(address(this),amount,revision,sequence,deadline)));
    }
    function testCapReplayHoldAndWrongCaller() public {
        uint48 deadline=uint48(block.timestamp+90);
        require(!attempt(address(this),2_000_000,1,0,deadline));
        require(!attempt(operator,1_000_000,1,0,deadline));
        require(!attempt(operator,11_000_000,1,0,deadline));
        require(attempt(operator,6_000_000,1,0,deadline));
        require(!attempt(operator,2_000_000,1,0,deadline));
        require(attempt(operator,4_000_000,1,1,deadline));
        require(!attempt(operator,2_000_000,1,2,deadline));
        require(token.balanceOf(vault)==10_000_000 && token.balanceOf(autoJar)==2_000_000);
        require(token.balanceOf(holdJar)==2_000_000 && unknown.balanceOf(holdJar)==3_000_000);
        vm.prank(operator);(bool ok,)=holdJar.call(abi.encodeCall(ManagedFeeJar.recover,(IERC20(address(unknown)),1)));require(!ok);
        vm.prank(operator);(ok,)=holdJar.call(abi.encodeCall(ManagedFeeJar.settle,(1)));require(!ok);
    }
    function testRevokeAndOldRevision() public {
        uint48 deadline=uint48(block.timestamp+90);factory.revoke();
        require(!attempt(operator,2_000_000,1,0,deadline));
        factory.authorize(5_000_000,2_000_000,uint48(block.timestamp+100),2);
        require(!attempt(operator,2_000_000,1,0,deadline));
        require(attempt(operator,2_000_000,3,0,deadline));
    }
    function testExpiryAndDeadline() public {
        require(!attempt(operator,2_000_000,1,0,uint48(block.timestamp)));
        vm.warp(block.timestamp+100);
        require(!attempt(operator,2_000_000,1,0,uint48(block.timestamp+90)));
        require(token.balanceOf(vault)==0);
    }
}
