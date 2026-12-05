"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { formatUnits } from "viem";
import { releaseAmount, type TreasuryProof, type WorkspaceData } from "../../lib/treasury-types";

const explorer = "https://sepolia.basescan.org";

export function CopyAddress({ address, label }: { address: string; label: string }) {
  const [feedback, setFeedback] = useState("");
  return <div className="treasury-copy">
    <button type="button" className="workspace-primary" onClick={async () => {
      try {
        await navigator.clipboard.writeText(address);
        setFeedback("Address copied.");
      } catch {
        setFeedback("Select the address to copy it.");
      }
    }}>{label}</button>
    <span role="status">{feedback}</span>
  </div>;
}

export function FeeRoute() {
  const [paused, setPaused] = useState(false);
  return <figure className="fee-route" data-paused={paused}>
    <figcaption>Where your fees go</figcaption>
    <div className="route-field" aria-hidden="true"><span /><span /></div>
    <button className="route-toggle" type="button" onClick={() => setPaused(value => !value)}>
      {paused ? "Play motion" : "Pause motion"}
    </button>
    <div className="route-path" aria-hidden="true"><span /><span /><span /></div>
    <ol>
      <li><span className="route-mark" aria-hidden="true">↘</span><div><strong>Your app</strong><span>A swap sends its app fee.</span></div></li>
      <li><span className="route-mark" aria-hidden="true">⊞</span><div><strong>Fee jar</strong><span>Holds the tokens your app earns.</span></div></li>
      <li><span className="route-mark" aria-hidden="true">$</span><div><strong>Payout vault</strong><span>Receives test USDC when a buyer releases tokens.</span></div></li>
    </ol>
  </figure>;
}

export function SetupReview({ data, busy, walletOpen, onCreate, onSave, onCheck, children }: {
  data: WorkspaceData;
  busy: boolean;
  walletOpen: boolean;
  onCreate: () => void;
  onSave: () => void;
  onCheck: () => void;
  children: ReactNode;
}) {
  const { factory, job } = data;
  return <>
    <div className="treasury-title">
      <h1>Create your treasury</h1>
      <p>Your app’s fees go to a jar. Your wallet owns the jar and its payout vault.</p>
    </div>
    <div className="treasury-layout">
      <FeeRoute />
      <section className="treasury-review" aria-labelledby="review-title">
        <h2 id="review-title">Review setup</h2>
        <div className="setup-availability" data-ready={Boolean(factory)}>
          <span aria-hidden="true" />{job?.hash ? "Transaction submitted" : factory ? "Ready to create" : job ? "Setup saved" : "Contracts pending"}
        </div>
        <dl className="treasury-facts">
          <div><dt>Owner</dt><dd>Connected wallet</dd></div>
          <div><dt>Network</dt><dd>Base Sepolia</dd></div>
          <div><dt>Settlement asset</dt><dd>Test USDC</dd></div>
          <div><dt>Basket release price</dt><dd>{formatUnits(releaseAmount, 6)} test USDC</dd></div>
        </dl>
        <p>Buyers pay the release price. 1Shot shows the network fee and your payment options before you approve.</p>
        <div className="treasury-action">
          {job?.hash ? <>
            <p role="status">Waiting for your deployment receipt.</p>
            <a href={explorer + "/tx/" + job.hash} target="_blank" rel="noreferrer">View submitted transaction ↗</a>
          </> : factory ? <button className="workspace-primary" type="button" disabled={busy} onClick={onCreate}>
            {walletOpen ? "Confirm in your wallet" : "Create with 1Shot"}
          </button> : <>
            <p>The shared Base Sepolia contracts are pending. {job ? "You can check again or watch an existing address." : "Save this setup to pick it up later."}</p>
            {!job && <button type="button" className="workspace-primary" disabled={busy} onClick={onSave}>Save setup</button>}
          </>}
          {job && <button type="button" className="workspace-secondary" disabled={busy} onClick={onCheck}>
            {factory ? "Check deployment status" : "Check availability"}
          </button>}
          {children}
        </div>
        {!factory && <Link href="/workspace?setup=connect" className="treasury-link setup-watch">Watch an existing address</Link>}
      </section>
    </div>
  </>;
}

