"use client";

import Link from "next/link";
import { useAnimate } from "motion/react-mini";
import { LoadingGlass } from "./loading-glass";
import { Activity, ArrowRight, BookOpen, GlassWater, ReceiptText, RotateCw, ShoppingBasket } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { arcTestId } from "../../lib/arc-swap";
import { sepoliaId, type DeliveryRoute, type SourceJarRoute } from "../../lib/delivery-types";
import { swapVenues } from "../../lib/swap-types";
import type { TreasuryDecision } from "../../lib/treasury-policy";
import type { RecordingChain } from "../../lib/swap-run-types";
import { baseTestId, type Source, type TreasuryProof } from "../../lib/treasury-types";
import { BuyerReview } from "./buyer-review";
import { ConvertEthereumFees } from "./conversion";
import { DashboardActivity, DashboardOverview, routeAnchors } from "./dashboard";
import { TreasuryDelivery } from "./delivery";
import { SourceJarPicker, useSourceJars } from "./source-jars";
import { FeeFlow } from "./fee-flow";
import { NetworkMark, networkNames } from "./workspace-assets";
import { JarSettlement } from "./jar-settlement";
import { MarketChart } from "./market-chart";
import { useTreasuryOperations } from "./operations";
import { OperationsCharts } from "./operations-charts";
import { SettlementAgent } from "./settlement-agent";
import type { SettlementPosition } from "../../lib/settlement-decision";
import { RouteReview } from "./route-review";
import { TreasuryAgent } from "./treasury-agent";
import { TreasuryDetails } from "./treasury-design";
import { TreasurySwap } from "./treasury-swap";
import { SwapRunPanel, useSwapRun } from "./swap-run";
import { VaultBalance } from "./vault-balance";
import { useWorkspaceFocus, useWorkspaceLocation, type WorkspaceView } from "./workspace-navigation";

const routes: { id: DeliveryRoute; label: string; section: string }[] = [
  { id: "base-ethereum", label: "Base → Ethereum", section: "base-delivery" },
  { id: "arc-base", label: "Arc → Base", section: "arc-to-base" },
  { id: "ethereum-base", label: "Ethereum → Base", section: "ethereum-to-base" },
];

function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="treasury-title"><h1>{title}</h1>{children && <p>{children}</p>}</div>;
}

function SectionLinks({ active, links }: { active: WorkspaceView; links: [WorkspaceView, string][] }) {
  return <nav className="desk-section-links" aria-label="Section views">
    {links.map(([id, label]) => <a key={id} href={"#" + id} aria-current={active === id ? "page" : undefined}>{label}</a>)}
  </nav>;
}

const feeViews: [WorkspaceView, string][] = [["fee-sources", "Collection"], ["swap-demo", "Swaps"], ["basket-sale", "Basket sale"]];
const activityViews: [WorkspaceView, string][] = [["activity", "Receipts"], ["delivery", "Delivery tracker"]];

function SwapWorkbench({ proof, sources, onFeeConfirmed }: {
  proof: TreasuryProof; sources: Source[]; onFeeConfirmed: () => void;
}) {
  const [network, setNetwork] = useState(0);
  const [opened, setOpened] = useState([0]);
  function select(index: number) {
    setNetwork(index);
    setOpened(previous => previous.includes(index) ? previous : [...previous, index]);
  }

  return <section className="source-workbench desk-workbench" aria-labelledby="source-workbench-title">
    <h2 id="source-workbench-title" className="desk-sr">Swap and collect a fee</h2>
    <div className="desk-control-row">
      <div className="desk-network-picker" role="group" aria-label="Swap network">
        {swapVenues.map((venue, index) => <button key={venue.chain} type="button"
          aria-pressed={index === network} onClick={() => select(index)}>
          <NetworkMark index={index} />{networkNames[index]}
        </button>)}
      </div>
      <Link className="desk-quiet-link" href="/workspace?setup=connect&kind=jar">Add a fee jar ↗</Link>
    </div>
    {swapVenues.map((venue, index) => opened.includes(index) &&
      <div key={venue.chain} hidden={index !== network}>
        <TreasurySwap venue={venue} owner={proof.collector} jar={venue.chain === proof.chainId ? proof.jar : undefined}
          sources={sources} onFeeConfirmed={onFeeConfirmed} />
      </div>)}
  </section>;
}

