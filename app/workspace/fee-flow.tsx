"use client";

import { ArrowDownToLine, ArrowUpRight, GitBranch, GlassWater, Pause, Play, RotateCcw, ShoppingBasket, Wallet, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatEther, formatUnits, isAddressEqual, type Address } from "viem";
import type { Dashboard } from "../../lib/dashboard";
import { deliveryRoutes } from "../../lib/delivery-types";
import type { SwapRunView } from "../../lib/swap-run";
import { swapVenues } from "../../lib/swap-types";
import type { Source } from "../../lib/treasury-types";
import { routeAnchors } from "./dashboard";
import { NetworkMark, networkNames, TokenMark, tokenArtwork } from "./workspace-assets";

const routes = [
  { holding: "Fee jar", action: "Basket sale", detail: "A buyer pays USDC for supported assets from the Base jar. The payout vault receives the sale proceeds.", href: "#jar-settlement", icon: ShoppingBasket },
  { holding: "Wallet / jar", action: "Deliver USDC", detail: "Convert WETH held in your Ethereum wallet to USDC. Then deliver it to the Base payout vault.", href: routeAnchors["ethereum-base"], icon: GitBranch },
  { holding: "Wallet / jar", action: "USDC bridge", detail: "Deliver USDC from an Arc fee jar or your Arc wallet to the Base payout vault.", href: routeAnchors["arc-base"], icon: GitBranch },
];

type FeeEvent = { key: string; description: string; symbol: string; tradedSymbol?: string; href: string; index: number; segment: "collect" | "credit"; time?: number };

function eventsFor(data: Dashboard | null, owner: Address, projectRuns: SwapRunView[]): FeeEvent[] {
  const swaps: FeeEvent[] = (data?.latest ?? []).flatMap(receipt => {
    const index = swapVenues.findIndex(venue => venue.chain === receipt?.chain);
    if (!receipt || index < 0) return [];
    const venue = swapVenues[index];
    const holder = receipt.recipient ? (isAddressEqual(receipt.recipient, owner) ? "wallet" : "fee jar") : "fee recipient";
    return [{
      key: receipt.hash + ":" + receipt.index + ":" + venue.chain, time: receipt.time,
      description: `${formatEther(BigInt(receipt.fee))} ${venue.wrappedSymbol} → ${networkNames[index]} ${holder}`,
      symbol: venue.wrappedSymbol, href: venue.explorer + "/tx/" + receipt.hash, index, segment: "collect" as const,
    }];
  });
  const projectEvents: FeeEvent[] = projectRuns.flatMap(projectRun=>{
    const index = swapVenues.findIndex(venue=>venue.chain===(projectRun.plan.chain ?? swapVenues[0].chain));
    if (index < 0) return [];
    return [...projectRun.trades].reverse().map(trade=>({
      key:swapVenues[index].chain+":"+trade.hash,time:trade.time,
      description:`${formatUnits(BigInt(trade.fee),6)} USDC → ${networkNames[index]} fee jar · ${trade.symbol} project swap`,
      symbol:"USDC",tradedSymbol:trade.symbol,href:swapVenues[index].explorer+"/tx/"+trade.hash,index,segment:"collect" as const,
    }));
  });
  const receipts = [...projectEvents,...swaps].sort((a,b)=>(b.time ?? 0)-(a.time ?? 0));
  const projectRun = projectRuns.find(run=>run.releaseHash && run.credit);
  if (projectRun?.releaseHash && projectRun.credit) receipts.unshift({
    key:projectRun.releaseHash,description:`${formatUnits(BigInt(projectRun.credit),6)} USDC → Base vault · Project basket sale`,
    symbol:"USDC",href:swapVenues[0].explorer+"/tx/"+projectRun.releaseHash,index:0,segment:"credit",
  });
  const release = data?.payouts.find(item => item.kind === "release" && item.hash !== projectRun?.releaseHash);
  if (release) receipts.push({
    key: release.hash, description: `${formatUnits(BigInt(release.amount), 6)} USDC → Base vault · Basket sale`,
    symbol: "USDC", href: swapVenues[0].explorer + "/tx/" + release.hash, index: 0, segment: "credit",
  });
  const delivered = data?.lastDelivered;
  const route = delivered?.route;
  if ((route === "ethereum-base" || route === "arc-base") && delivered?.destinationHash && delivered.received !== null) {
    receipts.push({
      key: delivered.destinationHash, description: `${formatUnits(BigInt(delivered.received), 6)} USDC → Base vault · Delivery`,
      symbol: "USDC", href: deliveryRoutes[route].destinationExplorer + delivered.destinationHash,
      index: route === "arc-base" ? 2 : 1, segment: "credit",
    });
  }
  return receipts;
}

