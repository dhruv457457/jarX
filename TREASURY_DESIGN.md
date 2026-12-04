# JarX · Create your treasury

Design proposal for the signed-in app. The first implementation slice is the second workspace option, **Create your treasury**, from the choice screen through the first verified deployment receipt. The working 1Shot session supplies the owner throughout.

## What the collector sees first

The current choice screen gives equal weight to two links. The create screen then leads with an address and a release price. A first-time collector can mistake 25 test USDC for the price of creating a wallet. The confirmed state leads with three contract addresses and leaves the collector to work out which address their app should use.

Give **Create your treasury** the prominent position. Keep **Watch an existing address** one click away with the description “View balances and receipts.” Keep the same workspace URL and existing setup links. Returning owners go directly to their treasury or saved setup. The wallet menu stays in the top right with copy and disconnect.

### Setup view

```text
JarX    Treasury                                      Base Sepolia   [Wallet ▾]

Treasury / Create
Create your treasury

Where your fees go                             Review setup
                                               Owner              Your wallet
Your app       ────────▶  Fee jar               Network            Base Sepolia
                         Receives fee tokens   Settlement asset   Test USDC
                              │                Release price      25 test USDC
                         Buyer pays            Network fee        Wallet estimate
                              ▼
                         Your vault            [Create with 1Shot]
                         Receives test USDC     Contract details ▸
```

The diagram follows the actual transfer. The buyer pays the release price into the vault and receives the selected tokens from the jar. Unselected tokens stay in the jar. The button requests one creation transaction. Show the release amount beside “Paid by the buyer when they take a basket.” Show creation gas separately. Display an estimate only when one is available.

| State | Primary action and result |
| --- | --- |
| Shared contracts pending | **Save setup**, then **Check availability**. Say “Your setup is saved. JarX is waiting for the Base Sepolia contracts.” |
| Shared contracts available | **Create with 1Shot**. If the collector needs gas, name Base Sepolia test ETH and show the collector's own funding address. |
| Wallet open or cancelled | **Confirm in your wallet** while pending. Cancellation returns to the review with the same selections. |
| Submitted or response interrupted | Show the explorer receipt when a hash exists. **Check deployment status** recovers the original creation before offering a retry. |
| Creation verified | Open **Your treasury**. The lead action is **Copy fee jar address** with “Use this address as your app’s fee recipient on Base Sepolia.” Put the payout vault and creation receipt under **Treasury details**. |
| First fee detected | Show the asset, amount, source evidence and time. A transfer without matching swap evidence is labeled **Token received**. The label **App swap fee** requires both records. |

## From “Treasury created” to the first claim

After creation verifies, show **Treasury created** and a persistent summary with the network, collector wallet, fee jar and payout vault. The jar is the app’s fee recipient. The vault holds settled test USDC. In this version the enabled wallet is the on-chain collector. Watching an address gives read access. The agent may report incoming fees or ready funds. The collector signs each withdrawal.

1. **Route app fees.** Offer **Set up fee routing**. Show the chain and a copyable jar address, then the integration instructions for the selected source. An operator sets the app’s fee recipient once. For the JarX swap integration, the swap and app-fee transfer must succeed together. Show **Waiting for first fee** until the source transaction and matching jar transfer confirm. A generic deposit can be shown immediately as **Token received**. Existing integrations with a fixed fee recipient need an integration change.
2. **Collect.** New qualifying swaps pay their fees into this jar while the collector is offline. Group receipts by source and token. When a buyer releases selected assets, the configured USDC payment arrives in the vault in that transaction. Keep unsold tokens visible under **In your jar**.
3. **Claim.** Once the vault has a positive verified settlement balance, promote **Available to claim** and **Claim USDC** above the history. Use the configured token’s on-chain balance at the vault. A direct USDC deposit is claimable too and is identified separately from release income. In the review, show amount, **Max**, destination wallet, network and gas. Recheck the signer against the vault’s collector, simulate the chosen amount, and request one `withdraw(amount)` from the verified vault through 1Shot. The contract sends to the collector. The owner may take a partial or full balance at any time, subject to network confirmation and gas.
4. **Reconcile.** Show **Claim pending** with a receipt link. A confirmed vault withdrawal and matching USDC transfer to the collector create one **Claimed** entry. Refresh balances from the chain, preserve the pending hash across reload, and recover before offering a resubmission. Show wallet rejection or failed execution inline. Disconnecting or switching accounts clears the previous owner’s claim controls.

**Example for approval.** A release pays 25 test USDC into an empty vault. The owner claims 10. The summary now shows **15 available**, **10 claimed** and **25 received from releases**. The 25 in the payout chart remains historical income. The activity rows link back to the release and withdrawal respectively.

