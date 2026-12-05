"use client";

import { LoadingGlass } from "./loading-glass";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatEther, formatUnits, isAddressEqual, isHash, type Address, type Hex } from "viem";
import type { TreasuryProof } from "../../lib/treasury-types";
import { basketCall, basketTerms } from "../../lib/release-types";
import { useWallet } from "../wallet";
import { BasketPrice } from "./basket-price";
import Link from "next/link";
import { NetworkMark, TokenMark } from "./workspace-assets";

type Snapshot = {
  block: string;
  weth: string;
  usdc: string;
  vaultBalance: string;
  estimate: string | null;
  payout: string | null;
  total: string | null;
  nonce: string | null;
  maxAssets: string | null;
  balance: string;
  allowance: string;
  claimed: string;
  receipts: { kind: "release" | "claim"; hash: Hex; amount: string }[];
};

const usdc = (amount: string) => formatUnits(BigInt(amount),6) + " test USDC";
const explorer = "https://sepolia.basescan.org/tx/";

function savedRelease(key: string) {
  try {
    const value = localStorage.getItem(key);
    return value && isHash(value) ? value as Hex : null;
  } catch { return null; }
}

export function JarSettlement({ proof, refresh, onRelease, buyer }: {
  proof: TreasuryProof; refresh: number; onRelease: () => void; buyer?: Address;
}) {
  const [data,setData] = useState<Snapshot | null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  const [reload,setReload] = useState(0);
  const [checking,setChecking] = useState(false);
  const [release,setRelease] = useState<{ message: string; hash?: string } | null>(null);
  const [reviewing,setReviewing] = useState(false);
  const [submitting,setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const owner = buyer ?? proof.collector;
  const endpoint = "/api/workspace/settlement" + (buyer ? "?seller="+proof.collector : "");
  const query = buyer ? "&" : "?";
  const key = `jarx.release.${proof.chainId}.${owner}.${proof.jar}`;
  const [pending,setPending] = useState(() => savedRelease(key));
  const approvalKey = key+".approval";
  const [approval,setApproval] = useState(() => savedRelease(approvalKey));
  const { sendTreasuryTransaction } = useWallet();

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(endpoint, {
          headers:{"X-JarX-Account":owner}, signal:controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (!controller.signal.aborted) setData(result);
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError("JarX couldn’t read the jar. Try refreshing.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [owner,refresh,reload,endpoint]);

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function verify() {
      try {
        const response = await fetch(endpoint+query+"release="+pending,{
          headers:{"X-JarX-Account":owner},signal:controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error();
        if (controller.signal.aborted) return;
        if (result.status === "pending") {
          timer = setTimeout(verify,5000);
          return;
        }
        setRelease({hash:pending!,message:result.status === "confirmed"
          ? buyer ? `Basket payment of ${usdc(result.amount)} confirmed. Check the receipt for the tokens you received.`
            : `${usdc(result.amount)} reached your vault. It is available to claim in Overview.`
          : "The transaction did not pay the vault. Check its receipt before retrying."});
        setPending(null);
        setReviewing(false);
        try { localStorage.removeItem(key); } catch { /* The wallet retains the transaction. */ }
        onRelease();
      } catch {
        if (!controller.signal.aborted) timer = setTimeout(verify,8000);
      }
    }
    void verify();
    return () => { controller.abort(); clearTimeout(timer); };
  },[pending,owner,key,onRelease,endpoint,query,buyer]);

  useEffect(() => {
    if (!approval) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function verify() {
      try {
        const response = await fetch(endpoint+query+"approval="+approval,{
          headers:{"X-JarX-Account":owner},signal:controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error();
        if (controller.signal.aborted) return;
        if (result.status === "pending") {
          timer = setTimeout(verify,4000);
          return;
        }
        try { localStorage.removeItem(approvalKey); } catch { /* The wallet retains the transaction. */ }
        setApproval(null);
        setRelease({hash:approval!,message:result.status === "confirmed"
          ? "USDC approved. Review the current basket before paying."
          : "The approval did not confirm. Check the receipt before trying again."});
        setReload(count=>count+1);
      } catch {
        if (!controller.signal.aborted) timer = setTimeout(verify,8000);
      }
    }
    void verify();
    return () => { controller.abort(); clearTimeout(timer); };
  },[approval,approvalKey,owner,endpoint,query]);

  async function buy() {
    if (!data || data.total === null || inFlight.current || pending || approval) return;
    const previousRelease = savedRelease(key);
    const previousApproval = savedRelease(approvalKey);
    if (previousRelease || previousApproval) {
      setPending(previousRelease);
      setApproval(previousApproval);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError("");
    try {
      const action = BigInt(data.allowance) < BigInt(data.total) ? "approve" : "release";
      const response = await fetch(endpoint,{
        method:"POST",headers:{"Content-Type":"application/json","X-JarX-Account":owner},
        body:JSON.stringify({action,terms:basketTerms(data)}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const expected = basketCall({...proof,collector:owner},action,data);
      if (!expected || !isAddressEqual(result.to,expected.to) || result.data !== expected.data) {
        throw new Error("The transaction doesn’t match the terms you reviewed.");
      }
      const hash = await sendTreasuryTransaction(owner,expected.to,expected.data);
      if (action === "approve") {
        try { localStorage.setItem(approvalKey,hash); } catch { /* The wallet retains the transaction. */ }
        setApproval(hash);
      } else {
        try { localStorage.setItem(key,hash); } catch { /* The wallet retains the transaction. */ }
        setPending(hash);
      }
    } catch (error) {
      setRelease({message:error instanceof Error ? error.message : "The wallet request didn’t complete."});
      setReload(count=>count+1);
    } finally { setSubmitting(false); inFlight.current = false; }
  }

  async function checkRelease(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hash = new FormData(event.currentTarget).get("release");
    if (checking || typeof hash !== "string" || !isHash(hash.trim())) return;
    setChecking(true);
    setRelease(null);
    try {
      const response = await fetch("/api/workspace/settlement?release="+hash.trim(), {
        headers:{"X-JarX-Account":owner},
      });
      const result = await response.json();
      if (!response.ok) throw new Error();
      if (result.status === "confirmed") {
        setRelease({ message:`${usdc(result.amount)} reached your vault in this release.`, hash:hash.trim() });
        onRelease();
      } else {
        setRelease({ message:result.status === "pending" ? "Waiting for the Base Sepolia receipt. Check again once it confirms."
          : "This receipt has no verified release payment into your vault." });
      }
    } catch {
      setRelease({ message:"JarX couldn’t check that receipt. Try again." });
    } finally { setChecking(false); }
  }

  const belowPrice = data?.total != null && data.estimate !== null && BigInt(data.estimate) < BigInt(data.total);
  const canReview = data?.total != null && (data.weth !== "0" || data.usdc !== "0");
  const needsApproval = data?.total != null && BigInt(data.allowance) < BigInt(data.total);
  return <section id="jar-settlement" className="treasury-panel jar-settlement" aria-labelledby="jar-settlement-title">
    <div className="desk-basket-head">
      <div><NetworkMark index={0} /><h2 id="jar-settlement-title">{buyer ? "Buy fee basket" : "Base fee basket"}</h2></div>
      <button type="button" className="workspace-secondary" disabled={loading}
        onClick={()=>setReload(count=>count+1)}>{loading ? "Checking jar…" : "Refresh jar"}</button>
    </div>
    {error && <p role="alert" className="setup-error">{error}</p>}
    {loading && !data && <LoadingGlass label="Reading basket terms…" />}
    {data && <div className="desk-basket-sheet" aria-busy={loading}>
      <div className="desk-basket-inventory">
        <h3>Assets in the jar</h3>
        <dl className="desk-inventory">
          <div><dt><TokenMark symbol="WETH" size={30} /> Wrapped Ether</dt><dd>{formatEther(BigInt(data.weth))} WETH</dd></div>
          <div><dt><TokenMark symbol="USDC" size={30} /> USD Coin</dt><dd>{formatUnits(BigInt(data.usdc),6)} USDC</dd></div>
        </dl>
        <p className="desk-estimate">Estimated resale value <strong>{data.estimate === null ? "Quote unavailable" : usdc(data.estimate)}</strong></p>
        <small className="vault-block">Base Sepolia · Block {data.block}</small>
      </div>
      <div className="desk-basket-terms">
        <h3>Sale terms</h3>
        <dl className="treasury-facts">
          <div><dt>Buyer pays</dt><dd>{data.total === null ? "Terms need review" : usdc(data.total)}</dd></div>
          <div><dt>Vault receives</dt><dd>{data.payout === null ? "Terms need review" : usdc(data.payout)}</dd></div>
          {!buyer && <div><dt>Available to claim</dt><dd><a className="treasury-link" href="#vault-balance-title">{usdc(data.vaultBalance)}</a></dd></div>}
        </dl>
        {belowPrice && canReview && <p className="desk-price-note">The asking price exceeds the estimated resale value.</p>}
        {buyer && <p>Balances can change before the sale confirms.</p>}
        {!buyer && data.nonce != null && data.maxAssets != null && data.payout != null &&
          <BasketPrice proof={proof} nonce={data.nonce} maxAssets={data.maxAssets} current={data.payout} onConfirmed={onRelease} />}
      </div>
    </div>}
    {!buyer && <div className="desk-basket-links">
      <Link className="workspace-secondary" href={"/workspace?basket="+proof.collector}>Open shareable purchase page ↗</Link>
      <a className="desk-inline-action" href="#buyer-review-title">Review buyer decision →</a>
    </div>}
    {buyer && data?.total != null && !canReview && <p>No WETH or USDC is available in this basket yet.</p>}
    {buyer && canReview && !loading && !pending && <div className="treasury-action">
      {!reviewing ? <button type="button" className="workspace-secondary" onClick={()=>{setReviewing(true);setRelease(null);}}>Review basket purchase</button>
        : <>
          <p>Your wallet pays {usdc(data.total!)} plus network fees and receives the WETH and USDC listed above. The vault receives {usdc(data.payout!)}.</p>
          {belowPrice && <p role="status">The estimated basket value is below this price. Review the difference before paying.</p>}
          {BigInt(data.balance) < BigInt(data.total!) ? <p role="status">This wallet has {usdc(data.balance)}. Add Base Sepolia test USDC to cover the purchase.</p>
            : <button className="workspace-primary" type="button" disabled={submitting || Boolean(approval)}
              onClick={()=>void buy()}>{submitting ? "Check 1Shot" : needsApproval ? "Approve exact USDC amount" : "Pay and release in 1Shot"}</button>}
          <button type="button" className="workspace-secondary" disabled={submitting} onClick={()=>setReviewing(false)}>Close review</button>
        </>}
    </div>}
    {approval && <p role="status">Checking the USDC approval. <a className="treasury-link" href={explorer+approval} target="_blank" rel="noreferrer">View approval ↗</a></p>}
    {pending && <p role="status">Checking your release. <a className="treasury-link" href={explorer+pending} target="_blank" rel="noreferrer">View submitted transaction ↗</a></p>}
    {release && <p role="status">{release.message} {release.hash &&
      <a className="treasury-link" href={explorer+release.hash} target="_blank" rel="noreferrer">View receipt ↗</a>}
    </p>}
    {!buyer && data && <details className="contract-details"><summary>Payout history</summary>
      <div className="swap-activity payout-activity">
      <p>{data.receipts.length === 0 ? "No payout receipts recorded yet." :
        data.claimed === "0" ? "No withdrawals recorded yet." : `Withdrawn · ${usdc(data.claimed)}`}</p>
      {data.receipts.length > 0 && <ul>{data.receipts.map(receipt=><li key={receipt.kind+receipt.hash}>
        <span>{receipt.kind === "release" ? "Buyer payment" : "Owner claim"} · {usdc(receipt.amount)}</span>
        <a className="treasury-link" href={explorer+receipt.hash} target="_blank" rel="noreferrer">View receipt ↗</a>
      </li>)}</ul>}
    </div></details>}
    {!buyer && <details className="contract-details">
      <summary>Check a release receipt</summary>
      <form className="swap-recovery" onSubmit={checkRelease}>
        <label htmlFor="release-receipt">Base Sepolia release transaction hash</label>
        <div className="vault-actions">
          <input id="release-receipt" name="release" autoComplete="off" spellCheck={false}
            required pattern="0x[0-9a-fA-F]{64}" placeholder="0x…" />
          <button type="submit" disabled={checking}>{checking ? "Checking receipt…" : "Verify release"}</button>
        </div>
      </form>
    </details>}
  </section>;
}
