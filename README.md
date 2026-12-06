<p align="center">
  <img src="./public/jarx-mark.svg" alt="JarX logo" width="80" />
</p>

<h1 align="center">JarX</h1>

<p align="center"><strong>JarX collects your app’s fees in on-chain jars, and its agents automatically check prices and costs so eligible fees can settle into USDC you can claim.</strong></p>

<p align="center">
  <a href="https://jar-x.vercel.app/">Live demo</a> ·
  <a href="https://jar-x.vercel.app/#release">Interactive release replay</a> ·
  <a href="#verified-on-chain">On-chain proof</a> ·
  <a href="#uniswap-integration">Uniswap integration</a> ·
  <a href="#testnet-contract-addresses">Contract addresses</a> ·
  <a href="#run-locally">Run locally</a>
</p>

An app can earn fees in WETH, PEPE, or tokens its treasury has never seen. JarX brings fee activity on **Base Sepolia, Ethereum Sepolia, and Arc Testnet** into one workspace. On Base, fees can go directly into a jar. On Ethereum and Arc, the app can route fees to the connected wallet or a supported saved jar.

Rex explains what to sell, what to bridge, and what to hold for review using quotes, balances, and receipts. Configured workers can act within the limits the owner signs. When USDC reaches the Base payout vault, the owner can claim it.

## Demo walkthrough

