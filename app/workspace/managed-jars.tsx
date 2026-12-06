"use client";

import { ArrowRight, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatUnits, parseUnits, type Address, type Hex } from "viem";
import { managedJarCall, type ManagedJarAction, type ManagedJarActionRecord, type ManagedJarGrant, type ManagedJarReport } from "../../lib/managed-jar-types";
import { baseTestId } from "../../lib/treasury-types";
import { useWallet } from "../wallet";
import styles from "./managed-jars.module.css";

type Portfolio = { settleJar: Address; holdJar: Address; vault: Address; createdBlock: string };
type Rule = { remaining: string; minimum: string; expiresAt: number; revision: string; sequence: string };
type Read = {
  factory: Address | null; portfolio: Portfolio | null; rule: Rule | null;
  reports: ManagedJarReport[]; receipts: ManagedJarActionRecord[];
  block?: { number: string; timestamp: number };
};
type Prepared = { to: Address; data: Hex; factory: Address; vault: Address; grant?: ManagedJarGrant };

const endpoint = "/api/workspace/managed-jars";
const explorer = "https://sepolia.basescan.org/tx/";
const usdc = (value: string | bigint) => formatUnits(BigInt(value), 6);
const when = (value: number | string) => new Date(typeof value === "number" ? value * 1000 : value).toLocaleString();

function JarCard({ report }: { report: ManagedJarReport }) {
  const auto = report.kind === "auto";
  return <article className={styles.card} data-kind={report.kind}>
    <header className={styles.cardHead}>
      <div>
        <strong>{auto ? "Auto-settle jar" : "Hold jar"}</strong>
        <small>{auto ? "Moves eligible USDC to your payout vault" : "Retains holdings; no operator transfer path"}</small>
      </div>
      <span className={styles.state} data-state={report.state}>{report.state}</span>
    </header>
    <code className={styles.address}>{report.jar}</code>
    <dl className={styles.facts}>
      <div><dt>Balance</dt><dd>{report.balance === null ? "Unavailable" : usdc(report.balance) + " test USDC"}</dd></div>
      {auto && <div><dt>Remaining cap</dt><dd>{report.remaining === null ? "Unavailable" : usdc(report.remaining) + " test USDC"}</dd></div>}
      <div><dt>Checked</dt><dd>{when(report.checkedAt)}</dd></div>
    </dl>
    <p className={styles.reason}>{report.reason}</p>
    <p className={styles.meta}>Block {report.block ?? "—"} · Transfer scan {report.scanComplete ? "complete" : report.indexedThrough ? `through block ${report.indexedThrough}` : "incomplete"}</p>
    {report.deposits.length > 0 && <details className={styles.evidence}>
      <summary>Deposits ({report.deposits.length})</summary>
      <ul>
        {report.deposits.slice(0, 6).map(deposit => <li key={deposit.hash + deposit.index}>
          <span>{usdc(deposit.amount)} raw units</span>
          <a href={explorer + deposit.hash} target="_blank" rel="noreferrer">block {deposit.block} ↗</a>
        </li>)}
      </ul>
    </details>}
    {report.unsupported.length > 0 && <div className={styles.flagged}>
      <h4>Flagged tokens</h4>
      <ul>
        {report.unsupported.map(asset => <li key={asset.token + asset.hash}>
          <code>{asset.token}</code>
          <span>{asset.balance === null ? "balance unavailable" : usdc(asset.balance) + " raw units"}</span>
          <a href={explorer + asset.hash} target="_blank" rel="noreferrer">deposit ↗</a>
        </li>)}
      </ul>
      <p>Unsupported assets stay in the jar. The worker never moves them; the owner can recover them to their own address.</p>
    </div>}
    {report.receipt && <p className={styles.receipt}><a href={explorer + report.receipt.hash} target="_blank" rel="noreferrer">
      Latest settlement receipt · {report.receipt.state} ↗</a></p>}
  </article>;
}

