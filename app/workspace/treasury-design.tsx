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
  return <figure className="fee-route">
    <figcaption>Where your fees go</figcaption>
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
      <p>Give your app a fee jar and a vault owned by your connected wallet.</p>
    </div>
    <div className="treasury-layout">
      <FeeRoute />
      <section className="treasury-review" aria-labelledby="review-title">
        <h2 id="review-title">Review setup</h2>
        <dl className="treasury-facts">
          <div><dt>Owner</dt><dd>Your connected wallet</dd></div>
          <div><dt>Network</dt><dd>Base Sepolia</dd></div>
          <div><dt>Settlement asset</dt><dd>Test USDC</dd></div>
          <div><dt>Basket release price</dt><dd>{formatUnits(releaseAmount, 6)} test USDC</dd></div>
        </dl>
        <p>Buyers pay the release price when they take tokens from your jar. You pay creation gas in Base Sepolia test ETH.</p>
        <div className="treasury-action">
          {job?.hash ? <>
            <p role="status">Waiting for your deployment receipt.</p>
            <a href={explorer + "/tx/" + job.hash} target="_blank" rel="noreferrer">View submitted transaction ↗</a>
          </> : factory ? <button className="workspace-primary" type="button" disabled={busy} onClick={onCreate}>
            {walletOpen ? "Confirm in your wallet" : "Create with 1Shot"}
          </button> : <>
            <p role="status">{job ? "Setup saved. Waiting for the shared Base Sepolia contracts." :
              "Save your setup while JarX prepares the shared Base Sepolia contracts."}</p>
            {!job && <button type="button" className="workspace-primary" disabled={busy} onClick={onSave}>Save setup</button>}
          </>}
          {job && <button type="button" className="workspace-secondary" disabled={busy} onClick={onCheck}>
            {factory ? "Check deployment status" : "Check availability"}
          </button>}
          {children}
        </div>
      </section>
    </div>
  </>;
}

export function CreatedTreasury({ proof, children }: { proof: TreasuryProof; children?: ReactNode }) {
  return <>
    <div className="treasury-title confirmed-title">
      <div><h1>Your treasury</h1><p>Route your app’s fees into your jar on Base Sepolia.</p></div>
      <strong className="treasury-confirmed">Deployment confirmed</strong>
    </div>
    <div className="treasury-layout">
      <section className="routing-panel" aria-labelledby="routing-title">
        <h2 id="routing-title">Set up fee routing</h2>
        <p>Use this address as your app’s fee recipient on Base Sepolia. New fees will arrive after your app sends them.</p>
        <code className="treasury-address">{proof.jar}</code>
        <CopyAddress key={proof.jar} label="Copy fee jar address" address={proof.jar} />
      </section>
      <section className="treasury-review" aria-labelledby="detail-title">
        <h2 id="detail-title">Treasury details</h2>
        <dl className="treasury-facts">
          <div><dt>Network</dt><dd>Base Sepolia</dd></div>
          <div><dt>Basket release price at setup</dt><dd>{formatUnits(BigInt(proof.threshold), 6)} test USDC</dd></div>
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

export function TreasuryChoices({ saved }: { saved: boolean }) {
  return <>
    <div className="treasury-title"><h1>Choose your treasury</h1>
      <p>Collect your app’s swap fees or track an address you already use.</p>
    </div>
    <div className="treasury-layout">
      <section className="treasury-intro">
        <h2>{saved ? "Resume treasury setup" : "Create your treasury"}</h2>
        <p>A fee jar for your app and a payout vault for your wallet, created together on Base Sepolia.</p>
        <Link className="workspace-primary" href="/workspace?setup=create">{saved ? "Review saved setup" : "Create a treasury"}</Link>
        <FeeRoute />
      </section>
      <section className="treasury-watch">
        <h2>Watch an existing address</h2>
        <p>Look up a treasury’s balance or the owner and releaser of a Uniswap fee jar.</p>
        <Link className="workspace-secondary" href="/workspace?setup=connect">Connect your treasury</Link>
      </section>
    </div>
  </>;
}
