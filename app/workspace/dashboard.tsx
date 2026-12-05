"use client";

import { ArrowUpRight, ListFilter, ReceiptText, Route } from "lucide-react";
import { NetworkMark, networkNames, TokenMark } from "./workspace-assets";
import { useState } from "react";
import { formatEther,formatUnits } from "viem";
import type { Dashboard } from "../../lib/dashboard";
import { deliveryRoutes,deliveryStateLabel,type DeliveryRoute } from "../../lib/delivery-types";
import { swapVenues } from "../../lib/swap-types";
import { baseTestId } from "../../lib/treasury-types";

const [base,,arc] = swapVenues;
export const routeAnchors:Record<DeliveryRoute,string> = {
  "base-ethereum":"#delivery-title","ethereum-base":"#ethereum-to-base","arc-base":"#arc-to-base",
};
const usdc = (units:string) => formatUnits(BigInt(units),6)+" test USDC";

export function DashboardOverview({data}:{data:Dashboard}) {
  const { balances } = data;
  return <section className="desk-overview-networks" aria-labelledby="dashboard-holdings-title">
    <div className="desk-control-row"><h2 id="dashboard-holdings-title">Balances by network</h2>
      <a className="desk-quiet-link" href="#fee-sources">View fee routes ↗</a>
    </div>
    <div className="desk-overview-network-cards">
      {balances.map(({chain,heldAt,assets}) => {
        const index = swapVenues.findIndex(item=>item.chain===chain);
        if (index < 0) return null;
        const href = chain === baseTestId ? "#jar-settlement" : chain === arc.chain ? routeAnchors["arc-base"] : routeAnchors["ethereum-base"];
        return <a key={chain} href={href}>
          <strong><NetworkMark index={index} />{networkNames[index]}<ArrowUpRight aria-hidden="true" size={15} /></strong>
          {assets ? assets.map(asset => <span key={asset.symbol}>
            <TokenMark symbol={asset.symbol} size={20} />{formatUnits(BigInt(asset.amount),asset.decimals)} test {asset.symbol}
          </span>) : <span>Balance unavailable</span>}
          <small>{heldAt}</small>
        </a>;
      })}
    </div>
  </section>;
}

type ReceiptRow = { label: string; chain: number; symbol: string; amount: string; href: string };

function receiptRows(data: Dashboard): ReceiptRow[] {
  const rows: ReceiptRow[] = data.payouts.map(receipt => ({
    label: receipt.kind === "release" ? "Basket sale" : "Vault claim",
    chain: base.chain, symbol: "USDC", amount: formatUnits(BigInt(receipt.amount), 6),
    href: base.explorer + "/tx/" + receipt.hash,
  }));
  for (const fee of data.latest) {
    if (!fee) continue;
    const venue = swapVenues.find(item => item.chain === fee.chain);
    if (venue) rows.push({
      label: "Swap fee", chain: fee.chain, symbol: venue.wrappedSymbol, amount: formatEther(BigInt(fee.fee)),
      href: venue.explorer + "/tx/" + fee.hash,
    });
  }
  const credit = data.lastDelivered;
  if (credit?.received && credit.destinationHash) {
    const route = deliveryRoutes[credit.route ?? "base-ethereum"];
    rows.push({
      label: "Delivery confirmed", chain: route.destinationChain, symbol: "USDC",
      amount: formatUnits(BigInt(credit.received), 6), href: route.destinationExplorer + credit.destinationHash,
    });
  }
  return rows;
}

