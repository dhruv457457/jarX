"use client";

import {useEffect,useState} from "react";
import type {Address} from "viem";
import type {routeReview} from "../../lib/route-review";

export function RouteReview({owner}:{owner:Address}) {
  const [opened,setOpened] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const [error,setError] = useState("");
  const [data,setData] = useState<Awaited<ReturnType<typeof routeReview>>|null>(null);
  useEffect(()=>{
    if (!opened) return;
    const controller = new AbortController();
    void fetch("/api/workspace/route-review",{headers:{"X-JarX-Account":owner},signal:controller.signal}).then(async response=>{
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!controller.signal.aborted) setData(result);
    }).catch(()=>{
      if (!controller.signal.aborted) setError("Couldn’t load route reviews. Try refreshing.");
    });
    return ()=>controller.abort();
  },[owner,opened,attempt]);

  return <details className="contract-details" onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary>Review routes and unexpected assets</summary>
    <div className="payout-activity">
      <button type="button" className="workspace-secondary"
        onClick={()=>{setData(null);setError("");setAttempt(value=>value+1);}}>Refresh route review</button>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Checking network balances and costs…</p>}
      {data && <>
        <ul className="operations-stages">{data.routes.map(route=><li key={route.href}>
          <a href={route.href} onClick={()=>{
            const target=document.querySelector(route.href)?.closest("details");
            if (target) target.open=true;
          }}>{route.name}</a>
          <p><strong>{route.state}.</strong> {route.detail}</p>
        </li>)}</ul>
        <h4>Review Jar</h4>
        {data.review.length ? <ul>{data.review.map(item=><li key={item.chain+item.destination+item.token}>
          <a href={item.href} className="treasury-link" target="_blank" rel="noreferrer">{item.network} · <code>{item.token}</code></a>
          <p>{item.reason}</p>
        </li>)}</ul> : <p>No exceptions in the indexed scan window.</p>}
        <h4>Fee tracking</h4>
        <ul>{data.coverage.map(item=><li key={item.network}>{item.network} · {item.block ? `Scanned through block ${item.block}` : "Waiting for the first background scan"}</li>)}</ul>
      </>}
    </div>
  </details>;
}
