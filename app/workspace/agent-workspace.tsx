"use client";

import { ArrowRight, MessageCircle, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import type { Dashboard } from "../../lib/dashboard";
import { deliveryRoutes, deliveryStateLabel } from "../../lib/delivery-types";
import type { RexReview } from "../../lib/rex-review";
import type { SettlementPosition } from "../../lib/settlement-decision";
import type { TreasuryDecision } from "../../lib/treasury-policy";
import { AgentCrew, crew, crewTabs, type CrewMember } from "./agent-crew";
import { DeliveryAuthorization } from "./delivery-permission";
import { BuyerReview } from "./buyer-review";
import { ManagedJars } from "./managed-jars";
import { MarketChart } from "./market-chart";
import { OperationsChat } from "./operations-chat";
import { SettlementAgent, useSettlementAgent } from "./settlement-agent";
import { TreasuryAgent } from "./treasury-agent";
import styles from "./agent-workspace.module.css";

type Activity = { worker: CrewMember; text: string; time: number };
const usdc = (amount: string) => formatUnits(BigInt(amount), 6) + " test USDC";
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const title = (value: string) => value.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());

function memberForAnchor(anchor: string): CrewMember {
  if (anchor === "treasury-agent-title" || anchor === "managed-jars-title" || anchor === "agent-permissions") return "treasury";
  if (anchor === "buyer-review-title") return "buyer";
  if (anchor === "agent-delivery") return "delivery";
  return "rex";
}

function tabForAnchor(member: CrewMember, anchor: string) {
  const tabs = crewTabs[member];
  return tabs.find(tab => tab.anchor === anchor)?.id ?? tabs[0]?.id ?? "";
}

const deliverySteps = [
  { id: "source", label: "Source transaction" },
  { id: "attestation", label: "Circle attestation" },
  { id: "destination", label: "Destination mint" },
] as const;

function deliveryStepState(state: string, step: (typeof deliverySteps)[number]["id"]) {
  if (state === "source_failed") return step === "source" ? "failed" : "pending";
  if (step === "source") return state === "source_pending" ? "pending" : "confirmed";
  if (step === "attestation") return state === "source_pending" ? "pending"
    : state === "waiting_attestation" ? "pending" : "confirmed";
  return state === "delivered" ? "confirmed" : "pending";
}

