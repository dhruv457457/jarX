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
  "event JarsCreated(address indexed owner, address indexed settleJar, address indexed holdJar, address vault)",
  "event RuleChanged(address indexed owner, uint64 revision, uint128 budget, uint128 minimum, uint48 expiresAt)",
  "event Settled(address indexed owner, address indexed jar, address indexed vault, uint256 amount, uint64 revision, uint64 sequence)",
]);

export const managedJarActions = ["create","authorize","revoke"] as const;
export type ManagedJarAction = typeof managedJarActions[number];
export type ManagedJarGrant = {budget:string; minimum:string; expiresAt:number; revision:string};
export type ManagedJarActionState = "submitted"|"confirmed"|"reverted"|"unavailable";
export type ManagedJarOwnerAction = {
  hash:Hex; action:ManagedJarAction; state:ManagedJarActionState;
  block:string|null; checkedAt:string; detail:string;
};
export type ManagedJarActionExpectation = {
  revision?:string; budget?:string; minimum?:string; expiresAt?:number; vault?:Address;
};
export type ManagedJarReport = {
  jar:Address; balance:string|null; block:string|null; checkedAt:string;
  chainId:84532; kind:"auto"|"hold"; remaining:string|null; scanComplete:boolean;
  deposits:{token:Address;hash:Hex;amount:string;block:string;index:number}[];
  receipt?:ManagedJarActionRecord;
  state:"hold"|"waiting"|"ready"|"submitted"|"settled"|"unavailable";
  reason:string;
  indexedThrough:string|null;
  unsupported:{token:Address;hash:Hex;balance:string|null}[];
  moreUnsupported:boolean;
};
export type ManagedJarActionRecord = {
  hash:Hex; amount:string; state:"submitted"|"settled"|"failed"|"expired";
  block:string|null; checkedAt:string;
};

export function managedJarCall(factory:Address,action:ManagedJarAction,grant?:ManagedJarGrant) {
  switch (action) {
    case "create": return {to:factory,data:encodeFunctionData({abi:managedJarAbi,functionName:"createJars"})};
    case "revoke": return {to:factory,data:encodeFunctionData({abi:managedJarAbi,functionName:"revoke"})};
    case "authorize": {
      if (!grant || ![grant.budget,grant.minimum,grant.revision].every(v=>typeof v==="string" && /^\d{1,39}$/.test(v)) ||
          !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt<=0 || grant.expiresAt>=2**48) {
        throw new Error("A valid managed jar grant is required.");
      }
      const [budget,minimum,revision] = [BigInt(grant.budget),BigInt(grant.minimum),BigInt(grant.revision)];
      if (minimum<=0n || budget<minimum || budget>=2n**128n || revision>=2n**64n) throw new Error("Invalid managed jar limits.");
      return {to:factory,data:encodeFunctionData({abi:managedJarAbi,functionName:"authorize",args:[budget,minimum,grant.expiresAt,revision]})};
    }
    default: throw new Error("Unsupported managed jar action.");
  }
}
