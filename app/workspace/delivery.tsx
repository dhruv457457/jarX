"use client";

import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {decodeFunctionData,formatUnits,getAddress,isAddress,isAddressEqual,isHash,parseUnits,zeroAddress,type Address,type Hex} from "viem";
import {
  deliveryCall,messageTransmitter,sepoliaId,transmitterAbi,type DeliveryQuote,type DeliveryRecord,type DeliveryState,
} from "../../lib/delivery-types";
import {useWallet} from "../wallet";
import type {TreasuryDecision} from "../../lib/treasury-policy";
import {DeliveryAuthorization} from "./delivery-permission";

const endpoint = "/api/workspace/delivery";
const baseExplorer = "https://sepolia.basescan.org/tx/";
const ethExplorer = "https://sepolia.etherscan.io/tx/";
const stateLabel:Record<DeliveryState,string> = {
  source_pending:"Waiting for Base Sepolia confirmation",
  source_failed:"The Base Sepolia transaction reverted",
  waiting_attestation:"Source confirmed · waiting for Circle’s attestation",
  ready_to_mint:"Attested · waiting for delivery on Ethereum Sepolia",
  destination_pending:"Destination submitted · waiting for Ethereum Sepolia confirmation",
  delivered:"Delivered on Ethereum Sepolia",
};
const usdc = (amount:string|bigint)=>formatUnits(BigInt(amount),6)+" test USDC";
function localHash(key:string) {
  try {
    const hash = localStorage.getItem(key);
    return hash && isHash(hash) ? hash as Hex : null;
  } catch { return null; }
}
function remember(key:string,hash:Hex|null) {
  try { if (hash) localStorage.setItem(key,hash); else localStorage.removeItem(key); }
  catch { /* The wallet retains the submitted transaction. */ }
}

