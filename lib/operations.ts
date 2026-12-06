import { formatUnits, type Address } from "viem";
import { buyerReview, checkBuyer } from "./buyer";
import { refreshDelivery } from "./delivery";
import { pendingDeliveryStates } from "./delivery-types";
import { readSettlement } from "./settlement";
import { swapVenues } from "./swap-types";
import { runTreasuryCheck } from "./treasury-agent";
import type { TreasuryProof } from "./treasury-types";
import {
  dailyFees, deliveryHistory, latestBuyerReview, recentSwaps, saveBuyerReview, treasuryAgent,
} from "./workspace-store";

export const historyDays = 30;
export const usdcLabel = (units: string) => formatUnits(BigInt(units),6) + " test USDC";

export async function readOperations(proof: TreasuryProof) {
  const owner = proof.collector;
  const day = Math.floor(Date.now()/86_400_000);
  const [fees,basket,agent,deliveries,latest,snapshot] = await Promise.all([
    dailyFees(owner,(day-historyDays+1)*86400),
    latestBuyerReview(owner),
    treasuryAgent(owner),
    deliveryHistory(owner),
    Promise.all(swapVenues.map(async venue=>{
      const [receipt] = await recentSwaps(owner,venue.chain);
      return receipt ? {chain:venue.chain,...receipt} : null;
    })),
    readSettlement(proof).catch(()=>null),
  ]);
  const {rule,decision} = agent;
  const lastDelivery = deliveries[0] ?? null;
  const lastDelivered = deliveries.find(delivery=>delivery.state==="delivered") ?? null;
  const pending = deliveries.find(delivery=>pendingDeliveryStates.includes(delivery.state)) ?? null;
  const basketState = basket && snapshot?.total === basket.total ? basket : null;
  const payoutNext = !rule ? "Set a payout rule to choose a minimum, limit and destination."
    : !rule.enabled ? "Monitoring is paused."
    : !decision ? "The rule is saved. Run a check to see its first decision."
    : decision.state === "in_transit" ? "A delivery is already in progress."
    : decision.state === "waiting" ? `The checked ${rule.deliveryRecipient ? "wallet" : "vault"} balance is ${usdcLabel(decision.balance)}, below the ${usdcLabel(rule.minimum)} minimum.`
    : decision.expiresAt < Date.now()/1000 ? "The last quote expired. Run a fresh check before reviewing a payout."
    : decision.state === "cost_over_limit" ? `Estimated costs exceed your ${rule.maxCostBps/100}% limit.`
    : decision.state === "cost_unavailable" ? "A reliable cost estimate is unavailable."
    : decision.state === "review" ? `${usdcLabel(decision.amount)} meets your rule. Open the payout controls to review it.`
    : "Monitoring is paused.";
  const basketNext = !snapshot ? "Base Sepolia basket data is temporarily unavailable."
    : snapshot.weth === "0" && snapshot.usdc === "0" ? "Waiting for WETH or USDC to reach the Base jar."
    : snapshot.total === null ? "The current releaser or payout terms need review."
    : !basketState ? "Check whether a buyer would pay the current basket price."
    : basketState.state === "eligible" ? "The selected assets meet the buyer’s price and cost rules."
    : basketState.state === "wait" ? "Estimated resale proceeds fall short of the price, costs or buyer margin."
    : `The latest buyer check is ${basketState.state.replaceAll("_"," ")}.`;
  const deliveryNext = pending ? `Transfer in progress. Latest status is ${pending.state.replaceAll("_"," ")}.`
    : lastDelivery?.state === "delivered" && lastDelivery.received !== null
      ? `${usdcLabel(lastDelivery.received)} reached the destination in the latest delivery.`
      : "There is no verified delivery in progress.";

  return {day,fees,latest,snapshot,basket:basketState,decision,lastDelivery,lastDelivered,pending,payoutNext,basketNext,deliveryNext};
}

export type Operations = Awaited<ReturnType<typeof readOperations>>;

// Refresh the existing decision makers and reconcile a pending receipt. The
// operator worker retains responsibility for execution under on-chain grants.
export async function runOperationsChecks(proof: TreasuryProof, trackDelivery: boolean, checkBasket = true) {
  const owner = proof.collector;
  const [agent,deliveries] = await Promise.all([treasuryAgent(owner),trackDelivery ? deliveryHistory(owner) : []]);
  const pending = deliveries.find(delivery=>pendingDeliveryStates.includes(delivery.state));
  const checks = [
    ...(checkBasket ? [{label:"Basket buyer",run:async()=>saveBuyerReview(owner,buyerReview(await checkBuyer(proof)))}] : []),
    ...(agent.rule?.enabled ? [{label:"Payout rule",run:()=>runTreasuryCheck(proof)}] : []),
    ...(pending ? [{label:"Delivery receipt",run:()=>refreshDelivery(owner,pending.sourceHash,undefined,
      pending.route,pending.route && pending.route!=="base-ethereum" ? proof.vault : undefined)}] : []),
  ];
  const results = await Promise.allSettled(checks.map(check=>check.run()));
  return checks.filter((_,index)=>results[index].status === "rejected").map(check=>check.label);
}
