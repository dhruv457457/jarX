import type { Address, Hex } from "viem";

export const recordingSwapCount = 10;
export type RecordingPool = { address: Address; token: Address; symbol: string };
export type RunTrade = { hash: Hex; block: string; fee: string; output: string; symbol: string };
export type RunPlan = {
  trader: Address; buyer: Address; jar: Address; vault: Address; pools: RecordingPool[];
  amount: string; fee: string; minimum: string[]; price: string; payout: string;
  gasCap: string; buyerGasCap: string; releaseNonce: string; estimatedGas: string; buyerCost: string;
  inputToken?: Address;
};
export type SwapRun = {
  id: string;
  state: "running" | "waiting" | "settled" | "stopped" | "failed";
  plan: RunPlan;
  trades: RunTrade[];
  pending?: { hash: Hex; raw: Hex; nonce: number; gasBudget: string };
  spentGas: string;
  stop?: boolean;
  releaseHash?: Hex;
  credit?: string;
  reason?: string;
};
