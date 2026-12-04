"use client";

import { useEffect, useState, type FormEvent } from "react";
import { formatEther, formatUnits, isHash } from "viem";
import type { TreasuryProof } from "../../lib/treasury-types";

type Snapshot = {
  block: string;
  weth: string;
  usdc: string;
  estimate: string | null;
  payout: string | null;
  total: string | null;
};

const usdc = (amount: string) => formatUnits(BigInt(amount),6) + " test USDC";

export function JarSettlement({ proof, refresh, onRelease }: {
  proof: TreasuryProof; refresh: number; onRelease: () => void;
}) {
  const [data,setData] = useState<Snapshot | null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  const [reload,setReload] = useState(0);
  const [checking,setChecking] = useState(false);
  const [release,setRelease] = useState<{ message: string; hash?: string } | null>(null);
  const owner = proof.collector;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/workspace/settlement", {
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
  }, [owner,refresh,reload]);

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
  return <section id="jar-settlement" className="treasury-panel jar-settlement" aria-labelledby="jar-settlement-title">
    <div className="vault-head">
      <div><h2 id="jar-settlement-title">In your fee jar</h2>
        <p>App fees accumulate here. A buyer pays your vault in test USDC to release the basket.</p>
      </div>
      <button type="button" className="workspace-secondary" disabled={loading}
        onClick={()=>setReload(count=>count+1)}>{loading ? "Checking jar…" : "Refresh jar"}</button>
    </div>
    {error && <p role="alert" className="setup-error">{error}</p>}
    {data && !loading && <div className="jar-summary">
      <dl className="treasury-facts">
        <div><dt>Test WETH held</dt><dd>{formatEther(BigInt(data.weth))} test WETH</dd></div>
        <div><dt>Test USDC held</dt><dd>{usdc(data.usdc)}</dd></div>
        <div><dt>Estimated value of these assets</dt><dd>{data.estimate === null ? "Quote unavailable" : usdc(data.estimate)}</dd></div>
      </dl>
      <div>
        <dl className="treasury-facts">
          <div><dt>Buyer pays before gas</dt><dd>{data.total === null ? "Terms need review" : usdc(data.total)}</dd></div>
          <div><dt>Vault receives per release</dt><dd>{data.payout === null ? "Terms need review" : usdc(data.payout)}</dd></div>
        </dl>
        <p>{belowPrice ? "The estimated value of these assets is below the buyer’s price before gas." :
          data.total === null ? "Check the current releaser or payout configuration before relying on these terms." :
            "Your claim balance updates after the vault receives a payment."}</p>
        <p className="vault-block">Base Sepolia block {data.block}</p>
      </div>
    </div>}
    <details className="contract-details">
      <summary>Check a release receipt</summary>
      <form className="swap-recovery" onSubmit={checkRelease}>
        <label htmlFor="release-receipt">Base Sepolia release transaction hash</label>
        <div className="vault-actions">
          <input id="release-receipt" name="release" autoComplete="off" spellCheck={false}
            required pattern="0x[0-9a-fA-F]{64}" placeholder="0x…" />
          <button type="submit" disabled={checking}>{checking ? "Checking receipt…" : "Verify release"}</button>
        </div>
      </form>
      {release && <p role="status">{release.message} {release.hash &&
        <a className="treasury-link" href={"https://sepolia.basescan.org/tx/"+release.hash} target="_blank" rel="noreferrer">View receipt ↗</a>}
      </p>}
    </details>
  </section>;
}