**Build and test.** The existing vault already enforces owner-only withdrawal to its immutable collector address. This slice needs the source-routing handoff, claim review, narrowly scoped transaction action and receipt reconciliation. Test an empty vault, partial and full claims, owner mismatch, a balance change between review and submission, wallet rejection and refresh after broadcast. A secondary authorized operator or alternate payout address would require a separately designed permission model.

## Add a jar and set its agent permissions

**Add fee jar** opens an inline panel with **Find my jars**, **Create a jar** and **Watch an address**. A freshly created treasury skips this panel. Its verified jar appears automatically.

| Entry | What the agent does | What the collector sees |
| --- | --- | --- |
| Create a jar | Read the trusted JarX factory mapping for this chain and collector first. Reuse an existing setup or prepare the creation call for 1Shot. The collector signs. The worker checks the receipt, factory mapping, owner, active releaser and payout vault, then adds the jar once. | **Your fee jar is ready**, with **Set up fee routing**. One JarX factory currently creates one pair per owner. Multiple fee sources can pay that jar. |
| Find my jars | Start with the connected account and selected chain. Look up its JarX factory record. Use supported upstream factory events to find other candidates and read current ownership and payout configuration. Index at a confirmed block and deduplicate by workspace, chain and jar address. | A verified JarX setup opens directly. Other candidates show **Add to workspace**, with owner and payout destination visible. Incomplete index coverage shows the scanned range and **Enter address**. |
| Watch an address | Validate the chain, address, deployed interface and current releaser. Save the result to the signed-in workspace as view-only. | **Watching**. A treasury receiving payouts can monitor the jar even when a separate protocol controls it. |

A jar record and a spending grant have different lifetimes. Adding or rediscovering a jar starts observation. Any on-chain operation needs authority for that specific action. The current factory assigns ownership to its caller. An agent signing directly from its own wallet would create an agent-owned jar. For future unattended provisioning, require a one-call, expiring permission for the exact factory and creation call, executed as the collector. Enable it only after the testnet proves caller identity, ownership, zero call value, and correct receipt. Until then the agent prepares creation and the collector signs it.

### What runs while the collector is offline

The jar page puts **Agent settings** alongside its network and address. Settings show **Watching**, **Approval required**, **Automation enabled** or **Paused**; each available action states who pays and which account signs. A latest decision appears next to the affected jar. Selecting it opens the evidence or receipt.

- **Watch automatically.** On confirmed events and a five-minute timer, the worker checks fee transfers, balances, current release price, independent quotes where available and outstanding receipts. Store one decision with its reason and next check. Unknown assets remain in the jar for owner review. A collector setting applies to JarX jobs; external buyers can still use the public releaser under its on-chain terms.
- **Arrange a release.** The agent can surface a qualifying basket to buyers. For the first testnet slice, a separately funded buyer can simulate and submit a release under its own spending budget. It pays the release price and any protocol fee and receives the selected assets. JarX shows the actual payment into the collector vault. If the buyer lacks funds or the gas-adjusted quote misses its limit, the jar stays available and the activity row explains the wait. Label project-funded testnet fills in the receipt.
- **Manage proceeds by permission.** From **Agent settings**, show the chain, source account, action, token, fixed destination, maximum per period, fee ceiling and expiry before **Approve in 1Shot**. Check supported permission types on that chain and verify the effective grant. A deterministic executor rechecks balances, current roles, fees and simulation at submission. Start with owner-reviewed transactions where a bound cannot be enforced. Enable automatic delivery only from a compatible, authorized proceeds account. This vault's withdrawal always pays its collector. [1Shot execution permissions](https://1shotapi.com/docs/embedded-wallet/delegations)
- **Keep control.** The owner claims from the vault and signs changes to the payout address or jar configuration. **Pause** stops new JarX jobs. **Revoke permission** opens the wallet for on-chain revocation. Continue tracking already-submitted transactions. A wallet change, releaser change or expired grant triggers a fresh permissions check before the next action.

