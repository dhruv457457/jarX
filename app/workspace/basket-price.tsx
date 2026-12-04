"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { formatUnits, isAddressEqual, isHash, type Hex } from "viem";
import { basketPriceCall, parseBasketPrice } from "../../lib/release-types";
import type { TreasuryProof } from "../../lib/treasury-types";
import { useWallet } from "../wallet";

export function BasketPrice({proof,nonce,maxAssets,current,onConfirmed}: {
  proof: TreasuryProof; nonce: string; maxAssets: string; current: string; onConfirmed: () => void;
}) {
  const { sendTreasuryTransaction } = useWallet();
  const id = useId();
  const key = `jarx.basket-price.${proof.collector}.${proof.releaser}`;
  const inFlight = useRef(false);
  const [pending,setPending] = useState<Hex | null>(null);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [price,setPrice] = useState("");
  const [reviewed,setReviewed] = useState<{price: bigint; nonce: string} | null>(null);

  useEffect(()=>{
    try {
      const hash = localStorage.getItem(key);
      if (hash && isHash(hash)) setPending(hash as Hex);
    } catch { /* The wallet retains the transaction. */ }
  },[key]);

  useEffect(()=>{
    if (!pending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function verify() {
      try {
        const response = await fetch("/api/workspace/settlement?price="+pending,{
          headers:{"X-JarX-Account":proof.collector},signal:controller.signal,
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (result.status === "pending") {
          timer = setTimeout(verify,5000);
          return;
        }
        try { localStorage.removeItem(key); } catch { /* The wallet retains the transaction. */ }
        setPending(null);
        setError("");
        setNotice(result.status === "confirmed"
          ? `Sale price of ${formatUnits(BigInt(result.amount),6)} test USDC confirmed.`
          : "The sale price change could not be verified. Check the receipt in 1Shot.");
        onConfirmed();
      } catch {
        if (!controller.signal.aborted) timer = setTimeout(verify,8000);
      }
    }
    void verify();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[key,onConfirmed,pending,proof.collector]);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const units = parseBasketPrice(price);
    if (units === null || units === BigInt(current)) {
      setError("Enter a different positive price with up to six decimals.");
      return;
    }
    setNotice("");
    setError("");
    setReviewed({price:units,nonce});
  }

  async function submit() {
    if (!reviewed || reviewed.nonce !== nonce || pending || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/settlement",{
        method:"POST",headers:{"Content-Type":"application/json","X-JarX-Account":proof.collector},
        body:JSON.stringify({action:"price",price:formatUnits(reviewed.price,6),nonce:reviewed.nonce}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const expected = basketPriceCall(proof,reviewed.price,BigInt(maxAssets));
      if (!isAddressEqual(result.to,expected.to) || result.data !== expected.data) throw new Error("The transaction does not match the reviewed sale price.");
      const hash = await sendTreasuryTransaction(proof.collector,expected.to,expected.data);
      try { localStorage.setItem(key,hash); } catch { /* The wallet retains the transaction. */ }
      setPending(hash);
      setReviewed(null);
      setPrice("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "The wallet request did not complete.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <details className="contract-details">
    <summary>Set basket sale price</summary>
    <form className="swap-recovery" onSubmit={review}>
      <label htmlFor={id}>USDC paid to your vault per sale</label>
      <div className="vault-actions">
        <input id={id} required inputMode="decimal" placeholder={formatUnits(BigInt(current),6)} value={price}
          disabled={busy || Boolean(pending)} onChange={event=>{setPrice(event.target.value);setReviewed(null);}} />
        <button type="submit" disabled={busy || Boolean(pending)}>Review sale price</button>
      </div>
    </form>
    {reviewed && <div className="treasury-action">
      <p>{reviewed.nonce === nonce
        ? `A buyer can release tokens from this jar for ${formatUnits(reviewed.price,6)} test USDC as soon as this price confirms. The price applies to subsequent releases until you change it.`
        : "The jar terms changed. Review the sale price again."}</p>
      <button className="workspace-primary" type="button" onClick={()=>void submit()}
        disabled={busy || reviewed.nonce !== nonce}>{busy ? "Check 1Shot" : "Confirm price in 1Shot"}</button>
    </div>}
    {pending && <p role="status">Checking the price change. <a className="treasury-link" target="_blank" rel="noreferrer"
      href={"https://sepolia.basescan.org/tx/"+pending}>View transaction ↗</a></p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="setup-error">{error}</p>}
  </details>;
}
