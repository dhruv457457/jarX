"use client";

import { useEffect, useState } from "react";
import { marketAssets, type MarketAsset, type MarketHistory } from "../../lib/market";

const calendar = new Intl.DateTimeFormat("en",{month:"short",day:"numeric",timeZone:"UTC"});
const formatDay = (day:number) => calendar.format(new Date(day*86_400_000));
const dollars = (value:number,asset:MarketAsset) =>
  value.toLocaleString("en-US",{style:"currency",currency:"USD",minimumFractionDigits:asset==="ETH"?2:4,maximumFractionDigits:asset==="ETH"?2:4});

export function MarketChart() {
  const [asset,setAsset] = useState<MarketAsset>("ETH");
  const [range,setRange] = useState(30);
  const [selected,setSelected] = useState<number|null>(null);
  const [data,setData] = useState<MarketHistory|null>(null);
  const [error,setError] = useState("");
  const [retry,setRetry] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    void fetch("/api/market?asset="+asset,{signal:controller.signal})
      .then(async response=>{
        if (!response.ok) throw new Error();
        const result:MarketHistory = await response.json();
        if (!controller.signal.aborted) setData(result);
      })
      .catch(()=>{
        if (!controller.signal.aborted) setError("Market prices could not load.");
      });
    return ()=>controller.abort();
  },[asset,retry]);

  const history = data?.asset === asset ? data.points : [];
  const end = history.at(-1)?.day ?? 0;
  const points = history.filter(point=>point.day>end-range);
  const latest = points.at(-1);
  const first = points[0];
  const current = points.find(point=>point.day===selected) ?? latest;
  const change = first && latest && points.length>1 ? (latest.close/first.close-1)*100 : null;
  const min = Math.min(...points.map(point=>point.close));
  const max = Math.max(...points.map(point=>point.close));
  const padding = (max-min || max/140)*.14;
  const x = (day:number) => first && latest && latest.day>first.day ? 12+616*(day-first.day)/(latest.day-first.day) : 320;
  const y = (price:number) => 12+130*(max+padding-price)/(max-min+2*padding);
  const line = points.map((point,index)=>{
    const connect = index>0 && points[index-1].day === point.day-1;
    return (connect?"L":"M")+x(point.day)+" "+y(point.close);
  }).join(" ");

  return <section className="treasury-panel market-chart" aria-labelledby="market-chart-title">
    <div className="operations-chart-head">
      <div><h3 id="market-chart-title">Token prices</h3><p>Daily market closes in USD · {marketAssets[asset].source}</p></div>
      <label className="operations-network">Market token
        <select value={asset} onChange={event=>{
          setAsset(event.target.value as MarketAsset);setSelected(null);setData(null);setError("");
        }}>
          {Object.entries(marketAssets).map(([symbol,info])=><option key={symbol} value={symbol}>{symbol} · {info.name}</option>)}
        </select>
      </label>
    </div>
    <div className="operations-chart-head operations-period">
      <p>{latest ? <><strong>{dollars(latest.close,asset)}</strong> {asset}
        {change !== null && <span className="market-change" data-loss={change<0}>{change>0?"+":""}{change.toFixed(2)}% over {range} days</span>}
      </> : asset}</p>
      <div role="group" aria-label="Market history period">
        {[7,30].map(days=><button type="button" key={days} aria-pressed={days===range}
          onClick={()=>{setRange(days);setSelected(null);}}>{days}D</button>)}
      </div>
    </div>
    {first && current && latest ? <>
      <svg className="market-line" viewBox="0 0 640 155" preserveAspectRatio="none" role="img"
        aria-label={`${asset} daily USD closes from ${formatDay(first.day)} to ${formatDay(latest.day)}`}>
        <path d="M12 30H628 M12 65H628 M12 100H628 M12 135H628" className="market-grid" />
        <path d={line} className="market-price-line" />
        <line x1={x(current.day)} x2={x(current.day)} y1="12" y2="143" className="market-cursor" />
        <circle cx={x(current.day)} cy={y(current.close)} r="4" className="market-dot" />
      </svg>
      <div className="operations-axis"><span>{formatDay(first.day)}</span><span>{formatDay(latest.day)}</span></div>
      {points.length>1 && <input className="market-scrubber" type="range" min={0} max={points.length-1}
        value={points.indexOf(current)} aria-label="Select a daily close"
        aria-valuetext={`${formatDay(current.day)} ${dollars(current.close,asset)}`}
        onChange={event=>setSelected(points[Number(event.target.value)].day)} />}
      <p className="operations-point" aria-live="polite">{formatDay(current.day)} close · {dollars(current.close,asset)}</p>
    </> : error ? <p className="operations-empty" role="status">{error} <button type="button" onClick={()=>{setError("");setRetry(value=>value+1);}}>Retry</button></p>
      : <p className="operations-empty" role="status">Loading market history…</p>}
    <p className="vault-block">Mainnet market prices for reference. Testnet holdings and Uniswap quotes appear separately below.</p>
  </section>;
}
