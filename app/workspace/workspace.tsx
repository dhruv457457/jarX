"use client";

import Link from "next/link";
import { Activity, GlassWater, History, House, UserRound } from "lucide-react";
import type { Address } from "viem";
import { CopyAddress } from "./treasury-design";
import { Treasury } from "./treasury";
import { useWallet, WalletAction, WalletFeedback } from "../wallet";
import { BasketOffer } from "./basket-offer";
import { useWorkspaceLocation, workspaceSections } from "./workspace-navigation";
import "./dashboard-workspace.css";

const glyphs = { vault: House, jar: GlassWater, pulse: Activity, clock: History };

function WorkspaceIcon({ name }: { name: keyof typeof glyphs }) {
  const Icon = glyphs[name];
  return <Icon className="workspace-icon" aria-hidden="true" strokeWidth={1.65} />;
}

function DeskLink({ id, detached, children, current, className }: {
  id: string; detached: boolean; children: React.ReactNode; current?: boolean; className?: string;
}) {
  const hash = "#" + id;
  const ariaCurrent = current ? "page" : undefined;
  return <a href={detached ? "/workspace" + hash : hash}
    aria-current={detached ? undefined : ariaCurrent} className={className}>{children}</a>;
}

const sectionNames = {
  overview: "Overview", "fee-sources": "Fee sources", agents: "Agents", activity: "Activity",
  setup: "Wallet & setup", help: "Help", delivery: "Delivery tracker", "swap-demo": "Swaps", "basket-sale": "Basket sale",
};

const walletPurpose = {
  overview: "Connect your 1Shot wallet to see balances and claim USDC.",
  "fee-sources": "Connect your wallet to trace collected fees to their jar or vault.",
  "swap-demo": "Connect your wallet to quote a testnet swap and choose its fee recipient.",
  "basket-sale": "Connect your wallet to review the assets and sale terms in your Base fee jar.",
  agents: "Connect your wallet to review agent decisions and ask Rex about your treasury.",
  activity: "Connect your wallet to see verified receipts and pending deliveries.",
  delivery: "Connect your wallet to review a delivery route and track its receipts.",
  setup: "Connect your wallet to manage fee routing and watched addresses.",
  help: "Explore a public fee jar or treasury.",
};

export function Workspace({ choice, seller, setupKind }: {
  choice?: "connect" | "create"; seller?: Address; setupKind?: "jar";
}) {
  const { address, status, disconnect, showWallet } = useWallet();
  const { view, primary } = useWorkspaceLocation();
  const ready = status === "ready" && Boolean(address);
  const detached = Boolean(seller || choice);

  return <div className="workspace dashboard-shell" data-detached={detached}>
    <a className="skip" href="#treasury-main">Skip to treasury</a>
    <aside className="desk-rail">
      <Link className="brand" href="/" aria-label="JarX home"><img src="/jarx-mark.svg" alt="" width={29} height={29} />JarX</Link>
      {seller ? <Link className="desk-back" href="/workspace">← Your workspace</Link> : <>
        <nav className="desk-nav" aria-label="Workspace pages">
          {workspaceSections.map(({ id, label, icon }) =>
            <DeskLink key={id} id={id} detached={detached} current={primary === id}>
              <WorkspaceIcon name={icon} />{label}
            </DeskLink>)}
        </nav>
        <DeskLink id="operations-chat-title" detached={detached} className="desk-rex">
          <span aria-hidden="true" /><strong>Ask Rex</strong><small>Treasury assistant ↗</small>
        </DeskLink>
        {ready && address && <DeskLink id="setup" detached={detached} className="desk-operator">
          <UserRound size={15} /><span>Treasury operator<small>{address.slice(0,6)}…{address.slice(-4)}</small></span>
        </DeskLink>}
      </>}
    </aside>
    <div className="desk-main">
      <header className="desk-header">
        <div className="desk-crumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>{seller ? "Buyer offer" : choice ? "Wallet & setup" : sectionNames[view]}</strong></div>
        <div className="desk-tools">
          {!seller && <><DeskLink id="help" detached={detached} current={view==="help"}>Help</DeskLink><DeskLink id="setup" detached={detached} current={view==="setup"}>Setup</DeskLink></>}
          <span className="desk-testnet">Testnet</span>
          {ready && address ? <details className="workspace-account">
            <summary aria-label="Wallet account">{address.slice(0, 6)}…{address.slice(-4)}</summary>
            <div><span>Connected wallet</span><code>{address}</code>
              <CopyAddress key={address} address={address} label="Copy wallet address" />
              <button type="button" onClick={showWallet}>Open 1Shot wallet</button>
              <button type="button" onClick={disconnect}>Disconnect wallet</button>
            </div>
          </details> : <WalletAction className="workspace-primary" />}
        </div>
      </header>
      <main id="treasury-main" className="workspace-content desk-content" tabIndex={-1}>
        {!ready || !address
          ? <><div className="treasury-title"><h1>{seller ? "Open the fee basket" : view === "overview" ? "Open your workspace" : sectionNames[view]}</h1>
              <p className="desk-account-note">{seller ? "Connect your 1Shot wallet to review the seller’s basket." : walletPurpose[choice ? "setup" : view]}</p></div>
            {!seller && !choice && view === "help" && <p className="desk-inline-help"><Link className="treasury-link" href="/start">Explore JarX and inspect a public address →</Link></p>}
            <WalletFeedback />
            {!seller && !choice && view === "overview" && <div className="desk-empty-grid">
              <section className="treasury-panel"><WorkspaceIcon name="vault" /><h2>Base payout vault</h2><p>Review claimable USDC and track credits to your vault.</p></section>
              <section className="treasury-panel"><WorkspaceIcon name="jar" /><h2>Fee collection</h2><p>Follow balances and verified receipts across Base, Ethereum, and Arc.</p></section>
            </div>}
          </>
          : seller ? <BasketOffer key={address+seller} seller={seller} buyer={address} />
            : <Treasury key={address} owner={address} choice={choice} setupKind={setupKind} />}
      </main>
    </div>
  </div>;
}
