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

export function MarketChart({ visible }: { visible: boolean }) {
  const [asset, setAsset] = useState<MarketAsset>("ETH");
  const [range, setRange] = useState(30);
  const [selected, setSelected] = useState<number | null>(null);
  const [data, setData] = useState<MarketHistory | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/market?asset=" + asset, { signal:controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result: MarketHistory = await response.json();
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Market prices could not load.");
      });
    return () => controller.abort();
  }, [asset, retry]);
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

  return <section className="treasury-panel market-chart" aria-labelledby="market-chart-title">
    <h2 className="desk-sr" id="market-chart-title">Token prices</h2>
    <div className="desk-market-controls">
      <label className="desk-market-asset">
        <TokenMark symbol={asset} size={36} />
        <span className="desk-sr">Market token</span>
        <select value={asset} onChange={event => {
          setAsset(event.target.value as MarketAsset); setSelected(null); setData(null); setError("");
        }}>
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
      : <div className="desk-market-plot">{error ? <p role="status">{error} <button type="button" onClick={() => { setError(""); setRetry(value=>value + 1); }}>Retry</button></p> : data?.asset === asset && !first ? <p>No daily prices available for this period.</p> : <LoadingGlass label="Loading market history…" />}</div>}
    <div className="desk-market-caption">
      <small>Daily market closes in USD · {marketAssets[asset].source}</small>
      {current?.close != null && <output>{current.label} · {format(current.close)}</output>}
    </div>
  </section>;
}
