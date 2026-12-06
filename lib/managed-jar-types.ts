import { encodeFunctionData, parseAbi, type Address, type Hex } from "viem";

export const managedJarManifest = "managed-jar-factory-base-sepolia.json";
export const managedJarAbi = parseAbi([
  "function registry() view returns (address)",
  "function asset() view returns (address)",
  "function operator() view returns (address)",
  "function portfolios(address owner) view returns (address settleJar, address holdJar, address vault, uint64 createdBlock)",
  "function rules(address owner) view returns (uint128 remaining, uint128 minimum, uint48 expiresAt, uint64 revision, uint64 sequence)",
  "function createJars()",
  "function authorize(uint128 budget, uint128 minimum, uint48 expiresAt, uint64 expectedRevision)",
  "function revoke()",
  "function settle(address owner, uint128 amount, uint64 revision, uint64 sequence, uint48 deadline)",
  "event Settled(address indexed owner, address indexed jar, address indexed vault, uint256 amount, uint64 revision, uint64 sequence)",
]);

export const managedJarActions = ["create","authorize","revoke"] as const;
export type ManagedJarAction = typeof managedJarActions[number];
export type ManagedJarGrant = {budget:string; minimum:string; expiresAt:number; revision:string};
export type ManagedJarReport = {
  jar:Address; balance:string; block:string; checkedAt:string;
  state:"hold"|"waiting"|"ready"|"submitted"|"settled"|"unavailable";
  reason:string;
  indexedThrough:string|null;
  unsupported:{token:Address;hash:Hex;balance:string|null}[];
  moreUnsupported:boolean;
};
export type ManagedJarActionRecord = {
  hash:Hex; amount:string; state:"submitted"|"settled"|"failed";
  block:string|null; checkedAt:string;
};

export function managedJarCall(factory:Address,action:ManagedJarAction,grant?:ManagedJarGrant) {
  const data = action==="create" ? encodeFunctionData({abi:managedJarAbi,functionName:"createJars"})
    : action==="authorize" && grant ? encodeFunctionData({abi:managedJarAbi,functionName:"authorize",
        args:[BigInt(grant.budget),BigInt(grant.minimum),grant.expiresAt,BigInt(grant.revision)]})
      : encodeFunctionData({abi:managedJarAbi,functionName:"revoke"});
  return {to:factory,data};
}
