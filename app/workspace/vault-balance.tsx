"use client";

import { LoadingGlass } from "./loading-glass";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { encodeFunctionData, formatUnits, isAddressEqual, parseUnits, type Address, type Hex } from "viem";
import { vaultAbi, type TreasuryProof } from "../../lib/treasury-types";
import { useWallet } from "../wallet";
import type { TreasuryDecision } from "../../lib/treasury-policy";

type VaultRead = {
  balance: string;
  block: string;
  claim?: { status: "pending" | "reverted" | "unverified" } | { status: "confirmed"; amount: string };
};

function savedHash(key: string) {
  try {
    const value = localStorage.getItem(key);
    return value && /^0x[\da-f]{64}$/i.test(value) ? value as Hex : null;
  } catch {
    return null;
  }
}

export function VaultBalance({ proof, settlementVersion, onClaim, proposal, onClaimAvailability }: {
  proof: TreasuryProof; settlementVersion: number; onClaim: () => void; proposal: TreasuryDecision | null; onClaimAvailability: (available: boolean) => void;
}) {
  const { sendTreasuryTransaction } = useWallet();
  const key = `jarx.claim.${proof.chainId}.${proof.collector}.${proof.vault}`;
  const [hash, setHash] = useState(() => savedHash(key));
  const [read, setRead] = useState<VaultRead | null>(null);
  const [readError, setReadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [amount, setAmount] = useState("");
  const [agentRevision, setAgentRevision] = useState<number|null>(null);
  const [claimError, setClaimError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const confirmedHash = useRef<Hex | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      if (controller.signal.aborted) return;
      const url = hash ? "/api/workspace/vault?claim=" + hash : "/api/workspace/vault";
      try {
        const response = await fetch(url, {
          cache: "no-store", signal: controller.signal, headers: { "X-JarX-Account": proof.collector },
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error);
        if (controller.signal.aborted) return;
        setRead(payload);
        setReadError("");
        if (payload.claim?.status === "pending") retry = setTimeout(load, 8000);
        if (hash && payload.claim?.status === "confirmed" && confirmedHash.current !== hash) {
          confirmedHash.current = hash;
          onClaim();
        }
      } catch {
        if (!controller.signal.aborted) setReadError("Couldn’t refresh the vault balance.");
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [hash, proof.collector, refresh, settlementVersion, onClaim]);

  const balance = read && !readError ? BigInt(read.balance) : null;
  const pending = Boolean(hash && (!read?.claim || read.claim.status === "pending"));
  useEffect(() => {
    onClaimAvailability(balance !== null && balance > 0n && !pending && !reviewing && !busy);
  }, [balance, pending, reviewing, busy, onClaimAvailability]);
  function refreshBalance() {
    setRefresh(count => count + 1);
  }

  async function claim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || pending || balance === null) return;
    if (!/^\d{1,18}(?:\.\d{1,6})?$/.test(amount)) {
      setClaimError("Enter a positive USDC amount with up to six decimal places.");
      return;
    }
    const units = parseUnits(amount, 6);
    if (units === 0n || units > balance) {
      setClaimError("Enter an amount within the available balance.");
      return;
    }
    const newerHash = savedHash(key);
    if (newerHash && newerHash !== hash) {
      setRead(null);
      setHash(newerHash);
      setReviewing(false);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setClaimError("");
    try {
      const response = await fetch("/api/workspace/vault", {
        method: "POST", headers: { "Content-Type": "application/json", "X-JarX-Account": proof.collector },
        body: JSON.stringify({ amount: String(units), ...(agentRevision === null ? {} : {agentRevision}) }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
      const expected = encodeFunctionData({ abi: vaultAbi, functionName: "withdraw", args: [units] });
      if (typeof payload.to !== "string" || !isAddressEqual(payload.to as Address, proof.vault) || payload.data !== expected) {
        throw new Error("The transaction doesn’t match the claim you reviewed.");
      }
      const submitted = await sendTreasuryTransaction(proof.collector, proof.vault, expected);
      try {
        localStorage.setItem(key, submitted);
      } catch {
        setClaimError("Copy the receipt link to keep it after closing this page.");
      }
      setRead(null);
      setHash(submitted);
      setReviewing(false);
      setAgentRevision(null);
      setAmount("");
    } catch (error) {
      const rejected = error && typeof error === "object" && "code" in error && error.code === 4001;
      setClaimError(rejected ? "Wallet request cancelled." : error instanceof Error ? error.message : "The wallet request didn’t complete.");
      refreshBalance();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!proposal || proposal.delivery || submitting.current || pending) return;
    setAmount(formatUnits(BigInt(proposal.amount), 6));
    setAgentRevision(proposal.revision);
    setClaimError("");
    setRefresh(count => count + 1);
    setReviewing(true);
    const frame = requestAnimationFrame(() => document.getElementById("claim-amount")?.focus());
    return () => cancelAnimationFrame(frame);
  // Each review opens once. A later receipt does not reopen the same proposal.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposal]);

  return <section className="vault-panel" aria-labelledby="vault-balance-title">
    <div className="vault-head">
      <div><h2 id="vault-balance-title" tabIndex={-1}>Available to claim</h2>
        {balance !== null ? <p className="vault-amount">{formatUnits(balance, 6)} <span>test USDC</span></p>
          : readError ? <p role="status">{readError}</p> : <LoadingGlass label="Reading vault balance…" />}
        {balance !== null && <p className="vault-block">Base Sepolia block {read?.block}</p>}
      </div>
      <div className="vault-actions">
        {balance !== null && balance > 0n && !pending && !reviewing &&
          <button type="button" className="workspace-primary" onClick={() => { setClaimError(""); setAgentRevision(null); setReviewing(true); }}>Claim USDC</button>}
        <button type="button" className="workspace-secondary" disabled={busy} onClick={refreshBalance}>Refresh balance</button>
      </div>
    </div>
    {balance === 0n && <p>Your vault receives USDC when a basket sells. <a className="treasury-link" href="#jar-settlement">See fees in your jar</a></p>}
    <p className="vault-block">Base Sepolia · Test funds only</p>
    {reviewing && <form className="claim-form" onSubmit={claim}>
      <label htmlFor="claim-amount">Amount in test USDC</label>
      <div className="claim-input">
        <input id="claim-amount" value={amount} inputMode="decimal" autoComplete="off" spellCheck={false} required
          onChange={event => setAmount(event.target.value)} disabled={busy} readOnly={agentRevision !== null} />
        {agentRevision === null && <button className="workspace-secondary" type="button" disabled={balance === null || busy}
          onClick={() => { if (balance !== null) setAmount(formatUnits(balance, 6)); }}>Max</button>}
      </div>
      <p>To your collector wallet <code>{proof.collector}</code>. 1Shot shows the Base Sepolia gas fee.</p>
      <div className="vault-actions">
        <button className="workspace-primary" type="submit" disabled={busy || balance === null}>
          {busy ? "Checking claim…" : "Review in 1Shot"}
        </button>
        <button type="button" disabled={busy} onClick={() => { setReviewing(false); setClaimError(""); }}>Cancel</button>
      </div>
    </form>}
    {claimError && <p role="alert" className="setup-error">{claimError}</p>}
    {hash && <div className="claim-receipt" aria-live="polite">
      <p>{pending ? "Claim pending" : read?.claim?.status === "confirmed"
        ? `Claimed ${formatUnits(BigInt(read.claim.amount), 6)} test USDC`
        : read?.claim?.status === "reverted" ? "Claim failed on-chain." : "JarX couldn’t verify this claim."}</p>
      <a className="treasury-link" href={"https://sepolia.basescan.org/tx/" + hash} target="_blank" rel="noreferrer">View claim receipt ↗</a>
    </div>}

  </section>;
}