export function DashboardWorkspace({ proof, sources, savedAddresses, setupStatus }: {
  proof: TreasuryProof; sources: Source[]; savedAddresses: ReactNode; setupStatus: ReactNode;
}) {
  const { anchor, view } = useWorkspaceLocation();
  const treasurySelected = anchor === "treasury-agent-title";
  const [panes, animate] = useAnimate<HTMLDivElement>();
  const [revision, setRevision] = useState(0);
  const [feeNetwork, setFeeNetwork] = useState(0);
  const [openedSwap, setOpenedSwap] = useState(false);
  const [deliveryReview, setDeliveryReview] = useState<TreasuryDecision | null>(null);
  const [claimReview, setClaimReview] = useState<TreasuryDecision | null>(null);
  const [canReviewClaim, setCanReviewClaim] = useState(false);
  const [converted, setConverted] = useState<{ amount: string; hash: Hex }>();
  const [savedRoute, setSavedRoute] = useState<DeliveryRoute>("base-ethereum");
  const [recordingChain, setRecordingChain] = useState<RecordingChain>(baseTestId);
  const [recordingJars, setRecordingJars] = useState<Partial<Record<SourceJarRoute,Address>>>({});
  const [deliveryJars, setDeliveryJars] = useState<Partial<Record<SourceJarRoute,Address>>>({});
  const recordingRoute = recordingChain===arcTestId ? "arc-base" : recordingChain===sepoliaId ? "ethereum-base" : undefined;
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const swapRun = useSwapRun(proof.collector,refresh,recordingChain,recordingRoute ? recordingJars[recordingRoute] : undefined);
  const projectRuns = useMemo(()=>swapRun.run ? [swapRun.run,...swapRun.history] : swapRun.history,[swapRun.run,swapRun.history]);
  const onConverted = useCallback((amount: string, hash: Hex) => { setConverted({ amount, hash }); refresh(); }, [refresh]);
  const operations = useTreasuryOperations({ owner: proof.collector, revision, onChecked: refresh });
  const { data } = operations;
  const activeRoute = anchor.startsWith("arc-") ? "arc-base"
    : anchor.startsWith("ethereum-") || anchor === "conversion-title" ? "ethereum-base"
      : anchor === "delivery-title" ? "base-ethereum" : savedRoute;
  const choosingBatch = view === "fee-sources" || view === "swap-demo";
  const ethereumJars = useSourceJars(proof.collector,proof.vault,"ethereum-base",
    (choosingBatch && recordingRoute === "ethereum-base") ||
    (view === "delivery" && activeRoute === "ethereum-base"),revision);
  const arcJars = useSourceJars(proof.collector,proof.vault,"arc-base",
    (choosingBatch && recordingRoute === "arc-base") || (view === "delivery" && activeRoute === "arc-base"),revision);
  const jars = {"ethereum-base":ethereumJars,"arc-base":arcJars};
  const selectDeliveryJar = (route:SourceJarRoute,jar?:Address) => setDeliveryJars(previous=>({...previous,[route]:jar}));

  const recordingPicker = <>
    <label>Batch network
      <select value={recordingChain} disabled={swapRun.active || swapRun.busy}
        onChange={event=>setRecordingChain(event.target.value === String(arcTestId) ? arcTestId
          : event.target.value === String(sepoliaId) ? sepoliaId : baseTestId)}>
        <option value={baseTestId}>Base Sepolia</option>
        <option value={sepoliaId}>Ethereum Sepolia</option>
        <option value={arcTestId}>Arc Testnet</option>
      </select>
    </label>
    {recordingRoute && <SourceJarPicker controller={jars[recordingRoute]} value={recordingJars[recordingRoute]}
      onChange={jar=>setRecordingJars(previous=>({...previous,[recordingRoute]:jar}))} disabled={swapRun.active || swapRun.busy} />}
  </>;

  useEffect(() => {
    if (view === "swap-demo") setOpenedSwap(true);
  }, [view]);
  useEffect(() => {
    if (view === "delivery" && anchor !== "delivery") setSavedRoute(activeRoute);
  }, [anchor, activeRoute, view]);
  useWorkspaceFocus(anchor, true);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const pane = panes.current?.querySelector<HTMLElement>(".desk-pane:not([hidden])");
    if (!pane) return;
    const target = pane.querySelector<HTMLElement>("[data-motion-target]:not([hidden])") ?? pane;
    const entrance = animate(target, { opacity: [0.65, 1], transform: ["translateY(5px)", "translateY(0)"] },
      { duration: 0.2, ease: "easeOut" });
    return () => entrance.cancel();
  }, [view, treasurySelected, activeRoute, panes, animate]);

  function reviewPayout(decision: TreasuryDecision) {
    if (decision.delivery) {
      setDeliveryReview(decision);
      window.location.hash = "delivery-title";
    } else {
      setClaimReview(decision);
      window.location.hash = "vault-balance-title";
    }
  }

  function reviewSettlement(position:SettlementPosition) {
    if (position.network!=="base") selectDeliveryJar(position.network==="arc" ? "arc-base" : "ethereum-base",position.sourceJar);
    window.location.hash = position.href;
  }

  const readStatus = operations.error
    ? <p role="status" className="setup-error desk-read-status">{operations.error} <button type="button" onClick={operations.refresh}>Retry</button></p>
    : !data ? <LoadingGlass label="Loading treasury activity…" /> : null;

  return <div className="treasury-operations desk-panes" ref={panes}>
    {setupStatus}
    <section className="desk-pane" id="overview" hidden={view !== "overview"}>
      <div className="desk-overview-title">
        <PageTitle title="Treasury overview">Balances, claims, and market prices for your treasury.</PageTitle>
        <button type="button" disabled={operations.checking} onClick={() => void operations.check()}>
          <RotateCw size={14} />{operations.checking ? "Checking treasury…" : "Run treasury checks"}
        </button>
      </div>
      {operations.status && <p className="desk-check-status" role="status">{operations.status}</p>}
      <div className="desk-overview-grid">
        <MarketChart visible={view === "overview"} />
        <VaultBalance proof={proof} settlementVersion={revision} onClaim={refresh}
          proposal={claimReview} onClaimAvailability={setCanReviewClaim} />
      </div>
      {readStatus}
      {data && <DashboardOverview data={data} />}
    </section>

    <section className="desk-pane" id="fee-sources" hidden={view !== "fee-sources"}>
      <PageTitle title="Fee sources">See where fees are held and how USDC reaches the Base payout vault.</PageTitle>
      <SectionLinks active={view} links={feeViews} />
      {readStatus}
      <div className="desk-swap-layout desk-collection-layout">
        <FeeFlow data={data} owner={proof.collector} sources={sources} visible={view==="fee-sources"}
          network={feeNetwork} onNetwork={setFeeNetwork} projectRuns={projectRuns} />
        <SwapRunPanel controller={swapRun} networkPicker={recordingPicker} onReviewJar={selectDeliveryJar} />
      </div>
      {data && <OperationsCharts operations={data} network={feeNetwork} onNetwork={setFeeNetwork}
        projectRuns={projectRuns} />}
    </section>

    <section className="desk-pane" id="basket-sale" hidden={view !== "basket-sale"}>
      <PageTitle title="Basket sale">Offer the assets in your Base fee jar for USDC.</PageTitle>
      <SectionLinks active={view} links={feeViews} />
      <JarSettlement proof={proof} refresh={revision} onRelease={refresh} />
    </section>

    <section className="desk-pane" id="swap-demo" hidden={view !== "swap-demo"}>
      <PageTitle title="Swaps">Trade manually or run a project-funded batch on Base, Ethereum, or Arc.</PageTitle>
      <SectionLinks active={view} links={feeViews} />
      {(openedSwap || view === "swap-demo") && <div className="desk-swap-layout">
        <SwapWorkbench proof={proof} sources={sources} onFeeConfirmed={refresh} />
        <SwapRunPanel controller={swapRun} networkPicker={recordingPicker} onReviewJar={selectDeliveryJar} />
      </div>}
    </section>

    <section className="desk-pane" id="agents" hidden={view !== "agents"}>
      <PageTitle title="Agents">Inspect a decision or ask Rex about your treasury.</PageTitle>
      <nav className="desk-agent-picks" aria-label="Choose an agent">
        <a href="#agents" aria-current={anchor!=="buyer-review-title" && !treasurySelected ? "page" : undefined}>Settlement</a>
        <a href="#buyer-review-title" aria-current={anchor==="buyer-review-title" ? "page" : undefined}><ShoppingBasket size={15} />Basket buyer</a>
        <a href="#treasury-agent-title" aria-current={treasurySelected ? "page" : undefined}><Activity size={15} />Treasury agent</a>
        <a href="#delivery"><ReceiptText size={15} />Delivery tracker</a>
      </nav>
      <div hidden={anchor==="buyer-review-title" || treasurySelected}>
        <SettlementAgent key={proof.collector+proof.vault} owner={proof.collector} vault={proof.vault} claimable={data?.vault?.amount}
          active={view==="agents" && anchor!=="buyer-review-title" && !treasurySelected}
          chatAnchor={anchor==="operations-chat-title"} onReview={reviewSettlement} />
      </div>
      <div className="desk-agents-layout" hidden={anchor!=="buyer-review-title" && !treasurySelected}>
        <article className="desk-agent-hero">
          <div className="desk-rex-scene" aria-hidden="true" data-agent={treasurySelected ? "treasury" : "buyer"}><span /></div>
          <div className="desk-agent-intro" hidden={treasurySelected} data-motion-target>
            <BuyerReview owner={proof.collector} currentPrice={data?.snapshot?.total ?? null} refresh={revision} />
            <a className="desk-inline-action" href="#basket-sale">Basket sale terms <ArrowRight size={14} /></a>
          </div>
          <div className="desk-agent-intro" hidden={!treasurySelected} data-motion-target>
            <TreasuryAgent owner={proof.collector} refresh={revision}
              canReview={canReviewClaim} onReview={reviewPayout} />
          </div>
        </article>
      </div>
    </section>

    <section className="desk-pane" id="activity" hidden={view !== "activity"}>
      <PageTitle title="Activity">Verified testnet fees, payouts, and deliveries.</PageTitle>
      <SectionLinks active={view} links={activityViews} />
      {readStatus}
      {data && <DashboardActivity data={data} />}
    </section>

    <section className="desk-pane" id="delivery" hidden={view !== "delivery"}>
      <PageTitle title="Delivery tracker">Bring USDC into Base or send claimed USDC to Ethereum.</PageTitle>
      <SectionLinks active={view} links={activityViews} />
      <nav className="desk-route-picker" aria-label="Delivery routes">
        {routes.map(({ id, label }) => <a className="workspace-secondary" key={id} href={routeAnchors[id]}
          aria-current={id === activeRoute ? "page" : undefined}>{label}</a>)}
      </nav>
      {routes.map(({ id, section }) => <div id={section} key={id} hidden={id !== activeRoute} className="desk-delivery-route" data-motion-target>
        {id !== "base-ethereum" && <SourceJarPicker controller={jars[id]}
          value={deliveryJars[id]} onChange={jar=>selectDeliveryJar(id,jar)} allowWallet />}
        {id === "ethereum-base" && !deliveryJars[id] && <ConvertEthereumFees owner={proof.collector} onConverted={onConverted}
          refresh={revision} visible={view === "delivery" && activeRoute === id} />}
        <TreasuryDelivery owner={proof.collector} route={id} historyRefresh={revision}
          proposal={id === "base-ethereum" ? deliveryReview : undefined}
          destinationVault={id === "base-ethereum" ? undefined : proof.vault}
          onReceiptChange={refresh}
          suggestedAmount={id === "ethereum-base" ? converted : undefined}
          sourceJar={id !== "base-ethereum" ? deliveryJars[id] : undefined}
          sourceJarBalance={id !== "base-ethereum"
            ? jars[id].data?.jars.find(jar=>jar.address===deliveryJars[id])?.balance : undefined} />
      </div>)}
    </section>

    <section className="desk-pane" id="setup" hidden={view !== "setup"}>
      <PageTitle title="Wallet & setup">Manage fee routing and watched addresses.</PageTitle>
      <TreasuryDetails proof={proof} />
      <div className="desk-pane-links"><Link href="/workspace?setup=connect">Watch a public address →</Link></div>
      {savedAddresses}
      <div className="desk-route-review"><RouteReview owner={proof.collector} /></div>
    </section>

    <section className="desk-pane" id="help" hidden={view !== "help"}>
      <PageTitle title="Help">Follow fees from collection to a treasury receipt.</PageTitle>
      <div className="desk-help-list">
        <a href="#fee-sources"><GlassWater /><span><strong>Fee collection</strong><small>Find the assets held on each network.</small></span><ArrowRight /></a>
        <a href="#delivery"><ReceiptText /><span><strong>Delivery receipts</strong><small>Track a transfer or recover its receipt.</small></span><ArrowRight /></a>
        <Link href="/start"><BookOpen /><span><strong>Public inspection</strong><small>Look up a public vault or fee jar.</small></span><ArrowRight /></Link>
      </div>
    </section>
  </div>;
}
