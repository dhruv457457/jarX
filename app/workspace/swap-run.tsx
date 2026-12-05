"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { formatEther, formatUnits, type Address } from "viem";
import type { SwapRunView } from "../../lib/swap-run";
import { recordingSwapCount, type RecordingChain, type RunPlan } from "../../lib/swap-run-types";
import {baseTestId} from "../../lib/treasury-types";
import {deliveryRoutes,sepoliaId} from "../../lib/delivery-types";

const usdc = (amount: string) => formatUnits(BigInt(amount),6) + " test USDC";

export function useSwapRun(owner:Address,onTreasuryChanged:()=>void,chain:RecordingChain=baseTestId,jar?:Address) {
  const [enabled,setEnabled] = useState(false);
  const [ethereumEnabled,setEthereumEnabled] = useState(false);
  const [inputAsset,setInputAsset] = useState("");
  const [run,setRun] = useState<SwapRunView | null>(null);
  const [history,setHistory] = useState<SwapRunView[]>([]);
  const [preview,setReview] = useState<{plan:RunPlan;reviewed:string}>();
  const review = (preview?.plan.chain ?? baseTestId)===chain &&
    (chain!==sepoliaId || preview?.plan.jar===jar) ? preview : undefined;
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
      setEthereumEnabled(result.ethereumEnabled);
      setInputAsset(result.inputAsset);
      setRun(result.run);
      setHistory(result.history ?? []);
      setPaused(false);
      setError("");
    }).catch(cause=>{
      if (!controller.signal.aborted) setError(cause.message);
    });
    return ()=>controller.abort();
  },[request]);

  useEffect(()=>{
    if (!active || (run?.plan.chain===sepoliaId ? !ethereumEnabled : !enabled) || paused || busy || !run) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async ()=>{
      try {
        const result = await request({action:"advance",id:run.id,chain:run.plan.chain},controller.signal);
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
  },[active,busy,enabled,ethereumEnabled,onTreasuryChanged,paused,request,run]);

  async function submit(action:"preview" | "start" | "stop") {
    setBusy(true);
    setError("");
    try {
      const result = await request({action,id:run?.id,reviewed:review?.reviewed,
        chain:action==="stop" ? run?.plan.chain : chain,jar:action!=="stop" && chain===sepoliaId ? jar : undefined});
      if (result.busy) setError("A transaction check is running. Try again in a moment.");
      if (action === "preview") setReview(result);
      if (result.run) setRun(result.run);
      if (result.history) setHistory(result.history);
      if (action === "start") setReview(undefined);
      setPaused(false);
      if (result.run?.credit && !run?.credit) onTreasuryChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "JarX couldn’t check the swap run.");
    } finally { setBusy(false); }
  }

  function resume() { setError(""); setPaused(false); }
  return {active,busy,enabled:chain===sepoliaId ? ethereumEnabled : enabled,error,history,
    inputAsset:chain===sepoliaId ? "jxUSD" : inputAsset,paused,review,run,submit,resume,chain,jar};
}

