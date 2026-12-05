import type { Address, Hex } from "viem";

export const recordingSwapCount = 10;
export type RecordingPool = { address: Address; token: Address; symbol: string };
export type RunTrade = { hash: Hex; block: string; fee: string; output: string; symbol: string; time?: number };
export type RunAllowance = { token: Address; label: string; amount: string; kind: "token" | "permit"; expiration?: number };
export type RunPlan = {
  trader: Address; buyer: Address; jar: Address; vault: Address; pools: RecordingPool[];
  amount: string; fee: string; minimum: string[]; price: string; payout: string;
  gasCap: string; buyerGasCap: string; releaseNonce: string; estimatedGas: string; buyerCost: string;
  inputToken?: Address;
  settlementIssue?: string;
  allowances?: RunAllowance[];
};
export type SwapRun = {
  id: string;
  state: "running" | "waiting" | "collected" | "settled" | "stopped" | "failed";
  plan: RunPlan;
  trades: RunTrade[];
  pending?: { hash: Hex; raw: Hex; nonce: number; gasBudget: string; fromBlock?: string; approval?: {to:Address;data:Hex} };
  approvals?: Hex[];
  startedAt?: number;
  spentGas: string;
  stop?: boolean;
  releaseHash?: Hex;
  credit?: string;
  reason?: string;
};
