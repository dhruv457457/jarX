# JarX developer handoff

The workspace is `D:/github/flagship/jarx` and the remote is [dhruv457457/jarX](https://github.com/dhruv457457/jarX). The application baseline for this handoff is `ffa1b82` on `main`, which added the illustrated treasury crew and Rex review. This file is a map for a new chat. It lists the application files, their jobs, and the symbols to inspect first.

## Continue here

The owner wants an agent to manage fee revenue across jars. They approved the first milestone with two jars, a bounded owner authorization, execution with the browser closed, and a report for each jar. One jar should move eligible canonical test USDC. The other should retain its holdings. Unsupported deposits should be identified and left in place until explicitly handled. A general-purpose swap policy, automatic creation by the agent, and arbitrary token movement are later capabilities.

The implementation started with two drafts, `contracts/src/ManagedFeeJarFactory.sol` and `lib/managed-jar-types.ts`, preserved with this file on the `handoff/managed-fee-jars` branch. The contract targets Base Sepolia and uses the existing vault registry. One owner-signed creation transaction would create an auto-settle jar and a hold jar. A separate owner-signed rule would set the total cap, minimum batch, expiry, and rule revision. The operator can move canonical USDC from the auto-settle jar to the registered vault. The hold jar has no operator path. Owners can recover tokens to their own address. The TypeScript file defines the ABI, transaction encoders, grant, and report shapes. `forge build contracts/src/ManagedFeeJarFactory.sol` passed. Runtime tests, deployment, worker and UI integration remain pending.

The current draft does not include autonomous creation. The first milestone uses wallet-signed creation and setup, then delegated settlement. It also does not use a new model to produce writable transactions. Rex can read and explain the outcome of an authorized worker. Contract policy, current balances, the verified registry, and receipt checks determine what can actually move.

### Next implementation steps

1. Compile and test the two drafts first. Review `managedJarCall` before wiring the API. Its current fallback would encode revoke for an authorization request missing its grant. Make invalid authorize inputs fail explicitly and test that case. Ensure the worker can never use `recover`.
2. Add a managed factory deployment manifest and loader. Follow `lib/source-jar.ts`, `lib/delivery-permission.ts`, and `scripts/deploy-delivery-permission.mts`. Verify Base Sepolia chain ID, factory code hash, correct collector registry, canonical token, and operator. Prepare a deployment preview before spending test gas. The new factory has no public deployment yet.
3. Add a migration after `018_buyer_resales.sql` for owner-scoped jar reports and durable submissions. The worker must persist the signed intent before broadcast, then reconcile a receipt or consumed nonce before retrying. If the existing Base delivery operator key is reused, share its nonce lock and ensure the two workflows cannot create conflicting submissions. A dedicated managed operator is another option.
4. Scan both jars for ERC-20 transfer evidence from their creation block. Reuse `lib/fee-index.ts` and the checkpoint helpers where possible. Flag unknown assets by chain and contract address, and show when the scan is incomplete. Do not assume token symbols establish identity. The supported asset in this milestone is Base Sepolia Circle test USDC.
5. Add an always-on worker. Verify ownership and the Base vault, reconcile pending work, refresh canonical balances and the grant, estimate gas within an operator budget, and submit only the allowed transfer. Verify the factory settlement event plus the canonical USDC transfer to that exact vault. Report both jars with balance, hold or settle reason, check time and block, unsupported holdings, and any verified transaction.
6. Add an authenticated workspace API and controls under **Agents → Treasury**. Prepare and simulate creation, authorization and revocation server-side. Reconstruct and check the transaction before signing it using the existing wallet provider. Render both jar addresses and reports. Explain that an integration must use the managed jar as its fee recipient. The existing swap demo currently routes Base fees to the older basket jar.
7. Test the full flow on a local Base Sepolia chain fixture with a temporary database. Create both jars, fund the auto-settle jar with canonical test USDC, fund the hold jar with an unsupported token, authorize once, run the worker without a browser, verify credits and reports, and rerun with the same state. Test revoke, expiry, old revision, replay, cap, wrong caller, and fallback when an unknown token balance cannot be read. Then verify a public deployment and one real testnet run before calling the feature live.

### Existing work and boundaries

- The existing product uses one Base treasury per wallet. Ethereum Sepolia and Arc source jars are separate, vault-bound contracts with owner-only USDC delivery, subject to verified factory deployment. They cannot be retrofitted to support a managed operator.
- The project-funded Base swap batch can collect fees and buy the basket when its economics qualify. The last independently checked run had 10 swaps, 0.2 test USDC collected, and a 0.1 test USDC vault credit. [Base Sepolia sale receipt](https://sepolia.basescan.org/tx/0xbe8693757bfaa980678b414dadb6e2d54700eb3041c93d56034d6317cff346cc)
- Base-to-Ethereum delegation has public evidence using a JarX permission contract. The incoming Ethereum worker exists as a pilot subject to deployment, a grant, and an operator. Native 1Shot delegation and a general multi-jar supervisor are open.
- Rex review and chat can use OpenRouter for classification and selecting a permitted recommendation. The user-facing page distinguishes AI prioritization from the rule-based result. Workers, wallet approvals and contracts own all fund movement.
- Existing local edits predate the managed-jar draft. Preserve `app/workspace/dashboard-workspace.css`, `app/workspace/dashboard-workspace.tsx`, `app/workspace/operations-charts.tsx`, `app/workspace/workspace.tsx`, and the untracked `prototypes/` directory. Inspect diff hunks before committing a shared file.
- Keep environment values, certificates and signed transaction intents private. `.env.example` describes configuration keys. This handoff intentionally contains no credential values. The local check found Base demo and Base delivery operator settings present by name. It did not establish funds, availability, or any new permission.

## How the app connects

| Workflow | Start here | Server and chain path |
| --- | --- | --- |
| Wallet sign-in | `app/wallet.tsx` | `app/api/session/route.ts` verifies the signing challenge and session. `lib/session-request.ts` scopes authenticated workspace endpoints. |
| Create or recover a treasury | `app/workspace/treasury.tsx` | `app/api/workspace/route.ts` uses `lib/treasury-chain.ts`, the factory manifest, and `lib/workspace-store.ts`. |
| Review the treasury | `app/workspace/dashboard-workspace.tsx` | `app/workspace/operations.tsx` fetches `/api/workspace/operations`, which combines `lib/dashboard.ts` and `lib/operations.ts`. |
| Collect fee revenue | `app/workspace/treasury-swap.tsx` or `swap-run.tsx` | `/api/workspace/swaps` and `/api/workspace/swap-run` quote, submit through the appropriate signer, and verify receipts. The separate fee-index worker observes transfers. |
| Sell a basket and claim | `jar-settlement.tsx`, `basket-offer.tsx`, and `vault-balance.tsx` | `/api/workspace/settlement`, `/buyer`, and `/vault` use Base verification, release terms, a buyer flow, and owner-only vault withdrawal. |
| Deliver between chains | `delivery.tsx`, `conversion.tsx`, and `delivery-permission.tsx` | `/delivery`, `/conversion`, `/delivery-permission`, and the operator workers follow USDC through source burn, Circle attestation and verified destination credit. |
| Rex and crew | `agent-workspace.tsx`, `agent-crew.tsx`, and `operations-chat.tsx` | `/operations` sends review to `lib/rex-review.ts` and chat to `lib/operations-chat.ts`. The comparison uses `lib/settlement-coordinator.ts`. |
| Unexpected holdings | `route-review.tsx` | `/route-review` uses `lib/route-review.ts` to read indexed transfers and live balances where supported. |

The app is Next.js App Router with React, TypeScript, viem, PostgreSQL, 1Shot and Solidity/Foundry. Base Sepolia is the payout network. Ethereum Sepolia and Arc Testnet are additional fee sources. Start the local app with `npm run dev:https` and use [the Agents page](https://localhost:3443/workspace#agents). Follow [AGENTS.md](AGENTS.md) and read the relevant installed Next.js docs under `node_modules/next/dist/docs` before modifying routes or components.

Verification usually starts with `npm run build`, `npm run test:storage` and `forge test`. The wallet suite needs a compiled app, local TLS files, Chrome and existing contract fixtures. Run `npm run contracts:prepare` when fixtures are missing, then `npm run test:wallet`. `npm run db:migrate` applies ordered immutable migrations. `scripts/migrate.mjs` checks hashes of applied migrations. Public testnet deployment and actual wallet authorization need their own verification. The build, fixture browser flow and storage suite passed for the pre-draft Rex release.

## File inventory

Symbol lists cover useful module-level functions, React components, contract methods and exported declarations. Symbols such as `GET` and `POST` belong to the file in that row. Implementation and generated files under `node_modules/`, `.next/`, `out/`, `contracts/cache/`, and private/ignored files are excluded.

### Application and interface

| File | Role and symbols |
| --- | --- |
| [app/inspect/address-form.tsx](app/inspect/address-form.tsx) | Network and address search for public inspection. `AddressForm` |
| [app/inspect/page.tsx](app/inspect/page.tsx) | Server-rendered public contract and treasury inspection page. `Inspect` |
| [app/landing-effects.tsx](app/landing-effects.tsx) | Loads landing visual effects in the browser. `startEffects`, `LandingEffects` |
| [app/layout.tsx](app/layout.tsx) | Root metadata, shared styles, and wallet provider. `metadata`, `Layout` |
| [app/page.tsx](app/page.tsx) | Marketing page and wallet entry point. `Home` |
| [app/start/page.tsx](app/start/page.tsx) | Public getting-started page and entry choices. `Start` |
| [app/start/start.css](app/start/start.css) | Styling for the getting-started page. |
| [app/wallet.tsx](app/wallet.tsx) | 1Shot connection, SIWE session, provider chain selection, transaction review and wallet feedback. `useWallet`, `firstAddress`, `rpcCode`, `selectNetwork`, `walletError`, `browserErrorName`, `hasCertificateError`, `sessionFailureReason`, `walletDiagnostic`, `session`, `WalletProvider`, `WalletAction`, `WalletFeedback` |
| [app/workspace.css](app/workspace.css) | Shared wallet, treasury, and app styling. |
| [app/workspace/agent-crew.tsx](app/workspace/agent-crew.tsx) | Illustrated Rex, Basket Buyer, Treasury and Delivery crew with evidence-triggered motion. `crew`, `CrewMember`, `AgentCrew` |
| [app/workspace/agent-workspace.module.css](app/workspace/agent-workspace.module.css) | Agent scene, data-line animation, tool navigation, activity and responsive styles. |
| [app/workspace/agent-workspace.tsx](app/workspace/agent-workspace.tsx) | Agents page state, Rex review, crew activity, tools, buyer, payouts and latest delivery. `usdc`, `AgentWorkspace` |
| [app/workspace/basket-offer.tsx](app/workspace/basket-offer.tsx) | Separate buyer reviews and pays for a shareable Base fee basket. `BasketOffer` |
| [app/workspace/basket-price.tsx](app/workspace/basket-price.tsx) | Prepare, review and verify owner changes to the release price. `BasketPrice` |
| [app/workspace/buyer-review.tsx](app/workspace/buyer-review.tsx) | Display buyer economics, recheck the basket and link resale evidence. `usdc`, `BuyerReview` |
| [app/workspace/conversion.tsx](app/workspace/conversion.tsx) | Ethereum WETH conversion review, receipt recovery and handoff to delivery. `usdc`, `request`, `ConvertEthereumFees` |
| [app/workspace/dashboard-workspace.css](app/workspace/dashboard-workspace.css) | Dashboard layout, fee flow, chart, ledger, wallet and component styles. |
| [app/workspace/dashboard-workspace.tsx](app/workspace/dashboard-workspace.tsx) | Main dashboard composition, revision refresh, navigation and cross-panel handoffs. `PageTitle`, `SectionLinks`, `SwapWorkbench`, `DashboardWorkspace` |
| [app/workspace/dashboard.tsx](app/workspace/dashboard.tsx) | Treasury overview, network balances and verified receipt or delivery activity views. `routeAnchors`, `usdc`, `DashboardOverview`, `receiptRows`, `DashboardActivity` |
| [app/workspace/delivery-permission.tsx](app/workspace/delivery-permission.tsx) | Wallet-signed delivery permission, ERC-20 approval, revocation and decision presentation. `DeliveryAuthorization` |
| [app/workspace/delivery.tsx](app/workspace/delivery.tsx) | Circle delivery form, approval and burn review, progress and receipt recovery. `usdc`, `localHash`, `remember`, `TreasuryDelivery` |
| [app/workspace/fee-flow.tsx](app/workspace/fee-flow.tsx) | Interactive collection flow and verified receipt visualization. `eventsFor`, `startTokenMotion`, `horizontal`, `measureWires`, `FeeFlow` |
| [app/workspace/jar-settlement.tsx](app/workspace/jar-settlement.tsx) | Base basket assets, quote, sale terms and receipt verification. `usdc`, `savedRelease`, `JarSettlement` |
| [app/workspace/loading-glass.tsx](app/workspace/loading-glass.tsx) | Accessible loading placeholder for workspace reads. `LoadingGlass` |
| [app/workspace/market-chart.tsx](app/workspace/market-chart.tsx) | Token selector, history request, date window and chart captions. `formatDay`, `MarketChart` |
| [app/workspace/market-plot.tsx](app/workspace/market-plot.tsx) | Interactive Chart.js rendering for market points. `MarketPlot` |
| [app/workspace/operations-charts.tsx](app/workspace/operations-charts.tsx) | Fee totals, fee history and holdings chart presentation. `dayLabel`, `OperationsCharts`, `BasketComposition` |
| [app/workspace/operations-chat.tsx](app/workspace/operations-chat.tsx) | Ask Rex chat, contextual follow-ups, answer facts and links. `OperationsChat` |
| [app/workspace/operations.tsx](app/workspace/operations.tsx) | Dashboard operations fetch, refresh, and run-check hook. `useTreasuryOperations` |
| [app/workspace/page.tsx](app/workspace/page.tsx) | App Router entry for dashboard, setup and shareable basket purchase. `WorkspacePage` |
| [app/workspace/route-review.tsx](app/workspace/route-review.tsx) | Display route readiness and unsupported holdings with evidence. `RouteReview` |
| [app/workspace/settlement-agent.module.css](app/workspace/settlement-agent.module.css) | Route table, verdict details and responsive styling. |
| [app/workspace/settlement-agent.tsx](app/workspace/settlement-agent.tsx) | Settlement comparison polling and route table under Rex tools. `usdc`, `time`, `useSettlementAgent`, `SettlementAgent` |
| [app/workspace/source-jars.tsx](app/workspace/source-jars.tsx) | Source jar discovery and selector, wallet-signed creation and receipt tracking. `useSourceJars`, `SourceJarPicker` |
| [app/workspace/swap-run.tsx](app/workspace/swap-run.tsx) | Project swap run controller, preview and activity receipts. `usdc`, `useSwapRun`, `sourceRoute`, `SwapRunPanel`, `runSummary`, `RunReceipts` |
| [app/workspace/treasury-agent.tsx](app/workspace/treasury-agent.tsx) | Payout-rule form and handoff from fresh verdict into wallet review. `TreasuryAgent` |
| [app/workspace/treasury-design.tsx](app/workspace/treasury-design.tsx) | Treasury setup details and shared address copying or presentation. `CopyAddress`, `FeeRoute`, `SetupReview`, `TreasuryDetails`, `TreasuryChoices` |
| [app/workspace/treasury-swap.tsx](app/workspace/treasury-swap.tsx) | Per-network manual quote, swap review and fee receipt handling. `readPending`, `clearPending`, `TreasurySwap` |
| [app/workspace/treasury.tsx](app/workspace/treasury.tsx) | Treasury creation and recovery flow, then dashboard handoff. `publicLink`, `Treasury` |
| [app/workspace/vault-balance.tsx](app/workspace/vault-balance.tsx) | Base claimable balance, owner review and verified withdrawal. `savedHash`, `VaultBalance` |
| [app/workspace/workspace-assets.tsx](app/workspace/workspace-assets.tsx) | Token and network marks shared by the UI. `networkNames`, `tokenArtwork`, `NetworkMark`, `TokenMark` |
| [app/workspace/workspace-navigation.ts](app/workspace/workspace-navigation.ts) | Hash route mapping and focus management. `workspaceSections`, `WorkspaceView`, `subscribe`, `readHash`, `initialHash`, `useWorkspaceLocation`, `useWorkspaceFocus` |
| [app/workspace/workspace.tsx](app/workspace/workspace.tsx) | Workspace shell, navigation, wallet menu and page selection. `WorkspaceIcon`, `DeskLink`, `Workspace` |

### Next.js API routes

| File | Role and symbols |
| --- | --- |
| [app/api/market/route.ts](app/api/market/route.ts) | Validate the token and serve cached daily market closes. `GET` |
| [app/api/session/proof.ts](app/api/session/proof.ts) | Sign-in challenge construction and wallet signature validation. `sessionCookie`, `challengeCookie`, `challengeLifetime`, `sessionLifetime`, `signingKey`, `seal`, `readProof` |
| [app/api/session/route.ts](app/api/session/route.ts) | Session challenge, verify, disconnect and current-session endpoints. `options`, `messageFor`, `verify`, `GET`, `POST` |
| [app/api/workspace/buyer/route.ts](app/api/workspace/buyer/route.ts) | Read basket decisions and resale records, or request a fresh buyer check. `json`, `access`, `GET`, `POST` |
| [app/api/workspace/conversion/route.ts](app/api/workspace/conversion/route.ts) | Quote, prepare and verify Ethereum Sepolia WETH conversion. `json`, `positive`, `GET`, `POST` |
| [app/api/workspace/delivery-permission/route.ts](app/api/workspace/delivery-permission/route.ts) | Read delivery grants and prepare authorize, fund or revoke calls. `json`, `ownerFor`, `routeFor`, `GET`, `POST` |
| [app/api/workspace/delivery/route.ts](app/api/workspace/delivery/route.ts) | Quote, prepare, recover and track Circle delivery receipts. `json`, `ownerFor`, `routeFor`, `GET`, `POST` |
| [app/api/workspace/ethereum-jars/route.ts](app/api/workspace/ethereum-jars/route.ts) | Compatibility endpoint that re-exports the shared fee-jars handler. `GET`, `POST` |
| [app/api/workspace/fee-jars/route.ts](app/api/workspace/fee-jars/route.ts) | Discover owner source jars and simulate their wallet-signed creation. `json`, `access`, `sourceRoute`, `GET`, `POST` |
| [app/api/workspace/operations/route.ts](app/api/workspace/operations/route.ts) | Read dashboard state or dispatch checks, chat and Rex review. `json`, `ownerFor`, `GET`, `POST` |
| [app/api/workspace/route-review/route.ts](app/api/workspace/route-review/route.ts) | Read supported cross-chain routes and unexpected holdings for the owner. `json`, `GET` |
| [app/api/workspace/route.ts](app/api/workspace/route.ts) | Authenticated workspace state, source attachment, treasury preparation and creation recovery. `json`, `access`, `state`, `failed`, `GET`, `POST` |
| [app/api/workspace/settlement-comparison/route.ts](app/api/workspace/settlement-comparison/route.ts) | Read or refresh saved settlement comparisons with duplicate automatic checks coalesced. `automaticComparison`, `handle`, `GET`, `POST` |
| [app/api/workspace/settlement/route.ts](app/api/workspace/settlement/route.ts) | Read basket pricing and prepare or verify a sale and sale-price changes. `json`, `basketProof`, `GET`, `POST` |
| [app/api/workspace/swap-run/route.ts](app/api/workspace/swap-run/route.ts) | Preview, start, advance, stop and read project-funded recording runs. `json`, `access`, `GET`, `POST` |
| [app/api/workspace/swaps/route.ts](app/api/workspace/swaps/route.ts) | Quote and prepare trades, verify swap receipts and list recent fees. `json`, `access`, `GET`, `POST` |
| [app/api/workspace/treasury-agent/route.ts](app/api/workspace/treasury-agent/route.ts) | Read, save and check payout rules. `json`, `ownerFor`, `GET`, `POST` |
| [app/api/workspace/vault/route.ts](app/api/workspace/vault/route.ts) | Read the payout vault, prepare an owner claim and verify its receipt. `json`, `vaultFor`, `GET`, `POST` |

### Contracts and Solidity tests

| File | Role and symbols |
| --- | --- |
| [contracts/fork/IncomingDelivery.t.sol](contracts/fork/IncomingDelivery.t.sol) | Forked source-chain tests for incoming permission and Circle interaction. `IncomingForkVm`, `prank`, `recordLogs`, `getRecordedLogs`, `ForkUSDC`, `masterMinter`, `configureMinter`, `mint`, `IncomingDeliveryForkTest`, `testEthereumJarBurnAgainstCircleSepolia`, `testAuthorizedIncomingBurnAgainstCircleSepolia`, `assertCircleBurn` |
| [contracts/fork/TjarIntegration.t.sol](contracts/fork/TjarIntegration.t.sol) | Fork coverage for the Uniswap TJAR integration. `ITjarFactory`, `deploy`, `IReleaser`, `releaseCost`, `nonce`, `release`, `ForkAsset`, `DemoBuyer`, `buy`, `TjarIntegrationTest`, `testARealTjarReleasePaysVaultAndLeavesUnselectedToken` |
| [contracts/src/CollectorTreasuryFactory.sol](contracts/src/CollectorTreasuryFactory.sol) | Creates one owner treasury and TJAR release pair using the existing vault factory. `ITokenJarFactory`, `deploy`, `CollectorTreasuryFactory`, `createTreasury` |
| [contracts/src/CollectorVault.sol](contracts/src/CollectorVault.sol) | Single settlement-asset vault with withdrawal limited to the collector. `CollectorVault`, `withdraw` |
| [contracts/src/CollectorVaultFactory.sol](contracts/src/CollectorVaultFactory.sol) | Creates and registers one vault for each collector. `CollectorVaultFactory`, `createVault` |
| [contracts/src/DemoFeeSource.sol](contracts/src/DemoFeeSource.sol) | Testnet demonstration fee deposit source. `DemoFeeSource`, `payFee` |
| [contracts/src/EthereumFeeJarFactory.sol](contracts/src/EthereumFeeJarFactory.sol) | Ethereum and Arc owner-controlled source factories with fixed USDC-to-Base delivery. `SourceFeeJar`, `deliver`, `EthereumFeeJar`, `SourceFeeJarFactory`, `sourceChain`, `deployJar`, `createJar`, `jarsOf`, `EthereumFeeJarFactory`, `ArcFeeJarFactory` |
| [contracts/src/ManagedFeeJarFactory.sol](contracts/src/ManagedFeeJarFactory.sol) | LOCAL DRAFT. Creates an auto-settle and hold jar and limits operator transfers to canonical USDC into the registered Base vault. `IManagedJarVaultRegistry`, `asset`, `vaultOf`, `ManagedFeeJar`, `settle`, `recover`, `ManagedFeeJarFactory`, `createJars`, `authorize`, `revoke` |
| [contracts/src/RecordingToken.sol](contracts/src/RecordingToken.sol) | Mintable test ERC-20 for the project recording pools. `RecordingToken`, `decimals` |
| [contracts/src/TreasuryDeliveryPermission.sol](contracts/src/TreasuryDeliveryPermission.sol) | Scoped Circle operator grant, cumulative cap, expiry and destination checks. `ICircleDeliveryMessenger`, `depositForBurnWithHook`, `TreasuryDeliveryPermission`, `authorize`, `revoke`, `deliver` |
| [contracts/test/CollectorFlow.t.sol](contracts/test/CollectorFlow.t.sol) | Solidity tests for creating a treasury and claiming verified vault funds. `FixtureToken`, `FixtureJar`, `OtherCaller`, `withdraw`, `pay`, `create`, `CollectorFlowTest`, `testTwoFeesGoToJarAndSenderKeepsNoBalance`, `testDepositorCannotUseAnotherPayersAllowance`, `testUnsupportedTokenAndZeroRejected`, `testRetryAndIsolation`, `testCollectorOwnsDirectCredit` |
| [contracts/test/TestSettlementAsset.sol](contracts/test/TestSettlementAsset.sol) | Local settlement-token fixture. `TestSettlementAsset`, `decimals` |
| [contracts/test/TestSponsoredSetup.sol](contracts/test/TestSponsoredSetup.sol) | Local sponsored wallet setup fixture. `TestSponsoredSetup`, `createWithFee`, `claimVault` |
| [contracts/test/TreasuryDeliveryPermission.t.sol](contracts/test/TreasuryDeliveryPermission.t.sol) | Contract tests for authorized versus rejected payout delivery. `VmTime`, `warp`, `chainId`, `DeliveryAsset`, `MessengerFixture`, `depositForBurnWithHook`, `PermissionOperator`, `perform`, `TreasuryDeliveryPermissionTest`, `setUp`, `reject`, `testBoundRecipientCumulativeCapAndReplay`, `testRevocationStopsSpendingWithRemainingAllowance`, `testExpiryAndQuoteDeadline`, `testIncomingPermissionBurnsToBaseDomain` |

### Libraries and business logic

| File | Role and symbols |
| --- | --- |
| [lib/arc-relayer.ts](lib/arc-relayer.ts) | Arc wallet relayer gas-availability check. `relayer`, `arcRelayerRpcUnavailable`, `arcWalletRpcUnavailable` |
| [lib/arc-swap.ts](lib/arc-swap.ts) | Arc v4 venue, assets, calldata and quote helpers. `arcTestId`, `arcUsdc`, `arcUsdcScale`, `arcPoolKey`, `arcVenue`, `arcQuoterAbi`, `arcSwapEvent`, `arcSwapInputs` |
| [lib/base-cost.ts](lib/base-cost.ts) | Base gas and L1 data cost estimation. `estimateBaseFees` |
| [lib/buyer-execution.ts](lib/buyer-execution.ts) | Budgeted project buyer execution, nonce recovery and receipt verification. `requireBudget`, `buyBasket`, `resumeBuyerResale` |
| [lib/buyer-resale.ts](lib/buyer-resale.ts) | Separate acquired-asset lot, optional Uniswap resale and held outcomes. `BuyerResaleLot`, `BuyerResaleActivity`, `acquiredBasket`, `resellBasket` |
| [lib/buyer.ts](lib/buyer.ts) | Buyer proof, resale estimates, price buffer, affordability and minimum margin checks. `buyerGas`, `buyerMinimumMargin`, `assessBasket`, `checkBuyer`, `BuyerDecision`, `buyerReview`, `BuyerReview`, `verifiedBuyerProof` |
| [lib/conversion-types.ts](lib/conversion-types.ts) | Ethereum WETH-to-USDC conversion venue, ABI and receipt types. `conversionVenue`, `conversionRouter`, `ConversionQuote`, `ConversionReceipt`, `conversionCall` |
| [lib/conversion.ts](lib/conversion.ts) | Quote and verify Ethereum WETH-to-USDC conversion, with full route economics. `conversionQuote`, `verifyConversion` |
| [lib/dashboard.ts](lib/dashboard.ts) | Join operations, balances, pending transfers and payout receipts for the dashboard. `readDashboard`, `Dashboard` |
| [lib/delivery-permission-types.ts](lib/delivery-permission-types.ts) | On-chain delivery grant ABI, execution payloads and state types. `deliveryPermissionAbi`, `DeliveryPermission`, `PermissionRoute`, `IncomingDecision`, `permissionCall` |
| [lib/delivery-permission.ts](lib/delivery-permission.ts) | Verify permission deployment, read the grant, and prepare grant calls. `permissionDeployment`, `readDeliveryPermission` |
| [lib/delivery-types.ts](lib/delivery-types.ts) | Circle route registry, ABIs, call encoding and progress labels. `sepoliaId`, `sepoliaUsdc`, `tokenMessenger`, `messageTransmitter`, `baseDomain`, `sepoliaDomain`, `standardFinality`, `forwardingHook`, `deliveryRoutes`, `DeliveryRoute`, `SourceJarRoute`, `messengerAbi`, `transmitterAbi`, `deliveryCall`, `DeliveryState`, `pendingDeliveryStates`, `deliveryStateLabel`, `DeliveryRecord`, `DeliveryQuote` |
| [lib/delivery.ts](lib/delivery.ts) | Circle fees, burn matching, attestation, canonical receipt and mint verification. `word`, `circle`, `getDeliveryQuote`, `parseBody`, `deliverySource`, `attestDelivery`, `deliveryMint`, `confirmedReceipt`, `inspectDelivery`, `refreshDelivery`, `attachConversionToDelivery` |
| [lib/fee-index.ts](lib/fee-index.ts) | Confirmed fee log scanning, overlap and canonical block checks, swap and release indexing. `providerRange`, `indexFees`, `scanDestination` |
| [lib/inspect.ts](lib/inspect.ts) | Read public fee-jar or treasury properties from chain. `inspect` |
| [lib/managed-jar-types.ts](lib/managed-jar-types.ts) | LOCAL DRAFT. Managed Base factory ABI, grant, report, transaction encoder and action types. `managedJarManifest`, `managedJarAbi`, `managedJarActions`, `ManagedJarAction`, `ManagedJarGrant`, `ManagedJarReport`, `ManagedJarActionRecord`, `managedJarCall` |
| [lib/market.ts](lib/market.ts) | Coinbase, Kraken and Bitfinex daily close readers and fallback. `marketAssets`, `MarketAsset`, `MarketHistory`, `selectMarketAsset`, `marketRows`, `dailyCloses`, `readMarketHistory` |
| [lib/networks.ts](lib/networks.ts) | Create per-network RPC clients and load block-pinned token balances. `networkClient`, `tokenBalances` |
| [lib/operations-chat.ts](lib/operations-chat.ts) | Grounded Rex tool routing, optional OpenRouter choice, context and factual answers. `Topic`, `ChatAnswer`, `asTopic`, `asNetwork`, `marketAsset`, `requestRexChoice`, `inferIntent`, `chooseReviewAction`, `readContext`, `answerOperations`, `readAnswer` |
| [lib/operations.ts](lib/operations.ts) | Load recent buyer, payout, delivery and fee data, then run safe treasury checks. `historyDays`, `usdcLabel`, `readOperations`, `Operations`, `runOperationsChecks` |
| [lib/recording-pools.ts](lib/recording-pools.ts) | Project-funded recording pool manifests, supported assets and swap preparation. `arcRecordingPool`, `arcRecordingCall`, `arcRecordingCredit`, `recordingFactory`, `positionManager`, `recordingNetworks`, `permit2`, `recordingPoolFee`, `recordingTokenNames`, `recordingDollar`, `recordingFactoryAbi`, `permitAbi`, `recordingFee`, `quoteRecordingSwap`, `recordingSwap`, `recordingCredit` |
| [lib/release-types.ts](lib/release-types.ts) | Basket release transaction shapes, ABI helpers and price parsing. `releaserAbi`, `BasketTerms`, `parseBasketPrice`, `basketPriceCall`, `basketTerms`, `basketCall` |
| [lib/rex-review.ts](lib/rex-review.ts) | Orchestrate checks, build permitted recommendations and return evidence-backed next action. `RexReview`, `runRexReview` |
| [lib/route-review.ts](lib/route-review.ts) | Read vault routes and show unsupported deposits or separate jar holdings. `balance`, `routeReview`, `reviewEthereum`, `reviewWeth`, `reviewArc`, `reviewUsdc` |
| [lib/session-request.ts](lib/session-request.ts) | Authenticated wallet scope, origin handling and request/session helpers. `requestOrigin`, `sessionOwner` |
| [lib/settlement-coordinator.ts](lib/settlement-coordinator.ts) | Compare basket sale, wallet delivery and conversion with live costs and positions. `unavailable`, `baseBasket`, `sourceGas`, `directDelivery`, `convertAndDeliver`, `incoming`, `compareSettlement`, `previewSettlementAmount` |
| [lib/settlement-decision.ts](lib/settlement-decision.ts) | Route types, conservative bridge economics, quote freshness and aggregated estimates. `SettlementNetwork`, `SettlementState`, `SettlementPosition`, `SettlementDecision`, `bridgeEconomics`, `settlementQuoteExpired`, `settlementState`, `settlementNetworks`, `settlementReason`, `reviewableVaultCredit`, `estimatedIncoming` |
| [lib/settlement.ts](lib/settlement.ts) | Read Base jar terms and verify sale and vault-credit evidence. `released`, `readSettlement`, `prepareBasketPrice`, `verifyBasketPrice`, `prepareRelease`, `verifyApproval`, `verifyRelease` |
| [lib/source-jar-types.ts](lib/source-jar-types.ts) | Legacy source fee-jar ABI and creation or burn call builders. `sourceJarFactoryAbi`, `sourceJarAbi`, `createSourceJar`, `burnSourceJar` |
| [lib/source-jar.ts](lib/source-jar.ts) | Verify an Ethereum or Arc source factory, owner, vault and creation receipt. `sourceJarManifest`, `sourceJarFactory`, `verifiedSourceJar`, `sourceJars`, `sourceJarCreation` |
| [lib/swap-chain.ts](lib/swap-chain.ts) | Quote supported swaps, prepare transactions and verify fee evidence on-chain. `readFeeBalance`, `quoteWeth`, `quotePool`, `quoteTreasurySwap`, `verifyTreasurySwap`, `swapCredits` |
| [lib/swap-run-types.ts](lib/swap-run-types.ts) | Project batch plan, state, count, receipt and chain types. `recordingSwapCount`, `RecordingPool`, `RunTrade`, `RunAllowance`, `V3RecordingChain`, `RecordingChain`, `RunPlan`, `SwapRun` |
| [lib/swap-run.ts](lib/swap-run.ts) | Project-funded swap runner, allowance and swap recovery, optional Base basket sale. `recordingConfig`, `getAddressToken`, `runGas`, `bridgeTerms`, `planArcRun`, `planSwapRun`, `baseRunSettlement`, `visibleSwapRun`, `SwapRunView`, `approvalCall`, `minedSwapAtNonce`, `changeSwapRun`, `planKey` |
| [lib/swap-types.ts](lib/swap-types.ts) | Swap venues, fee assets, chain routing and shared swap types. `SwapReceipt`, `swapRouter`, `swapPool`, `swapQuoter`, `weth`, `poolFee`, `appFeeBps`, `swapMin`, `swapMax`, `swapFee`, `venueFee`, `swapAmountFits`, `swapAmountMessage`, `swapVenues`, `SwapVenue`, `feeAsset`, `swapVenue`, `poolSwapEvent`, `buildSwap` |
| [lib/treasury-agent.ts](lib/treasury-agent.ts) | Check a payout rule using balances and costs and verify freshness for review. `checkTreasury`, `runTreasuryCheck` |
| [lib/treasury-chain.ts](lib/treasury-chain.ts) | Base registry, deployment and proof verification, vault and withdrawal chain reads. `setupData`, `SetupNotice`, `treasuryCreatedEvent`, `baseClient`, `Registry`, `registry`, `validateRegistry`, `prepareSetup`, `recoverProof` |
| [lib/treasury-policy.ts](lib/treasury-policy.ts) | Validate payout rules and evaluate minimum, maximum and cost limits. `TreasuryRule`, `TreasuryDecision`, `parseTreasuryRule`, `assessTreasury` |
| [lib/treasury-types.ts](lib/treasury-types.ts) | Base chain and token constants, treasury proof and vault ABI. `baseTestId`, `testUsdc`, `releaseAmount`, `createTreasuryData`, `vaultAbi`, `TreasuryProof`, `Source`, `WorkspaceData` |
| [lib/workspace-store.ts](lib/workspace-store.ts) | Workspace-scoped PostgreSQL state, receipts, indexes, policy, quota and signer locks. `database`, `workspaceId`, `readSwapRun`, `recentSwapRuns`, `withSwapRunLock`, `recordConversion`, `availableConversion`, `linkDeliveryConversion`, `deliveryHistory`, `pendingDeliveries`, `recordDelivery`, `treasuryAgent`, `saveTreasuryRule`, `deliveryInTransit`, `incomingInTransit`, `saveIncomingDecision`, `incomingDecisions`, `enabledDeliveryRules`, `deliveryPendingRows`, `withDeliveryOperator`, `saveTreasuryDecision`, `dueTreasuries`, `workspaceState`, `feeWorkspaces`, `JarCredit`, `feeCheckpoint`, `saveFeeWindow`, `indexedFees`, `attach`, `startJob`, `claim`, `recordSubmission`, `clearReverted`, `confirm`, `recentSwaps`, `DailyFee`, `dailyFees`, `settlementComparison`, `saveSettlementComparison`, `reserveChatCall`, `reserveGlobalChatCall`, `recordSwap`, `recordPayout`, `recentPayouts`, `payoutActivity`, `BuyerIntent`, `latestBuyerReview`, `latestBuyerResale`, `saveBuyerReview`, `withBuyerLock` |

### Database migrations

| File | Role and symbols |
| --- | --- |
| [db/migrations/001_workspace.sql](db/migrations/001_workspace.sql) | Workspace identity, saved sources and treasury setup jobs. `jarx.workspaces`, `jarx.sources`, `jarx.setup_jobs` |
| [db/migrations/002_swap_receipts.sql](db/migrations/002_swap_receipts.sql) | Verified swap receipt persistence. `jarx.swap_receipts`, `integer`, `swap_receipts_recent`, `DESC` |
| [db/migrations/003_payout_receipts.sql](db/migrations/003_payout_receipts.sql) | Base release and owner claim receipt persistence. `jarx.payout_receipts`, `payout_receipts_recent` |
| [db/migrations/004_buyer_intents.sql](db/migrations/004_buyer_intents.sql) | Buyer transaction intent storage for recovery and serialized execution. `jarx.buyer_intents`, `jarx.buyer_reviews`, `jsonb` |
| [db/migrations/005_treasury_agent.sql](db/migrations/005_treasury_agent.sql) | Treasury rules and decision records. `jarx.treasury_agent` |
| [db/migrations/006_delivery_receipts.sql](db/migrations/006_delivery_receipts.sql) | Delivery receipt identity and attestation state. `jarx.deliveries` |
| [db/migrations/007_agent_delivery.sql](db/migrations/007_agent_delivery.sql) | Treasury rules and records for agent-directed delivery. `jarx.treasury_agent` |
| [db/migrations/008_delivery_submissions.sql](db/migrations/008_delivery_submissions.sql) | Durable signed operator submission storage. `jarx.delivery_submissions` |
| [db/migrations/009_delivery_rule_revision.sql](db/migrations/009_delivery_rule_revision.sql) | Bind delivery submissions to the relevant payout rule revision. `jarx.delivery_submissions` |
| [db/migrations/010_workspace_operations.sql](db/migrations/010_workspace_operations.sql) | Workspace operations indexes and bounded chat-call tracking. `swap_receipts_workspace_time`, `jarx.chat_model_usage` |
| [db/migrations/011_arc_delivery.sql](db/migrations/011_arc_delivery.sql) | Network-aware delivery records including Arc. `jarx.deliveries` |
| [db/migrations/012_fee_index.sql](db/migrations/012_fee_index.sql) | Canonical indexed fee credits and scan checkpoints. `jarx.deliveries`, `jarx.fee_checkpoints`, `jarx.jar_credits`, `integer`, `jar_credits_latest` |
| [db/migrations/013_swap_runs.sql](db/migrations/013_swap_runs.sql) | Current project-run plan and progress. `jarx.swap_runs` |
| [db/migrations/014_swap_run_history.sql](db/migrations/014_swap_run_history.sql) | Archive completed and superseded project runs. `jarx.swap_run_history`, `swap_run_history_recent` |
| [db/migrations/015_conversion_receipts.sql](db/migrations/015_conversion_receipts.sql) | Verified WETH-to-USDC conversion and linked delivery. `jarx.conversion_receipts`, `integer`, `conversion_receipts_recent`, `DESC`, `jarx.deliveries` |
| [db/migrations/016_incoming_delivery_agent.sql](db/migrations/016_incoming_delivery_agent.sql) | Incoming delivery decision history and operator chain scoping. `jarx.delivery_submissions`, `jarx.incoming_delivery_decisions`, `incoming_delivery_decisions_latest` |
| [db/migrations/017_settlement_comparison.sql](db/migrations/017_settlement_comparison.sql) | Saved settlement comparison by workspace and vault. `jarx.settlement_comparisons`, `jarx.workspace_chat_usage` |
| [db/migrations/018_buyer_resales.sql](db/migrations/018_buyer_resales.sql) | Verified buyer lots, pending resale steps and realized proceeds. `jarx.buyer_resales`, `buyer_resales_open` |

### Workers and scripts

| File | Role and symbols |
| --- | --- |
| [scripts/buyer.mts](scripts/buyer.mts) | Run a buyer check, bounded basket purchase, watch-only checks or resume optional resale. `main` |
| [scripts/delivery-worker.mts](scripts/delivery-worker.mts) | Reconcile deliveries and execute authorized outbound Base-to-Ethereum grants. `minimum`, `refreshReceipts`, `operatorWorker`, `main` |
| [scripts/deploy-base.mjs](scripts/deploy-base.mjs) | Compile-artifact lookup, Base deployment bootstrap and retry-safe deployment intents. `artifact`, `readOptional`, `bootstrap` |
| [scripts/deploy-delivery-permission.mts](scripts/deploy-delivery-permission.mts) | Deploy and verify a scoped delivery permission deployment. `optional`, `deploy` |
| [scripts/fee-index.mts](scripts/fee-index.mts) | Continuously index supported workspaces and their owned fee deposits. |
| [scripts/incoming-delivery-worker.mts](scripts/incoming-delivery-worker.mts) | Check and optionally execute one owner’s Ethereum-to-Base wallet USDC grant. `minimum`, `verifiedVault`, `main` |
| [scripts/migrate.mjs](scripts/migrate.mjs) | Run ordered PostgreSQL migrations once and verify applied checksums. `migrate` |
| [scripts/prepare-contracts.mjs](scripts/prepare-contracts.mjs) | Fetch pinned Uniswap TJAR sources and build local contract fixtures. `revision`, `run` |
| [scripts/prepare-recording-pools.mts](scripts/prepare-recording-pools.mts) | Preview or execute project-token setup, pool seeding and funding for the demo. `provision`, `fundingWallets`, `readIntent` |
| [scripts/treasury-agent.mts](scripts/treasury-agent.mts) | Run read-only monitoring for enabled treasury payout and basket rules. `main` |

### Deployment manifests

| File | Role and symbols |
| --- | --- |
| [deployments/base-sepolia-recording.json](deployments/base-sepolia-recording.json) | Base test token, liquidity pool, and recording deployment metadata. |
| [deployments/base-sepolia.json](deployments/base-sepolia.json) | Trusted Base registry with addresses, code hashes and deployment receipts. |
| [deployments/delivery-permission-base-sepolia.json](deployments/delivery-permission-base-sepolia.json) | On-chain Base operator permission deployment and checksum. |

### Integration and browser tests

| File | Role and symbols |
| --- | --- |
| [tests/arc-swap.mts](tests/arc-swap.mts) | Arc v4 quote, calldata and app fee test coverage. `simulateCalls`, `simulate` |
| [tests/browser-chain.mts](tests/browser-chain.mts) | Disposable Base Sepolia EVM plus fixtures and wallet helpers for browser tests. `browserChain` |
| [tests/buyer.mts](tests/buyer.mts) | Budgeted basket purchase, separate lot, hold and resume resale tests. `freePort` |
| [tests/delivery.mts](tests/delivery.mts) | Test Circle burn, attestation and matching destination mints across configured routes. `pad`, `u32`, `u256`, `header`, `body`, `sourceLogs` |
| [tests/swap-run.mts](tests/swap-run.mts) | Project-funded batch planning and execution checks. `freePort`, `balance`, `confirmed`, `checkBaseBatches`, `checkEthereumBatch` |
| [tests/treasury-setup.mts](tests/treasury-setup.mts) | Treasury deployment, recovery and setup transaction tests. `transact` |
| [tests/uniswap-swap.mts](tests/uniswap-swap.mts) | Forked Base Uniswap swap and app fee verification tests. |
| [tests/wallet-flow.mts](tests/wallet-flow.mts) | Full fixture browser flow covering wallet, treasury, swaps, agents, basket sale and claims. `listen`, `port` |
| [tests/workspace-storage.mts](tests/workspace-storage.mts) | Temporary database migration, account isolation, state recovery and tool-choice validation. |

### Project configuration and documentation

| File | Role and symbols |
| --- | --- |
| [.dockerignore](.dockerignore) | Exclude private and generated files from the container build context. |
| [.env.example](.env.example) | Environment variable template without live credentials. |
| [.github/workflows/checks.yml](.github/workflows/checks.yml) | Repository CI, tests and container build workflow. |
| [.gitignore](.gitignore) | Exclude dependencies, builds, credentials, TLS and local deployment intent files. |
| [1SHOT_FEEDBACK.md](1SHOT_FEEDBACK.md) | Documented 1Shot issues with reproduction details. |
| [AGENTS.md](AGENTS.md) | Repository instructions, including the installed Next.js documentation requirement. |
| [AGENT_BUILD_PLAN.md](AGENT_BUILD_PLAN.md) | Earlier agent architecture, permissions, rollout and acceptance criteria. |
| [AGENT_REVIEW.md](AGENT_REVIEW.md) | Earlier gaps audit and hackathon comparison. |
| [BUILD_PLAN.md](BUILD_PLAN.md) | Product milestones and implementation phases. |
| [CONTRACTS.md](CONTRACTS.md) | Solidity architecture and contract verification notes. |
| [Dockerfile](Dockerfile) | Build and serve the packaged application and workers. |
| [ONBOARDING.md](ONBOARDING.md) | Onboarding, wallet and treasury setup guide. |
| [README.md](README.md) | Product description, run commands, testnet capabilities and verified receipts. |
| [RELEASE.md](RELEASE.md) | Hosting, worker configuration and testnet walkthroughs. |
| [TREASURY_DESIGN.md](TREASURY_DESIGN.md) | Treasury design and implementation rationale. |
| [WORKSPACE_HANDOFF.md](WORKSPACE_HANDOFF.md) | Current architecture and resume point, with a complete tracked-file and source-symbol index. |
| [compose.yaml](compose.yaml) | App, worker, operator and database service deployment profiles. |
| [foundry.toml](foundry.toml) | Solidity compiler, source, dependencies and fork test paths. |
| [next.config.ts](next.config.ts) | Next.js application configuration. |
| [package-lock.json](package-lock.json) | Pinned npm dependency graph. |
| [package.json](package.json) | Dependencies and standard app, build, database, worker and test commands. |
| [tsconfig.json](tsconfig.json) | TypeScript and JSX build options. |

### Public assets

| File | Role and symbols |
| --- | --- |
| [public/art/LUCIDE-LICENSE.txt](public/art/LUCIDE-LICENSE.txt) | License and attribution for a shipped asset. |
| [public/art/afterglow.webp](public/art/afterglow.webp) | Landing illustration or visual control asset. |
| [public/art/agents/buyer.webp](public/art/agents/buyer.webp) | Transparent dinosaur artwork used in the Agents crew scene. |
| [public/art/agents/delivery.webp](public/art/agents/delivery.webp) | Transparent dinosaur artwork used in the Agents crew scene. |
| [public/art/agents/rex.webp](public/art/agents/rex.webp) | Transparent dinosaur artwork used in the Agents crew scene. |
| [public/art/agents/treasury.webp](public/art/agents/treasury.webp) | Transparent dinosaur artwork used in the Agents crew scene. |
| [public/art/basket.webp](public/art/basket.webp) | Landing illustration or visual control asset. |
| [public/art/coin-eth.webp](public/art/coin-eth.webp) | Landing illustration or visual control asset. |
| [public/art/coin-usdt.webp](public/art/coin-usdt.webp) | Landing illustration or visual control asset. |
| [public/art/external-link.svg](public/art/external-link.svg) | Landing illustration or visual control asset. |
| [public/art/pause.svg](public/art/pause.svg) | Landing illustration or visual control asset. |
| [public/art/play.svg](public/art/play.svg) | Landing illustration or visual control asset. |
| [public/art/rex-basin.webp](public/art/rex-basin.webp) | Landing illustration or visual control asset. |
| [public/art/rex-collect-still.webp](public/art/rex-collect-still.webp) | Landing illustration or visual control asset. |
| [public/art/rex-quarry.webp](public/art/rex-quarry.webp) | Landing illustration or visual control asset. |
| [public/art/rex-release-still.webp](public/art/rex-release-still.webp) | Landing illustration or visual control asset. |
| [public/art/rex-walk.png](public/art/rex-walk.png) | Original landing Rex walking sheet. |
| [public/art/strata.mp4](public/art/strata.mp4) | Landing terrain animation. |
| [public/art/strata.webp](public/art/strata.webp) | Static landing terrain poster. |
| [public/art/uniswap-icon-pink.svg](public/art/uniswap-icon-pink.svg) | Landing illustration or visual control asset. |
| [public/art/uniswap-tjar-diagram.webp](public/art/uniswap-tjar-diagram.webp) | Uniswap TJAR explainer image. |
| [public/art/verify.webp](public/art/verify.webp) | Landing illustration or visual control asset. |
| [public/basket.js](public/basket.js) | Landing-page basket visual behavior. |
| [public/brand.css](public/brand.css) | Landing brand refinements. |
| [public/field.js](public/field.js) | Interactive landing particle field. `stopWake`, `drawWake`, `moveWake`, `syncMotion`, `stagger`, `resetGrid` |
| [public/fonts/dm-sans-LICENSE.txt](public/fonts/dm-sans-LICENSE.txt) | License and attribution for a shipped asset. |
| [public/fonts/dm-sans.woff2](public/fonts/dm-sans.woff2) | Locally hosted font. |
| [public/fonts/geist-LICENSE.txt](public/fonts/geist-LICENSE.txt) | License and attribution for a shipped asset. |
| [public/fonts/geist.ttf](public/fonts/geist.ttf) | Locally hosted font. |
| [public/fonts/mono-LICENSE.txt](public/fonts/mono-LICENSE.txt) | License and attribution for a shipped asset. |
| [public/fonts/mono.ttf](public/fonts/mono.ttf) | Locally hosted font. |
| [public/footer-art.js](public/footer-art.js) | Footer artwork behavior. `draw`, `reset`, `tick`, `run`, `measure`, `alpha`, `point` |
| [public/jarx-mark.svg](public/jarx-mark.svg) | JarX logo and application icon. |
| [public/motion.css](public/motion.css) | Landing motion and reduced-motion rules. |
| [public/rex.css](public/rex.css) | Landing dinosaur illustration styling. |
| [public/rex.js](public/rex.js) | Landing dinosaur motion and sprite handling. `loadImage`, `ease`, `token`, `line`, `ground`, `receiver`, `install`, `labelScene`, `motion`, `stop`, `dino`, `sparks`, `draw`, `tick`, `run`, `paintAtPointer`, `resize`, `updateMotion`, `mount` |
| [public/style.css](public/style.css) | Global landing CSS, with scoped mobile nav rules. |
| [public/tokens/eth.svg](public/tokens/eth.svg) | Token or network icon used by the workspace. |
| [public/tokens/eurc.svg](public/tokens/eurc.svg) | Token or network icon used by the workspace. |
| [public/tokens/network-arc.svg](public/tokens/network-arc.svg) | Token or network icon used by the workspace. |
| [public/tokens/network-base.svg](public/tokens/network-base.svg) | Token or network icon used by the workspace. |
| [public/tokens/network-ethereum.svg](public/tokens/network-ethereum.svg) | Token or network icon used by the workspace. |
| [public/tokens/usdc.svg](public/tokens/usdc.svg) | Token or network icon used by the workspace. |
| [public/tokens/web3icons-LICENCE](public/tokens/web3icons-LICENCE) | License and attribution for a shipped asset. |
| [public/tokens/weth.png](public/tokens/weth.png) | Token or network icon used by the workspace. |
| [public/trace.js](public/trace.js) | Landing-page release-trace interaction. `showToken`, `addToken`, `labelMore`, `selectDeposit`, `activateCase`, `orientTabs` |
