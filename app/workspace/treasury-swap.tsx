"use client";

import { LoadingGlass } from "./loading-glass";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { formatEther, formatUnits, isAddressEqual, isHash, parseEther, type Address, type Hex } from "viem";
import { managedTokenPolicy } from "../../lib/managed-token-routes";
import { buildSwap, feeAsset, swapAmountFits, swapAmountMessage, venueFee, type SwapVenue, type SwapReceipt } from "../../lib/swap-types";
import { baseTestId, type Source } from "../../lib/treasury-types";
import { useWallet } from "../wallet";

import { ArrowDown, ArrowUpRight } from "lucide-react";
import { TokenMark } from "./workspace-assets";

type Destination = "basket" | "auto" | "hold";
type Quote = {
  minimum: string; output: string; fee: string; deadline: number; block: string; funded: boolean; balance: string; recipient: Address;
  destination?: {address: Address; kind: Destination; label: string} | null;
  relayerRpcUnavailable?: boolean;
};
type FeeBalance = {amount: string; block: string; recipient: Address};
type Pending = {hash: Hex; destination?: Destination};
type ManagedJars = {portfolio: {settleJar: Address; holdJar: Address} | null};
const shortAddress = (address: Address) => `${address.slice(0,8)}…${address.slice(-4)}`;

function readPending(key: string): Pending | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    if (isHash(raw)) return {hash: raw as Hex};
    const saved = JSON.parse(raw) as {hash?: unknown; destination?: unknown};
    if (typeof saved.hash !== "string" || !isHash(saved.hash)) return null;
    const destination = saved.destination === "auto" || saved.destination === "hold" || saved.destination === "basket"
      ? saved.destination : undefined;
    return {hash: saved.hash as Hex, destination};
  } catch { return null; }
}

function clearPending(key: string, hash: Hex) {
  try {
    if (readPending(key)?.hash === hash) localStorage.removeItem(key);
  } catch { /* The receipt stays available in the wallet. */ }
}

