# How a collector starts using JarX

**Give a visitor value on the first click.** The landing page leads to one setup screen. A builder can understand a real jar before creating accounts or asking a finance team to grant spending permissions. A returning operator should eventually open their last jar and see what changed since their last visit.

See [the working two-choice wallet flow](./README.md#run-a-treasury-setup). The public release trace is available directly from the landing page.

## Original entry concepts

| Entry | For whom and first outcome | Cost and authority | Available today |
| --- | --- | --- | --- |
| **Explore an example** | A judge or first-time builder follows a deposit into a release and sees who received the proceeds. Start on a real example and offer practice with test tokens afterwards. | The historical example is public and free to inspect. For practice, JarX would fund a shared test fee source and allocate an isolated jar or explicitly single-user session per participant. | Working historical Ethereum replay with 50 sample deposits, token selection and explorer links. A local contract test exercises the fee sender. |
| **Bring my existing treasury or jar** | A collector enters a network and public address. With a treasury, start with its USDC balance. With a jar, show its owner and releaser. A collector who already uses a Safe can keep that Safe as the destination. | Public reads require an address. Saving a private workspace needs a signed login. Changing fee routing or moving funds requires the relevant operator's authority. | Working Ethereum, Base and Base Sepolia reads. Signed-in collectors can save addresses privately. |
| **Start with my own collector wallet and vault** | A builder creates or unlocks the embedded 1Shot wallet. Show its address and network. Offer **Use an existing destination** or **Create a receiving vault**. Let the user inspect incoming fees before they consider automation. | Wallet creation uses a passkey. Vault creation is a separate onchain action, with a named owner, settlement token and displayed gas payer. | Wallet entry and atomic setup implemented. The creation button appears after shared contracts are deployed. The local EVM flow is verified. Public Base Sepolia deployment is awaiting test ETH. |

**Default demo choice: connect the demo, without deploying a DEX.** A mock exchange asks the operator to configure pools, fund liquidity and perform a trade before they learn whether JarX can help. A fee sender needs two ERC-20 transfers to demonstrate the collector's actual job. A real DEX or a v4 hook becomes an adapter for teams that control one.

## The vault decision

1. Ask **“Where should settled USDC arrive?”** Show the destination chain next to the field. Display the selected address in full before approval. Keep the source proceeds wallet on Base visible as a different role.
2. If the collector pastes a treasury, preview its network and balance. Record the destination only after the collector approves the configuration. A signed login proves control of the login wallet. A treasury owned by a multisig has its own approval procedure. Merely pasting an address grants public viewing.
3. If the collector chooses a new vault, show the stablecoin, owner, deployment network, gas payer and withdrawal rule. Read `vaultOf(owner)` on the configured factory first. A connected collector calls `createVault()`. Wait for a successful receipt, decode `VaultCreated` when emitted, then read the mapping, `collector()` and `asset()` again. A retry for an existing vault returns the same address. For a Safe-owned vault, execute creation from the Safe.
4. Register a jar on its actual source chain. Verify the factory deployment event, jar, currently adopted releaser, payout token and recipient. Show a permission mismatch if a third party's jar pays elsewhere. An existing collector connects its app fee recipient to that jar through its own integration. A new builder can try two demo deposits first.
5. Offer **Automate delivery** after the collector has seen a release. The permission preview states source USDC, destination chain and vault, period cap, expiry, expected fees and how to revoke. Closing the wallet prompt leaves the existing setup intact. On return, re-read the active wallet and effective permissions.

## The first useful minute

- **Visitor:** Open **Get started → Explore the example**. Choose a token from the deposit map. Open **Payout receipt** to see the historical USDG transfer. The replay is historical Ethereum data.
- **Protocol operator:** Open **Bring your treasury or jar** and select a network. Submit a public treasury address to see USDC at a specific block, or a jar address to inspect its owner and releaser. Wrong chain or a contract without this interface returns a retryable error.
- **New builder:** Choose **Connect 1Shot wallet**. Create or unlock the passkey, inspect the returned address and disconnect from the app. In the proposed practice flow, the next choice is to send a small test fee from a demo source or connect the builder’s app.

## Scope of the proof of concept

Call this a **fee-collection proof of concept** today. A new user can explore public evidence and inspect their own address. The extra steps needed for self-serve live collection are testnet deployment discovery, a create-or-resume transaction, a funded source, and wallet-tested authorization. A complete cross-chain claim also needs a matching source release and finalized destination credit. Publish those receipts when available. A local fork or a successful quote earns its own evidence label.

Acceptance checks include a first visit without a wallet, cancellation during setup, returning with the same passkey, switching accounts, retrying a vault creation after reload, connecting a read-only third-party address, and tracing one release without anyone coaching the operator.
