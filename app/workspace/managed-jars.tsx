"use client";

import { ArrowRight, RotateCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatUnits, parseUnits, type Address, type Hex } from "viem";
import {
  managedJarCall, type ManagedJarAction, type ManagedJarActionExpectation, type ManagedJarActionRecord,
  type ManagedJarGrant, type ManagedJarOwnerAction, type ManagedJarReport,
} from "../../lib/managed-jar-types";
import type { ManagedTokenRoute } from "../../lib/managed-token-routes";
import { baseTestId } from "../../lib/treasury-types";
import { useWallet } from "../wallet";
import { TokenMark } from "./workspace-assets";
import styles from "./managed-jars.module.css";

type Portfolio = { settleJar: Address; holdJar: Address; vault: Address; createdBlock: string };
type Rule = { remaining: string; minimum: string; expiresAt: number; revision: string; sequence: string };
type EvidenceStatus = { state: "ok" | "unavailable"; detail: string };
type Read = {
  factory: Address | null; portfolio: Portfolio | null; rule: Rule | null;
  reports: ManagedJarReport[]; receipts: ManagedJarActionRecord[]; actions: ManagedJarOwnerAction[];
  balances: { settleJar: string; holdJar: string } | null;
  tokens?: ManagedTokenRoute[]; moreTokens?: number;
  legacyRecipient?: Address | null;
  evidenceStatus: EvidenceStatus;
  block?: { number: string; timestamp: number };
};
type Prepared = { to: Address; data: Hex; factory: Address; vault: Address; grant?: ManagedJarGrant; expected: ManagedJarActionExpectation };
type Pending = { kind: ManagedJarAction; hash: Hex; expected: ManagedJarActionExpectation };

class ManagedJarError extends Error {
  code?: string; rule?: Rule;
  constructor(message: string, code?: string, rule?: Rule) { super(message); this.code = code; this.rule = rule; }
}

const endpoint = "/api/workspace/managed-jars";
const explorer = "https://sepolia.basescan.org/tx/";
const usdc = (value: string | bigint) => formatUnits(BigInt(value), 6);
const when = (value: number | string) => new Date(typeof value === "number" ? value * 1000 : value).toLocaleString();
const short = (hash: string) => `${hash.slice(0, 10)}…${hash.slice(-6)}`;
const pendingKey = (owner: Address) => `jarx.managed.pending.${owner.toLowerCase()}`;

function actionLabel(action: ManagedJarAction) {
  return action === "create" ? "Create jars" : action === "authorize" ? "Authorize" : "Revoke";
}

function actionNotice(record: ManagedJarOwnerAction) {
  if (record.state === "confirmed") return `Confirmed at block ${record.block ?? "—"}. ${record.detail}`;
  if (record.state === "reverted") return record.detail;
  if (record.state === "unavailable") return `Verification is temporarily unavailable. ${record.detail}`;
  return "Submitted to 1Shot; waiting for a Base Sepolia receipt.";
}

