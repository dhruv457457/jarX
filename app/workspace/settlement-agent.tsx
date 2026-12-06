"use client";

import { ArrowRight, RotateCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import {
  reviewableVaultCredit, settlementNetworks, settlementQuoteExpired, settlementReason, settlementState,
  type SettlementDecision, type SettlementPosition,
} from "../../lib/settlement-decision";
import { NetworkMark } from "./workspace-assets";
import styles from "./settlement-agent.module.css";

const endpoint = "/api/workspace/settlement-comparison";
const labels = {review:"Review",waiting:"Waiting",unavailable:"Unavailable",empty:"No balance"} as const;
const networkIndex = {base:0,ethereum:1,arc:2} as const;
const usdc = (amount:string|null|undefined) => amount == null ? "—" : `${formatUnits(BigInt(amount),6)} test USDC`;
const time = (milliseconds:number) => new Date(milliseconds).toLocaleString(undefined,{dateStyle:"short",timeStyle:"short"});

export function useSettlementAgent(owner:Address,active:boolean) {
  const [decision,setDecision] = useState<SettlementDecision|null>(null);
  const [checking,setChecking] = useState(false);
  const [error,setError] = useState("");
  const [now,setNow] = useState(0);
  const inFlight = useRef<AbortController|null>(null);

  const load = useCallback(async (mode:"auto"|"manual"|"stored") => {
    if (inFlight.current || document.visibilityState==="hidden") return;
    const controller = new AbortController();
    inFlight.current = controller;
    setChecking(true);
    setError("");
    try {
      const headers = {"X-JarX-Account":owner,"Content-Type":"application/json"};
      const signal = controller.signal;
      const response = await fetch(endpoint,mode==="stored" ? {headers,signal}
        : {method:"POST",headers,body:JSON.stringify({mode}),signal});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!controller.signal.aborted) {
        setDecision(previous=>result.decision && (!previous || result.decision.checkedAt>=previous.checkedAt)
          ? result.decision : previous);
        setNow(Date.now());
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t check the settlement routes.");
    } finally {
      if (inFlight.current===controller) {
        inFlight.current = null;
        setChecking(false);
      }
    }
  },[owner]);

  useEffect(()=>{
    if (!active) return;
    const refresh = () => { if (document.visibilityState==="visible") void load("auto"); };
    refresh();
    const quotes = setInterval(refresh,40_000);
    const clock = setInterval(()=>setNow(Date.now()),5_000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      clearInterval(quotes);
      clearInterval(clock);
      document.removeEventListener("visibilitychange",refresh);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  },[active,load]);

  function receive(result:SettlementDecision) {
    setDecision(previous=>previous && previous.checkedAt>result.checkedAt ? previous : result);
    setNow(Date.now());
  }

  return {decision,checking,error,now,receive,refresh:()=>void load("manual"),sync:()=>void load("stored")};
}

export function SettlementAgent({state,selection,onSelect,onReview}:{
  state:ReturnType<typeof useSettlementAgent>; selection?:string; onSelect:(id:string)=>void;
  onReview:(position:SettlementPosition)=>void;
}) {
  const {decision,checking,error,now,refresh} = state;
  const positions = decision?.positions ?? [];
  const selected = positions.find(row=>row.id===selection) ??
    positions.find(row=>settlementState(row,now)==="review") ?? positions[0];
  const staleSelection = selected && settlementQuoteExpired(selected,now);
  const reviewable = !checking && selected && reviewableVaultCredit(selected,now)!==null;
  return <section className={styles.agent} aria-labelledby="settlement-comparison">
    <div className={styles.heading}>
      <div><h2 id="settlement-comparison">Settlement comparison</h2>
        {decision && <small>Checked <time dateTime={new Date(decision.checkedAt).toISOString()}>{time(decision.checkedAt)}</time>
          {" · "}{decision.costBps/100}% cost limit{decision.policyRevision===null ? " (default)" : ""}</small>}
      </div>
      <div className={styles.actions}>
        <button className="workspace-primary" type="button" onClick={refresh} disabled={checking} data-checking={checking}>
          <RotateCw size={15}/>{checking ? "Checking routes…" : "Check routes"}
        </button>
      </div>
    </div>
    {error && <p className="setup-error" role="alert">{error}</p>}
    <div className={styles.body}>
      <div className={styles.comparison} aria-busy={checking}>
        {!decision && <p role="status">{checking ? "Checking current routes…" : "No route comparison yet."}</p>}
        {decision && <>
          <div className={styles.positions}>
            <table>
              <thead><tr><th scope="col">Position</th><th className={styles.wide} scope="col">Route</th>
                <th className={styles.wide} scope="col">Minimum if settled</th><th scope="col">Status</th></tr></thead>
              <tbody>{positions.map(position=>{
                const state = settlementState(position,now);
                const minimum = reviewableVaultCredit(position,now);
                return <tr key={position.id} data-selected={selected?.id===position.id}>
                  <th scope="row"><button className={styles.position} type="button" onClick={()=>onSelect(position.id)} aria-pressed={selected?.id===position.id}>
                    <NetworkMark index={networkIndex[position.network]} />
                    <span className={styles.positionText}>
                      <span>{settlementNetworks[position.network]} · {position.asset}</span>
                      <small>{position.wallet ? "Wallet preview" : position.holding}</small>
                    </span>
                    <span className={styles.compact}>{position.action}
                      {minimum!==null && <small>{usdc(minimum)} minimum</small>}
                    </span>
                  </button></th>
                  <td className={styles.wide}>{position.action}</td>
                  <td className={styles.wide} aria-label={minimum===null ? "No actionable quote" : undefined}>{usdc(minimum)}</td>
                  <td><span className={styles.state} data-state={state}>{settlementQuoteExpired(position,now) ? "Quote expired" : labels[state]}</span></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {selected && <article className={styles.details} aria-label="Selected settlement position">
            <h3>{settlementNetworks[selected.network]} · {selected.asset}</h3>
            <p>{settlementReason(selected,now)}</p>
            {selected.wallet && selected.amount !== null && selected.amount!=="0" &&
              <small>Quote based on {formatUnits(BigInt(selected.amount),selected.decimals)} test {selected.asset} in your wallet.</small>}
            {!staleSelection && (selected.buyer ? <dl className={styles.costs}>
              <div><dt>Vault receives if sold</dt><dd>{usdc(selected.minimum)}</dd></div>
              <div><dt>Buyer pays</dt><dd>{usdc(selected.buyer.price)}</dd></div>
              <div><dt>Buyer’s resale estimate</dt><dd>{usdc(selected.buyer.resale)}</dd></div>
              <div><dt>Buyer’s estimated gas</dt><dd>{usdc(selected.buyer.gas)}</dd></div>
            </dl> : (reviewable || selected.circleCap!==null || selected.sourceCost!==null) && <dl className={styles.costs}>
              {reviewable && <div><dt>Expected vault credit</dt><dd>{usdc(selected.expected)}</dd></div>}
              <div><dt>Circle fee cap</dt><dd>{usdc(selected.circleCap)}</dd></div>
              <div><dt>Estimated source gas</dt><dd>{usdc(selected.sourceCost)}</dd></div>
              {reviewable && <div><dt>Minimum net after source gas</dt><dd>{usdc(selected.net)}</dd></div>}
            </dl>)}
            {settlementState(selected,now)==="waiting" && <p className={styles.wait}>{selected.buyer
              ? "Check again after the jar receives more fees or the sale price changes."
              : "Check again when the balance grows or route costs fall."}</p>}
            <div className={styles.detailsFooter}>
              {selected.block && <small>Source block {selected.block}</small>}
              {reviewable && <button className="workspace-secondary" type="button"
                onClick={()=>{
                  if (settlementQuoteExpired(selected)) refresh();
                  else onReview(selected);
                }}>Review {selected.asset==="Basket" ? "basket sale" : "route"} <ArrowRight size={13}/></button>}
            </div>
          </article>}
        </>}
      </div>
    </div>
  </section>;
}
