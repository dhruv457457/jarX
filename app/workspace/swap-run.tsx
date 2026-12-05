"use client";

import { useCallback, useEffect, useState } from "react";
import { formatEther, formatUnits, type Address } from "viem";
import type { SwapRunView } from "../../lib/swap-run";
import { recordingSwapCount, type RunPlan } from "../../lib/swap-run-types";

const explorer = "https://sepolia.basescan.org/tx/";
const usdc = (amount: string) => formatUnits(BigInt(amount),6) + " test USDC";

export function SwapRunPanel({owner,visible,onCredit}: {owner:Address;visible:boolean;onCredit:()=>void}) {
  const [enabled,setEnabled] = useState(false);
  const [run,setRun] = useState<SwapRunView | null>(null);
  const [review,setReview] = useState<{plan:RunPlan;reviewed:string}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [paused,setPaused] = useState(false);
  const active = run?.state === "running" || run?.state === "waiting";

  const request = useCallback(async (body?:object,signal?:AbortSignal)=>{
    const response = await fetch("/api/workspace/swap-run",{
      signal,cache:"no-store",method:body ? "POST" : "GET",
      headers:{"x-jarx-account":owner,"Content-Type":"application/json"},
      body:body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "JarX couldn’t check the swap run.");
    return result;
  },[owner]);

  useEffect(()=>{
    if (!visible) return;
    const controller = new AbortController();
    request(undefined,controller.signal).then(result=>{
      setEnabled(result.enabled);
      setRun(result.run);
      setPaused(false);
      setError("");
    }).catch(cause=>{
      if (!controller.signal.aborted) setError(cause.message);
    });
    return ()=>controller.abort();
  },[visible,request]);

  useEffect(()=>{
    if (!visible || !active || !enabled || paused || busy || !run) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async ()=>{
      try {
        const result = await request({action:"advance",id:run.id},controller.signal);
        if (controller.signal.aborted) return;
        setRun(result.run);
        if (result.run?.credit && !run.credit) onCredit();
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "JarX couldn’t check the swap run.");
        setPaused(true);
      }
    },run.state === "waiting" ? 8000 : 1800);
    return ()=>{ clearTimeout(timer); controller.abort(); };
  },[active,busy,enabled,onCredit,paused,request,run,visible]);

  async function submit(action:"preview" | "start" | "stop") {
    setBusy(true);
    setError("");
    try {
      const result = await request({action,id:run?.id,reviewed:review?.reviewed});
      if (result.busy) setError("A transaction check is running. Try again in a moment.");
      if (action === "preview") setReview(result);
      if (result.run) setRun(result.run);
      if (action === "start") setReview(undefined);
      setPaused(false);
      if (result.run?.credit && !run?.credit) onCredit();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "JarX couldn’t check the swap run.");
    } finally { setBusy(false); }
  }

  const confirmedFees = run?.trades.reduce((sum,trade)=>sum+BigInt(trade.fee),0n) ?? 0n;
  return <aside className="desk-swap-run" aria-labelledby="swap-run-title">
    <h2 id="swap-run-title">Project swap run</h2>
    <p>Base Sepolia · Project-funded testnet swaps</p>
    {!enabled && <p>The recording trader, basket buyer, and pools need to be configured for this treasury.</p>}
    {enabled && !active && <button disabled={busy} onClick={()=>void submit("preview")}>{busy ? "Checking…" : "Review 10 swaps"}</button>}
    {enabled && !active && <p><a className="treasury-link" href="#basket-sale">Review basket sale price</a></p>}
    {review && !active && <div className="desk-swap-run-review">
      <p>{review.plan.pools.map(pool=>pool.symbol).join(" and ")} · 10 × {review.plan.inputToken
        ? formatUnits(BigInt(review.plan.amount),6) + " jxUSD" : usdc(review.plan.amount)}</p>
      <p>Minimum per trade {review.plan.pools.map((pool,index)=>
        formatUnits(BigInt(review.plan.minimum[index]),6)+" "+pool.symbol).join(" or ")}</p>
      <p>Expected fees {usdc(String(BigInt(review.plan.fee)*BigInt(recordingSwapCount)))}</p>
      <p>Basket buyer pays {usdc(review.plan.price)}. Vault receives {usdc(review.plan.payout)} after a verified sale.</p>
      <p>Estimated buyer costs {usdc(review.plan.buyerCost)}. Test ETH gas limits {formatEther(BigInt(review.plan.gasCap))} for swaps and {formatEther(BigInt(review.plan.buyerGasCap))} for the sale.</p>
      <button disabled={busy} onClick={()=>void submit("start")}>Run 10 swaps and settle</button>
    </div>}
    {run && <div className="desk-swap-run-activity">
      <p role="status">{run.trades.length}/{recordingSwapCount} confirmed · {usdc(String(confirmedFees))} collected · {run.state}</p>
      {run.reason && <p>{run.reason}</p>}
      {active && <button disabled={busy || run.stop} onClick={()=>void submit("stop")}>Stop run</button>}
      {active && paused && <button disabled={busy} onClick={()=>{setError("");setPaused(false);}}>Resume run</button>}
      <ol aria-label="Recording swap receipts">
        {run.pendingHash && <li><a href={explorer+run.pendingHash} target="_blank" rel="noreferrer">Submitted swap ↗</a></li>}
        {[...run.trades].reverse().map(trade=><li key={trade.hash}>
          <a href={explorer+trade.hash} target="_blank" rel="noreferrer">{usdc(trade.fee)} to jar ↗</a>
          <span>{formatUnits(BigInt(trade.output),6)} {trade.symbol} · Block {trade.block}</span>
        </li>)}
      </ol>
      {run.releaseHash && run.credit && <p>
        <a href={explorer+run.releaseHash} target="_blank" rel="noreferrer">{usdc(run.credit)} credited to vault ↗</a>
        {" · "}<a href="#vault-balance-title">Review claim</a>
      </p>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </aside>;
}