export function AgentWorkspace({ owner, vault, active, anchor, data, revision, canReviewClaim, onReviewPayout, onReviewSettlement, onChecked }: {
  owner: Address; vault: Address; active: boolean; anchor: string; data: Dashboard | null; revision: number;
  canReviewClaim: boolean; onReviewPayout: (decision: TreasuryDecision) => void;
  onReviewSettlement: (position: SettlementPosition) => void;
  onChecked: () => void;
}) {
  const member = memberForAnchor(anchor);
  const tab = tabForAnchor(member, anchor);
  const state = useSettlementAgent(owner, active);
  const [selection, setSelection] = useState<string>();
  const [rexActivity, setRexActivity] = useState<Activity[]>([]);
  const [review, setReview] = useState<RexReview | null>(null);
  const [running, setRunning] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [showAllActivity, setShowAllActivity] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const { decision } = state;
  const delivery = data?.pending ?? data?.lastDelivery;
  const route = delivery && deliveryRoutes[delivery.route ?? "base-ethereum"];
  const activity = [...rexActivity];

  if (data?.basket) activity.push({ worker: "buyer", time: data.basket.checkedAt * 1000, text: data.basketNext });
  if (data?.decision) activity.push({ worker: "treasury", time: data.decision.checkedAt * 1000, text: data.payoutNext });
  if (delivery) activity.push({ worker: "delivery", time: Date.parse(delivery.updatedAt), text: deliveryStateLabel[delivery.state] });
  if (review) activity.push({ worker: "rex", time: review.checkedAt, text: review.action.evidence });
  const newest = activity.filter(event => Number.isFinite(event.time)).sort((left, right) => right.time - left.time);
  const times: Partial<Record<CrewMember, number>> = {};
  for (const event of newest) times[event.worker] ??= event.time;
  const status: Record<CrewMember, string> = {
    rex: review ? "Latest review ready" : "Ready to review",
    treasury: data?.decision ? title(data.decision.state) : "No payout check yet",
    buyer: data?.basket ? title(data.basket.state) : "No buyer check yet",
    delivery: delivery ? deliveryStateLabel[delivery.state] : "No deliveries yet",
  };
  const events = showAllActivity ? newest : newest.slice(0, 4);
  const reviewing = member === "rex" && tab === "review";

  async function runReview() {
    if (request.current) return;
    if (!reviewing) window.location.hash = "agent-rex";
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    setReviewError("");
    try {
      const response = await fetch("/api/workspace/operations", {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json", "X-JarX-Account": owner },
        body: JSON.stringify({ action: "review" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (controller.signal.aborted) return;
      const report: RexReview = result.review;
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

  const tabs = crewTabs[member];
  return <div className={styles.workspace}>
    <header className={styles.header}>
      <h1>Agents</h1>
      <button className="workspace-primary" type="button" disabled={running} onClick={() => void runReview()}>
        <RotateCw size={15}/>{running ? "Rex is checking…" : "Run treasury review"}
      </button>
    </header>
    {reviewError && <p className="setup-error" role="alert">{reviewError}</p>}

    <div className={styles.layout}>
      <AgentCrew selected={member} working={active && running} status={status} times={times}/>
      <div className={styles.detail}>
        {!reviewing && <a className={styles.askRex} href="#agent-rex"><MessageCircle size={14}/> Ask Rex</a>}
        {tabs.length > 0 && <nav className={styles.tabs} aria-label={`${crew[member].name} views`}>
          {tabs.map(item => <a key={item.id} href={"#"+item.anchor}
            aria-current={tab===item.id ? "page" : undefined}>{item.label}</a>)}
        </nav>}

        {member === "rex" && tab === "review" && <section id="agent-rex" className={styles.status} aria-label="Treasury review" aria-live="polite">
          <div className={styles.statusHead}>
            <h2>{review ? "Latest treasury review" : "Treasury review"}</h2>
            {review && <span className={styles.chip} data-state="confirmed">{review.mode === "ai" ? "AI-prioritized" : "Rule-based"}</span>}
          </div>
          {review ? <>
            <p className={styles.statusText}>{review.action.evidence}</p>
            <div className={styles.statusMeta}>
              <time dateTime={new Date(review.checkedAt).toISOString()}>{clock.format(review.checkedAt)}</time>
              <a href={review.action.href}>{review.action.label} <ArrowRight size={14}/></a>
            </div>
            {review.reports.length > 0 && <details className={styles.secondary}>
              <summary>Checks used in this review</summary>
              <ul>{review.reports.map(report => <li key={report.worker+":"+report.text}><strong>{crew[report.worker].name}</strong> {report.text}</li>)}</ul>
            </details>}
            {review.unavailable.length > 0 && <p className={styles.meta}>Unavailable checks · {review.unavailable.join(", ")}</p>}
          </> : <>
            <p className={styles.statusText}>Rex checks your routes, payout rule, basket, and any pending delivery, then suggests a next step.</p>
            <div className={styles.statusMeta}><span className={styles.meta}>No review yet</span></div>
          </>}
        </section>}

        <div hidden={!reviewing}>
          <OperationsChat owner={owner} vault={vault} position={selection}
            onDecision={position => { setSelection(position); state.sync(); }}
            onAnswer={answer => setRexActivity(previous => [{ worker: "rex" as const, time: answer.answeredAt, text: answer.text }, ...previous].slice(0, 6))}/>
        </div>

        {active && member === "rex" && tab === "settlement" && <>
          <SettlementAgent state={state} selection={selection} onSelect={setSelection} onReview={onReviewSettlement}/>
          <section className={styles.specialist} aria-label="Settlement authorization">
            <h2>Delivery permissions</h2>
            <DeliveryAuthorization owner={owner} route="ethereum-base" vault={vault}/>
          </section>
        </>}

        {active && member === "rex" && tab === "prices" && <section id="agent-prices" className={styles.priceView} aria-label="Prices and risk">
          <MarketChart visible showPriceList headingId="agent-market-title"/>
          <div className={styles.specialist}>
            <h2>Settlement risk</h2>
            <p>{decision ? `The route check used a ${decision.costBps/100}% maximum cost for delivery and conversion.` : "Checking current delivery and conversion costs…"}</p>
            <a href="#settlement-comparison">Review route costs <ArrowRight size={14}/></a>
          </div>
        </section>}

        {active && member === "buyer" && <div className={styles.specialist}>
          <BuyerReview owner={owner} currentPrice={data?.snapshot?.total ?? null} refresh={revision+Math.floor((decision?.checkedAt ?? 0)/1000)}/>
          <p>A funded buyer can purchase and resell within its configured spending limits. The buyer check updates the decision and leaves the purchase to the worker.</p>
          <a href="#basket-sale">Review basket sale terms <ArrowRight size={14}/></a>
        </div>}

        {active && member === "treasury" && <>
          {tab === "payout" && <section className={styles.status} aria-label="Payout status" aria-live="polite">
            <div className={styles.statusHead}>
              <h2>Payout status</h2>
              {data?.decision && <span className={styles.chip} data-state={data.decision.state}>{title(data.decision.state)}</span>}
            </div>
            <p className={styles.statusText}>{data ? data.payoutNext : "Reading the payout rule…"}</p>
            <div className={styles.statusMeta}>
              {data?.decision && <time dateTime={new Date(data.decision.checkedAt*1000).toISOString()}>{clock.format(data.decision.checkedAt*1000)}</time>}
              <a href="#managed-jars-title">Manage jar authorization <ArrowRight size={14}/></a>
            </div>
          </section>}
          {tab === "payout" && <TreasuryAgent owner={owner} refresh={revision} canReview={canReviewClaim} onReview={onReviewPayout}/>}
          {tab === "jars" && <ManagedJars owner={owner} active={active && member === "treasury"}/>}
          {tab === "permissions" && <section id="agent-permissions" className={styles.specialist} aria-labelledby="agent-permissions-title">
            <h2 id="agent-permissions-title" tabIndex={-1}>Delivery permissions</h2>
            <p>Only the owner can grant or revoke the operator’s cross-chain delivery allowance.</p>
            <DeliveryAuthorization owner={owner} initiallyOpen/>
          </section>}
        </>}

        {member === "delivery" && <section id="agent-delivery" className={styles.specialist} aria-labelledby="agent-delivery-title">
          <h2 id="agent-delivery-title" tabIndex={-1}>Latest USDC delivery</h2>
          {delivery && route ? <>
            <p className={styles.routeLine}>{route.sourceName} → {route.destinationName}</p>
            <div className={styles.statusHead}>
              <strong>{deliveryStateLabel[delivery.state]}</strong>
              <time className={styles.meta} dateTime={delivery.updatedAt}>{clock.format(Date.parse(delivery.updatedAt))}</time>
            </div>
            <ol className={styles.steps} aria-label="Delivery steps">
              {deliverySteps.map(step => {
                const stepState = deliveryStepState(delivery.state, step.id);
                return <li key={step.id} data-state={stepState}>
                  <span aria-hidden="true">{stepState === "confirmed" ? "✓" : stepState === "failed" ? "!" : "·"}</span>
                  <strong>{step.label}</strong>
                  <small>{stepState === "confirmed" ? "Confirmed" : stepState === "failed" ? "Failed" : "Pending"}</small>
                </li>;
              })}
            </ol>
            <dl className={styles.facts}>
              <div><dt>Sent</dt><dd>{usdc(delivery.amount)}</dd></div>
              {delivery.received !== null && <div><dt>Received</dt><dd>{usdc(delivery.received)}</dd></div>}
            </dl>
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

    <details className={styles.activity} open={member === "treasury" && tab === "jars" ? undefined : true}>
      <summary>Crew activity</summary>
      <div className={styles.activityHead}>
        {newest.length > 4 && <button type="button" className="workspace-secondary" onClick={() => setShowAllActivity(value => !value)}>
          {showAllActivity ? "Show less" : `View full history (${newest.length})`}
        </button>}
      </div>
      {newest.length ? <ol className={styles.activityList}>
        {events.map((event, index) => <li key={event.worker+event.time+index}>
          <a href={"#"+crew[event.worker].anchor}>{crew[event.worker].name}</a>
          <time dateTime={new Date(event.time).toISOString()}>{clock.format(event.time)}</time>
          <p>{event.text}</p>
        </li>)}
      </ol> : <p className={styles.meta}>Checks and confirmed transfers will appear here.</p>}
    </details>
  </div>;
}
