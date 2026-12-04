"use client";

import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import type { BuyerReview as Review } from "../../lib/buyer";

const reasons: Record<Review["state"],string> = {
  empty:"Waiting for the first fee.",
  wait:"Waiting. The expected resale falls short after the basket price and the cost allowance.",
  eligible:"The basket meets the buyer’s price rules. A payout appears after a buyer transaction confirms.",
  terms_changed:"The jar’s release terms need review.",
  quote_unavailable:"A resale quote is unavailable.",
  cost_unavailable:"The network cost could not be estimated.",
  stale:"The chain data is too old. Check again.",
  unfunded:"The buyer wallet needs more Base Sepolia test USDC.",
};
const usdc = (value:string|null) => value === null ? "Unavailable" : formatUnits(BigInt(value),6)+" test USDC";

export function BuyerReview({owner,currentPrice,refresh}: {owner:Address;currentPrice:string|null;refresh:number}) {
  const [review,setReview] = useState<Review|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const submitting = useRef(false);
  useEffect(()=>{
    const controller = new AbortController();
    void fetch("/api/workspace/buyer",{headers:{"X-JarX-Account":owner},signal:controller.signal})
      .then(async response=>{
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted && !submitting.current) setReview(previous=>
          previous && (!result.review || result.review.checkedAt < previous.checkedAt) ? previous : result.review);
      })
      .catch(()=>undefined);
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
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t check the basket.");
    } finally { submitting.current = false; setBusy(false); }
  }

  return <section className="payout-activity" aria-labelledby="buyer-review-title">
    <div className="vault-head">
      <div><h3 id="buyer-review-title" tabIndex={-1}>Basket buyer</h3>
        <p>See whether a buyer would pay for the WETH and USDC in your jar.</p></div>
      <button type="button" className="workspace-secondary" onClick={()=>void check()} disabled={busy}>
        {busy ? "Checking prices…" : "Check buyer decision"}
      </button>
    </div>
    {error && <p role="alert" className="setup-error">{error}</p>}
    {review && review.total !== currentPrice && <p role="status">The basket price changed. Check for a fresh buyer decision.</p>}
    {review && review.total === currentPrice && <div aria-live="polite">
      <p>{reasons[review.state]}</p>
      <dl className="treasury-facts">
        <div><dt>Resale estimate after price buffer</dt><dd>{usdc(review.conservativeValue)}</dd></div>
        <div><dt>Basket price including protocol fee</dt><dd>{usdc(review.total)}</dd></div>
        <div><dt>Estimated network costs</dt><dd>{usdc(review.gasCost)}</dd></div>
      </dl>
      <p className="vault-block">Last checked {new Date(review.checkedAt*1000).toLocaleString()} · Base Sepolia block {review.block}</p>
    </div>}
  </section>;
}
