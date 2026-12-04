import {encodeFunctionData,erc20Abi,parseAbi,type Address} from "viem";
import {testUsdc} from "./treasury-types";

export const deliveryPermissionAbi = parseAbi([
  "function asset() view returns (address)",
  "function messenger() view returns (address)",
  "function operator() view returns (address)",
  "function permissions(address owner) view returns (address recipient,uint128 remaining,uint48 expiresAt,uint16 maxFeeBps,uint64 sequence)",
  "function authorize(address recipient,uint128 limit,uint48 expiresAt,uint16 maxFeeBps)",
  "function revoke()",
  "function deliver(address owner,address recipient,uint128 amount,uint128 maxFee,uint64 sequence,uint48 deadline)",
  "event DeliveryRequested(address indexed owner,address indexed recipient,uint256 amount,uint256 maxFee)",
]);

export type DeliveryPermission = {
  recipient:Address;remaining:string;expiresAt:number;maxFeeBps:number;sequence:string;allowance:string;
};

export function permissionCall(contract:Address,action:"authorize"|"fund"|"revoke",recipient:Address,limit:bigint,expiry:number,fee:number) {
  if (action === "fund") return {to:testUsdc,data:encodeFunctionData({abi:erc20Abi,functionName:"approve",args:[contract,limit]})};
  return {to:contract,data:action === "revoke"
    ? encodeFunctionData({abi:deliveryPermissionAbi,functionName:"revoke"})
    : encodeFunctionData({abi:deliveryPermissionAbi,functionName:"authorize",args:[recipient,limit,expiry,fee]})};
}
