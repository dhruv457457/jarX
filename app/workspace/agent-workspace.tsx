"use client";

import { ArrowRight, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import type { Dashboard } from "../../lib/dashboard";
import { deliveryRoutes, deliveryStateLabel } from "../../lib/delivery-types";
import type { RexReview } from "../../lib/rex-review";
import type { SettlementPosition } from "../../lib/settlement-decision";
import type { TreasuryDecision } from "../../lib/treasury-policy";
import { AgentCrew, crew, type CrewMember } from "./agent-crew";
import { DeliveryAuthorization } from "./delivery-permission";
import { BuyerReview } from "./buyer-review";
import { ManagedJars } from "./managed-jars";
import { MarketChart } from "./market-chart";
import { OperationsChat } from "./operations-chat";
import { SettlementAgent, useSettlementAgent } from "./settlement-agent";
import { TreasuryAgent } from "./treasury-agent";
import styles from "./agent-workspace.module.css";

const rexViews = [
  {id:"rex",label:"Review & chat",anchor:"agent-rex"},
  {id:"settlement",label:"Settlement routes",anchor:"settlement-comparison"},
  {id:"prices",label:"Prices & risk",anchor:"agent-prices"},
] as const;
type Activity = { worker:CrewMember; text:string; time:number };
const usdc = (amount:string) => formatUnits(BigInt(amount),6)+" test USDC";
const clock = new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"medium"});

