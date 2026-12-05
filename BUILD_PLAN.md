# JarX build and acceptance plan

Build for the operator of a swap app who wants several fee tokens to arrive as one treasury payout. Work in this folder. The old QoreChain app is historical. The proposed screens below replace the three-entry onboarding described in the earlier prototype notes. Keep the landing artwork and the public historical receipt.

## Build status on 5 December

- **Phase 1** keeps the connected wallet after a failed signature. After JarX switched to sending the original sign-in message as plain text, Dhruv confirmed that the live 1Shot sign-in opened his treasury workspace. Chrome automation also exercised rejection and retry. [Wallet integration notes](./1SHOT_FEEDBACK.md)
- **Phase 2** stores watched addresses and setup jobs in PostgreSQL. The versioned migration passed twice on a disposable instance and has been applied to the configured JarX schema. Two real signed fixture identities exercised workspace isolation.
- **Phase 3** creates a collector vault, upstream TokenJar and ExchangeReleaser in one collector transaction. Local EVM tests exercised two owners, duplicate submissions, receipt recovery and a release paying 25 test USDC. Chrome exercised the workspace through wallet submission and receipt reload using a test signer. The shared contracts on Base Sepolia now have verified deployment receipts and bytecode hashes. [Deployment manifest](./deployments/base-sepolia.json)
- **Phase 4** has a wallet-approved test ETH to test USDC swap with a 0.2% WETH fee routed to the collector jar. The app confirms the swap and both token transfers before recording the fee. A public Base Sepolia swap confirmed this path. The treasury now shows its supported jar balances, estimated value and buyer cost, and can verify a release receipt and refresh claimable USDC. The continuous indexer and buyer automation are remaining work. [Public swap receipt](https://sepolia.basescan.org/tx/0x86c71d0404773f95f93090397ddf25f439a20dee45a255b80d87ceb4657192cf) · [Swap walkthrough](./README.md#send-a-swap-fee-to-your-jar)
- **Manual Base payout** now includes an exact USDC approval, a simulated purchase, verified payout history and a partial or full owner claim. On public Base Sepolia, the project test wallet’s basket release paid 25 test USDC. A 10 test USDC claim left 15 in the vault. [Release](https://sepolia.basescan.org/tx/0x460a7f44127fd4338cf11e37b230f3546661ae9881c8eafa2486c1031d755972) · [Claim](https://sepolia.basescan.org/tx/0xfbcc54afb56ec4594fbce77fb5c6a9d3f0f66e37d324704c322faf2235c90cf5)
- **Source cards and setup** now cover Base Sepolia, Ethereum Sepolia and Arc Testnet. Base setup can restore a missing record from its verified creation receipt. Both Sepolia router paths passed fork tests, and Arc v4 passed public-state simulations for the swap, fee transfer and rollback. Arc and Ethereum Sepolia can route fees to an owner-verified saved jar or the connected wallet.
- **Basket buyer** records a Base Sepolia decision using a size-aware WETH quote, a price buffer and gas budget. The workspace displays the last check. The runner supports repeated read-only checks and one explicitly budgeted purchase from a separate testnet wallet. [Buyer walkthrough](./README.md#base-sepolia-basket-buyer)

## Starting point

Next.js App Router, TypeScript, viem, 1Shot’s wallet frame, a public address inspector, a collector vault, a factory and a two-token fee sender already exist. Read [the product walkthrough and testnet quote evidence](./README.md) and [the contract interfaces](./CONTRACTS.md). The sender transfers fees but does not execute swaps. Five local Foundry tests pass. A previous pinned Base fork test exercised the upstream TJAR release. A quote, a local fork and a mined public transaction are three different kinds of evidence.

**Configuration verified for planning.** JarX’s ignored local environment holds the existing Uniswap key, Base test deployer, PostgreSQL connection, OpenRouter key and Alchemy key. The two Sepolia networks use the configured Alchemy key. Arc uses its public testnet RPC or `ARC_TESTNET_RPC_URL`. PostgreSQL answered a read-only query and OpenRouter accepted its key on the account endpoint. Keep credentials server-side.

## Schedule and manual acceptance

Estimates are focused engineering hours for one implementer. Funding, wallet prompts, bridge finality and provider troubleshooting add elapsed time. Each phase ships the screen together with the behavior behind it. The acceptance checks are things Dhruv can repeat.

| Phase | Time | Deliverable | Manual pass condition |
| --- | --- | --- | --- |
| 1. Connect and return | 1–2 h | Persistent 1Shot wallet and signed workspace session | Connect on the landing page, enter once, refresh, switch account, disconnect, revisit a deep link. Each step shows the correct access. |
| 2. Choose a treasury | 2–3 h | Connect or Create, persistent setup, database isolation | Attach a public address read-only. Create a setup with a different account. Reload both and confirm they stay separate. |
| 3. Provision on Base | 3–5 h | Verified testnet jar, releaser and payout configuration | Open contract receipts, check owner and payout recipient, click Create again and recover the same contracts. |
| 4. Earn and release a fee | 3–5 h | Actual Base swap, app fee, basket purchase and collector credit | Follow a swap to the jar. Release one selected token and verify the buyer balance, the collector’s test USDC and the token left behind. |
| 5. Run the collector agent | 2–4 h | Background worker, delivery decisions, Review jar and optional explanations | Close the page. Return to a new decision. Change a limit, review an unknown token and repeat with AI disabled. |
| 6. Authorize and deliver | 3–5 h | Bounded transfer authority and Base Sepolia → Ethereum Sepolia delivery | Approve the scope, observe a source debit and a matching destination credit, then revoke and verify the next fresh job cannot execute. |
| 7. Add the other fee sources | 3–5 h | Ethereum Sepolia Uniswap v3 and Arc Testnet Uniswap v4 sources with verifiable fee receipts | Trigger a trade on each. Refresh midway through setup and confirm each source resumes independently. |
| 8. Operate and rehearse | 2–3 h | Reports, charts, optional chat, CI and a repeatable walk-through | From a fresh account, connect, collect, wait, deliver, open receipts and return to the same activity. Restart the worker during a pending delivery. |

Phases 1–4 give the first publicly verifiable collector flow in **9–15 hours**. The full sequence is **19–32 hours**. With a shorter deadline, present the latest verified milestone and name the outstanding action.

### 1 · Wallet and workspace

The shared provider is in `app/wallet.tsx`, mounted from `app/layout.tsx`. The landing header and hero invoke the same action. `app/api/session/route.ts` verifies the wallet signature against a server challenge and issues an expiring, origin-bound cookie. Local storage holds the return preference. `app/workspace/` shows the treasury choices only after the session is restored. Historical chain evidence stays public.

**Verification.** The production build passed. Browser tests with fixture accounts covered cancel, signature, refresh, both treasury choices, account changes and disconnect. The live 1Shot iframe opened and cancelled successfully. Complete the passkey and sign-in message in your browser to verify the live signer.

**Look for** a single wallet prompt, a useful cancel state and two choices inside the workspace. Reloading with a stale address or pasting another workspace URL must not return its private records.

### 2 · Storage and one-click setup

Use PostgreSQL as the initial durable queue and source of workspace state. Place versioned, fully qualified migrations under `db/migrations/` for a dedicated `jarx` schema. Test migrations on a disposable PostgreSQL database first. Scope every private operation to the authenticated workspace. Avoid shared-schema resets. Start with workspaces, memberships, sources, setup steps and jobs. Add chain events, checkpoints, grants, decisions, deliveries and report usage when their phases need them. Store chain amounts as exact integers with token decimals. Keep Redis optional for caching only if measurements justify it later.

**Connect your treasury** records chain and address, shows verified holdings, and offers a read-only jar attachment. **Create a treasury** starts one resumable job with visible per-chain steps. Wallet signatures remain explicit. During this phase, provision requests may be queued; show “Awaiting deployment” until Phase 3 confirms them. Derive an idempotency key from workspace, network, operation and configuration version. Use a database uniqueness constraint and a job lease. Show errors on the affected step with a retry action.

### 3 · Contracts and funded setup

Start with `contracts/src/CollectorVault.sol`, `CollectorVaultFactory.sol`, `contracts/test/CollectorFlow.t.sol` and `contracts/fork/TjarIntegration.t.sol`. Deploy the pinned upstream TJAR components under their upstream license. Publish a per-chain manifest with chain ID, deployed code, block, deployment hash, factory, jar, active releaser, resource token, threshold and payout recipient. Before adding a fee source, read the configuration back. Reuse the wallet’s registered vault and existing factory where appropriate. The factory sets the caller as owner, so submit in the collector’s execution context even when a separate sponsor pays gas.

Keep the deployer, sponsor, test trade payer, buyer and collector roles distinguishable. Budget test gas and starter tokens per account and per day. If funding runs out, expose “Awaiting test funds” with the correct chain and address. The first same-chain release can pay the collector vault directly. For onward delivery configure a collector-controlled source proceeds account. The existing vault only withdraws to its owner, so it cannot serve as a general-purpose bridge executor.

### 4 · Prove the fee belongs to this app

Finish the collector flow through the first claim. From **Treasury created**, guide the operator to configure the app’s fee recipient once. Trace the first swap fee and the first release into the vault. Surface its actual claimable USDC balance and let the on-chain collector sign a partial or full withdrawal. Verify the matching transfer to the owner and persist the receipt. Acceptance example: 25 test USDC received, 10 claimed, 15 available after refresh. [Treasury setup and claim design](./TREASURY_DESIGN.md)

Build a narrowly scoped Base testnet swap integration. On a successful swap route an explicit app fee to the configured jar. Reuse the documented v3 WETH/test USDC pool if it still quotes. Bind chain, supported token pair, amount, fee basis points, minimum output, deadline, router and recipients. The fee transfer and trade should succeed together or revert together. The existing fee sender is useful for isolated deposits. Show “App swap fee” only when the swap and fee are evidenced. Label any scheduled project-funded trade as such.

Index by chain ID, transaction hash and log index, retain block hashes, and reprocess a bounded overlap on restart or reorg. Link the swap receipt and the jar transfer. The separate buyer quotes the selected holdings, checks proceeds against release price, protocol fee and gas, re-reads the active releaser and nonce, simulates, then pays from its own budget. Show the actual USDC credit and remaining assets. Test an unknown token, a reverting trade and a stale release nonce. [Upstream TJAR guide](https://developers.uniswap.org/docs/protocols/tjar/guides/search-token-jars)

### 5 · Agent and price data

**Built for Base Sepolia.** The collector agent checks confirmed vault balances, estimates Base gas in test USDC using the existing WETH pool, and records why a payout waits or is ready for owner review. Rule changes invalidate the previous recommendation. A worker updates enabled workspaces on a timer and after recorded payout receipts. The current destination is the vault owner’s wallet. Independent pricing, cross-chain settlement, and reporting across chains are subsequent work.

Run a TypeScript worker independently of Next.js requests. Wake it on confirmed credits and a configurable timer, initially five minutes. Use bounded incremental RPC reads, capped backoff and cached token metadata. The indexer supplies chain-qualified balances and finality. A venue adapter quotes the actual size. Where available, a second independent source checks the price and its age. Multiple reads of the same pool count as one source. Unknown asset, stale data, excessive volatility under the owner’s policy or a quote disagreement goes to review. If trustworthy testnet pricing is unavailable, display the evidence gap. Keep replay values identified as fixtures.

Use explicit decisions such as `wait_for_balance`, `cost_over_limit`, `review_asset`, `await_permission`, `ready` and `in_transit`. Persist input block, amounts, quote expiry, grant version, reason and next check. Compare cost in one unit, include gas and bridge fees, and avoid charging fees twice when a quote already deducts them. Example acceptance fixture: a 1 USDC delivery cost exceeds 2% on 25 USDC but fits on 75. Unknown assets stay where they are. A review action permits a fresh assessment. The owner may revoke at any time.

**LLM budget.** The worker must operate with zero inference calls. A human can request an explanation or opt into a daily recap built from stored facts. Start with server-only `JARX_LLM_ENABLED=false`, `JARX_LLM_MODEL=openrouter/free`, and `JARX_LLM_DAILY_CALL_LIMIT=10` globally across this app. Enforce the counter atomically before calling, use at most 250 output tokens, cache by decision or report version, and use a template on errors, quota exhaustion or malformed output. Allow only the free endpoint. Supply structured amounts, reasons and receipt references from the active workspace. The model gets no signer, transaction tools, secrets or unrestricted database access. [OpenRouter free router](https://openrouter.ai/openrouter/free)

### 6 · Permissions and cross-chain delivery

**Built for owner-reviewed and authorized delivery.** The agent checks the confirmed Base wallet balance, the Circle fee ceiling and estimated network costs before preparing a 1Shot review. The owner can also sign a bounded grant in 1Shot and approve the same amount of USDC for the deployed Base Sepolia permission contract. That contract constrains the cumulative cap, recipient, expiry, fee and sequence. A separately funded operator runs the delivery worker. Stored submissions and receipts let it resume. Circle forwards the mint and JarX verifies the source message, attestation and destination USDC credit before showing delivery. Arc delivery remains a separate milestone.

Show the owner the source asset, source chain, allowed destination chain and vault, maximum amount per period, delivery cost ceiling and expiry. Start with an owner-confirmed same-chain transfer. Discover 1Shot permissions on the actual testnet. Exercise an ERC-7715 grant and its documented redemption only if the wallet and relayer support the needed constraints there. Test a changed recipient, exceeded cumulative cap, expired grant and onchain revocation. If the testnet supports signing but cannot enforce the grant, offer **Review and sign** and label that mode accurately. Verify sponsorship separately.

For the first bridge, check Circle’s current testnet contract addresses and fees for Base Sepolia test USDC → Ethereum Sepolia test USDC. Bind the attested message to its source burn, destination domain, recipient and token. Track source submitted, source confirmed, awaiting attestation, destination submitted and delivered. Reserve spend atomically, persist the transaction intent before sending and reconcile unknown submissions before retry. One job can have multiple transaction attempts. Mark delivered only after an attributable destination mint/transfer is final. Simulate, test transfers with small amounts, and run the flow again with a worker restart. [1Shot delegations](https://1shotapi.com/docs/embedded-wallet/delegations) · [Circle’s contract registry](https://developers.circle.com/cctp/references/contract-addresses)

### 7 · Three source cards

Base Sepolia (84532) and Ethereum Sepolia (11155111) use Uniswap v3. Arc Testnet (5042002) uses Uniswap v4. Each card shows the destination’s current fee-token balance, separately from its recorded swap fees. The receipt identifies the wallet or jar that received each fee. A collector can set the Base Sepolia basket price in 1Shot and share the purchase page with a separate buyer.

The Arc card collects USDC locally. The owner can quote delivery from their Arc wallet to the Base vault, cap the Circle fee, and track both receipts. The approval and burn passed a public-state simulation. Live submission in 1Shot still depends on the Arc relayer RPC fix. The Ethereum route converts wallet WETH to USDC, checks route costs and fills verified proceeds into the Base vault delivery. The conversion and burn passed on a public-state fork. Both incoming routes still need live wallet approval and a confirmed Base vault mint. [Network evidence](./README.md#which-testnet-pools-can-we-reuse) · [Circle support](https://developers.circle.com/cctp/concepts/supported-chains-and-domains)

### 8 · Dashboard, reports and release checks

Keep one workspace with a top bar, a prominent next action and three source cards. After activity begins, show funds in jar, released proceeds, pending delivery and credited treasury balances separately. Offer a fee history chart and an asset-composition donut with the valuation time, denomination and coverage. Price gaps get their own unpriced list. On an empty workspace show the first action; avoid charts with invented values. Show the timeline and review queue in context. Put chat in a drawer and technical details behind receipt links with a route back. Use the existing typography and artwork sparingly; reserve hero treatment for the landing page.

On pull requests run the lockfile install, typecheck, production build, local Foundry suite, policy boundary tests and a wallet/receipt navigation smoke test with isolated fixtures. Put pinned fork tests and provider integration checks in a separate job with explicit credentials and request limits. Deploy or send test transactions through a separately invoked testnet workflow. For an always-on deployment, host one worker with restart recovery alongside the web app and persistent Postgres. GitHub Actions can run CI. Protect the scarce project sponsor balance with spend limits and idempotent jobs.

## Handoff for the next coding session

1. Implement one numbered phase at a time. Read the relevant source and the current test output first. Suggested paths in this plan are design targets where a file does not yet exist.
2. Use the project’s existing Uniswap integration guidance for quotes. For frontend review use Vercel’s React and web design guidance installed in the workspace at upstream revision `5a37a6329fbad3666c3207392a6a7c0110e92efb`. Check keyboard access, focus after closing the wallet, pending states, account changes and working back links. Remove placeholder copy, decorative badges and claims without evidence. [Vercel’s official guidance](https://github.com/vercel-labs/agent-skills/tree/5a37a6329fbad3666c3207392a6a7c0110e92efb/skills)
3. At each handoff give the localhost path, exact clicks, expected result, tests run, public receipts if any, and what needs a chain or wallet check. Mark individual checks as passed, failed or unverified. Use real receipts for live activity; show the historical replay separately. Keep keys in server-only ignored configuration and use disposable database fixtures in CI.

**Resume here.** Verify fee receipt coverage and arrival across the three source cards, and exercise the public buyer when a qualifying basket and separately funded buyer are available. Run the 1Shot authorization and revoke flow with a real embedded-wallet passkey after the test-wallet exercise.
