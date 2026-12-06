"use client";

import { useState } from "react";
import { formatEther, formatUnits } from "viem";
import { swapVenues } from "../../lib/swap-types";
import { NetworkMark, networkNames, TokenMark } from "./workspace-assets";
import type { Operations } from "../../lib/operations";
import type { Dashboard } from "../../lib/dashboard";
import type { SwapRunView } from "../../lib/swap-run";

const date = new Intl.DateTimeFormat("en",{month:"short",day:"numeric",timeZone:"UTC"});
const dayLabel = (day:number) => date.format(new Date(day*86_400_000));

export function OperationsCharts({ operations, network, onNetwork, projectRuns }: {
  operations: Dashboard; network: number; onNetwork: (network: number) => void;
  projectRuns: SwapRunView[];
}) {
  const [range,setRange] = useState(7);
  const chain = swapVenues[network].chain;
  const [selected,setSelected] = useState<number|null>(null);
  const [projectFees,setProjectFees] = useState(true);
  const venue = swapVenues.find(item=>item.chain===chain) ?? swapVenues[0];
  const end = operations.day;
  const start = end-range+1;
  const runReceipts = projectRuns.filter(run=>(run.plan.chain ?? swapVenues[0].chain)===chain)
    .flatMap(run=>[...run.trades].reverse());
  const datedTrades = runReceipts.flatMap(trade=>trade.time===undefined ? [] : [{...trade,day:Math.floor(trade.time/86_400)}]);
  const showProjectFees = projectFees && datedTrades.length>0;
  const byDay = new Map(operations.fees.filter(fee=>fee.chain===chain).map(fee=>[fee.day,fee]));
  const days = Array.from({length:range},(_,i)=>{
    const day = start+i;
    if (showProjectFees) {
      const trades = datedTrades.filter(trade=>trade.day===day);
      return {day,amount:trades.reduce((sum,trade)=>sum+BigInt(trade.fee),0n),count:trades.length};
    }
    const entry = byDay.get(day);
    return {day,amount:BigInt(entry?.amount ?? "0"),count:entry?.count ?? 0};
  });
  const peak = days.reduce((highest,row)=>row.amount>highest ? row.amount : highest,0n);
  const total = days.reduce((sum,row)=>sum+row.amount,0n);
  const point = days.find(row=>row.day===selected) ?? [...days].reverse().find(row=>row.count>0) ?? days.at(-1)!;
  const asset = "test "+(showProjectFees ? "USDC" : venue.wrappedSymbol);
  const formatFee = (amount:bigint) => formatUnits(amount,showProjectFees ? 6 : 18);

  const receipts = operations.latest.filter(receipt => receipt?.chain === chain);
  const receiptRows = [
    ...runReceipts.map(trade => ({ hash: trade.hash, time: trade.time ?? 0,
      symbol: trade.symbol, label: trade.symbol + " project swap fee", amount: formatUnits(BigInt(trade.fee),6) + " USDC" })),
    ...receipts.flatMap(receipt => receipt ? [{ hash: receipt.hash, time: receipt.time,
      symbol: venue.wrappedSymbol, label: "Swap fee", amount: formatEther(BigInt(receipt.fee)) + " " + venue.wrappedSymbol }] : []),
  ].sort((a, b) => b.time - a.time);
  const receiptRow = (receipt: (typeof receiptRows)[number]) => <a key={receipt.hash} className="desk-receipt-row"
    href={venue.explorer + "/tx/" + receipt.hash} target="_blank" rel="noreferrer">
    <span><TokenMark symbol={receipt.symbol} /> {receipt.label}</span>
    <strong>{receipt.amount} ↗</strong>
  </a>;
  const balance = operations.balances.find(item => item.chain === chain);
  return <div className="desk-network-workbench">
    <div className="desk-control-row"><h2>{networkNames[network]} holdings</h2>
      <a className="workspace-secondary" href={network === 0 ? "#jar-settlement" : network === 1 ? "#ethereum-to-base" : "#arc-to-base"}>
        {network === 0 ? "Review basket" : "Review delivery"} ↗
      </a>
    </div>
    <div className="operations-charts">
    {network === 0 ? <BasketComposition snapshot={operations.snapshot} /> :
      <section className="treasury-panel composition">
        <h3>{networkNames[network]} balances</h3>
        <p>{network === 1 ? "Convert wallet WETH before delivering USDC." : "Deliver USDC from an Arc jar or your wallet to Base."}</p>
        <dl className="treasury-facts">
          {balance?.assets?.map(asset => <div key={asset.symbol}><dt><TokenMark symbol={asset.symbol} size={22} /> {asset.symbol}</dt>
            <dd>{formatUnits(BigInt(asset.amount),asset.decimals)}</dd></div>) ?? <div><dt>Balance</dt><dd>Unavailable</dd></div>}
        </dl>
      </section>}
    <section className="treasury-panel fee-chart" aria-labelledby="fee-chart-title">
      <div className="operations-chart-head">
        <div><h3 id="fee-chart-title">Fees collected</h3><p>Verified swap fees by day · UTC</p></div>
        <label className="operations-network"><span className="desk-sr">Fee network</span>
          <select value={chain} onChange={event=>{onNetwork(swapVenues.findIndex(item => item.chain === Number(event.target.value)));setSelected(null);}}>
            {swapVenues.map(item=><option key={item.chain} value={item.chain}>{item.network}</option>)}
          </select>
        </label>
      </div>
      <div className="operations-chart-head operations-period">
        <p><strong>{formatFee(total)}</strong> {asset}</p>
        <div role="group" aria-label="Fee history period">
          {[7,30].map(days=><button type="button" key={days} aria-pressed={days===range}
            onClick={()=>{setRange(days);setSelected(null);}}>{days}D</button>)}
        </div>
      </div>
      {datedTrades.length>0 && <label className="operations-network">Fee asset
        <select value={showProjectFees ? "project" : "wallet"} onChange={event=>{setProjectFees(event.target.value==="project");setSelected(null);}}>
          <option value="project">Project swaps · test USDC</option>
          <option value="wallet">Manual swaps · test {venue.wrappedSymbol}</option>
        </select>
      </label>}
      {peak > 0n ? <>
        <p className="operations-point" aria-live="polite">{dayLabel(point.day)} · {formatFee(point.amount)} {asset} · {point.count} {point.count === 1 ? "receipt" : "receipts"}</p>
        <div className="operations-bars" aria-label="Daily fee amounts">
          {days.map(row=><button key={row.day} type="button" aria-pressed={row.day===point.day}
            title={dayLabel(row.day)+" · "+formatFee(row.amount)+" "+asset}
            aria-label={dayLabel(row.day)+", "+formatFee(row.amount)+" "+asset}
            onClick={()=>setSelected(row.day)}>
            <span style={{height:Math.max(row.amount>0n ? 3 : 0,Number(row.amount*100n/peak))+"%"}} />
          </button>)}
        </div>
        <div className="operations-axis"><span>{dayLabel(start)}</span><span>{dayLabel(end)}</span></div>
      </> : <p className="operations-empty">No verified fees in this period on {venue.network}.</p>}
    </section>
    </div>
    <div className="desk-control-row desk-source-receipts"><h2>Recent receipts</h2><small><NetworkMark index={network} /> {networkNames[network]}</small></div>
    <div className="treasury-panel desk-source-ledger">
      {receiptRows.slice(0, 6).map(receiptRow)}
      {receiptRows.length > 6 && <details>
        <summary>Show {receiptRows.length - 6} more receipts</summary>
        {receiptRows.slice(6).map(receiptRow)}
      </details>}
      {!receiptRows.length && <p>No verified fees on this network yet.</p>}
    </div>
  </div>;
}

