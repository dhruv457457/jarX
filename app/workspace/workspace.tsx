"use client";

import Link from "next/link";
import { Treasury } from "./treasury";
import { useWallet, WalletAction, WalletFeedback } from "../wallet";

export function Workspace({ choice }: { choice?: "connect" | "create" }) {
  const { address, status, disconnect, showWallet } = useWallet();
  return <div className="workspace">
    <header><div className="wrap nav">
      <Link className="brand" href="/"><img src="/jarx-mark.svg" alt="" />JarX</Link>
      {status === "ready" && address && <details className="workspace-account">
        <summary aria-label="Wallet account">{address.slice(0, 6)}…{address.slice(-4)}</summary>
        <div><code>{address}</code>
          <button type="button" onClick={showWallet}>Open 1Shot wallet</button>
          <button type="button" onClick={disconnect}>Disconnect wallet</button>
        </div>
      </details>}
    </div></header>
    <main className="wrap workspace-content">
      {status !== "ready" || !address ? <>
        <h1>Open your workspace</h1>
        <p>Connect your 1Shot wallet to continue.</p>
        <WalletAction className="workspace-primary" />
        <WalletFeedback />
      </> : <Treasury key={address} owner={address} choice={choice} />}
    </main>
  </div>;
}
