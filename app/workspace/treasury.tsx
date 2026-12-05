"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { isAddressEqual, type Address, type Hex } from "viem";
import { createTreasuryData, type Source, type WorkspaceData } from "../../lib/treasury-types";
import { CreatedTreasury, SetupReview, TreasuryChoices } from "./treasury-design";
import { VaultBalance } from "./vault-balance";
import { TreasurySwap } from "./treasury-swap";
import { JarSettlement } from "./jar-settlement";
import { TreasuryDelivery } from "./delivery";
import { ConvertEthereumFees } from "./conversion";
import { TreasuryOperations } from "./operations";
import { useWallet } from "../wallet";
import { swapVenues } from "../../lib/swap-types";
import type { TreasuryDecision } from "../../lib/treasury-policy";

type Result = WorkspaceData & {
  notice?: string; inspection?: { balance?: string; block: string; releaser?: string };
  request?: { lease: string; to: Address; data: Hex };
};
const networks: Record<number,string> = { 84532: "Base Sepolia", 11155111: "Ethereum Sepolia",
  5042002: "Arc Testnet", 97: "BNB Smart Chain Testnet", 8453: "Base", 1: "Ethereum" };
function publicLink(source: Source) {
  return "/inspect?" + new URLSearchParams({ from:"workspace", chain:String(source.chain), jar:source.address, kind:source.kind });
}
export function Treasury({ owner, choice }: { owner: Address; choice?: "connect"|"create" }) {
  const { sendTreasuryTransaction } = useWallet();
  const [state, setState] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [walletOpen, setWalletOpen] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [settlementVersion, setSettlementVersion] = useState(0);
  const [deliveryReview,setDeliveryReview] = useState<TreasuryDecision|null>(null);
  const [converted,setConverted] = useState<{amount:string}>();
  const onConverted = useCallback((amount:string)=>setConverted({amount}),[]);
  const [addressKind, setAddressKind] = useState("treasury");
  const refreshSettlement = useCallback(() => setSettlementVersion(version => version+1), []);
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

  async function action(work: () => Promise<Result>, progressLabel = "Working…") {
    if (pending.current) return;
    const current = ++version.current;
    pending.current = true;
    setBusy(true); setProgress(progressLabel); setError(""); setMessage("");
    try {
      const result = await work();
      if (current === version.current) {
        setState(result);
        setMessage(result.notice ?? "");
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
            if (result.notice || result.job?.proof) setMessage(result.notice ?? "");
          }
        } catch { /* The receipt and manual refresh remain available during RPC outages. */ }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 12000);
    }
    timer = setTimeout(poll, 2500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job?.hash, job?.proof, call]);

  async function checkSetup(): Promise<Result> {
    const available = await call();
    const checkedAt = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" }).format(new Date());
    if (!available.factory) return {
      ...available,
      notice: `Checked at ${checkedAt}. The shared Base Sepolia contracts are still pending.`,
    };
    if (!state?.factory && !available.job?.hash && !available.job?.proof) return {
      ...available,
      notice: "Contracts available. You can now create your treasury with 1Shot.",
    };
    const reconciled = await call("reconcile");
    return {
      ...reconciled,
      notice: reconciled.notice ?? (reconciled.job?.hash && !reconciled.job.proof
        ? `Checked at ${checkedAt}. Waiting for confirmation on Base Sepolia.`
        : "Setup is ready to review."),
    };
  }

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
    setWalletOpen(true);
    try { hash = await sendTreasuryTransaction(owner, to, data); }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 4001) {
        return { ...await call("cancel",{lease}), notice:"Wallet request cancelled. Your setup is saved." };
      }
      throw new Error("1Shot didn’t confirm submission. Check your available fee balance in 1Shot and check deployment status before retrying.");
    } finally {
      setWalletOpen(false);
    }
    setMessage("Wallet submitted the transaction. Checking its receipt…");
    try { return await call("submitted",{ lease, hash }); }
    catch {
      setMessage("Wallet transaction: " + hash);
      return { ...await call(), notice:"Wallet transaction " + hash + ". Check deployment status to recover its receipt." };
    }
  }
  const status = <><p role="status" className="setup-status">{walletOpen ? "" : busy ? progress : message}</p>
    {error && <p role="alert" className="setup-error">{error}</p>}</>;
  const sources = state?.sources.length ? <section className="workspace-panel sources-list"><h2>Saved addresses</h2>
    {state.sources.map(source => <Link key={[source.kind,source.chain,source.address].join("-")} href={publicLink(source)}>
      <span>{source.kind === "jar" ? "Fee jar" : "Treasury"} · {networks[source.chain]}<small>View only</small></span>
      <code>{source.address}</code><span className="source-read">Inspect →</span>
    </Link>)}</section> : null;
  if (!state) return <><div className="treasury-title"><h1>Your treasury</h1></div>{error ? <>{status}<button type="button" className="workspace-primary" onClick={()=>void action(()=>call())}>Reload workspace</button></> : <p role="status">Opening saved addresses…</p>}</>;
  return <>
    {choice && <Link className="workspace-back" href="/workspace">← Your workspace</Link>}
    {choice === "connect" ? <>
      <div className="treasury-title"><h1>Watch an existing address</h1><p>Save a public treasury or fee jar to view its on-chain details.</p></div>
      <section className="workspace-panel"><form onSubmit={save}>
        <label>Address type<select name="kind" value={addressKind} onChange={event=>setAddressKind(event.target.value)}>
          <option value="treasury">Treasury wallet</option><option value="jar">Fee jar</option></select></label>
        <label>Network<select name="chain">{[84532,11155111,5042002,8453,1]
          .map(id=><option key={id} value={id}>{networks[id]}</option>)}</select></label>
        <label>Public address<input name="address" required pattern="0x[0-9a-fA-F]{40}" placeholder="0x…" autoComplete="off" spellCheck={false} /></label>
        <button className="workspace-primary" disabled={busy}>Check and save address</button></form>{status}</section>{sources}
    </> : proof ? <CreatedTreasury proof={proof}
      overview={<TreasuryOperations owner={owner} revision={settlementVersion} onChecked={refreshSettlement} />}>
      {status}
      <section className="source-workbench" aria-labelledby="source-workbench-title">
        <div className="vault-head"><div><h2 id="source-workbench-title">Swap and collect a fee</h2>
            <p>Get a quote on any card. 1Shot switches to that network when you review the swap.</p></div>
          <Link className="workspace-secondary" href="/workspace?setup=connect" onClick={()=>setAddressKind("jar")}>Add a fee jar</Link>
        </div>
        <div className="source-cards">
          {swapVenues.map(venue=><TreasurySwap key={venue.chain} venue={venue} owner={owner}
            jar={venue.chain === proof.chainId ? proof.jar : undefined} sources={state.sources}
            onFeeConfirmed={refreshSettlement} />)}
        </div>
      </section>
      <JarSettlement proof={proof} refresh={settlementVersion} onRelease={refreshSettlement} />
      <VaultBalance key={proof.vault} proof={proof} settlementVersion={settlementVersion} onClaim={refreshSettlement}
        onReviewDelivery={setDeliveryReview} />
      <TreasuryDelivery owner={owner} proposal={deliveryReview} historyRefresh={settlementVersion} />
      <details id="arc-to-base" className="contract-details arc-delivery">
        <summary>Arc to Base vault</summary>
        <TreasuryDelivery owner={owner} route="arc-base" destinationVault={proof.vault}
          historyRefresh={settlementVersion} onVaultCredit={refreshSettlement} />
      </details>
      <details id="ethereum-to-base" className="contract-details">
        <summary>Ethereum Sepolia to Base vault</summary>
        <ConvertEthereumFees owner={owner} onConverted={onConverted} />
        <TreasuryDelivery owner={owner} route="ethereum-base" destinationVault={proof.vault} suggestedAmount={converted}
          historyRefresh={settlementVersion} onVaultCredit={refreshSettlement} />
      </details>
      {sources}
    </CreatedTreasury> : choice === "create" ? <SetupReview data={state} busy={busy} walletOpen={walletOpen}
      onCreate={()=>void action(create)} onSave={()=>void action(()=>call("start"))}
      onCheck={()=>void action(checkSetup, "Checking Base Sepolia…")}>{status}</SetupReview>
    : <><TreasuryChoices saved={Boolean(job)} busy={busy}
      onFind={()=>void action(()=>call("find"),"Looking up your wallet on Base Sepolia…")} />{status}{sources}</>}
  </>;
}
