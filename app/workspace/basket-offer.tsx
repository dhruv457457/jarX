"use client";

import { LoadingGlass } from "./loading-glass";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { isAddressEqual, type Address } from "viem";
import type { TreasuryProof } from "../../lib/treasury-types";
import { JarSettlement } from "./jar-settlement";

export function BasketOffer({seller,buyer}: {seller: Address; buyer: Address}) {
  const [proof,setProof] = useState<TreasuryProof | null>(null);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);
  const [revision,setRevision] = useState(0);
  const refresh = useCallback(()=>setRevision(value=>value+1),[]);
  useEffect(()=>{
    const controller = new AbortController();
    void fetch("/api/workspace/settlement?seller="+seller,{
      headers:{"X-JarX-Account":buyer},signal:controller.signal,
    }).then(async response=>{
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!isAddressEqual(result.proof.collector,seller)) throw new Error("The seller address did not match.");
      if (!controller.signal.aborted) setProof(result.proof);
    }).catch(error=>{
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "The basket is unavailable.");
    });
    return ()=>controller.abort();
  },[seller,buyer,attempt]);

  return <>
    <Link className="workspace-back" href="/workspace">← Your workspace</Link>
    <div className="treasury-title"><h1>Base Sepolia basket sale</h1><p>Seller <code>{seller}</code></p></div>
    {proof ? <JarSettlement proof={proof} buyer={buyer} refresh={revision} onRelease={refresh} />
      : error ? <><p role="alert" className="setup-error">{error}</p>
        <button className="workspace-secondary" type="button" onClick={()=>{setError("");setAttempt(value=>value+1);}}>Try again</button></>
        : <LoadingGlass label="Checking the seller’s fee jar…" />}
  </>;
}
