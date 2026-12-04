import { parseAbi, toFunctionSelector, type Address, type Hex } from "viem";

export const baseTestId = 84532;
export const testUsdc: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const releaseAmount = 25_000_000n;
export const createTreasuryData = toFunctionSelector("createTreasury()");
export const vaultAbi = parseAbi([
  "function collector() view returns (address)",
  "function asset() view returns (address)",
  "function withdraw(uint256 amount)",
  "event Withdrawn(uint256 amount)",
]);
export type TreasuryProof = {
  collector: Address; vault: Address; jar: Address; releaser: Address; factory: Address; jarFactory: Address;
  chainId: number; resource: Address; recipient: Address; threshold: string; block: string; hash: Hex;
};
export type Source = { chain: number; address: Address; kind: "treasury" | "jar" };
export type WorkspaceData = {
  sources: Source[];
  job: { hash: Hex | null; proof: TreasuryProof | null; leaseUntil: string | null } | null;
  factory: Address | null;
};
