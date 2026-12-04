import { encodeFunctionData, erc20Abi, parseAbi, parseUnits } from "viem";
import { weth } from "./swap-types";
import { testUsdc, type TreasuryProof } from "./treasury-types";

export const releaserAbi = parseAbi([
  "function TOKEN_JAR() view returns (address)",
  "function resource() view returns (address)",
  "function resourceRecipient() view returns (address)",
  "function releaseCost() view returns (uint256 total,uint256 fee)",
  "function nonce() view returns (uint256)",
  "function maxReleaseLength() view returns (uint256)",
  "function setConfig(address resource,address recipient,uint256 threshold,uint256 maxReleaseLength)",
  "event ConfigSet(address indexed resource,address indexed resourceRecipient,uint256 threshold,uint256 maxReleaseLength)",
  "function release(uint256 nonce,address[] assets,address recipient,uint256 maxFee)",
]);
export type BasketTerms = {
  nonce: string | null; total: string | null; payout: string | null; weth: string; usdc: string;
};

export function parseBasketPrice(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,9}(?:\.\d{1,6})?$/.test(value)) return null;
  const units = parseUnits(value,6);
  return units > 0n ? units : null;
}

export function basketPriceCall(proof: Pick<TreasuryProof,"releaser" | "vault">, price: bigint, maxAssets: bigint) {
  return {to:proof.releaser,data:encodeFunctionData({
    abi:releaserAbi,functionName:"setConfig",args:[testUsdc,proof.vault,price,maxAssets],
  })};
}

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
