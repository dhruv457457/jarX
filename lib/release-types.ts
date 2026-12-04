import { encodeFunctionData, erc20Abi, parseAbi } from "viem";
import { weth } from "./swap-types";
import { testUsdc, type TreasuryProof } from "./treasury-types";

export const releaserAbi = parseAbi([
  "function TOKEN_JAR() view returns (address)",
  "function resource() view returns (address)",
  "function resourceRecipient() view returns (address)",
  "function releaseCost() view returns (uint256 total,uint256 fee)",
  "function nonce() view returns (uint256)",
  "function release(uint256 nonce,address[] assets,address recipient,uint256 maxFee)",
]);
export type BasketTerms = {
  nonce: string | null; total: string | null; payout: string | null; weth: string; usdc: string;
};

export function basketTerms(terms: BasketTerms) {
  return [terms.nonce,terms.total,terms.payout,terms.weth,terms.usdc];
}

export function basketCall(proof: Pick<TreasuryProof,"collector" | "releaser">, action: "approve" | "release", terms: BasketTerms) {
  if (terms.total === null || terms.payout === null || terms.nonce === null) return null;
  const assets = [BigInt(terms.weth) > 0n ? weth : null, BigInt(terms.usdc) > 0n ? testUsdc : null]
    .filter(asset => asset !== null);
  if (!assets.length) return null;
  const total = BigInt(terms.total);
  if (action === "approve") return {to:testUsdc,data:encodeFunctionData({
    abi:erc20Abi,functionName:"approve",args:[proof.releaser,total],
  })};
  return {to:proof.releaser,data:encodeFunctionData({
    abi:releaserAbi,functionName:"release",
    args:[BigInt(terms.nonce),assets,proof.collector,total - BigInt(terms.payout)],
  })};
}
