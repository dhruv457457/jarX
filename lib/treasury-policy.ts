import { parseUnits } from "viem";

export type TreasuryRule = {
  revision:number; enabled:boolean; minimum:string; maximum:string; maxCostBps:number;
};
export type TreasuryDecision = {
  revision:number; state:"paused"|"waiting"|"cost_unavailable"|"cost_over_limit"|"review";
  balance:string; amount:string; gasCost:string|null; block:string; checkedAt:number; expiresAt:number;
};

export function parseTreasuryRule(form: Record<string,unknown>) {
  const {minimum,maximum,costPercent,enabled,revision} = form;
  if (typeof minimum !== "string" || typeof maximum !== "string" || typeof costPercent !== "string" ||
      !/^\d{1,9}(\.\d{1,6})?$/.test(minimum) || !/^\d{1,9}(\.\d{1,6})?$/.test(maximum) ||
      !/^\d{1,3}(\.\d{1,2})?$/.test(costPercent) || typeof enabled !== "boolean" ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return null;
  const min = parseUnits(minimum,6), max = parseUnits(maximum,6);
  const maxCostBps = Number(parseUnits(costPercent,2));
  if (min <= 0n || max < min || maxCostBps < 1 || maxCostBps > 10_000) return null;
  return {revision,enabled,minimum:String(min),maximum:String(max),maxCostBps};
}

export function assessTreasury(rule:TreasuryRule,balance:bigint,gasCost:bigint|null) {
  const amount = balance < BigInt(rule.maximum) ? balance : BigInt(rule.maximum);
  const state: TreasuryDecision["state"] = !rule.enabled ? "paused"
    : amount < BigInt(rule.minimum) ? "waiting"
    : gasCost === null ? "cost_unavailable"
    : gasCost * 10_000n > amount * BigInt(rule.maxCostBps) ? "cost_over_limit" : "review";
  return {state,amount:String(amount)};
}
