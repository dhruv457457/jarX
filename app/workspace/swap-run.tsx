"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { formatEther, formatUnits, type Address } from "viem";
import type { SwapRunView } from "../../lib/swap-run";
import { recordingSwapCount, type RunPlan } from "../../lib/swap-run-types";

const explorer = "https://sepolia.basescan.org/tx/";
const usdc = (amount: string) => formatUnits(BigInt(amount),6) + " test USDC";

export function useSwapRun(owner:Address,onTreasuryChanged:()=>void) {
  const [enabled,setEnabled] = useState(false);
  const [inputAsset,setInputAsset] = useState("");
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
    const controller = new AbortController();
    request(undefined,controller.signal).then(result=>{
      setEnabled(result.enabled);
      setInputAsset(result.inputAsset);
      setRun(result.run);
      setPaused(false);
      setError("");
    }).catch(cause=>{
      if (!controller.signal.aborted) setError(cause.message);
    });
    return ()=>controller.abort();
  },[request]);

  useEffect(()=>{
    if (!active || !enabled || paused || busy || !run) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async ()=>{
      try {
        const result = await request({action:"advance",id:run.id},controller.signal);
        if (controller.signal.aborted) return;
        setRun(result.run);
        if (result.run?.state === "settled" || result.run?.state === "collected") onTreasuryChanged();
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "JarX couldn’t check the swap run.");
        setPaused(true);
      }
    },run.state === "waiting" ? 8000 : 1800);
    return ()=>{ clearTimeout(timer); controller.abort(); };
  },[active,busy,enabled,onTreasuryChanged,paused,request,run]);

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
      if (result.run?.credit && !run?.credit) onTreasuryChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "JarX couldn’t check the swap run.");
    } finally { setBusy(false); }
  }

  function resume() { setError(""); setPaused(false); }
  return {active,busy,enabled,error,inputAsset,paused,review,run,submit,resume};
}

export function SwapRunPanel({controller}: {controller:ReturnType<typeof useSwapRun>}) {
  const {active,busy,enabled,error,inputAsset,paused,review,run,submit,resume} = controller;
  const id = useId();
  const confirmedFees = run?.trades.reduce((sum,trade)=>sum+BigInt(trade.fee),0n) ?? 0n;
  return <aside className="desk-swap-run" aria-labelledby={id}>
    <h2 id={id}>Project swap run</h2>
    <p>Base Sepolia · Project-funded {enabled ? inputAsset+" trades" : "testnet swaps"}</p>
    {enabled && <p>Each trade pays Circle test USDC into your Base fee jar.</p>}
    {!enabled && <p>The recording trader, basket buyer, and pools need to be configured for this treasury.</p>}
    {enabled && !active && <button disabled={busy} onClick={()=>void submit("preview")}>{busy ? "Checking…" : "Review 10 swaps"}</button>}
    {enabled && !active && <p><a className="treasury-link" href="#basket-sale">Review basket sale price</a></p>}
    {review && !active && <div className="desk-swap-run-review">
      <p>{review.plan.pools.map(pool=>pool.symbol).join(" and ")} · 10 × {review.plan.inputToken
        ? formatUnits(BigInt(review.plan.amount),6) + " jxUSD" : usdc(review.plan.amount)}</p>
      <p>Minimum per trade {review.plan.pools.map((pool,index)=>
        formatUnits(BigInt(review.plan.minimum[index]),6)+" "+pool.symbol).join(" or ")}</p>
      <p>Expected fees {usdc(String(BigInt(review.plan.fee)*BigInt(recordingSwapCount)))}</p>
      {review.plan.settlementIssue ? <p role="status">{review.plan.settlementIssue} Fees can still be collected.</p> : <>
        <p>Basket buyer pays {usdc(review.plan.price)}. Vault receives {usdc(review.plan.payout)} after a verified sale.</p>
        <p>Estimated buyer costs {usdc(review.plan.buyerCost)}.</p>
      </>}
      <p>Swap gas limit {formatEther(BigInt(review.plan.gasCap))} test ETH from the project trader.</p>
      <button disabled={busy} onClick={()=>void submit("start")}>
        {review.plan.settlementIssue ? "Run 10 swaps and collect fees" : "Run 10 swaps and settle"}
      </button>
    </div>}
    {run && <div className="desk-swap-run-activity">
      <p role="status">{run.trades.length}/{recordingSwapCount} confirmed · {usdc(String(confirmedFees))} collected · {run.state}</p>
      {run.reason && <p>{run.reason}</p>}
      {active && <button disabled={busy || run.stop} onClick={()=>void submit("stop")}>Stop run</button>}
      {active && paused && <button disabled={busy} onClick={resume}>Resume run</button>}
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