function BasketComposition({snapshot}:{snapshot:Operations["snapshot"]}) {
  const weth = BigInt(snapshot?.weth ?? "0");
  const usdc = BigInt(snapshot?.usdc ?? "0");
  const estimate = snapshot?.estimate != null ? BigInt(snapshot.estimate) : null;
  const share = estimate !== null && estimate > 0n ? Number((estimate-usdc)*1000n/estimate)/10 : null;
  return <section className="treasury-panel composition" aria-labelledby="composition-title">
    <h3 id="composition-title">Base basket jar assets</h3>
    <div className="composition-body">
      {share !== null && <div className="composition-ring" aria-hidden="true"
        style={{background:`conic-gradient(var(--chart-weth) ${share}%, var(--chart-usdc) 0)`}}>
        <span><strong>{formatUnits(estimate!,6)}</strong><small>test USDC</small></span>
      </div>}
      {snapshot ? <dl className="composition-balances">
        <div><dt><TokenMark symbol="WETH" size={20} /> Wrapped Ether <small>Test WETH</small></dt>
          <dd>{formatEther(weth)} WETH
            {estimate !== null && weth > 0n && <small>≈ {formatUnits(estimate-usdc,6)} test USDC</small>}</dd></div>
        <div><dt><TokenMark symbol="USDC" size={20} /> USD Coin <small>Test USDC</small></dt>
          <dd>{formatUnits(usdc,6)} USDC</dd></div>
      </dl> : <p>Base jar balance unavailable.</p>}
    </div>
    {snapshot && <p className="vault-block">{estimate === null ? "WETH price unavailable. Token balances shown." :
      estimate > 0n ? `Uniswap quote before gas · Base block ${snapshot.block}` : "There are no supported assets to value yet."}</p>}
  </section>;
}