export function TreasurySwap({ venue, owner, jar, sources, onFeeConfirmed }: {
  venue: SwapVenue; owner: Address; jar?: Address; sources: Source[]; onFeeConfirmed: () => void;
}) {
  const { openTreasuryNetwork, sendTreasuryTransaction } = useWallet();
  const id = useId();
  const explorer = venue.explorer + "/tx/";
  const key = `jarx.swap.${venue.chain}.${owner}.${jar ?? owner}`;
  const base = venue.chain === baseTestId;
  const [selected, setSelected] = useState("");
  const [managed, setManaged] = useState<{auto: Address; hold: Address} | null>(null);
  const available = sources.filter(source=>source.chain === venue.chain && source.kind === "jar");
  const [selectedTarget, setTarget] = useState<Destination>(() => base ? readPending(key)?.destination ?? "basket" : "basket");
  const feeRoute = managedTokenPolicy(venue.chain, feeAsset(venue).address);
  // The Base swap fee is paid in the wrapped token, so only canonical USDC can use the auto-settle jar.
  const target: Destination = selectedTarget === "auto" && feeRoute.destination !== "auto" ? "hold" : selectedTarget;
  const managedRecipient = base && managed && jar
    ? target === "auto" ? managed.auto : target === "hold" ? managed.hold : null : null;
  const recipient = managedRecipient ?? jar ?? available.find(source=>source.address === selected)?.address ?? owner;
  const direct = isAddressEqual(recipient,owner);
  const feeLabel = "test " + venue.wrappedSymbol;
  const wrappedLabel = "test " + venue.wrappedSymbol;
  const outputLabel = "test " + venue.outputSymbol;
  const amountMessage = swapAmountMessage(venue);
  const [amount, setAmount] = useState(venue.version === 4 ? "0.01" : "0.001");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [pending, setPending] = useState<Pending | null>(() => readPending(key));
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

  function trackReceipt(hash: Hex, destination?: Destination) {
    const saved: Pending = {hash, ...(destination && destination !== "basket" ? {destination} : {})};
    try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* The wallet still records submission. */ }
    setPending(saved);
  }

  function findReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hash = new FormData(event.currentTarget).get("receipt");
    if (busy || pending || typeof hash !== "string" || !isHash(hash.trim())) return;
    setError("");
    setNotice("");
    trackReceipt(hash.trim() as Hex, target);
  }

  useEffect(() => {
    if (!base) { setManaged(null); return; }
    const controller = new AbortController();
    void fetch("/api/workspace/managed-jars",{headers:{"X-JarX-Account":owner},signal:controller.signal})
      .then(async response=>response.ok ? await response.json() as ManagedJars : null)
      .then(result=>{
        if (controller.signal.aborted) return;
        setManaged(result?.portfolio ? {auto:result.portfolio.settleJar,hold:result.portfolio.holdJar} : null);
      }).catch(()=>undefined);
    return ()=>controller.abort();
  },[base,owner]);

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
    const hash = pending.hash;
    const destination = pending.destination;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function verify() {
      try {
        const response = await fetch("/api/workspace/swaps", {
          method:"POST", signal:controller.signal,
          headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},
          body:JSON.stringify({action:"verify",hash,chain:venue.chain,...(destination ? {destination} : {})}),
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
          const destinationLabel = isAddressEqual(result.evidence.recipient,owner) ? "your wallet"
            : result.evidence.recipient.toLowerCase() === managed?.auto.toLowerCase() ? "your auto-settle jar"
            : result.evidence.recipient.toLowerCase() === managed?.hold.toLowerCase() ? "your hold jar" : "your fee jar";
          setNotice(`Swap confirmed. ${fee} ${wrappedLabel} reached ${destinationLabel}.`);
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
  }, [key, owner, pending, retry, onFeeConfirmed, venue.chain, venue.network, wrappedLabel, managed]);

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
          body:JSON.stringify({action:"quote",amount:String(units),chain:venue.chain,
            ...(base && target !== "basket" ? {destination:target} : selected ? {recipient:selected} : {})}),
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
      trackReceipt(hash, base ? target : undefined);
      setQuote(null);
    } catch (err) {
      const cancelled = err && typeof err === "object" && "code" in err && err.code === 4001;
      setError(cancelled && !(err instanceof Error && err.cause) ? "Swap cancelled in 1Shot."
        : err instanceof Error ? err.message : "The swap didn’t complete.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  const destination = direct ? "Connected wallet"
    : !base || target === "basket" ? "Fee jar" : target === "auto" ? "Auto-settle jar" : "Hold jar";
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
      {base && jar ? <label className="desk-trade-destination">App fee destination on {venue.network}
        <select value={target} disabled={busy || Boolean(pending)}
          onChange={event=>{setTarget(event.target.value as Destination);setQuote(null);setError("");}}>
          <option value="basket">Basket jar · {shortAddress(jar)}</option>
          {managed && <option value="auto" disabled={feeRoute.destination !== "auto"}>
            Auto-settle jar · {shortAddress(managed.auto)}{feeRoute.destination === "auto" ? "" : " (canonical USDC only)"}</option>}
          {managed && <option value="hold">Hold jar · {shortAddress(managed.hold)}</option>}
        </select>
        <small>{quote ? `${formatEther(BigInt(quote.fee))} ${wrappedLabel}` : `0.2% ${wrappedLabel}`} fee to {shortAddress(recipient)}</small>
      </label> : !jar && available.length > 0 ? <label className="desk-trade-destination">App fee destination on {venue.network}
        <select value={selected} disabled={busy || Boolean(pending)} onChange={event=>{setSelected(event.target.value);setQuote(null);setError("");}}>
          <option value="">Connected wallet</option>
          {available.map(source=><option key={source.address} value={source.address}>Saved jar · {source.address.slice(0,8)}…{source.address.slice(-4)}</option>)}
        </select>
      </label> : <div className="desk-trade-destination"><small>App fee destination</small><strong className="desk-fixed-destination">{destination}</strong></div>}
      {base && target !== "basket" && <p role="status">This fee is paid in {feeLabel}, not test USDC. {feeRoute.reason}
        {" "}{feeLabel} in a managed jar needs a sale or conversion before it becomes claimable.</p>}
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
        <p role="status">Checking swap receipt. <a className="treasury-link" href={explorer+pending.hash} target="_blank" rel="noreferrer">View transaction ↗</a></p>
        <button type="button" onClick={() => {
          clearPending(key,pending.hash);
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