type Point = { x: number; y: number };
type Wire = { collect: string; process: string; credit: string };
type Layout = { width: number; height: number; wires: Wire[] };

function motionBatch(receipts: FeeEvent[]) {
  const tokens = new Set<string>();
  return receipts.filter(receipt => {
    const token = receipt.index + ":" + receipt.segment + ":" + (receipt.tradedSymbol ?? receipt.symbol);
    if (tokens.has(token)) return false;
    tokens.add(token);
    return true;
  }).slice(0, 4);
}

function horizontal(from: Point, to: Point) {
  const mid = (from.x + to.x) / 2;
  return `M${from.x} ${from.y} C${mid} ${from.y},${mid} ${to.y},${to.x} ${to.y}`;
}

function measureWires(surface: HTMLElement): Layout | null {
  const bounds = surface.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const narrow = window.matchMedia("(max-width: 700px)").matches;
  function anchor(name: string, side: "left" | "right" | "top") {
    const rect = surface.querySelector<HTMLElement>(`[data-flow-port="${name}"]`)!.getBoundingClientRect();
    const x = side === "left" ? rect.left : side === "right" ? rect.right : rect.left + rect.width / 2;
    const y = side === "top" ? rect.top : rect.top + rect.height / 2;
    return { x: Math.round(x - bounds.left), y: Math.round(y - bounds.top) };
  }
  const vault = anchor("vault", narrow ? "top" : "left");
  return {
    width: bounds.width, height: bounds.height,
    wires: routes.map((_, index) => {
      const process = anchor("action-" + index, "right");
      const edge = Math.round(bounds.width - 7 - index * 5);
      return {
        collect: horizontal(anchor("source-" + index, "right"), anchor("holding-" + index, "left")),
        process: horizontal(anchor("holding-" + index, "right"), anchor("action-" + index, "left")),
        credit: narrow
          ? `M${process.x} ${process.y} Q${edge} ${process.y} ${edge} ${process.y + 12} V${vault.y - 20} Q${edge} ${vault.y - 11} ${edge - 10} ${vault.y - 11} H${vault.x + 10} Q${vault.x} ${vault.y - 11} ${vault.x} ${vault.y}`
          : horizontal(process, vault),
      };
    }),
  };
}

