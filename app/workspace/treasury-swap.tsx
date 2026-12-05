"use client";

import { LoadingGlass } from "./loading-glass";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { formatEther, formatUnits, isAddressEqual, isHash, parseEther, type Address, type Hex } from "viem";
import { buildSwap, feeAsset, swapAmountFits, swapAmountMessage, venueFee, type SwapVenue, type SwapReceipt } from "../../lib/swap-types";
import { type Source } from "../../lib/treasury-types";
import { useWallet } from "../wallet";

import { ArrowDown, ArrowUpRight } from "lucide-react";
import { TokenMark } from "./workspace-assets";

type Quote = {
  minimum: string; output: string; fee: string; deadline: number; block: string; funded: boolean; balance: string; recipient: Address;
  relayerRpcUnavailable?: boolean;
};
type FeeBalance = {amount: string; block: string; recipient: Address};

function readPending(key: string) {
  try {
    const hash = localStorage.getItem(key);
    return hash && isHash(hash) ? hash as Hex : null;
  } catch { return null; }
}

function clearPending(key: string, hash: Hex) {
  try {
    if (readPending(key) === hash) localStorage.removeItem(key);
  } catch { /* The receipt stays available in the wallet. */ }
}

export function TreasurySwap({ venue, owner, jar, sources, onFeeConfirmed }: {
  venue: SwapVenue; owner: Address; jar?: Address; sources: Source[]; onFeeConfirmed: () => void;
}) {
  const { openTreasuryNetwork, sendTreasuryTransaction } = useWallet();
  const id = useId();
  const explorer = venue.explorer + "/tx/";
  const key = `jarx.swap.${venue.chain}.${owner}.${jar ?? owner}`;
  const [selected, setSelected] = useState("");
  const available = sources.filter(source=>source.chain === venue.chain && source.kind === "jar");
  const recipient = jar ?? available.find(source=>source.address === selected)?.address ?? owner;
  const direct = isAddressEqual(recipient,owner);
  const wrappedLabel = "test " + venue.wrappedSymbol;
  const outputLabel = "test " + venue.outputSymbol;
  const amountMessage = swapAmountMessage(venue);
  const [amount, setAmount] = useState(venue.version === 4 ? "0.01" : "0.001");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(() => readPending(key));
  const [history, setHistory] = useState<SwapReceipt[] | null>(null);
  const [balance, setBalance] = useState<FeeBalance | null>(null);
  const [balanceError, setBalanceError] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);

  async function checkFunds() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try { await openTreasuryNetwork(owner,venue.chain); }
    catch (error) {
      setError(error instanceof Error ? error.message : `Couldn’t open ${venue.network} in 1Shot.`);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function trackReceipt(hash: Hex) {
    try { localStorage.setItem(key, hash); } catch { /* The wallet still records submission. */ }
    setPending(hash);
  }

  function findReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hash = new FormData(event.currentTarget).get("receipt");
    if (busy || pending || typeof hash !== "string" || !isHash(hash.trim())) return;
    setError("");
    setNotice("");
    trackReceipt(hash.trim() as Hex);
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await fetch("/api/workspace/swaps?chain="+venue.chain, {
          headers:{"X-JarX-Account":owner}, signal:controller.signal,
        });
        if (!result.ok) throw new Error();
        const payload = await result.json();
        if (!controller.signal.aborted) {
          setHistory(payload.swaps);
          setHistoryError("");
        }
      } catch {
        if (!controller.signal.aborted) setHistoryError("Swap activity is unavailable.");
      }
    }
    void load();
    return () => controller.abort();
  }, [owner, pending, retry, venue.chain]);

  useEffect(() => {
    const controller = new AbortController();
    setBalance(null);
    setBalanceError(false);
    void fetch(`/api/workspace/swaps?chain=${venue.chain}&recipient=${recipient}`,{
      headers:{"X-JarX-Account":owner},signal:controller.signal,
    }).then(async response=>{
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!controller.signal.aborted) setBalance(result);
    }).catch(()=>{
      if (!controller.signal.aborted) setBalanceError(true);
    });
    return () => controller.abort();
  }, [owner,recipient,venue.chain,pending,retry]);

  useEffect(() => {
    if (!pending) return;
    const hash = pending;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function verify() {
      try {
        const response = await fetch("/api/workspace/swaps", {
          method:"POST", signal:controller.signal,
          headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},
          body:JSON.stringify({action:"verify",hash,chain:venue.chain}),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (controller.signal.aborted) return;
        setError("");
        if (result.status === "pending") {
          timer = setTimeout(verify, 5000);
          return;
        }
        if (result.status === "confirmed") {
          const fee = formatEther(BigInt(result.evidence.fee));
          const destination = isAddressEqual(result.evidence.recipient,owner) ? "your wallet" : "your fee jar";
          setNotice(`Swap confirmed. ${fee} ${wrappedLabel} reached ${destination}.`);
          onFeeConfirmed();
        } else {
          setNotice("");
          setError(result.status === "reverted" ? `The swap reverted on ${venue.network}.` : "This receipt did not match a swap and fee for your workspace.");
        }
        clearPending(key,hash);
        setPending(null);
      } catch {
        if (!controller.signal.aborted) {
          setError("JarX couldn’t check the receipt yet. Your transaction link is below.");
          timer = setTimeout(verify, 8000);
        }
      }
    }
    void verify();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, owner, pending, retry, onFeeConfirmed, venue.chain, venue.network, wrappedLabel]);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || pending) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!/^[0-9]{1,2}(?:\.[0-9]{1,18})?$/.test(amount)) {
      setError(amountMessage);
      return;
    }
    const units = parseEther(amount);
    if (!swapAmountFits(units,venue)) {
      setError(amountMessage);
      return;
    }
    inFlight.current = true;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (!quote || submitter?.getAttribute("data-action") === "quote") {
        setQuote(null);
        const response = await fetch("/api/workspace/swaps", {
          method:"POST", headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},
          body:JSON.stringify({action:"quote",amount:String(units),chain:venue.chain,...(selected ? {recipient:selected} : {})}),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        setQuote(result);
        return;
      }
      if (!quote.funded || Date.now() >= quote.deadline * 1000) {
        setQuote(null);
        throw new Error("Get a fresh quote before reviewing in 1Shot.");
      }
      if (quote.relayerRpcUnavailable) return;
      const previous = readPending(key);
      if (previous) { setPending(previous); setQuote(null); return; }
      const minimum = BigInt(quote.minimum);
      if (minimum <= 0n || BigInt(quote.fee) !== venueFee(units,venue.chain) || !isAddressEqual(quote.recipient,recipient)) throw new Error("The quote doesn’t match this swap.");
      const data = buildSwap(owner,recipient,venue.outputToken,units,minimum,BigInt(quote.deadline),venue);
      const hash = await sendTreasuryTransaction(owner,venue.router,data,units,venue.chain);
      trackReceipt(hash);
      setQuote(null);
    } catch (err) {
      const cancelled = err && typeof err === "object" && "code" in err && err.code === 4001;
      setError(cancelled && !(err instanceof Error && err.cause) ? "Swap cancelled in 1Shot."
        : err instanceof Error ? err.message : "The swap didn’t complete.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  const destination = direct ? "Connected wallet" : "Fee jar";
  return <article className="source-card desk-trade-grid" aria-labelledby={id+"-title"}>
    <section className="treasury-panel desk-trade-card">
      <div className="source-card-heading">
        <div className="desk-token-pair"><TokenMark symbol={venue.native} /><TokenMark symbol={venue.outputSymbol} /></div>
        <h3 id={id+"-title"}>{venue.native} → {venue.outputSymbol}</h3>
        <span className="desk-trade-tag">Testnet trade</span>
      </div>
      <form className="swap-form desk-trade-form" onSubmit={review}>
      <label htmlFor={id+"-amount"}>Pay in test {venue.native}</label>
      <div className="desk-amount-field">
        <input id={id+"-amount"} name="amount" inputMode="decimal" autoComplete="off" spellCheck={false} required value={amount}
          disabled={busy || Boolean(pending)} onChange={e => { setAmount(e.target.value); setQuote(null); setError(""); }} />
        <span><TokenMark symbol={venue.native} size={19} />{venue.native}</span>
      </div>
      <div className="desk-trade-arrow" aria-hidden="true"><ArrowDown size={17} /></div>
      <div className="desk-amount-field desk-receive-field" aria-live="polite">
        <div><small>Estimated receive</small><strong>{quote ? formatUnits(BigInt(quote.output),venue.decimals) : "—"}</strong></div>
        <span><TokenMark symbol={venue.outputSymbol} size={19} />{venue.outputSymbol}</span>
      </div>
      {quote && <p className="vault-block">Minimum received · {formatUnits(BigInt(quote.minimum),venue.decimals)} {outputLabel}</p>}
      {!jar && available.length > 0 ? <label className="desk-trade-destination">App fee destination on {venue.network}
        <select value={selected} disabled={busy || Boolean(pending)} onChange={event=>{setSelected(event.target.value);setQuote(null);setError("");}}>
          <option value="">Connected wallet</option>
          {available.map(source=><option key={source.address} value={source.address}>Saved jar · {source.address.slice(0,8)}…{source.address.slice(-4)}</option>)}
        </select>
      </label> : <div className="desk-trade-destination"><small>App fee destination</small><strong className="desk-fixed-destination">{destination}</strong></div>}
      {quote && !quote.funded && <p role="status">This wallet has {quote.balance} test {venue.native}. Add funds on {venue.network} and refresh. 1Shot shows the network fee separately.</p>}
      {quote?.relayerRpcUnavailable && <p role="status">Your swap quote is ready. 1Shot can’t reach its Arc gas estimation endpoint. Check again before opening the wallet.</p>}
      <div className="vault-actions">
        {quote?.relayerRpcUnavailable ? <button type="submit" data-action="quote" disabled={busy}>Check 1Shot again</button>
          : quote && !quote.funded ? <button type="submit" data-action="quote" disabled={busy}>Refresh quote</button> :
          <button className="workspace-primary" type="submit" disabled={busy || Boolean(pending)}>
            {busy ? "Working…" : quote ? `Review on ${venue.network} in 1Shot` : "Get swap quote"}
          </button>}
        {quote && !quote.funded && <button type="button" disabled={busy}
          onClick={()=>void checkFunds()}>{`Open ${venue.network} in 1Shot`}</button>}
        {quote?.funded && !quote.relayerRpcUnavailable && <button type="submit" data-action="quote" disabled={busy}>Refresh quote</button>}
      </div>
      {pending && <div className="claim-receipt">
        <p role="status">Checking swap receipt. <a className="treasury-link" href={explorer+pending} target="_blank" rel="noreferrer">View transaction ↗</a></p>
        <button type="button" onClick={() => {
          clearPending(key,pending);
          setPending(null);
          setError("");
          setNotice("Tracking stopped. Check the transaction in 1Shot before starting another swap.");
        }}>Stop tracking</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="setup-error">{error}</p>}
      </form>
    </section>
    <aside className="treasury-panel desk-swap-evidence">
      <h2>What the treasury receives</h2>
      <dl className="treasury-facts">
        <div><dt>Fee rate</dt><dd>{venue.version === 4 ? "Up to " : ""}0.2%</dd></div>
        <div><dt>App fee</dt><dd><TokenMark symbol={venue.wrappedSymbol} size={18} /> {quote ? formatEther(BigInt(quote.fee)) + " " : ""}{wrappedLabel}</dd></div>
        <div><dt>Recipient</dt><dd>{destination}</dd></div>
      </dl>
      <p className="vault-block">The swap output goes to the trader. The app fee goes to the recipient above.</p>
      <details className="contract-details"><summary>Network &amp; exchange</summary>
        <dl className="treasury-facts"><div><dt>Network</dt><dd>{venue.network}</dd></div>
          <div><dt>Exchange</dt><dd>{venue.dex} v{venue.version}</dd></div></dl>
        {venue.version === 4 && <p>Arc network fees use test USDC. This test pool’s exchange rate can differ from the market rate.</p>}
      </details>
    </aside>
    <section className="treasury-panel desk-swap-history" aria-label="Fee balances and receipts">
    <section className="swap-activity" aria-label={venue.network + " fee destination balance"}>
      <h4>{direct ? "Wallet balance" : "Jar balance"}</h4>
      {balance && isAddressEqual(balance.recipient,recipient) ? <>
        <p><strong>{formatUnits(BigInt(balance.amount),feeAsset(venue).decimals)} {wrappedLabel}</strong></p>
        <p className="vault-block">Block {balance.block} · <a className="treasury-link"
          href={venue.explorer + "/address/" + recipient} target="_blank" rel="noreferrer">Fee destination <ArrowUpRight size={13} /></a></p>
      </> : balanceError ? <p role="status">Balance unavailable. <button type="button" onClick={()=>setRetry(value=>value+1)}>Retry</button></p>
        : <LoadingGlass label="Checking balance…" />}
      {direct && venue.chain !== 84532 && <p>{venue.version === 4
        ? <>Held on Arc. <a className="treasury-link" href="#arc-to-base">Review Arc to Base delivery</a></>
        : <>Held on Ethereum Sepolia. <a className="treasury-link" href="#ethereum-to-base">Convert WETH and review delivery</a></>}</p>}
    </section>
    <section className="swap-activity" aria-label={venue.network + " fee activity"}>
      <h4>Recent fees</h4>
      {historyError ? <p role="status">{historyError} <button type="button" onClick={() => setRetry(value => value+1)}>Retry</button></p>
        : history === null ? <LoadingGlass label="Reading fee receipts…" />
        : !history.length ? <p>Your first confirmed swap fee will appear here.</p>
        : <ul>{(showHistory ? history : history.slice(0,3)).map(receipt => <li key={receipt.hash+":"+receipt.index}>
          <div><strong>{formatEther(BigInt(receipt.fee))} {wrappedLabel}</strong>
            <p>{formatEther(BigInt(receipt.input))} {venue.native} → {formatUnits(BigInt(receipt.output),venue.decimals)} {venue.outputSymbol}</p>
            {receipt.recipient && <p>Fee to {isAddressEqual(receipt.recipient,owner) ? "your wallet" :
              `jar ${receipt.recipient.slice(0,8)}…${receipt.recipient.slice(-4)}`}</p>}</div>
          <a className="treasury-link" href={explorer+receipt.hash} target="_blank" rel="noreferrer">View swap receipt ↗</a>
        </li>)}</ul>}
      {history && history.length > 3 && <button type="button" aria-expanded={showHistory} onClick={()=>setShowHistory(value=>!value)}>
        {showHistory ? "Show fewer receipts" : "Show more receipts"}
      </button>}
      <details className="contract-details"><summary>Find a swap receipt</summary>
        <form className="swap-recovery" onSubmit={findReceipt}>
          <label htmlFor={id+"-receipt"}>Transaction hash</label>
          <div className="vault-actions">
            <input id={id+"-receipt"} name="receipt" autoComplete="off" spellCheck={false} required
              pattern="0x[0-9a-fA-F]{64}" placeholder="0x…" />
            <button type="submit" disabled={busy || Boolean(pending)}>Check receipt</button>
          </div>
        </form>
      </details>
    </section>
    </section>
  </article>;
}