export function DashboardActivity({ data }: { data: Dashboard }) {
  const [network, setNetwork] = useState("all");
  const { transfers } = data;
  const rows = receiptRows(data).filter(row => network === "all" || network === String(row.chain));
  const today = new Map(data.fees.filter(fee => fee.day === data.day).map(fee => [fee.chain, fee]));
  return <>
    <section className="desk-ledger" aria-labelledby="dashboard-receipts-title">
      <div className="desk-ledger-head">
        <h2 id="dashboard-receipts-title">Recent verified receipts</h2>
        <label className="desk-filter"><ListFilter size={15} aria-hidden="true" /><span className="desk-sr">Receipt network</span>
          <select value={network} onChange={event => setNetwork(event.target.value)}>
            <option value="all">All networks</option>
            {swapVenues.map(venue => <option key={venue.chain} value={venue.chain}>{venue.network}</option>)}
          </select>
        </label>
      </div>
      {rows.length ? <table className="desk-ledger-table">
        <thead><tr><th scope="col">Transaction</th><th scope="col">Network</th><th scope="col">Amount</th><th scope="col"><span className="desk-sr">Explorer receipt</span></th></tr></thead>
        <tbody>{rows.map(row => {
          const index = swapVenues.findIndex(venue => venue.chain === row.chain);
          const venue = swapVenues[index];
          return <tr key={row.href + row.label}>
            <th scope="row"><div className="desk-ledger-type"><TokenMark symbol={row.symbol} size={31} />
              <span>{row.label}<small>{venue.network}</small></span></div></th>
            <td><span className="desk-ledger-network"><NetworkMark index={index} />{venue.network}</span></td>
            <td className="desk-ledger-amount">{row.amount} <span>{row.symbol}</span></td>
            <td><a href={row.href} className="desk-receipt-link" target="_blank" rel="noreferrer"
              aria-label={`Open ${row.label} receipt on ${venue.network}, ${row.amount} ${row.symbol}`}><ArrowUpRight size={16} /></a></td>
          </tr>;
        })}</tbody>
      </table> : <div className="desk-empty-ledger"><ReceiptText size={22} aria-hidden="true" /><p>
        {network === "all" ? "Your first verified receipt will appear here." : "No verified receipts for this network."}</p></div>}
    </section>

    <section className="desk-transfer-summary" aria-labelledby="dashboard-transfers">
      <div className="desk-transfer-head"><Route size={17} aria-hidden="true" />
        <h3 id="dashboard-transfers" tabIndex={-1}>Pending deliveries{transfers.count ? ` · ${transfers.count}` : ""}</h3>
        {!transfers.count && <span>None in transit</span>}
      </div>
      {transfers.count > 0 && <ul className="dashboard-rows">{transfers.records.map(record => {
        const route = record.route ?? "base-ethereum";
        const config = deliveryRoutes[route];
        return <li key={route + record.sourceHash}>
          <span><a className="treasury-link" href={routeAnchors[route]}>{config.sourceName} → {config.destinationName}</a>
            <small>{deliveryStateLabel[record.state]}</small></span>
          <span>{usdc(record.amount)}<small>
            {record.conversionHash && <><a href={config.sourceExplorer + record.conversionHash} target="_blank" rel="noreferrer">Conversion ↗</a>{" · "}</>}
            <a href={config.sourceExplorer + record.sourceHash} target="_blank" rel="noreferrer">Source receipt ↗</a>
          </small></span>
        </li>;
      })}</ul>}
      {transfers.count > transfers.records.length && <p>Showing the five latest updates. Open a route for its history.</p>}
    </section>
    <details className="contract-details dashboard-recap">
      <summary>Daily recap · UTC</summary>
      <p>Verified swap fees for {new Date(data.day*86_400_000).toISOString().slice(0,10)}.</p>
      <dl className="dashboard-rows">{swapVenues.map(venue => {
        const fee = today.get(venue.chain);
        return <div key={venue.chain}><dt>{venue.network}</dt><dd>{fee ?
          `${formatEther(BigInt(fee.amount))} test ${venue.wrappedSymbol} · ${fee.count} ${fee.count === 1 ? "receipt" : "receipts"}` :
          "No verified fees"}</dd></div>;
      })}</dl>
    </details>
  </>;
}