export function FeeFlow({ data, owner, sources, visible, network, onNetwork, projectRuns }: {
  data: Dashboard | null; owner: Address; sources: Source[]; visible: boolean; network: number;
  onNetwork: (network: number) => void;
  projectRuns: SwapRunView[];
}) {
  const id = useId();
  const map = useRef<HTMLDivElement>(null);
  const holderDialog = useRef<HTMLDialogElement>(null);
  const receipts = useMemo(() => eventsFor(data, owner, projectRuns), [data, owner, projectRuns]);
  const seen = useRef(new Set<string>());
  const [layout, setLayout] = useState<Layout | null>(null);
  const [paused, setPaused] = useState(false);
  const [selected, setSelected] = useState("");
  const [selectedToken, setSelectedToken] = useState<{ network: number; symbol: string }>();
  const [run, setRun] = useState(0);
  const [batch, setBatch] = useState<FeeEvent[]>([]);
  useEffect(() => {
    if (!visible || paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const fresh = receipts.filter(item => !seen.current.has(item.key));
    receipts.forEach(item => seen.current.add(item.key));
    if (fresh.length) setBatch(motionBatch(fresh));
  }, [receipts, visible, paused]);
  useEffect(() => {
    const surface = map.current;
    if (!surface || !visible) return;
    function measure() {
      if (!surface) return;
      const next = measureWires(surface);
      if (next) setLayout(next);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    surface.querySelectorAll("[data-flow-port]").forEach(port => observer.observe(port));
    measure();
    return () => observer.disconnect();
  }, [visible, data]);
  const receipt = receipts.find(item => item.key === selected) ?? receipts[0];
  useEffect(() => {
    if (!batch.length) return;
    const end = window.setTimeout(() => setBatch([]), 2700);
    return () => clearTimeout(end);
  }, [batch, run]);

  const venue = swapVenues[network];
  const symbol = selectedToken?.network === network ? selectedToken.symbol : venue.wrappedSymbol;
  const holdings = data?.balances.find(item => item.chain === venue.chain);
  const selectedHolding = holdings?.assets?.find(asset => asset.symbol === symbol);
  const route = routes[network];
  const isOutput = network !== 0 && venue.outputSymbol === symbol;
  const description = isOutput
    ? network === 2 ? "EURC is a trader’s swap output on Arc. The app collects its fee in USDC."
      : "Deliver USDC from an Ethereum fee jar or your wallet to the Base vault."
    : route.detail;

  return <section className="desk-flow" aria-labelledby={id}>
    <div className="desk-flow-header">
      <h2 id={id}>Fee flow</h2>
      {receipt && <div className="desk-flow-actions">
        <button className="desk-motion" type="button" onClick={() => setPaused(value => !value)}>
          {paused ? <Play /> : <Pause />}{paused ? "Play" : "Pause"}
        </button>
        <button className="desk-motion" type="button" disabled={paused} onClick={() => {
          setBatch(motionBatch(receipts));
          setRun(value => value + 1);
        }}>
          <RotateCcw /> Replay
        </button>
      </div>}
    </div>
    <div className="desk-flow-map" ref={map}>
      {layout && <svg className="desk-wires" viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
        {layout.wires.map(({ collect, process, credit }, index) => <g key={collect} data-traced={index === network}>
          <path d={collect} /><path className="requires-action" d={process} /><path className="requires-action" d={credit} />
        </g>)}
        {visible && !paused && batch.map((event, index) => {
          const path = layout.wires[event.index]?.[event.segment];
          if (!path) return null;
          const start = index * .25;
          return <g key={event.key + ":" + run} className="desk-flying-token">
            <path className="desk-wire-active" d={path} />
            <g opacity="0">
              <circle r="12" />
              {event.tradedSymbol && <text textAnchor="middle" dominantBaseline="central" fill="white" fontSize="6">
                {event.tradedSymbol}
                <set attributeName="visibility" to="hidden" begin="indefinite"
                  ref={node => { if (node instanceof SVGAnimationElement) node.beginElementAt(start + .7); }} />
              </text>}
              <image href={tokenArtwork[event.symbol]} width="19" height="19" x="-9.5" y="-9.5" visibility={event.tradedSymbol ? "hidden" : "visible"}>
                {event.tradedSymbol && <set attributeName="visibility" to="visible" begin="indefinite"
                  ref={node => { if (node instanceof SVGAnimationElement) node.beginElementAt(start + .7); }} />}
              </image>
              <set attributeName="opacity" to="1" begin="indefinite" dur="1.85s"
                ref={node => { if (node instanceof SVGAnimationElement) node.beginElementAt(start); }} />
              <animateMotion path={path} dur="1.8s" begin="indefinite" fill="freeze"
                ref={node => { if (node instanceof SVGAnimationElement) node.beginElementAt(start); }} />
            </g>
          </g>;
        })}
      </svg>}
      {routes.map(({ holding, action, href, icon: ProcessIcon }, index) => {
        const chain = swapVenues[index];
        const assets = new Set([chain.wrappedSymbol, chain.outputSymbol,
          ...(data?.balances.find(item => item.chain === chain.chain)?.assets?.map(asset => asset.symbol) ?? [])]);
        const hasSavedJar = index > 0 && sources.some(source => source.kind === "jar" && source.chain === chain.chain);
        const isSelected = network === index;
        const HoldingIcon = index === 0 ? GlassWater : Wallet;
        return <div className="desk-flow-lane" key={chain.chain} style={{ gridRow: index + 1 }}>
          <div className="desk-flow-source">
            <button type="button" className="desk-flow-network" aria-pressed={isSelected}
              onClick={() => { onNetwork(index); setSelectedToken(undefined); }}>
              <NetworkMark index={index} />{networkNames[index]}
            </button>
            <div className="desk-flow-assets">
              {Array.from(assets, asset => <button key={asset} type="button" aria-label={`Trace ${asset} on ${networkNames[index]}`}
                aria-pressed={isSelected && asset === symbol} onClick={() => { onNetwork(index); setSelectedToken({ network: index, symbol: asset }); }}>
                <TokenMark symbol={asset} />{asset}
              </button>)}
            </div>
            <span data-flow-port={"source-" + index} className="desk-source-port" />
          </div>
          <button type="button" className="desk-flow-node" aria-label={`Inspect ${networkNames[index]} holdings`}
            onClick={() => { onNetwork(index); setSelectedToken(undefined); holderDialog.current?.showModal(); }}>
            <span data-flow-port={"holding-" + index} className="desk-flow-orb"><HoldingIcon size={16} /></span>
            {hasSavedJar ? "Wallet / jar" : holding}
          </button>
          <a href={href} className="desk-flow-node">
            <span data-flow-port={"action-" + index} className="desk-flow-orb"><ProcessIcon size={17} /></span>{action}
          </a>
        </div>;
      })}
      <a href="#vault-balance-title" className="desk-flow-node desk-flow-vault">
        <span data-flow-port="vault" className="desk-flow-orb"><TokenMark symbol="USDC" size={38} /></span>
        <strong>Base payout vault</strong><small>USDC claimable</small>
      </a>
    </div>
    <div className="desk-flow-stream">
      <span className="desk-stream-label" data-active={Boolean(receipt) && !paused}><i />Verified receipts</span>
      {receipt ? <div className="desk-flow-receipts">
        <label><span className="desk-sr">Verified receipt</span><select value={receipt.key} onChange={event => setSelected(event.target.value)}>
          {receipts.map(item => <option value={item.key} key={item.key}>{item.description}</option>)}
        </select></label>
        <a className="treasury-link" href={receipt.href} target="_blank" rel="noreferrer" aria-label="Open verified receipt"><ArrowUpRight size={15} /></a>
        {receipt.time && <time>{new Date(receipt.time * 1000).toISOString().slice(11, 19)} UTC</time>}
      </div> : <small>{data ? "Waiting for your first verified receipt" : "Receipt history unavailable"}</small>}
    </div>
    <div className="desk-flow-readout">
      <div><TokenMark symbol={symbol} size={20} /><strong>{symbol} on {networkNames[network]}</strong>
        <span>{isOutput ? (network === 2 ? "Swap output" : "Delivery asset") : route.action}</span>
        {selectedHolding && <small className="desk-flow-balance">{formatUnits(BigInt(selectedHolding.amount), selectedHolding.decimals)} {symbol} · {holdings?.heldAt}</small>}
      </div>
      <p>{description}</p>
      <div className="desk-flow-foot">
        <span><i />Action needed before funds move</span>
        <details><summary>Network &amp; protocol details</summary><p>{venue.network} · {venue.dex} v{venue.version}</p></details>
      </div>
    </div>
    <dialog ref={holderDialog} className="desk-holdings-dialog" aria-labelledby={id + "-holding"}>
      <div className="desk-control-row"><h2 id={id + "-holding"}>{networkNames[network]} holdings</h2>
        <form method="dialog"><button aria-label="Close holdings"><X size={17} /></button></form>
      </div>
      <p>{holdings?.heldAt ?? routes[network].holding}</p>
      <dl className="dashboard-rows">
        {holdings?.assets?.map(asset => <div key={asset.symbol}>
          <dt><TokenMark symbol={asset.symbol} size={20} /> {asset.symbol}</dt>
          <dd>{formatUnits(BigInt(asset.amount), asset.decimals)}</dd>
        </div>) ?? <div><dt>Balance</dt><dd>Unavailable</dd></div>}
      </dl>
      <p><a className="treasury-link" href={routes[network].href} onClick={() => holderDialog.current?.close()}>
        <ArrowDownToLine size={15} /> {routes[network].action}
      </a></p>
    </dialog>
  </section>;
}
