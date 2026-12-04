"use client";

import Link from "next/link";
import type { Address } from "viem";
import { CopyAddress } from "./treasury-design";
import { Treasury } from "./treasury";
import { useWallet, WalletAction, WalletFeedback } from "../wallet";
import { BasketOffer } from "./basket-offer";

export function Workspace({ choice,seller }: { choice?: "connect" | "create"; seller?: Address }) {
  const { address, status, disconnect, showWallet } = useWallet();
  return <div className="workspace">
    <a className="skip" href="#treasury-main">Skip to treasury</a>
    <header className="treasury-header"><div className="workspace-wrap treasury-header-inner">
      <Link className="brand" href="/" aria-label="JarX home"><img src="/jarx-mark.svg" alt="" width={29} height={29} />JarX</Link>
      <Link className="treasury-home" href="/workspace">Treasury</Link>
      {status === "ready" && address && <details className="workspace-account">
        <summary aria-label="Wallet account">{address.slice(0, 6)}…{address.slice(-4)}</summary>
        <div><span>Connected wallet</span><code>{address}</code>
          <CopyAddress key={address} address={address} label="Copy wallet address" />
          <button type="button" onClick={showWallet}>Open 1Shot wallet</button>
          <button type="button" onClick={disconnect}>Disconnect wallet</button>
        </div>
      </details>}
    </div></header>
    <main id="treasury-main" className="workspace-wrap workspace-content">
      {status !== "ready" || !address ? <>
        <div className="treasury-title"><h1>{seller ? "Open the fee basket" : "Open your workspace"}</h1>
          <p>Connect your 1Shot wallet to continue.</p></div>
        <WalletAction className="workspace-primary" />
        <WalletFeedback />
      </> : seller ? <BasketOffer key={address+seller} seller={seller} buyer={address} />
        : <Treasury key={address} owner={address} choice={choice} />}
    </main>
  </div>;
}