**Walkthrough for the first build.** Sign once to create the treasury, see its jar appear, configure one fee source and close the app. After a fee arrives, see **Fee received**. After a separately funded buyer settles, see **25 test USDC received** and **Claim USDC**. Each event carries its chain and receipt. Reopen during a pending transaction to verify recovery. Test duplicate discovery, an unrelated wallet, a changed payout address, and an unsupported or revoked delegation. [Uniswap jar discovery and releases](https://developers.uniswap.org/docs/protocols/tjar/guides/search-token-jars)

## Visual direction

Use aubergine ink and apricot. The small JarX mark carries the identity into the app. Apricot connects the action the collector takes with the line that shows what landed in the vault. Token logos keep their own colors. From the supplied Explore, Pool and Portfolio screens, adopt the generous horizontal spacing, quiet table headings and proximity of controls to their data. JarX gets its own composition around fee collection and payout.

| Role | Color | Use |
| --- | --- | --- |
| Canvas | `#181418` | Continuous desktop workspace |
| Raised surface | `#211B20` | Wallet review, selected row and receipt drawer |
| Main text | `#F8F3EE` | Headings, quantities and token names |
| Supporting text | `#BFB2B9` | Units, times and network labels |
| Apricot | `#FFB588` | Primary action, keyboard focus, settled credit line |
| Dusty orchid | `#D2ACD5` | Secondary chart series and selected assets |

Use ink text on apricot buttons. Calculated contrast ratios are 9.8:1 for the button, 15.3:1 for main text and 8.3:1 for supporting text on the raised surface. Use explicit **Pending**, **Confirmed**, or **Needs review** labels and distinguish chart series by marker shape as well as color.

**Typography.** Use Instrument Sans locally, weights 400, 500 and 600. Page title 34/40 px, primary amount 44/48, section title 20/26, controls and table rows 15/22, chart labels 13/18. Right-align comparable amounts, use tabular figures, and align units consistently. Reserve IBM Plex Mono at 13 px for addresses and receipt identifiers. A first-time user should encounter a readable account label before a hexadecimal string.

**Layout.** Horizontal header 64 px high, content capped at 1184 px, 24 px column gaps and 32 px between sections. Setup uses a 7:5 split, operating view 8:4. Use one framed review surface, with the rest of the page on the canvas. Reduce to a single column when the review would become cramped. Keep the header and button labels usable at 200% zoom. The landing page retains its existing art direction.

## Treasury after fees arrive

```text
JarX    Treasury                                      Base Sepolia   [Wallet ▾]

Your treasury                                 [Copy fee jar address]   Details
Paid into your vault                          Assets still in the jar
75 test USDC                  [7D] [30D]       Token breakdown
                                               ◯   WETH      amount · share
Cumulative credits       ┌────────● release    ◯   USDC      amount · share
                  ┌──────┘                     Unpriced assets       View list
       ───────────┘
      Mon        Tue        Wed        Thu

Activity                                           [Asset ▾]   [Event ▾]
When              Event                 Asset / amount          Receipt
```

The sketch uses an illustrative amount. Production values come from this wallet's verified treasury and chain. A created treasury with no activity leads with its fee address and creation receipt. Show an explicit read error with **Retry** when the chain is unavailable. Zero requires a successful balance read.

### Two custom charts

- **Paid into your vault** is a cumulative step chart of verified TJAR release credits. A confirmed 25 test USDC release adds exactly one 25-unit step. A withdrawal affects the current balance separately. A fee deposit into the jar does not change this line. Use real block times, UTC labels and the cumulative opening value at the start of the selected period. Clicking or keyboard-selecting a step opens its release receipt. One credit gets one dated marker. An empty history gets the first-fee action.
- **Assets still in the jar** is a donut of the current priced inventory by value. The center shows the priced subtotal with its denomination. The legend shows token units, value, share and valuation time. Combine small slices into **Other** and expose the underlying rows. Keep assets missing a trustworthy price in an **Unpriced** list. When pricing coverage is insufficient, show token quantities alone. An empty jar gets no donut. Provide the same numbers in a keyboard-accessible table.
- Use project-owned SVG charts with shared scales and formatters. Retain straight steps and add a marker only where a receipt exists. On hover or focus, show the exact time, amount and receipt. Back from a receipt restores the range, filters and scroll position. A later multi-chain view identifies every amount by chain and asset before aggregation.

### Build handoff

1. Scope the palette and typography to the workspace in `app/workspace.css`. Rework the owner/create branches in `app/workspace/treasury.tsx`. Retain session handling in `app/wallet.tsx` and the current server ownership checks.
2. Implement setup, wallet approval, recovery and confirmed-but-empty first. Use the existing factory status, setup job and deployment proof from `/api/workspace`. Scope gas funding instructions to the account responsible for the pending action.
3. After the fee indexer exists, add the activity ledger and credits chart. Deduplicate by chain, transaction hash and log index. A release with multiple token movements contributes one settlement credit. Show the asset donut once balances and compatible valuations exist.
4. Add **Review required** next to the relevant activity when the agent has an actual decision for that treasury. Open explanations on demand. The financial workspace remains the primary view.

**Approval checks.** At desktop width, an owner can identify the network, who owns the treasury, who pays 25 test USDC and which address takes fees. Verify disconnected, saved, cancelled, submitted, confirmed, empty, partially priced and unavailable states. Check keyboard navigation through setup and receipt return. Repeat setup after a refresh and confirm one deployment. Reconcile a 25-unit chart step against the receipt and verify that assets left in the jar retain their quantities.

The plan draws on deliberate type and palette selection, semantic color roles and accessible financial controls. [Frontend design guidance](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) · [Radix color roles](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale) · [Vercel interface guidelines](https://vercel.com/design/guidelines)