function JarCard({ report, balance }: { report: ManagedJarReport; balance: string | null }) {
  const auto = report.kind === "auto";
  return <article className={styles.card} data-kind={report.kind}>
    <header className={styles.cardHead}>
      <div>
        <strong>{auto ? "Auto-settle jar" : "Hold jar"}</strong>
        <small>{auto ? "Moves eligible USDC to your payout vault" : "Retains holdings; no operator transfer path"}</small>
      </div>
      <span className={styles.state} data-state={report.state}>Worker · {report.state}</span>
    </header>
    <code className={styles.address}>{report.jar}</code>
    <p className={styles.balance}>{balance === null ? "Live balance unavailable" : <><strong>{usdc(balance)}</strong> test USDC</>}</p>
    {report.unsupported.length > 0 && <p className={styles.meta}>{report.unsupported.length} unsupported tokens in worker report</p>}
    <details className={styles.evidence}>
    <summary>Worker report · {when(report.checkedAt)}</summary>
    <p className={styles.meta}>{report.balance === null ? "Balance unavailable at check" : usdc(report.balance) + " test USDC at check"}</p>
    <p className={styles.reason}>{report.reason}</p>
    <p className={styles.meta}>Block {report.block ?? "—"} · Transfer scan {report.scanComplete ? "complete" : report.indexedThrough ? `through block ${report.indexedThrough}` : "incomplete"}</p>
    {report.deposits.length > 0 && <details className={styles.evidence}>
      <summary>Deposits ({report.deposits.length})</summary>
      <ul>
        {report.deposits.slice(0, 6).map(deposit => <li key={deposit.hash + deposit.index}>
          <span>{deposit.amount} raw units</span>
          <a href={explorer + deposit.hash} target="_blank" rel="noreferrer">block {deposit.block} ↗</a>
        </li>)}
      </ul>
    </details>}
    {report.unsupported.length > 0 && <div className={styles.flagged}>
      <h4>Flagged tokens</h4>
      <ul>
        {report.unsupported.map(asset => <li key={asset.token + asset.hash}>
          <code>{asset.token}</code>
          <span>{asset.balance === null ? "balance unavailable" : asset.balance + " raw units"}</span>
          <a href={explorer + asset.hash} target="_blank" rel="noreferrer">deposit ↗</a>
        </li>)}
      </ul>
      <p>Unsupported assets stay in the jar. The worker never moves them; the owner can recover them to their own address.</p>
    </div>}
    {report.receipt && <p className={styles.receipt}><a href={explorer + report.receipt.hash} target="_blank" rel="noreferrer">
      Latest settlement receipt · {report.receipt.state} ↗</a></p>}
    </details>
  </article>;
}

function tokenUnits(raw: string | null, decimals: number | null) {
  if (raw === null) return "Unavailable";
  return decimals === null ? `${raw} raw units` : formatUnits(BigInt(raw), decimals);
}

function TokenRoutes({ routes, more }: { routes: ManagedTokenRoute[]; more: number }) {
  return <div className={styles.inventory}>
    <div>
      <h3>Token routing</h3>
      <p className={styles.meta}>Base Sepolia · keyed by token contract address. Canonical test USDC routes to the auto-settle jar;
        any other token routes to the hold jar and is never moved by the worker.</p>
    </div>
    <ul className={styles.routes}>
      {routes.map(route => <li key={route.token}>
        <div className={styles.routeHead}>
          <TokenMark symbol={route.symbol ?? "?"} size={22} />
          <strong>{route.symbol ?? "Unfamiliar token"}</strong>
          <span className={styles.state} data-state={route.destination === "auto" ? "ready" : "hold"}>
            {route.destination === "auto" ? "Auto-settle" : "Hold"}
          </span>
        </div>
        <code className={styles.address}>{route.token}</code>
        <dl className={styles.facts}>
          {route.jars.map(entry => <div key={entry.kind}>
            <dt>{entry.kind === "auto" ? "Auto-settle jar" : "Hold jar"}</dt>
            <dd>{tokenUnits(entry.balance, route.decimals)}</dd>
          </div>)}
        </dl>
        <p className={styles.meta}>{route.latestDeposit
          ? <>Latest deposit · <a href={explorer + route.latestDeposit.hash} target="_blank" rel="noreferrer">block {route.latestDeposit.block} ↗</a>
            {" "}into the {route.latestDeposit.kind === "auto" ? "auto-settle" : "hold"} jar</>
          : "No deposit has reached the jars for this token yet."}</p>
        <p className={styles.reason}>{route.reason}</p>
      </li>)}
    </ul>
    {more > 0 && <p className={styles.meta}>{more} more token{more === 1 ? "" : "s"} were deposited but not listed. They stay in the jar that received them.</p>}
  </div>;
}

