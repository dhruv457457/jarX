"use client";

import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import type { Operations } from "../../lib/operations";
import { OperationsCharts } from "./operations-charts";
import { OperationsChat } from "./operations-chat";
import { MarketChart } from "./market-chart";
import { RouteReview } from "./route-review";

const endpoint = "/api/workspace/operations";
const amount = (value:string) => formatUnits(BigInt(value),6);

export function TreasuryOperations({owner,revision,onChecked}:{owner:Address;revision:number;onChecked:()=>void}) {
  const [data,setData] = useState<Operations|null>(null);
  const [error,setError] = useState("");
  const [status,setStatus] = useState("");
  const [checking,setChecking] = useState(false);
  const [retry,setRetry] = useState(0);
  const activeCheck = useRef<AbortController|null>(null);
  const version = useRef(0);

  useEffect(()=>()=>activeCheck.current?.abort(),[]);
  useEffect(()=>{
    const controller = new AbortController();
    async function read() {
      if (document.visibilityState === "hidden" || activeCheck.current) return;
      const id = ++version.current;
      try {
        const response = await fetch(endpoint,{headers:{"X-JarX-Account":owner},signal:controller.signal});
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted && id===version.current) {
          setData(body.operations);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted && id===version.current) setError("Treasury activity could not refresh.");
      }
    }
    void read();
    const timer = setInterval(()=>void read(),60_000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[owner,revision,retry]);

  async function check() {
    if (activeCheck.current) return;
    const controller = new AbortController();
    activeCheck.current = controller;
    version.current++;
    setChecking(true);
    setError("");
    setStatus("");
    try {
      const response = await fetch(endpoint,{
        method:"POST",headers:{"Content-Type":"application/json","X-JarX-Account":owner},
        body:JSON.stringify({action:"check"}),signal:controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      if (controller.signal.aborted) return;
      setData(body.operations);
      setStatus(body.unavailable.length ? "Couldn’t refresh: "+body.unavailable.join(", ")+". Other checks finished."
        : "Treasury checks updated.");
      onChecked();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t finish the treasury checks.");
    } finally {
      activeCheck.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  return <section className="treasury-operations" aria-labelledby="treasury-activity">
    <div className="operations-heading">
      <div><h2 id="treasury-activity">Treasury activity</h2>
        {data?.snapshot && <p><a href="#vault-balance-title" className="treasury-link">{amount(data.snapshot.vaultBalance)} test USDC</a> available to claim</p>}
      </div>
      <OperationsChat owner={owner} />
    </div>
    <MarketChart />
    {error && <p role="alert" className="setup-error">{error} <button type="button"
      onClick={()=>setRetry(value=>value+1)}>Retry</button></p>}
    {!data && !error && <p role="status">Loading verified treasury activity…</p>}
    {data && <>
      <OperationsCharts operations={data} />
      <section className="treasury-panel operations-agents" aria-labelledby="operations-agents-title">
        <div className="operations-heading">
          <h3 id="operations-agents-title">Agent activity</h3>
          <button type="button" className="workspace-secondary" disabled={checking}
            onClick={()=>void check()}>{checking ? "Checking treasury…" : "Run treasury checks"}</button>
        </div>
        {status && <p role="status">{status}</p>}
        <ol className="operations-stages">
          <li><a href="#source-workbench-title">Fee collection</a>
            <p>{data.latest.filter(Boolean).length} of 3 sources have verified fee receipts.</p></li>
          <li><a href="#buyer-review-title">Basket buyer</a><p>{data.basketNext}</p></li>
          <li><a href="#treasury-agent-title">Payout rule</a><p>{data.payoutNext}</p></li>
          <li><a href="#delivery-title">Delivery tracker</a><p>{data.deliveryNext}</p></li>
        </ol>
        <RouteReview owner={owner} />
      </section>
    </>}
  </section>;
}
