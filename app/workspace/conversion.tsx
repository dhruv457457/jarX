"use client";

import {useEffect,useRef,useState,type FormEvent} from "react";
import {formatEther,formatUnits,isAddressEqual,isHash,parseEther,parseUnits,type Address,type Hex} from "viem";
import {conversionCall,conversionVenue,type ConversionQuote,type ConversionReceipt} from "../../lib/conversion-types";
import {useWallet} from "../wallet";

type Pending = {hash:Hex;kind:"approve"|"convert";amount:string;minimum:string};
const usdc = (amount:string|null) => amount===null ? "Unavailable" : formatUnits(BigInt(amount),6)+" test USDC";
const explorer = conversionVenue.explorer+"/tx/";

async function request(owner:Address,body?:Record<string,unknown>,signal?:AbortSignal) {
  const response = await fetch("/api/workspace/conversion",{
    method:body ? "POST" : "GET",headers:{"Content-Type":"application/json","X-JarX-Account":owner},body:JSON.stringify(body),signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export function ConvertEthereumFees({owner,onConverted,refresh,visible}:{
  owner:Address;onConverted:(amount:string,hash:Hex)=>void;refresh:number;visible:boolean;
}) {
  const {sendTreasuryTransaction} = useWallet();
  const key = "jarx.conversion."+owner.toLowerCase();
  const [amount,setAmount] = useState("");
  const [limit,setLimit] = useState("2");
  const [quote,setQuote] = useState<ConversionQuote|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [receipt,setReceipt] = useState<Hex|null>(null);
  const [lastConversion,setLastConversion] = useState<Pending|null>(null);
  const [saved,setSaved] = useState<ConversionReceipt|null>(null);
  const inFlight = useRef(false);
  const [pending,setPending] = useState<Pending|null>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(key)??"null");
      return value && isHash(value.hash) && /^(approve|convert)$/.test(value.kind) &&
        /^[1-9]\d{0,23}$/.test(value.amount) && /^[1-9]\d{0,23}$/.test(value.minimum) ? value : null;
    } catch { return null; }
  });
  useEffect(()=>{
    try {
      const value = JSON.parse(localStorage.getItem(key+".confirmed")??"null");
      if (value?.kind==="convert" && isHash(value.hash) && /^[1-9]\d{0,23}$/.test(value.amount) &&
          /^[1-9]\d{0,23}$/.test(value.minimum)) setLastConversion(value);
    } catch { /* Receipt remains available in 1Shot. */ }
  },[key]);
  useEffect(()=>{
    if (!visible) return;
    const controller = new AbortController();
    void request(owner,undefined,controller.signal).then(result=>{
      if (!controller.signal.aborted) setSaved(result.conversion);
    }).catch(()=>{
      if (!controller.signal.aborted) setError("Couldn’t load your saved conversion. You can recover it by transaction hash.");
    });
    return ()=>controller.abort();
  },[owner,refresh,visible]);
  useEffect(()=>{
    if (!pending) return;
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await request(owner,{action:"verify",...pending},controller.signal);
        if (controller.signal.aborted) return;
        if (result.status==="pending") { timer=setTimeout(poll,5000); return; }
        try { localStorage.removeItem(key); } catch { /* Receipt remains available in 1Shot. */ }
        setReceipt(pending.hash);
        setPending(null);
        setQuote(null);
        if (result.status!=="confirmed") { setError("The transaction did not verify. Check its receipt before retrying."); return; }
        setError("");
        if (pending.kind==="approve") { setNotice("WETH approval confirmed. Refresh your conversion quote."); return; }
        setSaved(result.evidence);
        setNotice(`Converted to ${usdc(result.received)}. Review the verified proceeds below to deliver them to your vault.`);
        onConverted(result.received,pending.hash);
      } catch {
        if (!controller.signal.aborted) timer=setTimeout(poll,8000);
      }
    };
    void poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[pending,key,owner,onConverted]);

  async function recover(hash:Hex,legacy?:Pending) {
    if (inFlight.current || pending) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request(owner,legacy ? {action:"verify",...legacy} : {action:"recover",hash});
      if (result.status!=="confirmed") throw new Error("The last conversion receipt could not be verified.");
      if (legacy) {
        try { localStorage.removeItem(key+".confirmed"); } catch { /* Saved receipt remains available. */ }
        setLastConversion(null);
      }
      setSaved(result.evidence);
      setReceipt(hash);
      setNotice(`Verified ${usdc(result.received)} from your conversion.`);
      onConverted(result.received,hash);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t verify the last conversion.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || pending) return;
    setError("");
    setNotice("");
    if (!/^\d{1,4}(\.\d{1,18})?$/.test(amount) || !/^\d{1,3}(\.\d{1,2})?$/.test(limit) ||
        Number(limit)<.01 || Number(limit)>100 || parseEther(amount)<=0n) {
      setError("Enter a positive WETH amount and a cost limit from 0.01% to 100%.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    const units = parseEther(amount);
    const feeLimitBps = Number(parseUnits(limit,2));
    try {
      const refresh = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-quote")==="true";
      if (refresh || !quote) {
        setQuote(null);
        setQuote(await request(owner,{action:"quote",amount:String(units),feeLimitBps}));
        return;
      }
      if (quote.status!=="review") return;
      const kind = BigInt(quote.allowance)<units ? "approve" : "convert";
      const reviewed = {...quote,action:kind,feeLimitBps};
      const result = await request(owner,reviewed);
      const expected = conversionCall(kind,owner,units,BigInt(quote.minimum),BigInt(quote.deadline));
      if (!isAddressEqual(result.to,expected.to) || result.data!==expected.data) throw new Error("The transaction differs from the quote you reviewed.");
      const hash = await sendTreasuryTransaction(owner,expected.to,expected.data,0n,conversionVenue.chain);
      const next = {hash,kind,amount:quote.amount,minimum:quote.minimum} as const;
      try { localStorage.setItem(key,JSON.stringify(next)); } catch { /* Receipt remains available in 1Shot. */ }
      setPending(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t finish the conversion request.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  return <section className="jar-settlement desk-conversion" aria-labelledby="conversion-title">
    <h3 id="conversion-title">Convert Ethereum Sepolia WETH</h3>
    <p>Swap WETH from your wallet into test USDC on Uniswap. JarX checks estimated Ethereum gas and Circle costs before you review.</p>
    <form className="swap-form" onSubmit={submit}>
      <div className="desk-route-fields">
        <label>Amount in test WETH
          <input name="amount" inputMode="decimal" autoComplete="off" required value={amount} disabled={busy || Boolean(pending)}
            onChange={event=>{setAmount(event.target.value);setQuote(null);}} />
        </label>
        <label>Maximum estimated route cost (%)
          <input name="limit" inputMode="decimal" autoComplete="off" required value={limit} disabled={busy || Boolean(pending)}
            onChange={event=>{setLimit(event.target.value);setQuote(null);}} />
        </label>
      </div>
      {quote && <dl className="treasury-facts">
        <div><dt>Wallet WETH balance</dt><dd>{formatEther(BigInt(quote.balance))} test WETH</dd></div>
        <div><dt>Expected swap output</dt><dd>{usdc(quote.output)}</dd></div>
        <div><dt>Minimum swap output</dt><dd>{usdc(quote.minimum)}</dd></div>
        <div><dt>Budget for Ethereum gas</dt><dd>{usdc(quote.networkBudget)}</dd></div>
        <div><dt>Maximum Circle fee</dt><dd>{usdc(quote.circleFee)}</dd></div>
      </dl>}
      {quote && quote.status!=="review" && <p role="status">{quote.status==="cost" ? "Wait. Estimated route costs exceed your limit or would use the proceeds."
        : quote.status==="balance" ? "Your Ethereum Sepolia wallet needs more WETH." : "Wait. JarX couldn’t verify a usable route quote."}</p>}
      <div className="vault-actions">
        <button type="submit" className="workspace-secondary" data-quote="true" disabled={busy || Boolean(pending)}>
          {busy ? "Checking…" : quote ? "Refresh conversion quote" : "Get conversion quote"}
        </button>
        {quote?.status==="review" && <button type="submit" className="workspace-primary" disabled={busy || Boolean(pending)}>
          {BigInt(quote.allowance)<BigInt(quote.amount) ? "Approve WETH in 1Shot" : "Review conversion in 1Shot"}
        </button>}
      </div>
    </form>
    {saved && <div className="vault-actions">
      <a className="treasury-link" href={explorer+saved.hash} target="_blank" rel="noreferrer">
        Verified conversion · {usdc(saved.received)} ↗
      </a>
      <button type="button" disabled={busy || Boolean(pending)} onClick={()=>onConverted(saved.received,saved.hash)}>
        Use proceeds for delivery
      </button>
    </div>}
    {lastConversion && !saved && !pending && <button type="button" className="workspace-secondary" disabled={busy}
      onClick={()=>void recover(lastConversion.hash,lastConversion)}>Review last conversion</button>}
    <details className="contract-details"><summary>Recover a conversion</summary>
      <form className="swap-recovery" onSubmit={event=>{
        event.preventDefault();
        const hash = String(new FormData(event.currentTarget).get("hash")??"").trim();
        if (isHash(hash)) void recover(hash);
        else setError("Enter a valid Ethereum transaction hash.");
      }}>
        <label>Conversion transaction hash <input name="hash" autoComplete="off" required /></label>
        <button type="submit" disabled={busy || Boolean(pending)}>Check conversion receipt</button>
      </form>
    </details>
    {(pending || receipt) && <p><a className="treasury-link" href={explorer+(pending?.hash??receipt)} target="_blank" rel="noreferrer">
      {pending ? "Checking Ethereum receipt ↗" : "View Ethereum receipt ↗"}</a></p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="setup-error">{error}</p>}
  </section>;
}