export function SwapRunPanel({controller,networkPicker,onReviewJar}: {
  controller:ReturnType<typeof useSwapRun>;networkPicker?:React.ReactNode;onReviewJar:(jar:Address)=>void;
}) {
  const {active,busy,enabled,error,history,inputAsset,paused,review,run,submit,resume,chain,jar} = controller;
  const ethereum = chain===sepoliaId;
  const id = useId();
  return <aside className="desk-swap-run" aria-labelledby={id}>
    <h2 id={id}>Project swap run</h2>
    {networkPicker}
    <p>{ethereum ? "Ethereum Sepolia" : "Base Sepolia"} · Project-funded {enabled ? inputAsset+" trades" : "testnet swaps"}</p>
    {enabled && <p>Each trade pays Circle test USDC into your {ethereum ? "selected Ethereum jar" : "Base fee jar"}.</p>}
    {!enabled && <p>{ethereum ? "The Ethereum project trader and pools need to be configured." : "The recording trader, basket buyer, and pools need to be configured for this treasury."}</p>}
    {enabled && !active && <button disabled={busy || (ethereum && !jar)} onClick={()=>void submit("preview")}>
      {busy ? "Checking…" : run ? "Review next 10 swaps" : "Review 10 swaps"}
    </button>}
    {enabled && !active && !ethereum && <p><a className="treasury-link" href="#basket-sale">Review basket sale price</a></p>}
    {review && !active && <div className="desk-swap-run-review">
      <p>{review.plan.pools.map(pool=>pool.symbol).join(" and ")} · 10 × {review.plan.inputToken
        ? formatUnits(BigInt(review.plan.amount),6) + " jxUSD" : usdc(review.plan.amount)}</p>
      <p>Minimum per trade {review.plan.pools.map((pool,index)=>
        formatUnits(BigInt(review.plan.minimum[index]),6)+" "+pool.symbol).join(" or ")}</p>
      <p>Expected fees {usdc(String(BigInt(review.plan.fee)*BigInt(recordingSwapCount)))}</p>
      {review.plan.chain === sepoliaId ? <p>{review.plan.bridgeFee
        ? <>Current maximum Circle fee {usdc(review.plan.bridgeFee)} for the batch proceeds. Refresh the delivery quote before signing.</>
        : "Circle’s quote is unavailable. You can collect the fees and review delivery later."}</p>
        : review.plan.settlementIssue ? <p role="status">{review.plan.settlementIssue} Fees can still be collected.</p> : <>
        <p>Basket buyer pays {usdc(review.plan.price)}. Vault receives {usdc(review.plan.payout)} after a verified sale.</p>
        <p>Estimated buyer costs {usdc(review.plan.buyerCost)}.</p>
      </>}
      {Boolean(review.plan.allowances?.length) && <div>
        <p>The project trader will renew the following allowances for this batch.</p>
        <ul>{review.plan.allowances?.map(approval=><li key={approval.token+approval.kind}>
          {formatUnits(BigInt(approval.amount),6)} {approval.label} · {approval.kind === "permit" ? "Uniswap Router for two hours" : "Permit2 token allowance"}
        </li>)}</ul>
      </div>}
      <p>Estimated trader gas {formatEther(BigInt(review.plan.estimatedGas))} test ETH.
        {" "}Maximum {formatEther(BigInt(review.plan.gasCap))} test ETH.</p>
      <button disabled={busy} onClick={()=>void submit("start")}>
        {review.plan.chain===sepoliaId || review.plan.settlementIssue ? "Run 10 swaps and collect fees" : "Run 10 swaps and settle"}
      </button>
    </div>}
    {run && <div className="desk-swap-run-activity">
      <p role="status">{runSummary(run)}</p>
      {active && <button disabled={busy || run.stop} onClick={()=>void submit("stop")}>Stop run</button>}
      {active && paused && <button disabled={busy} onClick={resume}>Resume run</button>}
      <RunReceipts run={run} onReviewJar={onReviewJar} />
    </div>}
    {history.length > 0 && <div className="desk-swap-run-activity">
      <h3>Previous runs</h3>
      {history.map(previous=><details key={previous.id}>
        <summary>{previous.startedAt ? new Date(previous.startedAt).toLocaleString() : previous.id.slice(0,8)} · {runSummary(previous)}</summary>
        <RunReceipts run={previous} onReviewJar={onReviewJar} />
      </details>)}
    </div>}
    {error && <p role="alert">{error}</p>}
  </aside>;
}

function runSummary(run:SwapRunView) {
  const fees = run.trades.reduce((sum,trade)=>sum+BigInt(trade.fee),0n);
  return `${run.plan.chain===sepoliaId ? "Ethereum" : "Base"} · ${run.trades.length}/${recordingSwapCount} confirmed · ${usdc(String(fees))} collected · ${run.state}`;
}

function RunReceipts({run,onReviewJar}: {run:SwapRunView;onReviewJar:(jar:Address)=>void}) {
  const ethereum = run.plan.chain===sepoliaId;
  const explorer = ethereum ? deliveryRoutes["ethereum-base"].sourceExplorer : deliveryRoutes["base-ethereum"].sourceExplorer;
  const approvals = run.approvals ?? [], approvalCount = run.plan.allowances?.length ?? 0;
  return <>
      {approvalCount > 0 && <p>Allowances {approvals.length}/{approvalCount} confirmed
        {approvals.map((hash,index)=><a key={hash} href={explorer+hash} target="_blank" rel="noreferrer" aria-label={`Allowance receipt ${index+1}`}>
          {" "}{index+1} ↗
        </a>)}
      </p>}
      {run.reason && <p>{run.reason}</p>}
      {ethereum && run.trades.length > 0 && <p><a className="treasury-link" href="#ethereum-to-base" onClick={()=>onReviewJar(run.plan.jar)}>
        Review Ethereum jar delivery
      </a></p>}
      <ol aria-label="Recording swap receipts">
        {run.pendingHash && <li><a href={explorer+run.pendingHash} target="_blank" rel="noreferrer">Submitted {run.pendingApproval ? "allowance" : "swap"} ↗</a></li>}
        {[...run.trades].reverse().map(trade=><li key={trade.hash}>
          <a href={explorer+trade.hash} target="_blank" rel="noreferrer">{usdc(trade.fee)} to jar ↗</a>
          <span>{formatUnits(BigInt(trade.output),6)} {trade.symbol} · Block {trade.block}</span>
        </li>)}
      </ol>
      {run.releaseHash && run.credit && <p>
        <a href={explorer+run.releaseHash} target="_blank" rel="noreferrer">{usdc(run.credit)} credited to vault ↗</a>
        {" · "}<a href="#vault-balance-title">Review claim</a>
      </p>}
  </>;
}
