"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { formatEther, formatUnits, type Address } from "viem";
import { arcTestId } from "../../lib/arc-swap";
import type { SwapRunView } from "../../lib/swap-run";
import { recordingSwapCount, type RecordingChain, type RunPlan } from "../../lib/swap-run-types";
import {baseTestId} from "../../lib/treasury-types";
import {deliveryRoutes,sepoliaId,type SourceJarRoute} from "../../lib/delivery-types";

const usdc = (amount: string) => formatUnits(BigInt(amount),6) + " test USDC";

export function useSwapRun(owner:Address,onTreasuryChanged:()=>void,chain:RecordingChain=baseTestId,jar?:Address) {
  const [enabled,setEnabled] = useState(false);
  const [sourceEnabled,setSourceEnabled] = useState({[sepoliaId]:false,[arcTestId]:false});
  const [inputAsset,setInputAsset] = useState("");
  const [run,setRun] = useState<SwapRunView | null>(null);
  const [history,setHistory] = useState<SwapRunView[]>([]);
  const [preview,setReview] = useState<{plan:RunPlan;reviewed:string}>();
  const review = (preview?.plan.chain ?? baseTestId)===chain &&
    (chain===baseTestId || preview?.plan.jar===jar) ? preview : undefined;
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
      setSourceEnabled({[sepoliaId]:result.ethereumEnabled,[arcTestId]:result.arcEnabled});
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
    if (!active || paused || busy || !run) return;
    const chain = run.plan.chain ?? baseTestId;
    if (chain===baseTestId ? !enabled : !sourceEnabled[chain]) return;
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
  },[active,busy,enabled,sourceEnabled,onTreasuryChanged,paused,request,run]);

  async function submit(action:"preview" | "start" | "stop") {
    setBusy(true);
    setError("");
    try {
      const result = await request({action,id:run?.id,reviewed:review?.reviewed,
        chain:action==="stop" ? run?.plan.chain : chain,jar:action!=="stop" && chain!==baseTestId ? jar : undefined});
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
  return {active,busy,enabled:chain===baseTestId ? enabled : sourceEnabled[chain],error,history,
    inputAsset:chain===arcTestId ? "test USDC" : chain===sepoliaId ? "jxUSD" : inputAsset,paused,review,run,submit,resume,chain,jar};
}

const sourceRoute = (chain:RecordingChain|undefined):SourceJarRoute|undefined =>
  chain===arcTestId ? "arc-base" : chain===sepoliaId ? "ethereum-base" : undefined;

export function SwapRunPanel({controller,networkPicker,onReviewJar}: {
  controller:ReturnType<typeof useSwapRun>;networkPicker?:React.ReactNode;onReviewJar:(route:SourceJarRoute,jar:Address)=>void;
}) {
  const {active,busy,enabled,error,history,inputAsset,paused,review,run,submit,resume,chain,jar} = controller;
  const route = sourceRoute(chain);
  const network = deliveryRoutes[route ?? "base-ethereum"].sourceName;
  const gasAsset = chain===arcTestId ? "test USDC" : "test ETH";
  const expectedFees = review ? BigInt(review.plan.fee)*BigInt(recordingSwapCount) : 0n;
  const bridgeFee = review && "bridgeFee" in review.plan && review.plan.bridgeFee ? BigInt(review.plan.bridgeFee) : null;
  const id = useId();
  return <aside className="desk-swap-run" aria-labelledby={id}>
    <h2 id={id}>Project swap run</h2>
    {networkPicker}
    <p>{network} · Project-funded {enabled ? inputAsset+" trades" : "testnet swaps"}</p>
    {enabled && <p>Each trade pays Circle test USDC into your {route ? "selected fee jar" : "Base fee jar"}.</p>}
    {!enabled && <p>{route ? `Configure the ${network} project trader to enable batches.` : "Configure the project trader, basket buyer, and pools to enable batches."}</p>}
    {enabled && !active && <button disabled={busy || Boolean(route && !jar)} onClick={()=>void submit("preview")}>
      {busy ? "Checking…" : run ? "Review next 10 swaps" : "Review 10 swaps"}
    </button>}
    {enabled && !active && !route && <p><a className="treasury-link" href="#basket-sale">Review basket sale price</a></p>}
    {review && !active && <div className="desk-swap-run-review">
      <p>{review.plan.pools.map(pool=>pool.symbol).join(" and ")} · 10 × {review.plan.inputToken
        ? formatUnits(BigInt(review.plan.amount),6) + " jxUSD" : usdc(review.plan.amount)}</p>
      <p>Minimum per trade {review.plan.pools.map((pool,index)=>
        formatUnits(BigInt(review.plan.minimum[index]),6)+" "+pool.symbol).join(" or ")}</p>
      <p>Expected fees {usdc(String(expectedFees))}</p>
      {!("buyer" in review.plan) ? <p>{bridgeFee!==null
        ? <>Current maximum Circle fee {usdc(String(bridgeFee))}.
          {" "}{bridgeFee*100n>expectedFees*2n ? "This exceeds the 2% default delivery limit for this batch alone." : "Refresh the quote before signing."}</>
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
      <p>Estimated trader gas {formatEther(BigInt(review.plan.estimatedGas))} {gasAsset}.
        {" "}Maximum {formatEther(BigInt(review.plan.gasCap))} {gasAsset}.</p>
      <button disabled={busy} onClick={()=>void submit("start")}>
        {!("buyer" in review.plan) || review.plan.settlementIssue ? "Run 10 swaps and collect fees" : "Run 10 swaps and settle"}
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
  const {sourceName} = deliveryRoutes[sourceRoute(run.plan.chain) ?? "base-ethereum"];
  return `${sourceName} · ${run.trades.length}/${recordingSwapCount} confirmed · ${usdc(String(fees))} collected · ${run.state}`;
}

function RunReceipts({run,onReviewJar}: {run:SwapRunView;onReviewJar:(route:SourceJarRoute,jar:Address)=>void}) {
  const route = sourceRoute(run.plan.chain);
  const {sourceExplorer:explorer,sourceName} = deliveryRoutes[route ?? "base-ethereum"];
  const approvals = run.approvals ?? [], approvalCount = run.plan.allowances?.length ?? 0;
  return <>
      {approvalCount > 0 && <p>Allowances {approvals.length}/{approvalCount} confirmed
        {approvals.map((hash,index)=><a key={hash} href={explorer+hash} target="_blank" rel="noreferrer" aria-label={`Allowance receipt ${index+1}`}>
          {" "}{index+1} ↗
        </a>)}
      </p>}
      {run.reason && <p>{run.reason}</p>}
      {route && run.trades.length > 0 && <p><a className="treasury-link" href={route==="arc-base" ? "#arc-to-base" : "#ethereum-to-base"} onClick={()=>onReviewJar(route,run.plan.jar)}>
        Review {sourceName} jar delivery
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
