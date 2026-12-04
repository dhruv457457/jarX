# Contracts, delegation and delivery

## What belongs on which chain

A Uniswap TokenJar on each source chain holds mixed fee assets. Its ExchangeReleaser exchanges the selected assets for a configured payment. For a local Ethereum release, that payment can go directly to the Ethereum treasury. For a Base release, pay Base USDC to the collector's Base wallet. A separate, approved delivery may later credit Ethereum USDC to the final vault. Preserve both receipts and identify all contracts by chain ID and address. [TJAR deployments](https://developers.uniswap.org/docs/protocols/tjar/deployments) · [Release implementation](https://github.com/Uniswap/tjar/blob/f7642c685c051badf3056c4d7e9ed4777222e1d9/src/releasers/ExchangeReleaser.sol)

The previous Diana collector hard-coded chain 9800, three faucet assets, a Native receipt target and a cross-VM precompile. Its collector swept assets in kind. The new project uses the actual Uniswap release mechanism for selection and conversion. The previous implementation stays in its original repository.

## JarX contracts in this workspace

| Contract | Interface and ownership | What to verify |
| --- | --- | --- |
| [CollectorVault](./contracts/src/CollectorVault.sol) | Immutable `collector()` and `asset()`. Accepts ordinary USDC transfers or bridge mints. Only the collector can call `withdraw(amount)`, which pays the collector. | The canonical USDC transfer or mint into the vault proves a credit. A plain ERC-20 transfer does not call the vault. Only the configured asset can be withdrawn. Display that token and network on every receive screen to prevent accidental deposits of other assets. |
| [CollectorVaultFactory](./contracts/src/CollectorVaultFactory.sol) | One immutable settlement token per factory. `createVault()` assigns the calling wallet as collector. `vaultOf(collector)` resumes setup. | Check the configured factory and its asset before signing. Mapping and event serve different cases: repeat calls reuse the existing vault without emitting another creation event. |
| [CollectorTreasuryFactory](./contracts/src/CollectorTreasuryFactory.sol) | `createTreasury()` creates or reuses the caller's vault and deploys an upstream TokenJar and ExchangeReleaser in the same transaction. The collector controls the jar and its configuration. The vault receives the configured release payment. | Check `treasuries(collector)`, the creation receipt, the jar's owner and active releaser, the configured settlement token and price, and the vault's collector and asset. Repeating setup reuses the pair and its original creation record. |
| [DemoFeeSource](./contracts/src/DemoFeeSource.sol) | Binds one jar and two distinct ERC-20s at deployment. The payer approves a token amount, then calls `payFee(token, amount)`. The source transfers the caller's tokens directly to the jar. | Test fixture for standard, exact-transfer tokens such as test WETH and USDC. Match `FeeDeposited` with the actual token transfer. The source holds no operating balance. Configure a known jar at deployment. |

One customer-specific **vault** is optional. A shared factory creates it. An existing treasury can receive funds directly. The demo fee sender is practice infrastructure. Reuse the upstream Factory, TokenJar and ExchangeReleaser rather than maintaining a second release implementation. The upstream factory's `deploy(revenueToken, revenueRecipient, threshold, owner, configSetter, salt)` creates the pair and sets its roles. Its `deployReleaser` function alone does not adopt that releaser. [Pinned upstream factory](https://github.com/Uniswap/tjar/blob/f7642c685c051badf3056c4d7e9ed4777222e1d9/src/Factory.sol)

