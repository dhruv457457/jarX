"use client";

import { LoadingGlass } from "./loading-glass";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { marketAssets, type MarketAsset, type MarketHistory } from "../../lib/market";
import { TokenMark } from "./workspace-assets";

const MarketPlot = dynamic(() => import("./market-plot"), {
  ssr: false, loading: () => <div className="desk-market-plot"><LoadingGlass label="Loading chart…" /></div>,
});
const calendar = new Intl.DateTimeFormat("en", {month:"short", day:"numeric", timeZone:"UTC"});
const formatDay = (day: number) => calendar.format(new Date(day * 86_400_000));

function PricePreview({history, range}: {history: MarketHistory; range: number}) {
  const latest = history.points.at(-1);
  const points = latest ? history.points.filter(point => point.day > latest.day - range) : [];
  if (points.length < 2) return null;
  const low = Math.min(...points.map(point => point.close));
  const high = Math.max(...points.map(point => point.close));
  const first = points[0].day;
  const duration = points[points.length - 1].day - first || 1;
  const line = points.map(({day, close}) =>
    `${2 + 96 * (day - first) / duration},${high === low ? 15 : 3 + 24 * (high - close) / (high - low)}`).join(" ");
  return <svg className="desk-price-preview" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
    <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>
  </svg>;
}

export function MarketChart({visible,showPriceList=false,headingId="market-chart-title"}:{
  visible:boolean; showPriceList?:boolean; headingId?:string;
}) {
  const [asset, setAsset] = useState<MarketAsset>("ETH");
  const [range, setRange] = useState(30);
  const [selected, setSelected] = useState<number | null>(null);
  const [markets,setMarkets] = useState<Partial<Record<MarketAsset,MarketHistory|null>>>({});
  const data = markets[asset];
  const [errors,setErrors] = useState<Partial<Record<MarketAsset,boolean>>>({});
  const error = errors[asset] ? "Market prices could not refresh." : "";
  const [retry, setRetry] = useState(0);
  const requestedAsset = showPriceList ? null : asset;
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const requested = requestedAsset ? [requestedAsset] : Object.keys(marketAssets) as MarketAsset[];
    async function load() {
      await Promise.all(requested.map(async symbol=>{
        try {
          const response = await fetch("/api/market?asset="+symbol,{signal:controller.signal});
          if (!response.ok) throw new Error();
          const result:MarketHistory = await response.json();
          if (!controller.signal.aborted) {
            setMarkets(previous=>({...previous,[symbol]:result}));
            setErrors(previous=>({...previous,[symbol]:false}));
          }
        } catch {
          if (!controller.signal.aborted) {
            setMarkets(previous=>({...previous,[symbol]:previous[symbol] ?? null}));
            setErrors(previous=>({...previous,[symbol]:true}));
          }
        }
      }));
    }
    void load();
    const timer = setInterval(()=>{ if (document.visibilityState==="visible") void load(); },300_000);
    return ()=>{controller.abort(); clearInterval(timer);};
  },[requestedAsset,retry,visible]);
  function choose(symbol:MarketAsset) {
    setAsset(symbol);
    setSelected(null);
  }
  const format = useMemo(() => {
    const digits = asset === "ETH" ? 2 : 4;
    return new Intl.NumberFormat("en-US", { style:"currency", currency:"USD", minimumFractionDigits:digits, maximumFractionDigits:digits }).format;
  }, [asset]);
  const points = useMemo(() => {
    const history = data?.asset === asset ? data.points : [];
    const end = history.at(-1)?.day;
    if (end === undefined) return [];
    const start = Math.max(history[0].day, end - range + 1);
    const values = new Map(history.map(point => [point.day, point.close]));
    return Array.from({ length:end - start + 1 }, (_, offset) => {
      const day = start + offset;
      return { day, label: formatDay(day), close: values.get(day) ?? null };
    });
  }, [asset, data, range]);
  const first = points[0], latest = points.at(-1);
  const current = points.find(point => point.day === selected && point.close !== null) ?? latest;
  const change = first?.close && latest?.close != null && points.length > 1 ? (latest.close / first.close - 1) * 100 : null;
  const select = useCallback((index: number) => {
    const point = points[index];
    if (point?.close != null) setSelected(point.day);
  }, [points]);

  return <section className="treasury-panel market-chart" aria-labelledby={headingId}>
    <h2 className={showPriceList ? undefined : "desk-sr"} id={headingId}>Token prices</h2>
    {showPriceList && <div className="desk-agent-prices" role="group" aria-label="Token price list">
      {(Object.keys(marketAssets) as MarketAsset[]).map(symbol=>{
        const last = markets[symbol]?.points.at(-1);
        return <button type="button" key={symbol} aria-pressed={symbol===asset} onClick={()=>choose(symbol)}>
          <TokenMark symbol={symbol} size={25}/>
          <span><strong>{symbol} / USD</strong><small>{last ? formatDay(last.day)+" UTC close" : markets[symbol]===null ? "Unavailable" : "Loading…"}</small></span>
          {last && <span>{new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:symbol==="ETH" ? 2 : 4}).format(last.close)}</span>}
          {markets[symbol] && <PricePreview history={markets[symbol]} range={range}/>}
        </button>;
      })}
    </div>}
    <div className="desk-market-controls">
      <label className="desk-market-asset">
        <TokenMark symbol={asset} size={36} />
        <span className="desk-sr">Market token</span>
        <select value={asset} onChange={event=>choose(event.target.value as MarketAsset)}>
          {Object.entries(marketAssets).map(([symbol, info]) => <option key={symbol} value={symbol}>{info.name} / USD</option>)}
        </select>
      </label>
      <div className="desk-chart-period" role="group" aria-label="Market history period">
        {[7,30].map(days => <button type="button" key={days} aria-pressed={days === range}
          onClick={() => { setRange(days); setSelected(null); }}>{days}D</button>)}
      </div>
    </div>
    <div className="desk-market-amount">
      <strong>{latest?.close != null ? format(latest.close) : "—"}</strong>
      {change !== null && <p>{change > 0 ? "+" : ""}{change.toFixed(2)}% over {range} days</p>}
    </div>
    {visible && first && latest && current ? <MarketPlot points={points} index={points.indexOf(current)}
      onSelect={select} format={format} label={`${asset} daily USD closes from ${first.label} to ${latest.label}. Use arrow keys to inspect.`} />
      : <div className="desk-market-plot">{error ? <p role="status">{error} <button type="button" onClick={() => { setErrors(previous=>({...previous,[asset]:false})); setRetry(value=>value + 1); }}>Retry</button></p> : data?.asset === asset && !first ? <p>No daily prices available for this period.</p> : <LoadingGlass label="Loading market history…" />}</div>}
    {error && first && <p role="status">{error} Showing the last available close.</p>}
    <div className="desk-market-caption">
      <small>Daily market closes in USD · {data?.source ?? marketAssets[asset].source}</small>
      {current?.close != null && <output>{current.label} · {format(current.close)}</output>}
    </div>
  </section>;
}
