"use client";

import { LoadingGlass } from "./loading-glass";
import {useEffect,useState,type FormEvent} from "react";
import {formatUnits,type Address} from "viem";
import type {TreasuryDecision,TreasuryRule} from "../../lib/treasury-policy";

type AgentRead = {rule:TreasuryRule|null;decision:TreasuryDecision|null};
const reasons:Record<TreasuryDecision["state"],string> = {
  paused:"Monitoring is paused.",
  waiting:"Waiting for the vault to reach your minimum.",
  cost_unavailable:"The cost couldn’t be estimated.",
  cost_over_limit:"Estimated costs exceed your limit.",
  review:"This payout meets your rule and is ready for wallet review.",
  in_transit:"A delivery is already in transit. Check its receipts before sending again.",
};
const endpoint = "/api/workspace/treasury-agent";

export function TreasuryAgent({owner,refresh,canReview,onReview}:{
  owner:Address;refresh:number;canReview:boolean;onReview:(decision:TreasuryDecision)=>void;
}) {
  const [data,setData] = useState<AgentRead|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [loadError,setLoadError] = useState(false);
  const [notice,setNotice] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    async function refresh() {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch(endpoint,{headers:{"X-JarX-Account":owner},signal:controller.signal});
        if (!response.ok) throw new Error();
        const result:AgentRead = await response.json();
        if (controller.signal.aborted) return;
        setLoadError(false);
        setData(previous=>{
          if ((previous?.rule?.revision ?? 0) > (result.rule?.revision ?? 0)) return previous;
          if (previous?.rule?.revision === result.rule?.revision &&
              (previous?.decision?.checkedAt ?? 0) > (result.decision?.checkedAt ?? 0)) return previous;
          return result;
        });
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    void refresh();
    const timer = setInterval(()=>void refresh(),30_000);
    return ()=>{ controller.abort(); clearInterval(timer); };
  },[owner,refresh]);

  async function run(body:Record<string,unknown>,review=false) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint,{
        method:"POST",headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},body:JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setData(result);
      if (body.action === "save") setNotice(result.rule.enabled ? "Payout rule saved." : "Monitoring paused.");
      if (review && result.decision?.state === "review") onReview(result.decision);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The agent check couldn’t finish.");
    } finally { setBusy(false); }
  }

  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run({action:"save",enabled:true,revision:data?.rule?.revision ?? 0,
      minimum:form.get("minimum"),maximum:form.get("maximum"),costPercent:form.get("costPercent"),deliveryRecipient:form.get("deliveryRecipient")});
  }

  const rule = data?.rule;
  const decision = data?.decision;
  return <section className="payout-activity" aria-labelledby="treasury-agent-title">
    <div className="desk-decision-head">
      <h2 id="treasury-agent-title" tabIndex={-1}>Treasury agent</h2>{rule?.enabled && <button type="button" className="workspace-secondary" disabled={busy}
      onClick={()=>void run({action:"check"})}>Check payout rule</button>}</div>
    {!data && !loadError && <LoadingGlass label="Reading payout rule…" />}
    {data && !decision && <p className="desk-verdict">{rule?.enabled ? "Check the saved rule to evaluate a payout." : "Set a payout rule to monitor your USDC balance."}</p>}
    {decision && <div aria-live="polite">
      <p className="desk-verdict">{decision.state === "waiting" && decision.delivery ? "Waiting for the Base wallet to reach your minimum. Claim any released USDC from your vault first." : reasons[decision.state]}</p>
      <dl className="desk-decision-figures">
        <div><dt>{decision.delivery ? "Base wallet balance at check" : "Vault balance at check"}</dt><dd>{formatUnits(BigInt(decision.balance),6)} test USDC</dd></div>
        {rule?.minimum && <div><dt>Payout minimum</dt><dd>{formatUnits(BigInt(rule.minimum),6)} test USDC</dd></div>}
        {decision.gasCost !== null && <div><dt>Estimated network cost</dt><dd>{formatUnits(BigInt(decision.gasCost),6)} test USDC</dd></div>}
        {decision.delivery?.circleFee && <div><dt>Maximum Circle fee</dt><dd>{formatUnits(BigInt(decision.delivery.circleFee),6)} test USDC</dd></div>}
        {decision.state === "review" && <div><dt>{decision.delivery ? "Suggested delivery" : "Suggested claim"}</dt><dd>{formatUnits(BigInt(decision.amount),6)} test USDC</dd></div>}
      </dl>
      <p className="vault-block">Last checked {new Date(decision.checkedAt*1000).toLocaleString()} · Base Sepolia block {decision.block}</p>
      {decision.state === "review" && (decision.delivery || canReview) && <button type="button" className="workspace-primary" disabled={busy}
        onClick={()=>void run({action:"check"},true)}>{decision.delivery ? "Review agent’s delivery" : "Review agent’s claim"}</button>}
      {decision.state === "in_transit" && <a href="#delivery-title" className="treasury-link">View delivery receipts</a>}
    </div>}
    {error && <p className="setup-error" role="alert">{error}</p>}
    {loadError && <p role="status">Couldn’t refresh the payout rule. JarX will retry.</p>}
    {notice && <p role="status">{notice}</p>}
    {data && <details className="contract-details">
      <summary>{rule?.enabled ? "Edit payout rule" : "Set payout rule"}</summary>
      <form key={rule?.revision ?? 0} onSubmit={save} className="agent-rule swap-form">
        <div className="agent-rule-fields">
          <label>Minimum balance (test USDC)<input name="minimum" inputMode="decimal" defaultValue={rule ? formatUnits(BigInt(rule.minimum),6) : "5"} required /></label>
          <label>Maximum per payout (test USDC)<input name="maximum" inputMode="decimal" defaultValue={rule ? formatUnits(BigInt(rule.maximum),6) : "25"} required /></label>
          <label>Maximum estimated cost (%)<input name="costPercent" inputMode="decimal" defaultValue={rule ? formatUnits(BigInt(rule.maxCostBps),2) : "2"} required /></label>
        </div>
        <label>Ethereum Sepolia recipient (optional)<input name="deliveryRecipient" defaultValue={rule?.deliveryRecipient??""} autoComplete="off" spellCheck={false} /></label>
        <p>Set a recipient to monitor delivery from your Base wallet. Leave it blank to monitor claims from the vault.</p>
        <div className="vault-actions">
          <button type="submit" className="workspace-primary" disabled={busy}>Save payout rule</button>
          {rule?.enabled && <button type="button" disabled={busy} onClick={()=>void run({
            action:"save",revision:rule.revision,enabled:false,minimum:formatUnits(BigInt(rule.minimum),6),
            maximum:formatUnits(BigInt(rule.maximum),6),costPercent:formatUnits(BigInt(rule.maxCostBps),2),deliveryRecipient:rule.deliveryRecipient,
          })}>Pause monitoring</button>}
        </div>
      </form>
    </details>}
  </section>;
}
