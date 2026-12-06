import { deliveryStateLabel } from "./delivery-types";
import { readOperations, runOperationsChecks, usdcLabel } from "./operations";
import { chooseReviewAction } from "./operations-chat";
import { compareSettlement } from "./settlement-coordinator";
import { reviewableVaultCredit, settlementNetworks, type SettlementDecision } from "./settlement-decision";
import type { TreasuryProof } from "./treasury-types";

type Candidate = {
  id:"claim"|"delivery"|"settlement"|"wait";
  label:string; evidence:string; href:string;
};

export type RexReview = {
  checkedAt:number;
  mode:"ai"|"rules";
  action:Candidate;
  comparison:SettlementDecision|null;
  reports:{worker:"buyer"|"treasury"|"delivery"; text:string}[];
  unavailable:string[];
};

export async function runRexReview(proof:TreasuryProof):Promise<RexReview> {
  const [routes,checks] = await Promise.allSettled([
    compareSettlement(proof),
    runOperationsChecks(proof,true,false),
  ]);
  const data = await readOperations(proof);
  const comparison = routes.status==="fulfilled" ? routes.value : null;
  const unavailable = checks.status==="fulfilled" ? [...checks.value] : ["Payout and delivery checks"];
  if (!comparison) unavailable.push("Route comparison and basket check");
  const candidates:Candidate[] = [];
  if (data.pending) candidates.push({id:"delivery",label:"Track your current delivery",
    evidence:deliveryStateLabel[data.pending.state]+". Check the existing transfer before sending again.",href:"#agent-delivery"});
  const claimable = data.snapshot?.vaultBalance ?? comparison?.claimable;
  if (claimable && BigInt(claimable)>0n) candidates.push({id:"claim",label:"Review a vault claim",
    evidence:`${usdcLabel(claimable)} is already available in the Base vault.`,href:"#vault-balance-title"});
  const ready = comparison?.positions.filter(position=>reviewableVaultCredit(position)!==null) ?? [];
  if (ready.length && !data.pending) {
    const sources = new Intl.ListFormat("en").format([...new Set(ready.map(position=>settlementNetworks[position.network]))]);
    candidates.push({id:"settlement",label:"Compare ready routes",
      evidence:`${ready.length} ${ready.length===1 ? "route is" : "routes are"} ready for review on ${sources}.`,href:"#settlement-comparison"});
  }
  if (!candidates.length) candidates.push({id:"wait",label:"Review current blockers",
    evidence:comparison ? "No claim or route is ready based on the available checks." : "Route data was unavailable during this review.",
    href:"#settlement-comparison"});
  const preferred = await chooseReviewAction(proof.collector,candidates);
  const chosen = candidates.find(candidate=>candidate.id===preferred);
  const reports:RexReview["reports"] = [];
  if (comparison) reports.push({worker:"buyer",text:comparison.positions.find(position=>position.id==="base-basket")?.reason ?? data.basketNext});
  if (data.decision && checks.status==="fulfilled" && !unavailable.includes("Payout rule")) {
    reports.push({worker:"treasury",text:data.payoutNext});
  }
  if (data.lastDelivery && checks.status==="fulfilled" && !unavailable.includes("Delivery receipt")) {
    reports.push({worker:"delivery",text:data.deliveryNext});
  }
  return {mode:chosen ? "ai" : "rules",action:chosen ?? candidates[0],
    checkedAt:Date.now(),comparison,reports,unavailable};
}
