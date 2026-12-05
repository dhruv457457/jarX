"use client";

import { LoadingGlass } from "./loading-glass";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {decodeFunctionData,formatUnits,getAddress,isAddress,isAddressEqual,isHash,parseUnits,zeroAddress,type Address,type Hex} from "viem";
import {
  deliveryCall,deliveryRoutes,deliveryStateLabel,messageTransmitter,transmitterAbi,type DeliveryQuote,type DeliveryRecord,type DeliveryRoute,type DeliveryState,
} from "../../lib/delivery-types";
import {useWallet} from "../wallet";
import {burnEthereumJar} from "../../lib/ethereum-jar-types";
import type {TreasuryDecision} from "../../lib/treasury-policy";
import {DeliveryAuthorization} from "./delivery-permission";

import { Check, Circle } from "lucide-react";
import { TokenMark } from "./workspace-assets";

const endpoint = "/api/workspace/delivery";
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

export function TreasuryDelivery({owner,proposal,historyRefresh,destinationVault,onReceiptChange,route="base-ethereum",suggestedAmount,sourceJar,sourceJarBalance}: {
  owner:Address;proposal?:TreasuryDecision|null;historyRefresh:number;destinationVault?:Address;onReceiptChange?:()=>void;
  route?:DeliveryRoute;suggestedAmount?:{amount:string;hash:Hex};
  sourceJar?:Address;
  sourceJarBalance?:string;
}) {
  const {sendTreasuryTransaction} = useWallet();
  const config = deliveryRoutes[route];
  const titleId = destinationVault ? route+"-delivery-title" : "delivery-title";
  const key = "jarx.delivery."+owner.toLowerCase()+(destinationVault ? "."+route : "");
  const [recipient,setRecipient] = useState((destinationVault ?? owner) as string);
  const [amount,setAmount] = useState("");
  const [conversionHash,setConversionHash] = useState<Hex>();
  const [feeLimit,setFeeLimit] = useState("2");
  const [prepared,setReview] = useState<{recipient:Address;amount:bigint;quote:DeliveryQuote;sourceJar?:Address}|null>(null);
  const review = prepared?.sourceJar === sourceJar ? prepared : null;
  const [revision,setRevision] = useState<number|null>(null);
  const [history,setHistory] = useState<DeliveryRecord[]>([]);
  const [active,setActive] = useState<Hex|null>(()=>localHash(key));
  const [state,setState] = useState<DeliveryState|null>(null);
  const [approval,setApproval] = useState<Hex|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [historyLoaded,setHistoryLoaded] = useState(false);
  const [trackError,setTrackError] = useState("");
  const [ping,setPing] = useState(0);
  const inFlight = useRef(false);
  const recordedStates = useRef(new Map<string, string>());

  useEffect(()=>{
    if (suggestedAmount && !inFlight.current && !sourceJar) {
      setAmount(formatUnits(BigInt(suggestedAmount.amount),6));
      setConversionHash(suggestedAmount.hash);
      setReview(null);
      setApproval(null);
    }
  },[suggestedAmount,sourceJar]);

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
    const response = await fetch(endpoint+(destinationVault ? "?route="+route : ""),{
      method:body ? "POST" : "GET",signal,headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},
      body:body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },[owner,destinationVault,route]);

  useEffect(()=>{
    const controller = new AbortController();
    const refresh = ()=>void request(undefined,controller.signal).then(result=>{
      if (controller.signal.aborted) return;
      setHistoryLoaded(true);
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

  const storeResult = useCallback((result:{state:DeliveryState;delivery:DeliveryRecord|null;linkError?:string},hash:Hex)=>{
    setState(result.state);
    setTrackError(result.linkError ?? "");
    const saved = result.delivery;
    if (saved) setHistory(previous=>[saved,...previous.filter(row=>row.sourceHash.toLowerCase()!==saved.sourceHash.toLowerCase())]);
    if ((saved || result.state === "source_failed") && localHash(key)?.toLowerCase()===hash.toLowerCase()) remember(key,null);
    if (saved?.conversionHash || result.linkError || result.state === "source_failed") {
      remember(key+".conversion."+hash.toLowerCase(),null);
    }
    if (saved?.state === "delivered" || saved?.state === "ready_to_mint") remember(key+".mint."+hash.toLowerCase(),null);
    const receiptKey = hash.toLowerCase();
    const evidenceState = saved?.state + ":" + (saved?.conversionHash ?? "");
    if (saved && recordedStates.current.get(receiptKey) !== evidenceState) {
      recordedStates.current.set(receiptKey,evidenceState);
      onReceiptChange?.();
    }
  },[key,onReceiptChange]);

  useEffect(()=>{
    if (!active) return;
    const hash = active;
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const destinationHash = localHash(key+".mint."+hash.toLowerCase());
        const conversion = localHash(key+".conversion."+hash.toLowerCase());
        const result = await request({action:"track",sourceHash:hash,...(destinationHash ? {destinationHash} : {}),
          ...(conversion ? {conversionHash:conversion} : {})},controller.signal);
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
        throw new Error(`Enter a ${config.destinationName} address and a test USDC amount with up to six decimal places.`);
      }
      const destination = getAddress(recipient.trim());
      const units = parseUnits(amount,6);
      if (units <= 0n) throw new Error("Enter a positive test USDC amount.");
      if (destinationVault && (!/^\d{1,3}(\.\d{1,2})?$/.test(feeLimit) || Number(feeLimit)<.01 || Number(feeLimit)>100)) {
        throw new Error("Enter a Circle fee limit from 0.01% to 100%.");
      }
      setReview(null);
      const quote:DeliveryQuote = await request({action:"quote",recipient:destination,amount:String(units),revision,sourceJar,
        conversionHash:sourceJar ? undefined : conversionHash,
        ...(destinationVault ? {feeLimitBps:Number(parseUnits(feeLimit,2))} : {})});
      setReview({recipient:destination,amount:units,quote,sourceJar});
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
      const action = !sourceJar && BigInt(quote.allowance) < amount ? "approve" : "burn";
      const deadline = Math.floor(quote.expiresAt/1000);
      const result = await request({action,recipient,amount:String(amount),maxFee:quote.maxFee,revision,sourceJar,deadline,
        conversionHash:sourceJar ? undefined : conversionHash,
        ...(destinationVault ? {feeLimitBps:Number(parseUnits(feeLimit,2))} : {})});
      const expected = sourceJar ? burnEthereumJar(sourceJar,amount,BigInt(quote.maxFee),deadline)
        : deliveryCall(action,recipient,amount,BigInt(quote.maxFee),route);
      if (!isAddressEqual(result.to,expected.to) || result.data !== expected.data) {
        throw new Error("The transaction details differ from the delivery you reviewed.");
      }
      const hash = await sendTreasuryTransaction(owner,expected.to,expected.data,0n,config.sourceChain);
      if (action === "approve") setApproval(hash);
      else {
        if (conversionHash && !sourceJar) remember(key+".conversion."+hash.toLowerCase(),conversionHash);
        beginTracking(hash);
        setReview(null); setRevision(null); setAmount(""); setConversionHash(undefined);
      }
    });
  }

  async function recover(event:FormEvent<HTMLFormElement>,source:Hex|null) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = String(form.get("hash")??"").trim();
    if (!isHash(input)) { setError("Enter a valid transaction hash."); return; }
    await run(async ()=>{
      const hash = source ?? input;
      const result = await request({action:"track",sourceHash:hash,...(source ? {destinationHash:input} : {conversionHash:sourceJar ? undefined : conversionHash})});
      if (!source) {
        if (conversionHash && !sourceJar && result.state === "source_pending") remember(key+".conversion."+hash.toLowerCase(),conversionHash);
        beginTracking(hash);
      }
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
      const hash = await sendTreasuryTransaction(owner,messageTransmitter,result.data,0n,config.destinationChain);
      remember(key+".mint."+sourceHash.toLowerCase(),hash);
      setState("destination_pending");
      setTrackError("Destination submitted. Receipt "+hash);
      setPing(value=>value+1);
    });
  }

  const selected = history.find(row=>row.sourceHash.toLowerCase()===active?.toLowerCase());
  const displayState = state ?? selected?.state ?? null;
  const feeConsumesAmount = review && BigInt(review.quote.maxFee)>=review.amount;
  const overLimit = review && destinationVault && (feeConsumesAmount ||
    BigInt(review.quote.maxFee)*10_000n>review.amount*parseUnits(feeLimit,2));
  return <section className="jar-settlement delivery-panel" aria-labelledby={titleId}>
    <header className="vault-head"><div className="desk-delivery-title"><TokenMark symbol="USDC" size={38} /><div><h2 id={titleId} tabIndex={-1}>{destinationVault
      ? `Deliver ${route==="arc-base" ? "Arc" : "Ethereum Sepolia"} USDC to your Base vault` : "Cross-chain delivery"}</h2>
      <p>{destinationVault ? `Bridge test USDC held in your ${config.sourceName} ${sourceJar ? "jar" : "wallet"}. Confirmed USDC arrives in your Base claim balance.` :
        "Move test USDC from your Base Sepolia wallet to an Ethereum Sepolia treasury address."}</p>
    </div></div><a className="treasury-link" href="#vault-balance-title">Go to claim balance</a></header>
    <div className="delivery-grid">
      <form className="swap-form" onSubmit={getQuote}>
        <label htmlFor={titleId+"-recipient"}>{destinationVault ? "Base Sepolia payout vault" : "Ethereum Sepolia recipient"}</label>
        <input id={titleId+"-recipient"} value={recipient} onChange={event=>{setRecipient(event.target.value);setReview(null);setApproval(null);}}
          disabled={busy} readOnly={revision!==null || Boolean(destinationVault)} autoComplete="off" spellCheck={false} required />
        <div className="desk-route-fields">
          <label>Amount in test USDC
            <input id={titleId+"-amount"} name="amount" value={amount} inputMode="decimal" autoComplete="off"
              onChange={event=>{setAmount(event.target.value);setConversionHash(undefined);setReview(null);setApproval(null);}}
              disabled={busy} readOnly={revision!==null} required />
          </label>
          {destinationVault && <label>Maximum Circle fee (%)
            <input name="feeLimit" value={feeLimit} inputMode="decimal" autoComplete="off" required disabled={busy}
              onChange={event=>{setFeeLimit(event.target.value);setReview(null);}} />
          </label>}
        </div>
        {conversionHash && !sourceJar && <p>Using full proceeds from <a className="treasury-link" href={config.sourceExplorer+conversionHash}
          target="_blank" rel="noreferrer">verified Uniswap conversion ↗</a></p>}
        <p>{!destinationVault && "Claim from the Base payout vault first if the fees are still there. "}1Shot shows any wallet transaction charges separately.</p>
        <div className="vault-actions">
          {sourceJar && sourceJarBalance && BigInt(sourceJarBalance)>0n && <button type="button" disabled={busy}
            onClick={()=>{setAmount(formatUnits(BigInt(sourceJarBalance),6));setReview(null);setApproval(null);}}>
            Use jar balance
          </button>}
          <button type="submit" className={review ? "workspace-secondary" : "workspace-primary"} disabled={busy}>{review ? "Refresh delivery quote" : "Get delivery quote"}</button>
          {review && !overLimit && !review.quote.walletBlocked && BigInt(review.quote.balance)>=review.amount &&
            (sourceJar || !(approval && BigInt(review.quote.allowance)<review.amount)) &&
            <button type="button" className="workspace-primary" disabled={busy} onClick={()=>void sendSource()}>
              {!sourceJar && BigInt(review.quote.allowance)<review.amount ? "Approve USDC in 1Shot" : "Confirm delivery in 1Shot"}
            </button>}
          {revision!==null && <button type="button" disabled={busy} onClick={()=>{setRevision(null);setReview(null);setApproval(null);setError("");}}>Cancel agent review</button>}
        </div>
        {review && <dl className="treasury-facts">
          <div><dt>{config.sourceName} {sourceJar ? "jar" : "wallet"} balance</dt><dd>{usdc(review.quote.balance)}</dd></div>
          <div><dt>Maximum Circle fee</dt><dd>{usdc(review.quote.maxFee)}</dd></div>
          {!feeConsumesAmount && <div><dt>Minimum after Circle fee</dt><dd>{usdc(review.amount-BigInt(review.quote.maxFee))}</dd></div>}
        </dl>}
        {review && BigInt(review.quote.balance)<review.amount && <p role="status">The selected source needs more test USDC for this transfer.</p>}
        {overLimit && <p role="status">{feeConsumesAmount ? "Wait. The maximum Circle fee would use the entire transfer."
          : `Wait. The maximum Circle fee exceeds your ${feeLimit}% limit.`}</p>}
        {review?.quote.walletBlocked && <p role="status">1Shot’s Arc gas estimator cannot reach its RPC. Refresh the quote to check again.</p>}
        {approval && <p role="status"><a className="treasury-link" href={config.sourceExplorer+approval} target="_blank" rel="noreferrer">View USDC approval ↗</a> · Refresh the quote once it confirms.</p>}
        {error && <p role="alert" className="setup-error">{error}</p>}
      </form>
      <div className="delivery-tracking">
        <h3>Delivery receipts</h3>
        {active && <div aria-live="polite">
          {displayState && <p>{deliveryStateLabel[displayState]}</p>}
          {selected && <p>{usdc(selected.amount)} to <code>{selected.recipient}</code></p>}
          {selected?.received && <p>Received <strong>{usdc(selected.received)}</strong></p>}
          {displayState && displayState !== "source_failed" && <ol className="desk-delivery-track" aria-label="Transfer progress">
            {[
              ["Source burn confirmed", displayState !== "source_pending"],
              ["Circle attestation available", ["ready_to_mint","destination_pending","delivered"].includes(displayState)],
              ["Destination credit confirmed", displayState === "delivered"],
            ].map(([label, confirmed]) => <li key={String(label)} data-confirmed={Boolean(confirmed)}>
              {confirmed ? <Check size={14} aria-label="Confirmed" /> : <Circle size={14} aria-label="Pending" />}{label}
            </li>)}
          </ol>}
          <div className="vault-actions">
            {selected?.conversionHash && <a className="treasury-link" href={config.sourceExplorer+selected.conversionHash}
              target="_blank" rel="noreferrer">Conversion receipt ↗</a>}
            <a className="treasury-link" href={config.sourceExplorer+active} target="_blank" rel="noreferrer">Source receipt ↗</a>
            {selected?.destinationHash && <a className="treasury-link" href={config.destinationExplorer+selected.destinationHash} target="_blank" rel="noreferrer">Destination receipt ↗</a>}
            <button type="button" onClick={()=>setPing(value=>value+1)}>Refresh status</button>
          </div>
          {displayState === "ready_to_mint" && <details className="contract-details">
            <summary>Finish on {config.destinationName} manually</summary>
            <p>If Circle’s forwarding stalls, submit the attestation in 1Shot. The recipient stays fixed.</p>
            <button type="button" disabled={busy} onClick={()=>void mint(active)}>Review destination transaction</button>
          </details>}
        </div>}
        {trackError && <p role="status">{trackError}</p>}
        {!active && !trackError && !historyLoaded && <LoadingGlass label="Reading delivery history…" />}
        {!active && !trackError && historyLoaded && history.length===0 && <p>No deliveries recorded on this route.</p>}
        {history.filter(row=>row.sourceHash.toLowerCase()!==active?.toLowerCase()).map(row=>
          <button className="delivery-history-item" type="button" key={row.sourceHash} onClick={()=>{
            setActive(row.sourceHash);setState(row.state);setTrackError("");
          }}>{usdc(row.amount)} · {deliveryStateLabel[row.state]} · {row.sourceHash.slice(0,8)}…</button>)}
        <details className="contract-details"><summary>Recover a delivery</summary>
          <form className="swap-recovery" onSubmit={event=>void recover(event,null)}>
            <label htmlFor={titleId+"-source-hash"}>{config.sourceName} transaction hash</label>
            <div className="vault-actions"><input id={titleId+"-source-hash"} name="hash" required autoComplete="off" />
              <button type="submit" disabled={busy}>Check source receipt</button></div>
          </form>
          {active && displayState!== "delivered" && <form className="swap-recovery" onSubmit={event=>void recover(event,active)}>
            <label htmlFor={titleId+"-destination-hash"}>{config.destinationName} transaction hash</label>
            <div className="vault-actions"><input id={titleId+"-destination-hash"} name="hash" required autoComplete="off" />
              <button type="submit" disabled={busy}>Check destination receipt</button></div>
          </form>}
        </details>
      </div>
    </div>
    {!destinationVault && <DeliveryAuthorization owner={owner} />}
    {route === "ethereum-base" && !sourceJar && <DeliveryAuthorization owner={owner} route={route} vault={destinationVault} />}
  </section>;
}
