import { isAddressEqual, parseAbi, type Address } from "viem";
import { readSettlement } from "./settlement";
import { baseClient } from "./treasury-chain";
import { quoteWeth } from "./swap-chain";
import type { TreasuryProof } from "./treasury-types";

const gasOracle = "0x420000000000000000000000000000000000000F";
const gasOracleAbi = parseAbi(["function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)"]);
export const buyerGas = {approve:90_000n,release:350_000n,resale:350_000n};
const minimumMargin = 50_000n;
const quoteLifetime = 90;

export function assessBasket(input: {
  weth: bigint; usdc: bigint; resaleQuote: bigint | null; price: bigint | null; gasCost: bigint | null; fresh: boolean;
}) {
  const {weth,usdc,resaleQuote,price,gasCost,fresh} = input;
  const conservativeValue = resaleQuote === null ? null : usdc + resaleQuote * 99n / 100n;
  if (!fresh) return {state:"stale",conservativeValue} as const;
  if (price === null || price <= 0n) return {state:"terms_changed",conservativeValue} as const;
  if (weth === 0n && usdc === 0n) return {state:"empty",conservativeValue} as const;
  if (conservativeValue === null) return {state:"quote_unavailable",conservativeValue} as const;
  if (conservativeValue < price + minimumMargin) return {state:"wait",conservativeValue} as const;
  if (gasCost === null) return {state:"cost_unavailable",conservativeValue} as const;
  return {state:conservativeValue >= price + gasCost + minimumMargin ? "eligible" : "wait",conservativeValue} as const;
}

export async function checkBuyer(proof: TreasuryProof, payer?: Address) {
  const snapshot = await readSettlement(proof,payer);
  const client = baseClient();
  const blockNumber = BigInt(snapshot.block);
  const [block,fees,l1PerTx] = await Promise.all([
    client.getBlock({blockNumber}),
    client.estimateFeesPerGas().catch(()=>null),
    client.readContract({address:gasOracle,abi:gasOracleAbi,functionName:"getL1FeeUpperBound",args:[1024n],blockNumber}).catch(()=>null),
  ]);
  const checkedAt = Math.floor(Date.now()/1000);
  const expiresAt = Number(block.timestamp)+quoteLifetime;
  const weth = BigInt(snapshot.weth);
  const usdc = BigInt(snapshot.usdc);
  const price = snapshot.total === null ? null : BigInt(snapshot.total);
  const resaleQuote = snapshot.estimate === null ? null : BigInt(snapshot.estimate)-usdc;
  const txCount = weth > 0n ? 4n : 2n;
  const l2Gas = buyerGas.approve + buyerGas.release + (weth > 0n ? buyerGas.approve + buyerGas.resale : 0n);
  const gasEstimateWei = fees && l1PerTx !== null ? l2Gas * fees.maxFeePerGas + txCount * l1PerTx : null;
  const gasCost = gasEstimateWei !== null && gasEstimateWei > 0n
    ? await quoteWeth(client,gasEstimateWei,blockNumber).then(amount=>amount+1n).catch(()=>null) : null;
  const result = assessBasket({weth,usdc,resaleQuote,price,gasCost,fresh:checkedAt <= expiresAt});
  const state = result.state === "eligible" && payer && price !== null && BigInt(snapshot.balance) < price
    ? "unfunded" : result.state;
  return {
    state,snapshot,checkedAt,expiresAt,
    conservativeValue:result.conservativeValue?.toString() ?? null,
    gasCost:gasCost?.toString() ?? null,
    maxFeePerGas:fees?.maxFeePerGas.toString() ?? null,
    maxPriorityFeePerGas:fees?.maxPriorityFeePerGas.toString() ?? null,
    approvalGasWei:fees && l1PerTx !== null ? (buyerGas.approve*fees.maxFeePerGas+l1PerTx).toString() : null,
    releaseGasWei:fees && l1PerTx !== null ? (buyerGas.release*fees.maxFeePerGas+l1PerTx).toString() : null,
    settlementGasWei: fees && l1PerTx !== null
      ? ((buyerGas.approve+buyerGas.release)*fees.maxFeePerGas + 2n*l1PerTx).toString() : null,
  };
}
export type BuyerDecision = Awaited<ReturnType<typeof checkBuyer>>;

export function buyerReview(decision: BuyerDecision) {
  return {
    state:decision.state,block:decision.snapshot.block,checkedAt:decision.checkedAt,
    estimate:decision.snapshot.estimate,conservativeValue:decision.conservativeValue,
    total:decision.snapshot.total,gasCost:decision.gasCost,
  };
}
export type BuyerReview = ReturnType<typeof buyerReview>;

export function verifiedBuyerProof(stored: TreasuryProof, recovered: TreasuryProof) {
  return [
    [stored.collector,recovered.collector],[stored.jar,recovered.jar],[stored.releaser,recovered.releaser],
    [stored.vault,recovered.vault],[stored.factory,recovered.factory],
  ].every(([a,b])=>isAddressEqual(a,b));
}