export function CreatedTreasury({ proof, overview, children }: { proof: TreasuryProof; overview: ReactNode; children?: ReactNode }) {
  return <>
    <div className="treasury-title confirmed-title">
      <div><h1>Your treasury</h1><p>Collect fees across networks and manage your Base Sepolia payout vault.</p></div>
      <strong className="treasury-confirmed">Deployment confirmed</strong>
    </div>
    <nav className="treasury-shortcuts" aria-label="Treasury shortcuts">
      <a className="workspace-secondary" href="#source-workbench-title">Collect fees</a>
      <a className="workspace-secondary" href="#vault-balance-title">Available to claim</a>
      <a className="workspace-secondary" href="#treasury-agent-title">Treasury agent</a>
      <a className="workspace-secondary" href="#delivery-title">Cross-chain delivery</a>
      <a className="workspace-secondary" href="#buyer-review-title">Basket buyer</a>
      <a className="workspace-secondary" href="#routing-title">Fee routing</a>
    </nav>
    {overview}
    <div className="treasury-layout">
      <section className="routing-panel" aria-labelledby="routing-title">
        <h2 id="routing-title">Set up fee routing</h2>
        <p>Use this address as your app’s fee recipient on Base Sepolia. New fees will arrive after your app sends them.</p>
        <code className="treasury-address">{proof.jar}</code>
        <CopyAddress key={proof.jar} label="Copy fee jar address" address={proof.jar} />
        <a className="treasury-link" href="#source-workbench-title">Try a fee-paying swap ↓</a>
      </section>
      <section className="treasury-review" aria-labelledby="detail-title">
        <h2 id="detail-title">Treasury details</h2>
        <dl className="treasury-facts">
          <div><dt>Network</dt><dd>Base Sepolia</dd></div>
        </dl>
        <a className="treasury-link" href={explorer + "/tx/" + proof.hash} target="_blank" rel="noreferrer">
          View creation receipt ↗
        </a>
        <details className="contract-details"><summary>Contract addresses</summary>
          <dl><dt>Payout vault</dt><dd><a href={explorer + "/address/" + proof.vault}><code>{proof.vault}</code></a></dd>
            <dt>Releaser at setup</dt><dd><a href={explorer + "/address/" + proof.releaser}><code>{proof.releaser}</code></a></dd>
            <dt>Collector</dt><dd><code>{proof.collector}</code></dd></dl>
        </details>
      </section>
    </div>
    {children}
  </>;
}

export function TreasuryChoices({ saved, busy, onFind }: { saved: boolean; busy: boolean; onFind: () => void }) {
  return <>
    <div className="treasury-title"><h1>Choose your treasury</h1>
      <p>Create a testnet treasury, recover one you own, or follow a public address.</p>
    </div>
    <div className="treasury-entry-options">
        <section className="treasury-review treasury-intro">
          <h2>{saved ? "Resume treasury setup" : "Create your treasury"}</h2>
          <p>One transaction creates your fee jar and claimable USDC vault on Base Sepolia. Review it in 1Shot.</p>
          <Link className="workspace-primary" href="/workspace?setup=create">{saved ? "Review saved setup" : "Create a treasury"}</Link>
        </section>
        <section className="treasury-watch">
          <h2>Find my fee jar</h2>
          <p>Restore a Base Sepolia treasury created by this wallet from the JarX factory.</p>
          <button type="button" className="workspace-secondary" disabled={busy} onClick={onFind}>Find my jars</button>
        </section>
        <section className="treasury-watch">
          <h2>Watch an existing address</h2>
          <p>Inspect public balances and contract details with read-only access.</p>
          <Link className="workspace-secondary" href="/workspace?setup=connect">Watch an address</Link>
        </section>
    </div>
  </>;
}
