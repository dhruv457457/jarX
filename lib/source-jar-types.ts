import {encodeFunctionData,parseAbi,type Address} from "viem";

export const sourceJarFactoryAbi = parseAbi([
  "function createJar(address vault) returns(address)",
  "function collectorOf(address jar) view returns(address)",
  "function jarsOf(address collector) view returns(address[])",
  "event JarCreated(address indexed owner,address indexed jar,address indexed vault)",
]);
export const sourceJarAbi = parseAbi([
  "function vault() view returns(address)",
  "function deliver(uint256 amount,uint256 maxFee,uint48 deadline)",
  "event JarDelivery(address indexed owner,address indexed vault,uint256 amount,uint256 maxFee)",
]);
export function createSourceJar(factory:Address,vault:Address) {
  return {to:factory,data:encodeFunctionData({abi:sourceJarFactoryAbi,functionName:"createJar",args:[vault]})};
}
export function burnSourceJar(jar:Address,amount:bigint,maxFee:bigint,deadline:number) {
  return {to:jar,data:encodeFunctionData({abi:sourceJarAbi,functionName:"deliver",args:[amount,maxFee,deadline]})};
}