function JarFallback({ kind, jar, balance }: { kind: "auto" | "hold"; jar: Address; balance: string | null }) {
  return <article className={styles.card} data-kind={kind}>
    <header className={styles.cardHead}>
      <div><strong>{kind === "auto" ? "Auto-settle jar" : "Hold jar"}</strong>
        <small>{kind === "auto" ? "Waits for the managed worker" : "Retains holdings; no operator transfer path"}</small></div>
      <span className={styles.state} data-state="waiting">report pending</span>
    </header>
    <code className={styles.address}>{jar}</code>
    <dl className={styles.facts}><div><dt>Balance</dt><dd>{balance === null ? "Unavailable" : usdc(balance) + " test USDC"}</dd></div></dl>
    <p className={styles.reason}>Waiting for the first worker report.</p>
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
  const resumed = useRef(false);

  const request = useCallback(async (body?: Record<string, unknown>, signal?: AbortSignal): Promise<Prepared & Read & { action?: ManagedJarOwnerAction }> => {
    const response = await fetch(endpoint, {
      method: body ? "POST" : "GET", signal,
      headers: { "X-JarX-Account": owner, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new ManagedJarError(result.error ?? "Managed jar request failed.", result.code, result.rule);
    return result;
  }, [owner]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await request(undefined, signal);
      if (!signal?.aborted) {
        setData(result);
        setLoadError(false);
      }
    } catch (failure) {
      if (!signal?.aborted) {
        setLoadError(true);
        if (failure instanceof ManagedJarError && failure.code === "rpc-unavailable") {
          setError("Base Sepolia is temporarily unavailable. Showing the last saved managed jar state.");
        }
      }
    }
  }, [request]);

  const pendingAction = data?.actions.find(action => action.state === "submitted" || action.state === "unavailable");
  const evidenceUnavailable = data?.evidenceStatus.state === "unavailable";

  useEffect(() => {
    const controller = new AbortController();
    if (!active) return () => controller.abort();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (document.visibilityState !== "hidden") await refresh(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, pendingAction ? 5_000 : 12_000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, hash, pendingAction, refresh]);

  useEffect(() => {
    if (!active || !data || resumed.current) return;
    resumed.current = true;
    let saved: Pending | null = null;
    try {
      const raw = localStorage.getItem(pendingKey(owner));
      saved = raw ? JSON.parse(raw) as Pending : null;
    } catch { saved = null; }
    if (!saved?.hash || !Array.isArray(data.actions)) return;
    const pending = saved;
    const known = data.actions.find(action => action.hash === pending.hash);
    if (known && (known.state === "confirmed" || known.state === "reverted")) {
      localStorage.removeItem(pendingKey(owner));
      return;
    }
    if (known) return;
    void request({ action: "record", kind: pending.kind, hash: pending.hash, expected: pending.expected })
      .then(() => refresh()).catch(() => setError("A previously submitted managed jar transaction is still pending. Check confirmation."));
  }, [active, data, owner, refresh, request]);

  async function record(kind: ManagedJarAction, transaction: Hex, expected: ManagedJarActionExpectation) {
    const result = await request({ action: "record", kind, hash: transaction, expected });
    const action = result.action as ManagedJarOwnerAction | undefined;
    if (!action) throw new Error("The managed jar receipt could not be saved.");
    if (action.state === "confirmed" || action.state === "reverted") localStorage.removeItem(pendingKey(owner));
    setNotice(actionNotice(action));
    if (action.state === "reverted") setError(action.detail);
    return action;
  }

  async function submit(action: ManagedJarAction, grant?: ManagedJarGrant) {
    if (!data?.factory || busy) return;
    if (pendingAction) {
      setError("Wait for the outstanding managed jar transaction to resolve before submitting another.");
      return;
    }
    if (evidenceUnavailable) {
      setError("Managed jar reports and saved actions are temporarily unavailable. Refresh before signing another action.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const prepared = await request({ action, ...(grant ? { grant } : {}) });
      if (!prepared.to || !prepared.data || !prepared.expected || prepared.factory.toLowerCase() !== data.factory.toLowerCase()) {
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
      const pending: Pending = { kind: action, hash: transaction, expected: prepared.expected };
      try { localStorage.setItem(pendingKey(owner), JSON.stringify(pending)); } catch { /* The receipt link still works. */ }
      setNotice(`${actionLabel(action)} submitted to 1Shot. Waiting for Base Sepolia confirmation…`);
      try {
        await record(action, transaction, prepared.expected);
      } catch {
        setError(`Transaction ${short(transaction)} was submitted, but JarX could not verify it yet. Use Check confirmation.`);
      }
      await refresh();
    } catch (failure) {
      if (failure instanceof ManagedJarError && failure.code === "stale-revision") {
        await refresh();
        setError("The settlement policy changed on-chain. Review the latest revision and authorize again.");
        setNotice("");
      } else if (failure instanceof ManagedJarError && failure.code === "rpc-unavailable") {
        setError("Base Sepolia is temporarily unavailable. Nothing was signed.");
      } else if (failure instanceof ManagedJarError && (failure.code === "contract-rejection" || failure.code === "invalid-grant")) {
        setError(failure.message);
      } else {
        setError(failure instanceof Error ? failure.message : "Couldn’t submit this managed jar action.");
      }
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
  const disabled = busy || Boolean(pendingAction) || evidenceUnavailable;
  const rule = data?.rule;
  const hasGrant = Boolean(rule && rule.expiresAt > 0 && BigInt(rule.minimum) > 0n);
  const activeGrant = hasGrant && rule!.expiresAt > (data?.block?.timestamp ?? Date.now() / 1000);
  const settleBalance = data?.balances?.settleJar ?? null;
  return <section id="managed-jars-title" className={styles.jars} aria-labelledby="managed-jars-heading">
    <header className={styles.header}>
      <div>
        <h2 id="managed-jars-heading">Managed fee jars</h2>
        <p>Base Sepolia{data?.block ? ` · Balance read at block ${data.block.number}` : ""}{loadError && data ? " · Last successful read" : ""}</p>
      </div>
      <button type="button" className="workspace-secondary" disabled={busy} onClick={() => void refresh()}><RotateCw size={14}/> Refresh</button>
    </header>

    {!data && !loadError && <p role="status">Reading managed jar reports…</p>}
    {loadError && !data && <p role="status">Managed jar reports are temporarily unavailable. JarX will retry.</p>}
    {data && !data.factory && <p>The managed jar factory is not deployed or verified for this network yet.</p>}

    {data?.evidenceStatus.state === "unavailable" && <p role="status" className={styles.integration}>
      {data.evidenceStatus.detail} Do not submit a new managed jar action until the saved action status is available.
    </p>}

    {data?.factory && !data.portfolio && <div className={styles.empty}>
      <p>No managed jars exist for this treasury. Creation verifies your registered Base vault and canonical test USDC before signing.</p>
      <button type="button" className="workspace-primary" disabled={disabled} onClick={() => void submit("create")}>
        Create auto-settle and hold jars
      </button>
    </div>}

    {data?.factory && data.portfolio && <>
      <div className={styles.grid}>
        {auto ? <JarCard report={auto} balance={settleBalance}/> : <JarFallback kind="auto" jar={data.portfolio.settleJar} balance={settleBalance}/>}
        {hold ? <JarCard report={hold} balance={data.balances?.holdJar ?? null}/> : <JarFallback kind="hold" jar={data.portfolio.holdJar} balance={data.balances?.holdJar ?? null}/>}
      </div>
      {data.tokens && data.tokens.length > 0 && <TokenRoutes routes={data.tokens} more={data.moreTokens ?? 0} />}
      {data.rule && <div className={styles.policy}>
        <h3>Settlement policy</h3>
        <p className={styles.meta}>{activeGrant ? `${usdc(data.rule.minimum)} test USDC minimum · ${usdc(data.rule.remaining)} test USDC remaining · Until ${when(data.rule.expiresAt)}` : hasGrant ? "Grant expired" : "No active grant"}</p>
        {activeGrant && settleBalance !== null && BigInt(settleBalance) >= BigInt(data.rule.minimum) &&
          BigInt(data.rule.remaining) >= BigInt(data.rule.minimum) && <p className={styles.reason}>
          {usdc(BigInt(settleBalance) < BigInt(data.rule.remaining) ? settleBalance : data.rule.remaining)} test USDC eligible under this cap. Waiting for worker confirmation.
        </p>}
        {hasGrant && <button className="workspace-secondary" type="button" disabled={disabled} onClick={() => void submit("revoke")}>Revoke in 1Shot</button>}
        <details className={styles.evidence} open={activeGrant ? undefined : true}>
        <summary>{activeGrant ? "Edit authorization" : "Set up authorization"}</summary>
        <form key={data.rule.revision} onSubmit={authorize} className={styles.form}>
          <label>Minimum USDC batch<input name="minimum" inputMode="decimal" defaultValue={data.rule.minimum !== "0" ? usdc(data.rule.minimum) : "1"} required /></label>
          <label>Total USDC cap<input name="cap" inputMode="decimal" defaultValue={data.rule.remaining !== "0" ? usdc(data.rule.remaining) : "5"} required /></label>
          <label>Expires after<select name="hours" defaultValue="24"><option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option></select></label>
          <div className={styles.actions}>
            <button type="submit" className="workspace-primary" disabled={disabled}>Authorize in 1Shot</button>
          </div>
        </form>
        </details>
      </div>}
      <details className={styles.evidence}>
        <summary>Contract addresses</summary>
        <dl className={styles.facts}>
          <div><dt>Factory</dt><dd><code>{data.factory}</code></dd></div>
          <div><dt>Payout vault</dt><dd><code>{data.portfolio.vault}</code></dd></div>
          <div><dt>Auto-settle recipient</dt><dd><code>{data.portfolio.settleJar}</code></dd></div>
          <div><dt>Legacy Base fee jar</dt><dd><code>{data.legacyRecipient ?? "None recorded"}</code></dd></div>
          <div><dt>Created at block</dt><dd>{data.portfolio.createdBlock}</dd></div>
          {rule && <div><dt>Revision / sequence</dt><dd>{rule.revision} / {rule.sequence}</dd></div>}
        </dl>
      </details>
      {data.actions.length > 0 && <details className={styles.receipts} open={pendingAction ? true : undefined}>
        <summary>Authorization history ({data.actions.length})</summary>
        <ul>{data.actions.map(action => <li key={action.hash}>
          <span className={styles.state} data-state={action.state}>{action.state}</span>
          <span>{actionLabel(action.action)}{action.block ? ` · block ${action.block}` : ""}</span>
          <span className={styles.meta}>{action.detail}</span>
          <a href={explorer + action.hash} target="_blank" rel="noreferrer">View receipt ↗</a>
        </li>)}</ul>
        {pendingAction && <button type="button" className="workspace-secondary" disabled={busy} onClick={() => void refresh()}>
          Check confirmation
        </button>}
      </details>}
      {data.receipts.length > 0 && <details className={styles.receipts}>
        <summary>Settlement receipts ({data.receipts.length})</summary>
        <ul>{data.receipts.map(receipt => <li key={receipt.hash}>
          <span className={styles.state} data-state={receipt.state}>{receipt.state}</span>
          <span>{usdc(receipt.amount)} test USDC</span>
          <span>{receipt.block ? `block ${receipt.block}` : when(receipt.checkedAt)}</span>
          <a href={explorer + receipt.hash} target="_blank" rel="noreferrer">View receipt ↗</a>
        </li>)}</ul>
      </details>}
    </>}

    {hash && <p role="status"><a className={styles.hash} href={explorer + hash} target="_blank" rel="noreferrer">View managed jar transaction ↗</a></p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="setup-error">{error}</p>}
    {data?.factory && data.portfolio && <p className={styles.meta}><a href="#treasury-agent-title">Payout rules and automatic delivery <ArrowRight size={13}/></a></p>}
  </section>;
}
