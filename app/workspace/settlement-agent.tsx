"use client";

import { ArrowRight, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import {
  estimatedIncoming, settlementNetworks, settlementReason, settlementState,
  type SettlementDecision, type SettlementPosition,
} from "../../lib/settlement-decision";
import { OperationsChat } from "./operations-chat";
import styles from "./settlement-agent.module.css";

const endpoint = "/api/workspace/settlement-comparison";
const labels = {review:"Review",waiting:"Waiting",unavailable:"Unavailable",empty:"No balance"} as const;
const usdc = (amount:string|null|undefined) => amount == null ? "—" : `${formatUnits(BigInt(amount),6)} test USDC`;
const time = (seconds:number) => new Date(seconds).toLocaleString(undefined,{dateStyle:"short",timeStyle:"short"});

export function SettlementAgent({owner,vault,claimable,active,chatAnchor,onReview}:{
  owner:Address; vault:Address; claimable?:string; active:boolean; chatAnchor:boolean;
  onReview:(position:SettlementPosition)=>void;
}) {
  const [decision,setDecision] = useState<SettlementDecision|null>(null);
  const [selection,setSelection] = useState<string>();
  const [checking,setChecking] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const [error,setError] = useState("");
  const [chatOpen,setChatOpen] = useState(false);
  const [now,setNow] = useState(0);
  const inFlight = useRef<AbortController|null>(null);
  const chatVisible = chatOpen || chatAnchor;

  useEffect(()=>{
    if (!active) return;
    const timer = setInterval(()=>setNow(Date.now()),5_000);
    return ()=>clearInterval(timer);
  },[active]);
  useEffect(()=>{
    if (!active || loaded) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint,{headers:{"X-JarX-Account":owner},signal:controller.signal});
        if (!response.ok) throw new Error();
        const {decision:stored} = await response.json();
        if (controller.signal.aborted || inFlight.current) return;
        setDecision(stored);
        setNow(Date.now());
        setLoaded(true);
      } catch {
        if (!controller.signal.aborted) setError("Couldn’t load the last comparison. Check again for current routes.");
      }
    }
    void load();
    return ()=>controller.abort();
  },[active,loaded,owner]);
  useEffect(()=>()=>inFlight.current?.abort(),[]);

  async function refresh() {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setChecking(true);
    setError("");
    try {
      const response = await fetch(endpoint,{method:"POST",headers:{"X-JarX-Account":owner},signal:controller.signal});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!controller.signal.aborted) {
        setDecision(result.decision);
        setNow(Date.now());
        setLoaded(true);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t check the settlement routes.");
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  const positions = decision?.positions ?? [];
  const selected = positions.find(row=>row.id===selection) ??
    positions.find(row=>settlementState(row,now)==="review") ?? positions[0];
  const latestBalance = claimable ?? decision?.claimable;

  async function revealDecision(position:string,decisionId?:string) {
    setSelection(position);
    if (!decisionId || decision?.id===decisionId) return;
    try {
      const response = await fetch(endpoint,{headers:{"X-JarX-Account":owner}});
      if (!response.ok) return;
      const {decision:stored} = await response.json();
      if (stored?.id===decisionId) {
        setDecision(stored);
        setNow(Date.now());
        setLoaded(true);
      }
    } catch {
      setError("Couldn’t open that comparison. Check routes again for current data.");
    }
  }

  const staleSelection = selected && selected.expiresAt!==null && selected.expiresAt<=now;
  return <section className={styles.agent} aria-labelledby="settlement-comparison">
    <dl className={styles.metrics}>
      <div><dt>Available to claim</dt><dd>{usdc(latestBalance)}</dd><a href="#vault-balance-title">Open payout vault <ArrowRight size={13}/></a></div>
      <div><dt>Estimated incoming USDC</dt><dd>{usdc(decision ? estimatedIncoming(decision,now) : null)}</dd>
        <small>From positions ready for review. Wallet amounts are chosen separately.</small></div>
    </dl>
    <div className={styles.heading}>
      <div><h2 id="settlement-comparison">Settlement comparison</h2>
        {decision && <small>Checked {time(decision.checkedAt)} · {decision.costBps/100}% cost limit{decision.policyRevision===null ? " (default)" : ""}</small>}
      </div>
      <div className={styles.actions}>
        <button className="workspace-secondary" type="button" onClick={()=>{
          if (chatAnchor) window.location.hash = "agents";
          setChatOpen(!chatVisible);
        }}
          aria-expanded={chatVisible} aria-controls="operations-chat-title">{chatVisible ? "Close Rex" : "Ask Rex"}</button>
        <button className="workspace-primary" type="button" onClick={()=>void refresh()} disabled={checking}>
          <RotateCw size={15}/>{checking ? "Checking routes…" : "Check routes"}
        </button>
      </div>
    </div>
    {error && <p className="setup-error" role="alert">{error}</p>}
    <div className={styles.body} data-chat={chatVisible}>
      <div className={styles.comparison}>
        {!decision && <p role="status">{checking || !loaded && !error ? "Checking for a saved comparison…" :
          "Check routes to compare sale and delivery estimates across your fee positions."}</p>}
        {decision && <>
          <div className={styles.positions}>
            <table>
              <thead><tr><th scope="col">Position</th><th scope="col">Action</th><th scope="col">Minimum vault credit</th><th scope="col">Status</th></tr></thead>
              <tbody>{positions.map(position=>{
                const state = settlementState(position,now);
                return <tr key={position.id} data-selected={selected?.id===position.id}>
                  <th scope="row"><button type="button" onClick={()=>setSelection(position.id)} aria-pressed={selected?.id===position.id}>
                    {settlementNetworks[position.network]} · {position.asset}<small>{position.holding}</small>
                  </button></th>
                  <td>{position.action}</td>
                  <td>{usdc(state==="unavailable" && position.expiresAt!==null && position.expiresAt<=now ? null : position.minimum)}</td>
                  <td><span className={styles.state} data-state={state}>{labels[state]}</span></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {selected && <article className={styles.details} aria-label="Selected settlement position">
            <h3>{settlementNetworks[selected.network]} · {selected.asset}</h3>
            <p>{settlementReason(selected,now)}</p>
            {selected.wallet && selected.amount !== null && <small>Wallet preview uses {formatUnits(BigInt(selected.amount),selected.decimals)} test {selected.asset}. Choose the settlement amount in the wallet flow.</small>}
            <dl className={styles.costs}>
              <div><dt>Expected vault credit</dt><dd>{usdc(staleSelection ? null : selected.expected)}</dd></div>
              <div><dt>Circle fee cap</dt><dd>{usdc(staleSelection ? null : selected.circleCap)}</dd></div>
              <div><dt>Est. source gas</dt><dd>{usdc(staleSelection ? null : selected.sourceCost)}</dd></div>
              <div><dt>Minimum net after source gas</dt><dd>{usdc(staleSelection ? null : selected.net)}</dd></div>
            </dl>
            {selected.buyer && !staleSelection && <p>Buyer pays {usdc(selected.buyer.price)}. Buffered resale value {usdc(selected.buyer.resale)}. Buyer gas {usdc(selected.buyer.gas)}.</p>}
            <p className={styles.wait}>Wait · retain this position and check again when fees or route costs change.</p>
            {selected.block && <small>Source block {selected.block}</small>}
            <div className={styles.actions}>
              {settlementState(selected,now)==="review" && <button className="workspace-secondary" type="button"
                onClick={()=>onReview(selected)}>Open {selected.asset==="Basket" ? "basket sale" : "route"} review <ArrowRight size={13}/></button>}
            </div>
          </article>}
        </>}
      </div>
      <div hidden={!chatVisible}>
        <OperationsChat owner={owner} vault={vault} position={selected?.id} onDecision={revealDecision} />
      </div>
    </div>
  </section>;
}
