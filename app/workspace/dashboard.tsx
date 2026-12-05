"use client";

import { formatEther,formatUnits } from "viem";
import type { Dashboard } from "../../lib/dashboard";
import { deliveryRoutes,deliveryStateLabel,type DeliveryRoute } from "../../lib/delivery-types";
import { swapVenues } from "../../lib/swap-types";
import { baseTestId } from "../../lib/treasury-types";

const [base,ethereum,arc] = swapVenues;
const routeAnchors:Record<DeliveryRoute,string> = {
  "base-ethereum":"#delivery-title","ethereum-base":"#ethereum-to-base","arc-base":"#arc-to-base",
};
const usdc = (units:string) => formatUnits(BigInt(units),6)+" test USDC";

function openDelivery(anchor:string) {
  const section = document.getElementById(anchor.slice(1));
  if (section instanceof HTMLDetailsElement) section.open=true;
}

export function DashboardOverview({data,stale}:{data:Dashboard;stale:boolean}) {
  const {balances,payouts,transfers,vault} = data;
  const claimable = vault && BigInt(vault.amount)>0n;
  const baseHasFees = balances[0].assets?.some(asset=>BigInt(asset.amount)>0n);
  const external = balances.find(balance=>balance.chain!==baseTestId &&
    balance.assets?.some(asset=>BigInt(asset.amount)>0n));
  const next = claimable ? {href:"#vault-balance-title",label:"Go to claim"}
    : transfers.count ? {href:"#dashboard-transfers",label:"Track your deliveries"}
    : baseHasFees ? {href:"#jar-settlement",label:"Review your fee basket"}
    : external ? {href:external.chain===ethereum.chain ? routeAnchors["ethereum-base"] : routeAnchors["arc-base"],label:"Review a delivery to Base"}
    : {href:"#source-workbench-title",label:"Collect your first fee"};
  const latestCredit = data.lastDelivered;
  const creditRoute = latestCredit ? deliveryRoutes[latestCredit.route??"base-ethereum"] : null;
  const today = new Map(data.fees.filter(fee=>fee.day===data.day).map(fee=>[fee.chain,fee]));

  return <>
    <div className="dashboard-summary">
      <section className="dashboard-vault" aria-labelledby="dashboard-vault-title">
        <div><h3 id="dashboard-vault-title">Available to claim</h3>
          <p className="dashboard-amount">{vault ? <>
            {formatUnits(BigInt(vault.amount),6)} <span>test USDC</span>
          </> : "Unavailable"}</p>
          <p>{vault ? `${stale ? "Last read at" : "Base payout vault ·"} block ${vault.block}`
            : "Couldn’t read the Base payout vault."}</p>
        </div>
        <a className="workspace-primary" href={next.href} onClick={()=>openDelivery(next.href)}>{next.label}</a>
        {vault?.amount==="0" && <p>Fees become claimable when a basket sale or a delivery credits the vault.</p>}
      </section>
      <section className="dashboard-holdings" aria-labelledby="dashboard-holdings-title">
        <h3 id="dashboard-holdings-title">Balances by network</h3>
        <p>Wallet balances can include deposits from outside JarX. Saved jars are listed below.</p>
        <dl className="dashboard-rows">
          {balances.map(({chain,heldAt,block,assets})=>{
            const venue = swapVenues.find(item=>item.chain===chain);
            const href = chain===baseTestId ? "#jar-settlement" : chain===arc.chain ? routeAnchors["arc-base"] : routeAnchors["ethereum-base"];
            return <div key={chain}>
              <dt><a href={href} className="treasury-link" onClick={()=>openDelivery(href)}>{venue?.network}</a>
                <small>{heldAt}{block ? ` · Block ${block}` : ""}</small></dt>
              <dd>{assets ? assets.map(asset=><span key={asset.symbol}>
                {formatUnits(BigInt(asset.amount),asset.decimals)} test {asset.symbol}
              </span>) : "Balance unavailable"}</dd>
            </div>;
          })}
        </dl>
      </section>
    </div>
    <div className="dashboard-ledger">
      <section className="treasury-panel" aria-labelledby="dashboard-transfers">
        <h3 id="dashboard-transfers" tabIndex={-1}>Pending deliveries{transfers.count ? ` · ${transfers.count}` : ""}</h3>
        {transfers.count ? <ul className="dashboard-rows">
          {transfers.records.map(record=>{
            const route = record.route ?? "base-ethereum";
            const config = deliveryRoutes[route];
            return <li key={route+record.sourceHash}>
              <span><a className="treasury-link" href={routeAnchors[route]}
                onClick={()=>openDelivery(routeAnchors[route])}>{config.sourceName} → {config.destinationName}</a>
                <small>{deliveryStateLabel[record.state]}</small></span>
              <span>{usdc(record.amount)}<small><a href={config.sourceExplorer+record.sourceHash} target="_blank" rel="noreferrer">Source receipt ↗</a></small></span>
            </li>;
          })}
        </ul> : <p>No verified transfers are in progress.</p>}
        {transfers.count>transfers.records.length && <p>Showing the five latest updates. Open a route to see its history.</p>}
      </section>
      <section className="treasury-panel" aria-labelledby="dashboard-receipts-title">
        <h3 id="dashboard-receipts-title">Recent verified receipts</h3>
        {payouts.length || data.latest.some(Boolean) || latestCredit ? <ul className="dashboard-rows">
          {payouts.map(receipt=><li key={receipt.hash}>
            <span>{receipt.kind==="release" ? "Basket sale" : "Vault claim"}<small>Base Sepolia</small></span>
            <a className="treasury-link" href={base.explorer+"/tx/"+receipt.hash} target="_blank" rel="noreferrer">{usdc(receipt.amount)} ↗</a>
          </li>)}
          {data.latest.flatMap(receipt=>{
            const venue = swapVenues.find(item=>item.chain===receipt?.chain);
            return receipt && venue ? [<li key={venue.chain+receipt.hash}>
              <span>Swap fee<small>{venue.network}</small></span>
              <a className="treasury-link" href={venue.explorer+"/tx/"+receipt.hash} target="_blank" rel="noreferrer">
                {formatEther(BigInt(receipt.fee))} test {venue.wrappedSymbol} ↗
              </a>
            </li>] : [];
          })}
          {latestCredit?.received && latestCredit.destinationHash && creditRoute && <li>
            <span>Delivery confirmed<small>{creditRoute.destinationName}</small></span>
            <a className="treasury-link" href={creditRoute.destinationExplorer+latestCredit.destinationHash} target="_blank" rel="noreferrer">
              {usdc(latestCredit.received)} ↗
            </a>
          </li>}
        </ul> : <p>Your first verified swap, payout, or delivery receipt will appear here.</p>}
      </section>
    </div>
    <details className="contract-details dashboard-recap">
      <summary>Daily recap · UTC</summary>
      <p>Verified swap fees for {new Date(data.day*86_400_000).toISOString().slice(0,10)}.</p>
      <dl className="dashboard-rows">{swapVenues.map(venue=>{
        const fee = today.get(venue.chain);
        return <div key={venue.chain}><dt>{venue.network}</dt><dd>{fee ?
          `${formatEther(BigInt(fee.amount))} test ${venue.wrappedSymbol} · ${fee.count} ${fee.count===1 ? "receipt" : "receipts"}` :
          "No verified fees"}</dd></div>;
      })}</dl>
    </details>
  </>;
}
