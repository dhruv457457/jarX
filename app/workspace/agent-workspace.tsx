"use client";

import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { formatUnits, type Address } from "viem";
import type { Dashboard } from "../../lib/dashboard";
import { deliveryRoutes, deliveryStateLabel } from "../../lib/delivery-types";
import { estimatedIncoming, settlementState, type SettlementPosition } from "../../lib/settlement-decision";
import type { TreasuryDecision } from "../../lib/treasury-policy";
import { DeliveryAuthorization } from "./delivery-permission";
import { BuyerReview } from "./buyer-review";
import { MarketChart } from "./market-chart";
import { OperationsChat } from "./operations-chat";
import { SettlementAgent, useSettlementAgent } from "./settlement-agent";
import { TreasuryAgent } from "./treasury-agent";
import styles from "./agent-workspace.module.css";

const agents = {
  rex: { name:"Rex", role:"Coordinator", anchor:"agent-rex", description:"See what needs your attention and ask about your treasury." },
  settlement: { name:"Settlement", role:"Routes", anchor:"settlement-comparison", description:"Compare the minimum USDC each route can deliver to your vault." },
  prices: { name:"Price & risk", role:"Market data", anchor:"agent-prices", description:"Inspect daily market prices. Execution uses separate testnet quotes and cost limits." },
  buyer: { name:"Basket buyer", role:"Jar sales", anchor:"buyer-review-title", description:"Checks whether resale covers the jar price, fees, and buyer margin." },
  treasury: { name:"Treasury agent", role:"Payouts", anchor:"treasury-agent-title", description:"Applies your payout rule to the balance and estimated network costs." },
  delivery: { name:"Delivery tracker", role:"Cross-chain USDC", anchor:"agent-delivery", description:"Follows transfers from source confirmation through Circle attestation and destination credit." },
} as const;

type Agent = keyof typeof agents;
type Activity = { agent:Agent; text:string; time:number };
const usdc = (amount:string) => formatUnits(BigInt(amount),6)+" test USDC";
const clock = new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"medium"});

function Dinosaur({agent}:{agent:Agent}) {
  return <span className={styles.dinosaur} data-agent={agent} aria-hidden="true">
    <span className={styles.silhouette}/><span className={styles.eye}/><span className={styles.detail}/>
  </span>;
}

