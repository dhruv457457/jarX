"use client";

import { LoadingGlass } from "./loading-glass";
import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import type { BuyerReview as Review } from "../../lib/buyer";
import type { BuyerResaleActivity } from "../../lib/buyer-resale";

const reasons: Record<Review["state"],string> = {
  empty:"Waiting for the first fee.",
  wait:"The resale estimate falls below the basket price and costs.",
  eligible:"The basket meets the buyer’s price rules. A payout appears after a buyer transaction confirms.",
  terms_changed:"The jar’s release terms need review.",
  quote_unavailable:"A resale quote is unavailable.",
  cost_unavailable:"The network cost could not be estimated.",
  stale:"The chain data is too old. Check again.",
  unfunded:"The buyer wallet needs more Base Sepolia test USDC.",
};
const usdc = (value:string|null) => value === null ? "Unavailable" : formatUnits(BigInt(value),6)+" test USDC";
const transaction = "https://sepolia.basescan.org/tx/";

export function BuyerReview({owner,currentPrice,refresh}: {owner:Address;currentPrice:string|null;refresh:number}) {
  const [review,setReview] = useState<Review|null>(null);
  const [resale,setResale] = useState<BuyerResaleActivity|null>(null);
  const [loaded,setLoaded] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const submitting = useRef(false);
  useEffect(()=>{
    const controller = new AbortController();
    void fetch("/api/workspace/buyer",{headers:{"X-JarX-Account":owner},signal:controller.signal})
      .then(async response=>{
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted && !submitting.current) {
          setReview(previous=>previous && (!result.review || result.review.checkedAt < previous.checkedAt) ? previous : result.review);
          setResale(result.resale);
        }
      })
      .catch(()=>{ if (!controller.signal.aborted) setError("Couldn’t load the buyer decision. Run a check to retry."); })
      .finally(()=>{ if (!controller.signal.aborted) setLoaded(true); });
    return ()=>controller.abort();
  },[owner,refresh]);

  async function check() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/buyer",{method:"POST",headers:{"X-JarX-Account":owner}});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setReview(result.review);
      setResale(result.resale);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t check the basket.");
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section className="payout-activity" aria-labelledby="buyer-review-title">
    <div className="desk-decision-head">
      <h2 id="buyer-review-title" tabIndex={-1}>Basket buyer</h2>
      <button type="button" className="workspace-secondary" onClick={()=>void check()} disabled={busy}>
        {busy ? "Checking prices…" : "Check buyer decision"}
      </button>
    </div>
    {error && <p role="alert" className="setup-error">{error}</p>}
    {!loaded && !error && <LoadingGlass label="Reading buyer decision…" />}
    {loaded && !review && !error && <p className="desk-verdict">Check whether the jar covers the sale price and network costs.</p>}
    {review && currentPrice === null && review.total !== null && <p role="status">Waiting for current sale terms.</p>}
    {review && currentPrice !== null && review.total !== currentPrice && <p role="status">The basket price changed. Check for a fresh buyer decision.</p>}
    {review && review.total === currentPrice && <div aria-live="polite">
      <p className="desk-verdict">{reasons[review.state]}</p>
      <dl className="desk-decision-figures">
        <div><dt>Buffered resale value</dt><dd>{usdc(review.conservativeValue)}</dd></div>
        <div><dt>Price incl. protocol fee</dt><dd>{usdc(review.total)}</dd></div>
        <div><dt>Network cost</dt><dd>{usdc(review.gasCost)}</dd></div>
      </dl>
      <p className="vault-block">Last checked {new Date(review.checkedAt*1000).toLocaleString()} · Base Sepolia block {review.block}</p>
    </div>}
    {resale && <details className="contract-details">
      <summary>Latest buyer resale</summary>
      <p>{resale.state==="sold" ? `The buyer recovered ${usdc(resale.received)} from this lot.`
        : resale.state==="retained_usdc" ? `The lot already held ${usdc(resale.received)}.`
        : resale.holdReason ?? (resale.pending ? "A resale step is awaiting confirmation."
          : `The buyer holds ${formatUnits(BigInt(resale.weth),18)} test WETH for resale.`)}</p>
      <a className="treasury-link" href={transaction+resale.releaseHash} target="_blank" rel="noreferrer">Basket release receipt ↗</a>
      {resale.saleHash && <a className="treasury-link" href={transaction+resale.saleHash} target="_blank" rel="noreferrer">Uniswap resale receipt ↗</a>}
    </details>}
  </section>;
}