The workspace's **Create a treasury** action uses the shared factory with a release price of 25 test USDC. The local integration test creates treasuries for two collectors, retries setup, then releases a selected asset and verifies the USDC payment to its collector's vault. Public Base Sepolia setup becomes available after the deployment script verifies the shared contracts and writes the deployment manifest. [Setup and deployment](./README.md#run-a-treasury-setup)

## Who authorizes each movement

| Actor | Authorized action | Guardrail |
| --- | --- | --- |
| Collector or Safe | Configure the jar and vault, review grants, withdraw proceeds and revoke authority. | Keep owner and config-setter rights with the operator. A 1Shot passkey connection alone grants no spending rights. |
| App or demo payer | Route its own fees to the jar. | Approve the exact amount to the reviewed sender. Verify chain, token and jar in the transfer receipt. |
| Independent searcher or demo buyer | Pay with its own balance and call `release(nonce, assets, recipient, maxFee)`. | Re-read cost, nonce and selected balances; simulate just before sending. Assets omitted from a release stay in the jar. A demo buyer has its own wallet and budget. |
| Collector's delivery agent | Prepare a delivery of previously released USDC. Request human approval or submit under a valid mandate. | Pin chain IDs, token addresses, destination vault, budget and expiry. The LLM can compare or propose. A deterministic executor checks the effective grant, balance, quote, cost and simulated call. The agent has no vault withdrawal permission. |
| JarX sponsor | Pay the relayer fee from a separate capped account. | A fee-only permission to the discovered fee collector is separate from the collector's permission for the actual work. Keep the sponsor key separate from the trusted route quote signer and from the collector's wallet. |

**Delegation flow.** Discover the wallet's supported execution permissions and the chain-specific relayer target. Request the appropriate ERC-7715 permission in 1Shot. Inspect the effective grant before storing it. For direct Public Relayer redemption, use ERC-7710 with the documented delegation context. For the proposed unattended LI.FI route, pin the trusted quote signer, Base input asset, Ethereum output asset and vault. Token allowance and bridge permission are independent. A pause blocks new application submissions, onchain revocation disables the grant, and clearing an allowance is a separate transaction. Reconcile already-submitted transfers after either action. [Wallet and supported chains](https://1shotapi.com/docs/embedded-wallet/delegations) · [Relayer submission](https://1shotapi.com/docs/quickstarts/gas-sponsorship-eip7710)

**API boundary.** viem reads source logs and balances. The Uniswap Trading API quotes a searcher's candidate resale and exposes supported routes. A LI.FI-specific grant needs compatible LI.FI calldata. After source confirmation, the worker uses provider status and the destination transaction to verify the vault's actual credit. Store a durable task ID before broadcast, reserve each release once, and resume the same transfer after a timeout. OpenRouter may explain a decision. Only source and destination evidence can close a delivery. [Trading API](https://developers.uniswap.org/docs/api-reference/aggregator_quote) · [LI.FI transfer status](https://docs.li.fi/api-reference/check-the-status-of-a-cross-chain-transfer)

## Networks and assets

| Environment | Use |
| --- | --- |
| Historical Ethereum example | Historical release in block 26,377,315 (`0x1927c63` is the authoritative block number in hex). Logs 289, 291 and 340 link resource payment, selected token transfer and release. [Explorer receipt](https://etherscan.io/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c#eventlog) |
| Base fork | Use the official Base TJAR factory at `0xfAc70EEEE259F2140CBbB8e3157b75A52ce39fee` with local payment and fee tokens. [Fork integration scenario](./contracts/fork/TjarIntegration.t.sol) |
| Base Sepolia, chain 84532 | Existing Circle **test USDC** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals) and **WETH** `0x4200000000000000000000000000000000000006` (18 decimals). Both returned contract code, symbol and decimals. Test ETH pays deployment gas and can be wrapped into test WETH. [Circle addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [Circle faucet](https://faucet.circle.com/) · [Base contract registry](https://docs.base.org/base-chain/network-information/base-contracts) |

At the time of the check, Base Sepolia returned empty bytecode at the published mainnet TJAR factory address. Use a clearly labelled deployment from the pinned upstream source if a public practice instance is needed. Verify the upstream license and constructor parameters, record the bytecode, owners and receipts, and publish addresses per chain. The fork and the historical replay can demonstrate TJAR before that deployment. The documented LI.FI custom enforcer has mainnet-specific coverage; a Base Sepolia sponsor transaction proves a different step.

## Evidence before enabling unattended delivery

1. Verify wallet identity after reload or account switch and show the user the actual signed scope.
2. Verify funded testnet vault creation, ownership, role isolation and a two-token practice deposit. Decode receipts independently.
3. Test a one-use transfer, refusal of a modified recipient, and revocation of a still-unused grant. Record which account paid the fee.
4. For cross-chain delivery, test a stale quote, source confirmation followed by a delay, a refund, and a worker restart. Only report delivery after an attributable finalized Ethereum USDC credit.
