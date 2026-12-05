import {encodeFunctionData,erc20Abi,parseAbi,type Address,type Hex} from "viem";
import {deliveryRoutes} from "./delivery-types";

export const deliveryPermissionAbi = parseAbi([
  "function asset() view returns (address)",
  "function messenger() view returns (address)",
  "function operator() view returns (address)",
  "function destinationDomain() view returns (uint32)",
  "function permissions(address owner) view returns (address recipient,uint128 remaining,uint48 expiresAt,uint16 maxFeeBps,uint64 sequence)",
  "function authorize(address recipient,uint128 limit,uint48 expiresAt,uint16 maxFeeBps)",
  "function revoke()",
  "function deliver(address owner,address recipient,uint128 amount,uint128 maxFee,uint64 sequence,uint48 deadline)",
  "event DeliveryRequested(address indexed owner,address indexed recipient,uint256 amount,uint256 maxFee)",
]);

export type DeliveryPermission = {
  recipient:Address;remaining:string;expiresAt:number;maxFeeBps:number;sequence:string;allowance:string;
};
export type PermissionRoute = "base-ethereum" | "ethereum-base";
export type IncomingDecision = {
  state: "wait" | "ready" | "submitted" | "confirmed" | "unavailable";
  reason: string;
  checkedAt: number;
  amount?: string;
  circleFee?: string;
  gasCost?: string;
  sourceHash?: Hex;
};

export function permissionCall(contract:Address,action:"authorize"|"fund"|"revoke",recipient:Address,limit:bigint,expiry:number,fee:number,
  route:PermissionRoute="base-ethereum") {
  if (action === "fund") return {to:deliveryRoutes[route].sourceToken,data:encodeFunctionData({abi:erc20Abi,functionName:"approve",args:[contract,limit]})};
  return {to:contract,data:action === "revoke"
    ? encodeFunctionData({abi:deliveryPermissionAbi,functionName:"revoke"})
    : encodeFunctionData({abi:deliveryPermissionAbi,functionName:"authorize",args:[recipient,limit,expiry,fee]})};
}
