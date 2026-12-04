"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatEther, formatUnits, isHash, parseEther, type Hex } from "viem";
import { buildSwap, swapFee, swapMax, swapMin, swapRouter, type SwapReceipt } from "../../lib/swap-types";
import { testUsdc, type TreasuryProof } from "../../lib/treasury-types";
import { useWallet } from "../wallet";

type Quote = {
  minimum: string; output: string; fee: string; deadline: number; block: string; funded: boolean; balance: string;
};
const explorer = "https://sepolia.basescan.org/tx/";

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

export function TreasurySwap({ proof, onFeeConfirmed }: { proof: TreasuryProof; onFeeConfirmed: () => void }) {
  const { sendTreasuryTransaction } = useWallet();
  const owner = proof.collector;
  const key = `jarx.swap.${proof.chainId}.${owner}.${proof.jar}`;
  const [amount, setAmount] = useState("0.001");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(() => readPending(key));
  const [history, setHistory] = useState<SwapReceipt[]>([]);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);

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
        const result = await fetch("/api/workspace/swaps", {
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
  }, [owner, pending, retry]);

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
          body:JSON.stringify({action:"verify",hash}),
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
          setNotice(`Swap confirmed. ${fee} test WETH reached your fee jar.`);
          onFeeConfirmed();
        } else {
          setNotice("");
          setError(result.status === "reverted" ? "The swap reverted on Base Sepolia." : "This receipt did not match a fee-paying swap for your jar.");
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
  }, [key, owner, pending, retry, onFeeConfirmed]);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || pending) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!/^[0-9]{1,2}(?:\.[0-9]{1,18})?$/.test(amount)) {
      setError("Enter 0.0001 to 0.01 test ETH.");
      return;
    }
    const units = parseEther(amount);
    if (units < swapMin || units > swapMax) {
      setError("Enter 0.0001 to 0.01 test ETH.");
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
          body:JSON.stringify({action:"quote",amount:String(units)}),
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
      const previous = readPending(key);
      if (previous) { setPending(previous); setQuote(null); return; }
      const minimum = BigInt(quote.minimum);
      if (minimum <= 0n || BigInt(quote.fee) !== swapFee(units)) throw new Error("The quote doesn’t match this swap.");
      const data = buildSwap(owner, proof.jar, testUsdc, units, minimum, BigInt(quote.deadline));
      const hash = await sendTreasuryTransaction(owner, swapRouter, data, units);
      trackReceipt(hash);
      setQuote(null);
    } catch (err) {
      const cancelled = err && typeof err === "object" && "code" in err && err.code === 4001;
      setError(cancelled ? "Swap cancelled in 1Shot." : err instanceof Error ? err.message : "The swap didn’t complete.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  return <section className="swap-workbench" aria-labelledby="treasury-swap-title">
    <form className="treasury-review swap-form" onSubmit={review}>
      <h2 id="treasury-swap-title">Swap and collect a fee</h2>
      <p>Swap test ETH for test USDC on Uniswap v3. Your fee jar receives 0.2% of the input in test WETH.</p>
      <label htmlFor="swap-amount">Pay in test ETH</label>
      <input id="swap-amount" name="amount" inputMode="decimal" autoComplete="off" required value={amount}
        disabled={busy || Boolean(pending)} onChange={e => { setAmount(e.target.value); setQuote(null); setError(""); }} />
      {quote && <dl className="treasury-facts">
        <div><dt>Expected in your wallet</dt><dd>{formatUnits(BigInt(quote.output),6)} test USDC</dd></div>
        <div><dt>Minimum received</dt><dd>{formatUnits(BigInt(quote.minimum),6)} test USDC</dd></div>
        <div><dt>App fee to your jar</dt><dd>{formatEther(BigInt(quote.fee))} test WETH</dd></div>
      </dl>}
      {quote && !quote.funded && <p role="status">This wallet has {quote.balance} test ETH. Add enough Base Sepolia test ETH for the swap input, then refresh the quote. 1Shot shows the network fee separately.</p>}
      <div className="vault-actions">
        {quote && !quote.funded ? <button type="submit" data-action="quote" disabled={busy}>Refresh quote</button> :
          <button className="workspace-primary" type="submit" disabled={busy || Boolean(pending)}>
            {busy ? "Working…" : quote ? "Review swap in 1Shot" : "Get swap quote"}
          </button>}
        {quote?.funded && <button type="submit" data-action="quote" disabled={busy}>Refresh quote</button>}
      </div>
      {pending && <div className="claim-receipt">
        <p role="status">Checking swap receipt. <a className="treasury-link" href={explorer+pending} target="_blank" rel="noreferrer">View on BaseScan ↗</a></p>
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
    <section className="swap-activity" aria-labelledby="swap-activity-title">
      <h2 id="swap-activity-title">App fee activity</h2>
      {historyError ? <p role="status">{historyError} <button type="button" onClick={() => setRetry(value => value+1)}>Retry</button></p>
        : !history.length ? <p>Your first confirmed swap fee will appear here.</p>
        : <ul>{history.map(receipt => <li key={receipt.hash+":"+receipt.index}>
          <div><strong>{formatEther(BigInt(receipt.fee))} test WETH</strong>
            <p>App swap fee · {formatEther(BigInt(receipt.input))} test ETH → {formatUnits(BigInt(receipt.output),6)} test USDC</p></div>
          <a className="treasury-link" href={explorer+receipt.hash} target="_blank" rel="noreferrer">View swap receipt ↗</a>
        </li>)}</ul>}
      <details className="contract-details"><summary>Find a swap receipt</summary>
        <form className="swap-recovery" onSubmit={findReceipt}>
          <label htmlFor="swap-receipt">Base Sepolia transaction hash</label>
          <div className="vault-actions">
            <input id="swap-receipt" name="receipt" autoComplete="off" spellCheck={false} required
              pattern="0x[0-9a-fA-F]{64}" placeholder="0x…" />
            <button type="submit" disabled={busy || Boolean(pending)}>Check receipt</button>
          </div>
        </form>
      </details>
    </section>
  </section>;
}
