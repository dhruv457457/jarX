"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatUnits, isAddressEqual, type Address, type Hex } from "viem";
import { createTreasuryData, releaseAmount, type Source, type WorkspaceData } from "../../lib/treasury-types";
import { useWallet } from "../wallet";

type Result = WorkspaceData & {
  notice?: string; inspection?: { balance?: string; block: string; releaser?: string };
  request?: { lease: string; to: Address; data: Hex };
};
const networks: Record<number,string> = { 84532: "Base Sepolia", 8453: "Base", 1: "Ethereum" };
const explorer = "https://sepolia.basescan.org";
function publicLink(source: Source) {
  return "/inspect?" + new URLSearchParams({ from:"workspace", chain:String(source.chain), jar:source.address, kind:source.kind });
}
export function Treasury({ owner, choice }: { owner: Address; choice?: "connect"|"create" }) {
  const { sendSetup } = useWallet();
  const [state, setState] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const version = useRef(0);
  const call = useCallback(async (action?: string, fields: Record<string,unknown> = {}, signal?: AbortSignal) => {
    const response = await fetch("/api/workspace", { method: action ? "POST" : "GET",
      cache:"no-store", headers:{"Content-Type":"application/json","X-JarX-Account":owner},
      body:action ? JSON.stringify({ action, ...fields }) : undefined, signal });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Your workspace couldn’t be loaded.");
    return payload as Result;
  }, [owner]);
  useEffect(() => {
    const controller = new AbortController();
    const current = ++version.current;
    void call(undefined, {}, controller.signal).then(result => {
      if (current === version.current) setState(result);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => { controller.abort(); version.current++; };
  }, [call]);

  async function action(work: () => Promise<Result>) {
    if (pending.current) return;
    const current = ++version.current;
    pending.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await work();
      if (current === version.current) {
        setState(result);
        if (result.notice) setMessage(result.notice);
      }
    } catch (error) {
      if (current === version.current) setError(error instanceof Error ? error.message : "This request didn’t complete.");
    } finally { pending.current = false; setBusy(false); }
  }
  const job = state?.job;
  const proof = job?.proof;
  useEffect(() => {
    if (!job?.hash || job.proof) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!pending.current && document.visibilityState === "visible") {
        const current = version.current;
        try {
          const result = await call("reconcile",{},controller.signal);
          if (!controller.signal.aborted && current === version.current) {
            setState(result);
            if (result.notice) setMessage(result.notice);
          }
        } catch { /* The receipt and manual refresh remain available during RPC outages. */ }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 12000);
    }
    timer = setTimeout(poll, 2500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job?.hash, job?.proof, call]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action(async () => {
      const result = await call("attach",{ kind:form.get("kind"), chain:Number(form.get("chain")), address:String(form.get("address")).trim() });
      const checked = result.inspection;
      return { ...result, notice:checked?.balance !== undefined ? "Saved · " + checked.balance + " USDC at block " + checked.block :
        "Fee jar saved. Owner and releaser checked at block " + checked?.block + "." };
    });
  }

  async function create() {
    const saved = await call("start");
    setState(saved);
    const prepared = await call("prepare");
    if (!prepared.request) return prepared;
    const { lease, to, data } = prepared.request;
    if (!prepared.factory || !isAddressEqual(to, prepared.factory) || data !== createTreasuryData) {
      throw new Error("The transaction does not match the treasury setup. Refresh its status.");
    }
    let hash: Hex;
    try { hash = await sendSetup(to, data); }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 4001) {
        return { ...await call("cancel",{lease}), notice:"Wallet request cancelled. Your setup is saved." };
      }
      throw new Error("The wallet didn’t confirm submission. Check deployment status before retrying.");
    }
    setMessage("Wallet submitted the transaction. Checking its receipt…");
    try { return await call("submitted",{ lease, hash }); }
    catch {
      setMessage("Wallet transaction: " + hash);
      return { ...await call(), notice:"Wallet transaction " + hash + ". Check deployment status to recover its receipt." };
    }
  }
  const status = <><p role="status" className="setup-status">{busy ? "Working…" : message}</p>
    {error && <p role="alert" className="setup-error">{error}</p>}</>;
  const sources = state?.sources.length ? <section className="workspace-panel sources-list"><h2>Saved addresses</h2>
    {state.sources.map(source => <Link key={[source.kind,source.chain,source.address].join("-")} href={publicLink(source)}>
      <span>{source.kind === "jar" ? "Fee jar" : "Treasury"} · {networks[source.chain]}<small>View only</small></span>
      <code>{source.address}</code><span className="source-read">Inspect →</span>
    </Link>)}</section> : null;
  if (!state) return <><h1>Your treasury</h1>{error ? <>{status}<button className="workspace-primary" onClick={()=>void action(()=>call())}>Reload workspace</button></> : <p role="status">Opening saved addresses…</p>}</>;
  return <>
    {choice && <Link className="workspace-back" href="/workspace">← Your workspace</Link>}
    {choice === "connect" ? <>
      <h1>Connect your treasury</h1><p>Save a public treasury or jar to watch its balances and receipts.</p>
      <section className="workspace-panel"><form onSubmit={save}>
        <label>Address type<select name="kind"><option value="treasury">Treasury wallet</option><option value="jar">Uniswap fee jar</option></select></label>
        <label>Network<select name="chain">{[84532,8453,1].map(id=><option key={id} value={id}>{networks[id]}</option>)}</select></label>
        <label>Public address<input name="address" required pattern="0x[0-9a-fA-F]{40}" placeholder="0x…" autoComplete="off" spellCheck={false} /></label>
        <button disabled={busy}>Check and save address</button></form>{status}</section>{sources}
    </> : choice === "create" ? <>
      <h1>{proof ? "Your treasury" : "Create a treasury"}</h1>
      <p>{proof ? "Your fee jar pays the vault below when a buyer releases a basket." : "Set up a fee jar that pays your vault in Base Sepolia test USDC."}</p>
      <section className="workspace-panel setup-details"><h2>{proof ? "Deployment confirmed" : "Base Sepolia"}</h2>
        <dl><dt>Collector</dt><dd><code>{owner}</code></dd><dt>Release price</dt><dd>{formatUnits(proof ? BigInt(proof.threshold) : releaseAmount,6)} test USDC</dd>
        {proof && <><dt>Fee jar · receives app fees</dt><dd><a href={explorer+"/address/"+proof.jar}>{proof.jar}</a></dd>
        <dt>Vault · receives test USDC</dt><dd><a href={explorer+"/address/"+proof.vault}>{proof.vault}</a></dd>
        <dt>Active releaser</dt><dd><a href={explorer+"/address/"+proof.releaser}>{proof.releaser}</a></dd></>}</dl>
        {proof ? <a className="workspace-back" href={explorer+"/tx/"+proof.hash} target="_blank" rel="noreferrer">View creation receipt · block {proof.block} ↗</a>
        : <>{!state.factory ? <p>{job ? "Setup saved. Waiting for the shared factory deployment." : "Save your setup now. Wallet approval opens when the shared factory is deployed."}</p> :
          <p>{job?.hash ? "Waiting for the deployment receipt." : "Your wallet approves one transaction. Base Sepolia test ETH covers gas."}</p>}
          {job?.hash && <a href={explorer+"/tx/"+job.hash} target="_blank" rel="noreferrer">View submitted transaction ↗</a>}
          <div className="setup-controls">
          {state.factory && !job?.hash && <button disabled={busy} className="workspace-primary" onClick={()=>void action(create)}>Create with 1Shot</button>}
          {!state.factory && !job && <button disabled={busy} className="workspace-primary" onClick={()=>void action(()=>call("start"))}>Save setup</button>}
          {job && <button disabled={busy} onClick={()=>void action(()=>state.factory ? call("reconcile") : call())}>Check deployment status</button>}
          </div></>}{status}
      </section>
    </> : <>
      <h1>{job || sources ? "Your treasury workspace" : "Choose your treasury"}</h1>
      <p>Track an existing address or give this wallet its own fee jar and payout vault.</p>
      <div className="workspace-options"><Link href="/workspace?setup=connect"><h2>Connect your treasury</h2><p>Watch an existing treasury or fee jar.</p><span>Save an address →</span></Link>
      <Link href="/workspace?setup=create"><h2>{proof ? "Open your treasury" : job ? "Resume treasury setup" : "Create a treasury"}</h2>
      <p>{proof ? "Inspect the jar, vault and deployment receipt." : "Collect fees and receive test USDC on Base Sepolia."}</p><span>{proof ? "View contracts" : "Review setup"} →</span></Link></div>{sources}
    </>}
  </>;
}
