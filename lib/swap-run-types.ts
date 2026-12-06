import type { Address, Hex } from "viem";

export const recordingSwapCount = 10;
export type RecordingPool = { address: Address; token: Address; symbol: string };
export type RunTrade = { hash: Hex; block: string; fee: string; output: string; symbol: string; time?: number };
export type RunAllowance = { token: Address; label: string; amount: string; kind: "token" | "permit"; expiration?: number };
export type V3RecordingChain = 84532 | 11155111;
export type RecordingChain = V3RecordingChain | 5042002;
export type RunPlan = {
  trader: Address; jar: Address; vault: Address; pools: RecordingPool[];
  amount: string; fee: string; minimum: string[]; gasCap: string; estimatedGas: string;
  inputToken?: Address;
  settlementIssue?: string;
  allowances?: RunAllowance[];
} & (
  {chain?:84532;buyer:Address;price:string;payout:string;buyerGasCap:string;releaseNonce:string;buyerCost:string}
  | {chain?:84532;managed:"auto" | "hold"}
  | {chain:11155111 | 5042002;bridgeFee?:string}
);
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