export function AgentWorkspace({owner,vault,active,anchor,data,revision,canReviewClaim,onReviewPayout,onReviewSettlement,onChecked}:{
  owner:Address; vault:Address; active:boolean; anchor:string; data:Dashboard|null; revision:number;
  canReviewClaim:boolean; onReviewPayout:(decision:TreasuryDecision)=>void;
  onReviewSettlement:(position:SettlementPosition)=>void;
  onChecked:()=>void;
}) {
  const member = anchor==="managed-jars-title" ? "treasury"
    : (Object.keys(crew) as CrewMember[]).find(key=>crew[key].anchor===anchor) ?? "rex";
  const view = rexViews.find(item=>item.anchor===anchor)?.id ?? "rex";
  const state = useSettlementAgent(owner,active);
  const [selection,setSelection] = useState<string>();
  const [rexActivity,setRexActivity] = useState<Activity[]>([]);
  const [review,setReview] = useState<RexReview|null>(null);
  const [running,setRunning] = useState(false);
  const [reviewError,setReviewError] = useState("");
  const request = useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const {decision} = state;
  const delivery = data?.pending ?? data?.lastDelivery;
  const route = delivery && deliveryRoutes[delivery.route ?? "base-ethereum"];
  const activity = [...rexActivity];

  if (data?.basket) activity.push({worker:"buyer",time:data.basket.checkedAt*1000,text:data.basketNext});
  if (data?.decision) activity.push({worker:"treasury",time:data.decision.checkedAt*1000,text:data.payoutNext});
  if (delivery) activity.push({worker:"delivery",time:Date.parse(delivery.updatedAt),text:deliveryStateLabel[delivery.state]});
  if (review) activity.push({worker:"rex",time:review.checkedAt,text:review.action.evidence});
  const newest = activity.filter(event=>Number.isFinite(event.time)).sort((left,right)=>right.time-left.time);
  const times:Partial<Record<CrewMember,number>> = {};
  for (const event of newest) times[event.worker] ??= event.time;

  async function runReview() {
    if (request.current) return;
    if (member!=="rex" || view!=="rex") window.location.hash = "agent-rex";
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    setReviewError("");
    try {
      const response = await fetch("/api/workspace/operations",{
        method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json","X-JarX-Account":owner},
        body:JSON.stringify({action:"review"}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (controller.signal.aborted) return;
      const report:RexReview = result.review;
      setReview(report);
      if (report.comparison) state.receive(report.comparison);
      onChecked();
    } catch (error) {
      if (!controller.signal.aborted) setReviewError(error instanceof Error ? error.message : "Rex couldn’t finish the review.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <h1>Agents</h1>
      <button className="workspace-primary" type="button" disabled={running} onClick={()=>void runReview()}>
        <RotateCw size={15}/>{running ? "Rex is checking…" : "Run treasury review"}
      </button>
    </header>

    <AgentCrew selected={member} working={active && running} times={times}/>
    {reviewError && <p className="setup-error" role="alert">{reviewError}</p>}

    <div className={styles.layout}>
      <aside className={styles.sidebar}>
        <section className={styles.feed} aria-labelledby="agent-feed-title">
          <h2 id="agent-feed-title">Crew activity</h2>
          {newest.length ? <ol>
            {newest.slice(0,6).map((event,index)=><li key={event.worker+event.time+index}>
              <a href={"#"+crew[event.worker].anchor}>{crew[event.worker].name}</a>
              <time dateTime={new Date(event.time).toISOString()}>{clock.format(event.time)}</time>
              <p>{event.text}</p>
            </li>)}
          </ol> : <p>Checks and confirmed transfers will appear here.</p>}
        </section>
      </aside>

      <div className={styles.panel}>
        {member==="rex" && <nav className={styles.tools} aria-label="Rex tools">
          {rexViews.map(tool=><a key={tool.id} href={"#"+tool.anchor}
            aria-current={view===tool.id ? "page" : undefined}>{tool.label}</a>)}
        </nav>}
        {member==="rex" && view==="rex" && <section id="agent-rex" className={styles.next} aria-label="Treasury review" aria-live="polite">
          <h2>{review ? "Latest treasury review" : "Treasury review"}</h2>
          {review ? <>
            <p><small>{review.mode==="ai" ? "AI-prioritized" : "Rule-based review"} · {clock.format(review.checkedAt)}</small></p>
            <p>{review.action.evidence}</p>
            <a href={review.action.href}>{review.action.label} <ArrowRight size={14}/></a>
            {review.reports.length>0 && <details>
              <summary>Checks used in this review</summary>
              <ul>{review.reports.map(report=><li key={report.worker+":"+report.text}><strong>{crew[report.worker].name}</strong> {report.text}</li>)}</ul>
            </details>}
            {review.unavailable.length>0 && <p>Unavailable checks · {review.unavailable.join(", ")}</p>}
          </> : <p>Rex checks your routes, payout rule, basket, and any pending delivery, then suggests a next step.</p>}
        </section>}
        {member!=="rex" && review && <p className={styles.returnLink}><a href="#agent-rex">Open latest Rex review</a></p>}

        <div hidden={member!=="rex" || view!=="rex"}>
          <OperationsChat owner={owner} vault={vault} position={selection} onDecision={position=>{setSelection(position);state.sync();}}
            onAnswer={answer=>setRexActivity(previous=>[{worker:"rex" as const,time:answer.answeredAt,text:answer.text},...previous].slice(0,6))}/>
        </div>

        {active && view==="settlement" && <>
          <SettlementAgent state={state} selection={selection} onSelect={setSelection} onReview={onReviewSettlement}/>
          <section className={styles.specialist} aria-label="Settlement authorization">
            <DeliveryAuthorization owner={owner} route="ethereum-base" vault={vault}/>
          </section>
        </>}
        {active && view==="prices" && <section id="agent-prices" className={styles.priceView} aria-label="Prices and risk">
          <MarketChart visible showPriceList headingId="agent-market-title"/>
          <div className={styles.specialist}>
            <h2>Settlement risk</h2>
            <p>{decision ? `The route check used a ${decision.costBps/100}% maximum cost for delivery and conversion.` : "Checking current delivery and conversion costs…"}</p>
            <a href="#settlement-comparison">Review route costs <ArrowRight size={14}/></a>
          </div>
        </section>}
        {active && member==="buyer" && <div className={styles.specialist}>
          <BuyerReview owner={owner} currentPrice={data?.snapshot?.total ?? null} refresh={revision+Math.floor((decision?.checkedAt ?? 0)/1000)}/>
          <p>A funded buyer can purchase and resell within its configured spending limits. The buyer check updates the decision and leaves the purchase to the worker.</p>
          <a href="#basket-sale">Review basket sale terms <ArrowRight size={14}/></a>
        </div>}
        {active && member==="treasury" && <div className={styles.specialist}>
          <TreasuryAgent owner={owner} refresh={revision} canReview={canReviewClaim} onReview={onReviewPayout}/>
          <ManagedJars owner={owner} active={active && member==="treasury"}/>
          <DeliveryAuthorization owner={owner}/>
        </div>}
        {member==="delivery" && <section id="agent-delivery" className={styles.specialist} aria-labelledby="agent-delivery-title">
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