export function AgentWorkspace({owner,vault,active,anchor,data,revision,canReviewClaim,onReviewPayout,onReviewSettlement}:{
  owner:Address; vault:Address; active:boolean; anchor:string; data:Dashboard|null; revision:number;
  canReviewClaim:boolean; onReviewPayout:(decision:TreasuryDecision)=>void;
  onReviewSettlement:(position:SettlementPosition)=>void;
}) {
  const agent = (Object.keys(agents) as Agent[]).find(key=>agents[key].anchor===anchor) ?? "rex";
  const state = useSettlementAgent(owner,active);
  const [selection,setSelection] = useState<string>();
  const [rexActivity,setRexActivity] = useState<Activity[]>([]);
  const {decision,now,checking,error} = state;
  const claimable = data?.vault?.amount ?? decision?.claimable;
  const projected = decision && estimatedIncoming(decision,now);
  const ready = decision?.positions.filter(position=>settlementState(position,now)==="review") ?? [];
  const eligibleJars = ready.filter(position=>!position.wallet);
  const balanceNote = projected != null ? usdc(projected)
    : decision ? "Waiting for an eligible jar route" : "Checking jar routes";
  const jarCounts = decision?.positions.filter(position=>!position.wallet).reduce((counts,position)=>{
    counts[settlementState(position,now)]++;
    return counts;
  },{review:0,waiting:0,unavailable:0,empty:0});
  const jarNote = jarCounts && [
    jarCounts.waiting ? jarCounts.waiting+" waiting for better terms" : null,
    jarCounts.unavailable ? jarCounts.unavailable+" need an up-to-date quote" : null,
    jarCounts.empty ? jarCounts.empty+" with no balance" : null,
  ].filter(Boolean).join(" · ");
  const delivery = data?.pending ?? data?.lastDelivery;
  const route = delivery && deliveryRoutes[delivery.route ?? "base-ethereum"];
  const activity = [...rexActivity];

  if (decision) activity.push({agent:"settlement",time:decision.checkedAt,
    text:`Compared ${decision.positions.length} positions. ${ready.length} ready to review, including ${eligibleJars.length} from fee jars.`});
  if (data?.basket) activity.push({agent:"buyer",time:data.basket.checkedAt*1000,text:data.basketNext});
  if (data?.decision) activity.push({agent:"treasury",time:data.decision.checkedAt*1000,text:data.payoutNext});
  if (delivery) activity.push({agent:"delivery",time:Date.parse(delivery.updatedAt),text:deliveryStateLabel[delivery.state]});

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div><h1>Agents</h1><p>Review fees, settlement, and payouts with Rex.</p></div>
      <span className={styles.status} data-error={Boolean(error)}>
        <span/>{checking ? "Checking routes" : error ? "Route check unavailable" : decision ? "Automatic route checks on" : "Waiting for first check"}
      </span>
    </header>

    <div className={styles.summary}>
      <div><span>Available to claim</span><strong>{claimable == null ? "Balance unavailable" : usdc(claimable)}</strong>
        <a href="#vault-balance-title">{claimable && BigInt(claimable)>0n ? "Review claim" : "Open payout vault"} <ArrowRight size={14}/></a></div>
      <div><span>Projected jar proceeds</span><strong>{balanceNote}</strong>
        <small>{jarNote || (ready.some(position=>position.wallet) ? "Wallet routes have separate estimates." : "Estimates use eligible fee jar routes.")}</small></div>
    </div>

    <nav className={styles.chooser} aria-label="Choose an agent">
      {(Object.keys(agents) as Agent[]).map(key=><a key={key} href={"#"+agents[key].anchor}
        aria-label={agents[key].name} aria-current={agent===key ? "page" : undefined}>
        <Dinosaur agent={key}/><span><strong>{agents[key].name}</strong><small>{agents[key].role}</small></span>
      </a>)}
    </nav>

    <div className={styles.layout}>
      <aside className={styles.sidebar}>
        <div className={styles.profile} key={agent} data-agent={agent}>
          <Dinosaur agent={agent}/>
          <strong>{agents[agent].name}</strong>
          <p>{agents[agent].description}</p>
        </div>
        <section className={styles.feed} aria-labelledby="agent-feed-title">
          <h2 id="agent-feed-title">Latest agent activity</h2>
          {activity.length ? <ol>
            {activity.filter(event=>Number.isFinite(event.time)).sort((left,right)=>right.time-left.time).slice(0,6).map((event,index)=><li key={event.agent+event.time+index}>
              <a href={"#"+agents[event.agent].anchor}>{agents[event.agent].name}</a>
              <time dateTime={new Date(event.time).toISOString()}>{clock.format(event.time)}</time>
              <p>{event.text}</p>
            </li>)}
          </ol> : <p>Checks and confirmed transfers will appear here.</p>}
        </section>
      </aside>

      <div className={styles.panel}>
        {agent==="rex" && <section id="agent-rex" className={styles.next}>
          <h2>Next action</h2>
          <p>{claimable && BigInt(claimable)>0n ? "Your Base vault has USDC ready to claim."
            : eligibleJars.length ? "A fee jar has an eligible settlement route."
            : ready.length ? "Your connected wallet has an eligible delivery route."
            : decision ? "No route currently meets the available balance and cost rules." : "Comparing settlement routes…"}</p>
          <a href={claimable && BigInt(claimable)>0n ? "#vault-balance-title" : "#settlement-comparison"}>
            {claimable && BigInt(claimable)>0n ? "Review claim" : "Open settlement comparison"} <ArrowRight size={14}/>
          </a>
        </section>}

        <div hidden={agent!=="rex"}>
          <OperationsChat owner={owner} vault={vault} position={selection} onDecision={position=>{setSelection(position);state.sync();}}
            onAnswer={answer=>setRexActivity(previous=>[{agent:"rex" as const,time:answer.answeredAt,text:answer.text},...previous].slice(0,6))}/>
        </div>

        {active && agent==="settlement" && <>
          <SettlementAgent state={state} selection={selection} onSelect={setSelection} onReview={onReviewSettlement}/>
          <section className={styles.specialist} aria-label="Settlement authorization">
            <DeliveryAuthorization owner={owner} route="ethereum-base" vault={vault}/>
          </section>
        </>}
        {active && agent==="prices" && <section id="agent-prices" aria-label="Price and risk">
          <MarketChart visible showPriceList headingId="agent-market-title"/>
          <div className={styles.specialist}>
            <h2>Settlement risk</h2>
            <p>{decision ? `The route check used a ${decision.costBps/100}% maximum cost for delivery and conversion.` : "Checking current delivery and conversion costs…"}</p>
            <p>{ready.length ? `${ready.length} ${ready.length===1 ? "route is" : "routes are"} ready to review.` : "Each route shows its cost, minimum vault credit, and any reason to wait."}</p>
            <a href="#settlement-comparison">Review route costs <ArrowRight size={14}/></a>
          </div>
        </section>}
        {active && agent==="buyer" && <div className={styles.specialist}>
          <BuyerReview owner={owner} currentPrice={data?.snapshot?.total ?? null} refresh={revision+Math.floor((decision?.checkedAt ?? 0)/1000)}/>
          <a href="#basket-sale">Review basket sale terms <ArrowRight size={14}/></a>
        </div>}
        {active && agent==="treasury" && <div className={styles.specialist}>
          <TreasuryAgent owner={owner} refresh={revision} canReview={canReviewClaim} onReview={onReviewPayout}/>
          <DeliveryAuthorization owner={owner}/>
        </div>}
        {agent==="delivery" && <section id="agent-delivery" className={styles.specialist} aria-labelledby="agent-delivery-title">
          <h2 id="agent-delivery-title">Latest USDC delivery</h2>
          {delivery && route ? <>
            <p>{route.sourceName} → {route.destinationName}</p>
            <strong>{deliveryStateLabel[delivery.state]}</strong>
            <dl><div><dt>Sent</dt><dd>{usdc(delivery.amount)}</dd></div>
              {delivery.received!==null && <div><dt>Received</dt><dd>{usdc(delivery.received)}</dd></div>}</dl>
            <div className={styles.receiptLinks}>
              <a href={route.sourceExplorer+delivery.sourceHash} target="_blank" rel="noreferrer">Source receipt ↗</a>
              {delivery.destinationHash && <a href={route.destinationExplorer+delivery.destinationHash}
                target="_blank" rel="noreferrer">Destination receipt ↗</a>}
            </div>
          </> : <p>{data ? "No USDC delivery has been recorded yet." : "Loading delivery records…"}</p>}
          <a href="#delivery">{delivery ? "Open delivery history" : "Review delivery routes"} <ArrowRight size={14}/></a>
        </section>}
      </div>
    </div>
  </div>;
}