export function ManagedJars({ owner, active }: { owner: Address; active: boolean }) {
  const { sendTreasuryTransaction } = useWallet();
  const [data, setData] = useState<Read | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [hash, setHash] = useState<Hex | null>(null);
  const [loadError, setLoadError] = useState(false);

  const request = useCallback(async (body?: Record<string, unknown>, signal?: AbortSignal): Promise<Prepared & Read> => {
    const response = await fetch(endpoint, {
      method: body ? "POST" : "GET", signal,
      headers: { "X-JarX-Account": owner, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }, [owner]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await request(undefined, signal);
      if (!signal?.aborted) {
        setData(result);
        setLoadError(false);
      }
    } catch {
      if (!signal?.aborted) setLoadError(true);
    }
  }, [request]);

  useEffect(() => {
    const controller = new AbortController();
    if (!active) return () => controller.abort();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (document.visibilityState !== "hidden") await refresh(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, 12_000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, hash, refresh]);

  async function submit(action: ManagedJarAction, grant?: ManagedJarGrant) {
    if (!data?.factory || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const prepared = await request({ action, ...(grant ? { grant } : {}) });
      if (!prepared.to || !prepared.data || prepared.factory.toLowerCase() !== data.factory.toLowerCase()) {
        throw new Error("The managed jar deployment changed. Refresh before signing.");
      }
      if (action === "authorize") {
        const reviewed = prepared.grant;
        if (!grant || !reviewed || reviewed.budget !== grant.budget || reviewed.minimum !== grant.minimum ||
            reviewed.expiresAt !== grant.expiresAt || reviewed.revision !== grant.revision) {
          throw new Error("The settlement grant differs from what you reviewed.");
        }
      }
      const expected = managedJarCall(data.factory, action, grant);
      if (prepared.to.toLowerCase() !== expected.to.toLowerCase() || prepared.data !== expected.data) {
        throw new Error("The wallet call differs from the reviewed managed jar action.");
      }
      const transaction = await sendTreasuryTransaction(owner, prepared.to, prepared.data, 0n, baseTestId);
      setHash(transaction);
      setNotice(action === "create" ? "Jar creation submitted. The addresses appear after confirmation."
        : action === "revoke" ? "Revocation submitted. The policy updates after confirmation."
          : "Policy submitted. The limits update after confirmation.");
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t submit this managed jar action.");
    } finally {
      setBusy(false);
    }
  }

  function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const minimumText = String(form.get("minimum") ?? "");
    const capText = String(form.get("cap") ?? "");
    if (!/^\d{1,9}(\.\d{1,6})?$/.test(minimumText) || !/^\d{1,9}(\.\d{1,6})?$/.test(capText)) {
      setError("Enter a positive USDC batch and total cap with up to six decimals.");
      return;
    }
    const minimum = parseUnits(minimumText, 6);
    const budget = parseUnits(capText, 6);
    if (minimum <= 0n || budget < minimum) {
      setError("The total cap must be at least the minimum batch.");
      return;
    }
    const hours = Number(form.get("hours"));
    const now = Math.floor(data?.block?.timestamp ?? Date.now() / 1000);
    const revision = data?.rule?.revision ?? "0";
    void submit("authorize", { budget: budget.toString(), minimum: minimum.toString(), expiresAt: now + hours * 3600, revision });
  }

  const auto = data?.reports.find(report => report.kind === "auto");
  const hold = data?.reports.find(report => report.kind === "hold");
  return <section id="managed-jars-title" className={styles.jars} aria-labelledby="managed-jars-heading">
    <header className={styles.header}>
      <div>
        <h2 id="managed-jars-heading">Managed fee jars</h2>
        <p>Route Base fees to the auto-settle jar. One owner-signed transaction creates both jars; a separate owner-signed rule bounds what the operator can settle.</p>
      </div>
      <button type="button" className="workspace-secondary" disabled={busy} onClick={() => void refresh()}><RotateCw size={14}/> Refresh</button>
    </header>

    {!data && !loadError && <p role="status">Reading managed jar reports…</p>}
    {loadError && !data && <p role="status">Managed jar reports are temporarily unavailable. JarX will retry.</p>}
    {data && !data.factory && <p>The managed jar factory is not deployed or verified for this network yet.</p>}

    {data?.factory && !data.portfolio && <div className={styles.empty}>
      <p>No managed jars exist for this treasury. Creation verifies your registered Base vault and canonical test USDC before signing.</p>
      <button type="button" className="workspace-primary" disabled={busy} onClick={() => void submit("create")}>
        Create auto-settle and hold jars
      </button>
    </div>}

    {data?.factory && data.portfolio && <>
      <dl className={styles.facts}>
        <div><dt>Factory</dt><dd><code>{data.factory}</code></dd></div>
        <div><dt>Payout vault</dt><dd><code>{data.portfolio.vault}</code></dd></div>
        <div><dt>Created at block</dt><dd>{data.portfolio.createdBlock}</dd></div>
      </dl>
      <div className={styles.grid}>
        {auto ? <JarCard report={auto}/> : <div><h3>Auto-settle jar</h3><code>{data.portfolio.settleJar}</code><p>Waiting for its first worker report.</p></div>}
        {hold ? <JarCard report={hold}/> : <div><h3>Hold jar</h3><code>{data.portfolio.holdJar}</code><p>Waiting for its first worker report.</p></div>}
      </div>
      {data.rule && <div className={styles.policy}>
        <h3>Settlement policy</h3>
        <dl className={styles.facts}>
          <div><dt>Remaining cap</dt><dd>{usdc(data.rule.remaining)} test USDC</dd></div>
          <div><dt>Minimum batch</dt><dd>{usdc(data.rule.minimum)} test USDC</dd></div>
          <div><dt>Expires</dt><dd>{data.rule.expiresAt ? when(data.rule.expiresAt) : "No active grant"}</dd></div>
          <div><dt>Revision / sequence</dt><dd>{data.rule.revision} / {data.rule.sequence}</dd></div>
        </dl>
        <form onSubmit={authorize} className={styles.form}>
          <label>Minimum USDC batch<input name="minimum" inputMode="decimal" defaultValue={data.rule.minimum !== "0" ? usdc(data.rule.minimum) : "1"} required /></label>
          <label>Total USDC cap<input name="cap" inputMode="decimal" defaultValue={data.rule.remaining !== "0" ? usdc(data.rule.remaining) : "5"} required /></label>
          <label>Expires after<select name="hours" defaultValue="24"><option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option></select></label>
          <div className={styles.actions}>
            <button type="submit" className="workspace-primary" disabled={busy}>Authorize in 1Shot</button>
            <button type="button" disabled={busy} onClick={() => void submit("revoke")}>Revoke in 1Shot</button>
          </div>
        </form>
        <p className={styles.meta}>The worker settles only canonical Base Sepolia test USDC, only when the batch meets the minimum, only within the remaining cap, and only before expiry. The signed rule and receipt are checked again before the vault credit is reported.</p>
      </div>}
      {data.receipts.length > 0 && <div className={styles.receipts}>
        <h3>Transaction receipts</h3>
        <ul>{data.receipts.map(receipt => <li key={receipt.hash}>
          <span className={styles.state} data-state={receipt.state}>{receipt.state}</span>
          <span>{usdc(receipt.amount)} test USDC</span>
          <span>{receipt.block ? `block ${receipt.block}` : when(receipt.checkedAt)}</span>
          <a href={explorer + receipt.hash} target="_blank" rel="noreferrer">View receipt ↗</a>
        </li>)}</ul>
      </div>}
      <p className={styles.integration}>Integrations must send Base fees to the auto-settle jar address. The older basket jar is a separate fee recipient and cannot be retrofitted for a managed operator.</p>
    </>}

    {hash && <p role="status"><a className={styles.hash} href={explorer + hash} target="_blank" rel="noreferrer">View managed jar transaction ↗</a></p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="setup-error">{error}</p>}
    {data?.factory && data.portfolio && <p className={styles.meta}><a href="#treasury-agent-title">Payout rules and automatic delivery <ArrowRight size={13}/></a></p>}
  </section>;
}