1. **Follow the money.** Open the interactive release replay and switch between Fee inventory, Release basket, and Payout receipt. This walkthrough uses a historical Ethereum transaction and works without a wallet. [Replay](https://jar-x.vercel.app/#release) · [Original transaction](https://etherscan.io/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c#eventlog)
2. **Collect a fee.** Connect with 1Shot, open your treasury, and go to **Fee sources → Swaps**. On Base Sepolia, review a test ETH → test USDC swap and look for the WETH app fee in its confirmed receipt. [Example swap](https://sepolia.basescan.org/tx/0x6b8a82c62fc16b93df26f8f55cde4ff043c7c0e885fa9cc107a08cb8bdad0145)
3. **See the decision.** Open **Agents** and run **Treasury review**. Rex brings together the basket buyer’s decision, route quotes, the payout rule, and delivery status. Ask why a route is waiting or what you can claim.
4. **Verify the payout.** Follow a basket sale or a confirmed delivery to the vault. Open **Available to claim** to review the USDC balance and sign a withdrawal with 1Shot. [Example vault credit](https://sepolia.basescan.org/tx/0x460a7f44127fd4338cf11e37b230f3546661ae9881c8eafa2486c1031d755972) · [Example claim](https://sepolia.basescan.org/tx/0xfbcc54afb56ec4594fbce77fb5c6a9d3f0f66e37d324704c322faf2235c90cf5)

## What JarX does

| Feature | What the collector sees |
| --- | --- |
| **Fee sources** | Where fees landed, current holdings by network, and explorer receipts. A configured project swap run can produce a batch of testnet swaps and their fee receipts. |
| **Basket sale** | A buyer pays a displayed USDC price to the vault and receives selected jar assets. The buyer checks expected resale proceeds and costs before purchasing. The jar can collect future fees after the sale. |
| **Managed fee jars** | An Auto-settle jar for canonical Base Sepolia test USDC and a Hold jar for assets the collector wants to keep. The managed worker checks the signed minimum, remaining cap, expiry, and registered vault before settling. |
| **Cross-chain delivery** | Ethereum Sepolia WETH can be quoted for conversion through Uniswap v3. Circle CCTP tracks USDC from the source burn to a verified destination credit. |
| **Rex and treasury controls** | Route comparisons show expected vault credit, costs, and reasons to wait. Rex answers from workspace evidence. The collector reviews claims and signs or revokes bounded permissions through 1Shot. |

## Uniswap integration

JarX uses Uniswap for **swap execution, pricing, and fee-basket settlement**. The running swap paths call on-chain quoters and routers directly.

| Integration | What it does | Code |
| --- | --- | --- |
| **Uniswap v3 on Base Sepolia and Ethereum Sepolia** | Quotes ETH → test USDC. The Universal Router wraps ETH and routes the app fee in WETH to the configured recipient as part of the same transaction. JarX verifies the swap and fee transfer in the receipt. | [Quote and receipt verification](./lib/swap-chain.ts) · [Router commands and venue config](./lib/swap-types.ts) · [Integration test](./tests/uniswap-swap.mts) |
| **Uniswap v4 on Arc Testnet** | Quotes USDC → EURC and builds the swap with a USDC app fee. The quote and fee logic were checked against public testnet state in simulation. | [Arc pool and swap encoding](./lib/arc-swap.ts) · [Arc integration test](./tests/arc-swap.mts) |
| **Uniswap TJAR** | The Base collector factory provisions a fee jar and releaser from pinned upstream TJAR code. A basket purchase releases selected assets and directs payment to the collector’s USDC vault. | [Pinned upstream build](./scripts/prepare-contracts.mjs) · [Collector factory](./contracts/src/CollectorTreasuryFactory.sol) · [Fork test](./contracts/fork/TjarIntegration.t.sol) |
| **Uniswap v3 for treasury operations** | Quotes WETH for basket pricing, lets the buyer resell verified WETH it acquired, and supports WETH → USDC conversion before Ethereum-to-Base delivery. | [Buyer quote](./lib/buyer.ts) · [Resale](./lib/buyer-resale.ts) · [Conversion](./lib/conversion.ts) |

## 1Shot Wallet and account abstraction

Collectors use the embedded **1Shot Wallet** to connect with a passkey, switch networks, and approve treasury setup, swaps, claims, and permission changes. On supported networks, 1Shot uses **EIP-7702 account abstraction** to give the same wallet address smart-account behavior. Its relayer can quote gas in an accepted stablecoin, such as test USDC on Base Sepolia. [Wallet integration](./app/wallet.tsx) · [1Shot wallet architecture](https://1shotapi.com/docs/embedded-wallet/architecture)

To enable automation, the owner signs a JarX contract grant in 1Shot. The managed settlement grant sets the minimum batch, total USDC cap, and expiry. The contract fixes the payout to the owner’s registered vault, and the owner can revoke the grant. [Managed settlement contract](./contracts/src/ManagedFeeJarFactory.sol) · [Cross-chain delivery permission](./contracts/src/TreasuryDeliveryPermission.sol)

## Testnet contract addresses

| Network | Contract | Address |
| --- | --- | --- |
| **Base Sepolia** · 84532 | JarX collector treasury factory | [`0x4CA057DE101C32547778Bf64eA6997A2CE71Eb0B`](https://sepolia.basescan.org/address/0x4CA057DE101C32547778Bf64eA6997A2CE71Eb0B) |
| Base Sepolia | JarX managed fee jar factory | [`0x995d48f2F5a88869Ceea67a97013D2710981A5e0`](https://sepolia.basescan.org/address/0x995d48f2F5a88869Ceea67a97013D2710981A5e0) |
| Base Sepolia | JarX delivery permission | [`0x408861BC75bf26458A2B628977b9e311645AfDB2`](https://sepolia.basescan.org/address/0x408861BC75bf26458A2B628977b9e311645AfDB2) |
| Base Sepolia | Uniswap Universal Router | [`0x492E6456D9528771018DeB9E87ef7750EF184104`](https://sepolia.basescan.org/address/0x492E6456D9528771018DeB9E87ef7750EF184104) |
| **Ethereum Sepolia** · 11155111 | Uniswap Universal Router | [`0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b`](https://sepolia.etherscan.io/address/0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b) |
| Ethereum Sepolia | Uniswap v3 WETH/USDC pool | [`0x3289680dd4d6c10bb19b899729cda5eef58aeff1`](https://sepolia.etherscan.io/address/0x3289680dd4d6c10bb19b899729cda5eef58aeff1) |
| **Arc Testnet** · 5042002 | Uniswap Universal Router | [`0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1`](https://testnet.arcscan.app/address/0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1) |
| Arc Testnet | Uniswap v4 PoolManager | [`0x8366a39cc670b4001a1121b8f6a443a643e40951`](https://testnet.arcscan.app/address/0x8366a39cc670b4001a1121b8f6a443a643e40951) |

Base Sepolia has JarX’s published treasury, managed jar, and delivery deployments. The Ethereum Sepolia and Arc rows link the Uniswap contracts JarX integrates on those networks. [Deployment manifests](./deployments) · [Swap venue configuration](./lib/swap-types.ts) · [Arc venue configuration](./lib/arc-swap.ts)

## Verified on-chain

These receipts use testnet assets.

| Flow | What confirmed | Evidence |
| --- | --- | --- |
| **Base swap → basket sale → claim** | An app swap deposited a WETH fee, a basket sale paid 25 test USDC to the vault, and the owner withdrew 10 test USDC. | [Swap](https://sepolia.basescan.org/tx/0x6b8a82c62fc16b93df26f8f55cde4ff043c7c0e885fa9cc107a08cb8bdad0145) · [Sale](https://sepolia.basescan.org/tx/0x460a7f44127fd4338cf11e37b230f3546661ae9881c8eafa2486c1031d755972) · [Claim](https://sepolia.basescan.org/tx/0xfbcc54afb56ec4594fbce77fb5c6a9d3f0f66e37d324704c322faf2235c90cf5) |
| **Basket buyer resale** | In a separate run with seeded WETH, the buyer paid 0.10 test USDC to the vault and resold the acquired WETH through Uniswap v3. | [Purchase and vault credit](https://sepolia.basescan.org/tx/0x011fa674431413d732b6d1db95c2cac147262d24bb198dc0b9460e1390e14652) · [Resale](https://sepolia.basescan.org/tx/0x6290658b743d13915177c50879b8f289088b0cf189531a261a2f0f2ea8e87f77) |
| **Managed jar → Base vault** | The deployed managed factory settled a 2 test USDC batch into the registered vault. | [Factory](https://sepolia.basescan.org/tx/0x8a88b27e6c5f7a59de58b6c04fd78ee77852dacb99228651f37e1a736227f6d8) · [Vault credit](https://sepolia.basescan.org/tx/0x31a85e1222eb4e127e1da6e09e71c8044ea57518e236a099c9c934a123690c40) |
| **Base → Ethereum delivery** | A Base Sepolia USDC burn was matched to its Ethereum Sepolia mint. | [Source burn](https://sepolia.basescan.org/tx/0x1c39099e2ea6420389ede97bcc218af289bc596258090ccbd627d90ce4627805) · [Destination mint](https://sepolia.etherscan.io/tx/0x1fefbb9bf8043fd0dbd0b3fe2133ceaf3219ab962c0c9d54f7486b8142e0050f) |

Public Arc-to-Base delivery and the hosted worker walkthrough are pending end-to-end verification. See the release notes for operator requirements and test coverage. [Release and verification notes](./RELEASE.md)

## How it fits together

```text
App swaps → verified fees → wallet or fee jar
                                   │
                basket sale / managed settlement / Circle delivery
                                   │
                             Base USDC vault → owner claim
```

The fee indexer records confirmed deposits. The settlement coordinator compares routes and supplies evidence to Rex. Contracts and workers enforce the execution limits, and the payout view updates from verified vault credits. [Fee indexer](./lib/fee-index.ts) · [Settlement coordinator](./lib/settlement-coordinator.ts) · [Rex review](./lib/rex-review.ts) · [Managed jar worker](./lib/managed-jar-worker.ts) · [Vault contract](./contracts/src/CollectorVault.sol)

**Stack** · Next.js, TypeScript, viem, Solidity, Foundry, PostgreSQL, Uniswap, Circle CCTP, 1Shot Wallet, and optional OpenRouter for Ask Rex.

## Run locally

Install Node.js 22 and PostgreSQL. Add `DATABASE_URL` and a randomly generated 32-byte hex `JARX_SESSION_SECRET` to the ignored `.env.local` using the environment template.

```sh
npm ci
npm run db:migrate
npm run dev:https
```

Open [https://localhost:3443](https://localhost:3443/) in a regular browser for 1Shot passkeys. The first HTTPS run may prompt you to trust a local development certificate. [Environment template](./.env.example) · [Hosting and workers](./RELEASE.md)

### Run a treasury setup

Use **Connect wallet → Open workspace → Create a treasury**. The session must be signed with 1Shot. A network deployment is shared across collectors, and each collector gets their own jar and payout vault. [Onboarding](./ONBOARDING.md) · [Contract setup](./CONTRACTS.md) · [Base deployment manifest](./deployments/base-sepolia.json) · [Managed jar manifest](./deployments/managed-jar-factory-base-sepolia.json)

### Send a swap fee to your jar

Use **Fee sources → Swaps → Base** in a created treasury. Review the expected USDC output, minimum received, and WETH fee before signing in 1Shot. After confirmation, open the receipt from **Recent fees** and check the fee transfer to the jar. [Collector walkthrough](./RELEASE.md#collector-walkthrough)

### Base Sepolia basket buyer

Review the buyer’s decision before offering the basket for sale. The runner can also check a basket without broadcasting a transaction. [Buyer runner](./scripts/buyer.mts) · [Buyer tests](./tests/buyer.mts)

### Which testnet pools can we reuse?

See the venue definitions for the Base Sepolia and Ethereum Sepolia v3 pools and the Arc Testnet v4 pool. Quotes should be refreshed at the intended size before a transaction is signed. [Venue definitions](./lib/swap-types.ts) · [Arc pool key](./lib/arc-swap.ts)

Built by [Dhruv Pancholi](https://github.com/dhruv457457).