export function TreasuryDelivery({owner,proposal,historyRefresh}: {owner:Address;proposal:TreasuryDecision|null;historyRefresh:number}) {
  const {sendTreasuryTransaction} = useWallet();
  const key = "jarx.delivery."+owner.toLowerCase();
  const [recipient,setRecipient] = useState(owner as string);
  const [amount,setAmount] = useState("");
  const [review,setReview] = useState<{recipient:Address;amount:bigint;quote:DeliveryQuote}|null>(null);
  const [revision,setRevision] = useState<number|null>(null);
  const [history,setHistory] = useState<DeliveryRecord[]>([]);
  const [active,setActive] = useState<Hex|null>(()=>localHash(key));
  const [state,setState] = useState<DeliveryState|null>(null);
  const [approval,setApproval] = useState<Hex|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [trackError,setTrackError] = useState("");
  const [ping,setPing] = useState(0);
  const inFlight = useRef(false);

  useEffect(()=>{
    const delivery = proposal?.delivery;
    if (!proposal || !delivery?.quote || inFlight.current) return;
    const amount = BigInt(proposal.amount);
    setRecipient(delivery.recipient);
    setAmount(formatUnits(amount,6));
    setReview({recipient:delivery.recipient,amount,quote:delivery.quote});
    setRevision(proposal.revision);
    setApproval(null);
    setError("");
    document.getElementById("delivery-title")?.focus();
  },[proposal]);

  const request = useCallback(async (body?:Record<string,unknown>,signal?:AbortSignal)=>{
    const response = await fetch(endpoint,{
      method:body ? "POST" : "GET",signal,headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},
      body:body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },[owner]);

  useEffect(()=>{
    const controller = new AbortController();
    const refresh = ()=>void request(undefined,controller.signal).then(result=>{
      if (controller.signal.aborted) return;
      const saved:DeliveryRecord[] = result.deliveries;
      setHistory(existing=>saved.map(row=>{
        const local = existing.find(item=>item.sourceHash.toLowerCase()===row.sourceHash.toLowerCase());
        return local && local.updatedAt > row.updatedAt ? local : row;
      }));
      const unfinished = saved.find(row=>row.state !== "delivered" && row.state !== "source_failed");
      setActive(current=>current ?? unfinished?.sourceHash ?? saved[0]?.sourceHash ?? null);
    }).catch(()=>{
      if (!controller.signal.aborted) setTrackError("Couldn’t load delivery history. You can recover a delivery from its source receipt.");
    });
    refresh();
    const interval = setInterval(()=>{if (document.visibilityState === "visible") refresh();},30_000);
    return ()=>{controller.abort();clearInterval(interval);};
  },[request,historyRefresh]);

  const storeResult = useCallback((result:{state:DeliveryState;delivery:DeliveryRecord|null},hash:Hex)=>{
    setState(result.state);
    setTrackError("");
    const saved = result.delivery;
    if (saved) setHistory(previous=>[saved,...previous.filter(row=>row.sourceHash.toLowerCase()!==saved.sourceHash.toLowerCase())]);
    if ((saved || result.state === "source_failed") && localHash(key)?.toLowerCase()===hash.toLowerCase()) remember(key,null);
    if (saved?.state === "delivered" || saved?.state === "ready_to_mint") remember(key+".mint."+hash.toLowerCase(),null);
  },[key]);

  useEffect(()=>{
    if (!active) return;
    const hash = active;
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const destinationHash = localHash(key+".mint."+hash.toLowerCase());
        const result = await request({action:"track",sourceHash:hash,...(destinationHash ? {destinationHash} : {})},controller.signal);
        if (controller.signal.aborted) return;
        storeResult(result,hash);
        if (result.state === "delivered" || result.state === "source_failed") return;
      } catch (failure) {
        if (controller.signal.aborted) return;
        setTrackError(failure instanceof Error ? failure.message : "Couldn’t check the receipts.");
      }
      timer = setTimeout(poll,15_000);
    }
    void poll();
    return ()=>{controller.abort(); clearTimeout(timer);};
  },[active,key,ping,request,storeResult]);

  async function run(work:()=>Promise<void>) {
    if (inFlight.current) return;
    inFlight.current=true;
    setBusy(true);
    setError("");
    try { await work(); }
    catch (error) { setError(error instanceof Error ? error.message : "Check 1Shot before retrying."); }
    finally { inFlight.current=false; setBusy(false); }
  }

  async function getQuote(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async ()=>{
      if (!isAddress(recipient.trim()) || recipient.trim() === zeroAddress || !/^\d{1,12}(\.\d{1,6})?$/.test(amount)) {
        throw new Error("Enter an Ethereum Sepolia address and a test USDC amount with up to six decimal places.");
      }
      const destination = getAddress(recipient.trim());
      const units = parseUnits(amount,6);
      if (units <= 0n) throw new Error("Enter a positive test USDC amount.");
      const quote:DeliveryQuote = await request({action:"quote",recipient:destination,amount:String(units),revision});
      setReview({recipient:destination,amount:units,quote});
      if (BigInt(quote.allowance) >= units) setApproval(null);
    });
  }

  function beginTracking(hash:Hex) {
    remember(key,hash);
    setActive(hash);
    setState("source_pending");
    setPing(value=>value+1);
  }

  async function sendSource() {
    if (!review) return;
    await run(async ()=>{
      const {recipient,amount,quote} = review;
      if (Date.now() > quote.expiresAt) throw new Error("The quote expired. Refresh it before signing.");
      const unresolved = localHash(key);
      if (unresolved) { beginTracking(unresolved); throw new Error("Check the previous source transaction before sending another."); }
      const action = BigInt(quote.allowance) < amount ? "approve" : "burn";
      const result = await request({action,recipient,amount:String(amount),maxFee:quote.maxFee,revision});
      const expected = deliveryCall(action,recipient,amount,BigInt(quote.maxFee));
      if (!isAddressEqual(result.to,expected.to) || result.data !== expected.data) {
        throw new Error("The transaction details differ from the delivery you reviewed.");
      }
      const hash = await sendTreasuryTransaction(owner,expected.to,expected.data);
      if (action === "approve") setApproval(hash);
      else { beginTracking(hash); setReview(null); setRevision(null); setAmount(""); }
    });
  }

  async function recover(event:FormEvent<HTMLFormElement>,source:Hex|null) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = String(form.get("hash")??"").trim();
    if (!isHash(input)) { setError("Enter a valid transaction hash."); return; }
    await run(async ()=>{
      const hash = source ?? input;
      const result = await request({action:"track",sourceHash:hash,...(source ? {destinationHash:input} : {})});
      if (!source) beginTracking(hash);
      if (source && result.state === "destination_pending") remember(key+".mint."+hash.toLowerCase(),input);
      storeResult(result,hash);
    });
  }

  async function mint(sourceHash:Hex) {
    await run(async ()=>{
      const result = await request({action:"mint",sourceHash});
      if (!isAddressEqual(result.to,messageTransmitter) ||
          decodeFunctionData({abi:transmitterAbi,data:result.data}).functionName !== "receiveMessage") {
        throw new Error("The destination call could not be verified.");
      }
      const hash = await sendTreasuryTransaction(owner,messageTransmitter,result.data,0n,sepoliaId);
      remember(key+".mint."+sourceHash.toLowerCase(),hash);
      setState("destination_pending");
      setTrackError("Destination submitted. Receipt "+hash);
      setPing(value=>value+1);
    });
  }

  const selected = history.find(row=>row.sourceHash.toLowerCase()===active?.toLowerCase());
  const displayState = state ?? selected?.state ?? null;
  return <section className="jar-settlement delivery-panel" aria-labelledby="delivery-title">
    <header className="vault-head"><div><h2 id="delivery-title" tabIndex={-1}>Cross-chain delivery</h2>
      <p>Move test USDC from your Base Sepolia wallet to an Ethereum Sepolia treasury address.</p>
    </div><a className="treasury-link" href="#vault-balance-title">Go to claim balance</a></header>
    <div className="delivery-grid">
      <form className="swap-form" onSubmit={getQuote}>
        <label htmlFor="delivery-recipient">Ethereum Sepolia recipient</label>
        <input id="delivery-recipient" value={recipient} onChange={event=>{setRecipient(event.target.value);setReview(null);setApproval(null);}}
          disabled={busy} readOnly={revision!==null} autoComplete="off" spellCheck={false} required />
        <label htmlFor="delivery-amount">Amount in test USDC</label>
        <input id="delivery-amount" value={amount} inputMode="decimal" onChange={event=>{setAmount(event.target.value);setReview(null);setApproval(null);}}
          disabled={busy} readOnly={revision!==null} required />
        <p>Claim from the Base payout vault first if the fees are still there. 1Shot shows any wallet transaction charges separately.</p>
        <div className="vault-actions">
          <button type="submit" className={review ? "workspace-secondary" : "workspace-primary"} disabled={busy}>{review ? "Refresh delivery quote" : "Get delivery quote"}</button>
          {review && BigInt(review.quote.balance)>=review.amount && !(approval && BigInt(review.quote.allowance)<review.amount) &&
            <button type="button" className="workspace-primary" disabled={busy} onClick={()=>void sendSource()}>
              {BigInt(review.quote.allowance)<review.amount ? "Approve USDC in 1Shot" : "Confirm delivery in 1Shot"}
            </button>}
          {revision!==null && <button type="button" disabled={busy} onClick={()=>{setRevision(null);setReview(null);setApproval(null);setError("");}}>Cancel agent review</button>}
        </div>
        {review && <dl className="treasury-facts">
          <div><dt>Base wallet balance</dt><dd>{usdc(review.quote.balance)}</dd></div>
          <div><dt>Maximum Circle fee</dt><dd>{usdc(review.quote.maxFee)}</dd></div>
          <div><dt>Minimum after Circle fee</dt><dd>{usdc(review.amount-BigInt(review.quote.maxFee))}</dd></div>
        </dl>}
        {review && BigInt(review.quote.balance)<review.amount && <p role="status">Your Base Sepolia wallet needs more test USDC for this transfer.</p>}
        {approval && <p role="status"><a className="treasury-link" href={baseExplorer+approval} target="_blank" rel="noreferrer">View USDC approval ↗</a> · Refresh the quote once it confirms.</p>}
        {error && <p role="alert" className="setup-error">{error}</p>}
      </form>
      <div className="delivery-tracking">
        <h3>Delivery receipts</h3>
        {active && <div aria-live="polite">
          {displayState && <p>{stateLabel[displayState]}</p>}
          {selected && <p>{usdc(selected.amount)} to <code>{selected.recipient}</code></p>}
          {selected?.received && <p>Received <strong>{usdc(selected.received)}</strong></p>}
          <div className="vault-actions">
            <a className="treasury-link" href={baseExplorer+active} target="_blank" rel="noreferrer">Source receipt ↗</a>
            {selected?.destinationHash && <a className="treasury-link" href={ethExplorer+selected.destinationHash} target="_blank" rel="noreferrer">Destination receipt ↗</a>}
            <button type="button" onClick={()=>setPing(value=>value+1)}>Refresh status</button>
          </div>
          {displayState === "ready_to_mint" && <details className="contract-details">
            <summary>Finish on Ethereum Sepolia manually</summary>
            <p>If Circle’s forwarding stalls, submit the attestation in 1Shot. The recipient stays fixed.</p>
            <button type="button" disabled={busy} onClick={()=>void mint(active)}>Review destination transaction</button>
          </details>}
        </div>}
        {trackError && <p role="status">{trackError}</p>}
        {!active && history.length===0 && <p>No deliveries recorded yet.</p>}
        {history.filter(row=>row.sourceHash.toLowerCase()!==active?.toLowerCase()).map(row=>
          <button className="delivery-history-item" type="button" key={row.sourceHash} onClick={()=>{
            setActive(row.sourceHash);setState(row.state);setTrackError("");
          }}>{usdc(row.amount)} · {stateLabel[row.state]} · {row.sourceHash.slice(0,8)}…</button>)}
        <details className="contract-details"><summary>Recover a delivery</summary>
          <form className="swap-recovery" onSubmit={event=>void recover(event,null)}>
            <label htmlFor="delivery-source-hash">Base Sepolia transaction hash</label>
            <div className="vault-actions"><input id="delivery-source-hash" name="hash" required autoComplete="off" />
              <button type="submit" disabled={busy}>Check source receipt</button></div>
          </form>
          {active && displayState!== "delivered" && <form className="swap-recovery" onSubmit={event=>void recover(event,active)}>
            <label htmlFor="delivery-destination-hash">Ethereum Sepolia transaction hash</label>
            <div className="vault-actions"><input id="delivery-destination-hash" name="hash" required autoComplete="off" />
              <button type="submit" disabled={busy}>Check destination receipt</button></div>
          </form>}
        </details>
      </div>
    </div>
    <DeliveryAuthorization owner={owner} />
  </section>;
}
