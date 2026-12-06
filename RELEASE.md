# JarX testnet release

## Verified public Base basket and resale

The project owner deposited 0.00025 test WETH into a dedicated project jar to exercise the buyer’s resale path. A separate project buyer paid 0.10 test USDC to the payout vault, then sold the acquired WETH for 0.812044 test USDC through the Base Sepolia Uniswap v3 pool. That sale amount is gross buyer proceeds. The project owner claimed the 0.10 test USDC and restored the jar’s previous sale price. [Seeded inventory](https://sepolia.basescan.org/tx/0x9ce884adcdb37ebe6cd0ea532bd7f0aa0d1af16df01bba0e7380a9d1769c7da9) · [Basket purchase and vault credit](https://sepolia.basescan.org/tx/0x011fa674431413d732b6d1db95c2cac147262d24bb198dc0b9460e1390e14652) · [Uniswap resale](https://sepolia.basescan.org/tx/0x6290658b743d13915177c50879b8f289088b0cf189531a261a2f0f2ea8e87f77) · [Owner claim](https://sepolia.basescan.org/tx/0xd2c7fc4eec325d7e064fc33ee152b6fe150a78450a65efb627362bd7dfe307d6)

Use the [public swap-to-claim walkthrough](./README.md#send-a-swap-fee-to-your-jar) when showing fee collection from an app swap. Its source fee comes from the swap receipt. The project resale run above starts with seeded inventory.

## Run the web app and workers

Use an always-on host with Docker Compose, a persistent PostgreSQL database, and a trusted HTTPS endpoint for the web app. The app binds to loopback. Point your HTTPS reverse proxy at that port and forward the public `Host` header and `X-Forwarded-Proto: https`. For the hosted release, use a stable public hostname.

1. Copy `.env.example` to `.env.deploy` on the host. Set the PostgreSQL URL and a stable `JARX_SESSION_SECRET` generated with `openssl rand -hex 32`. When using a managed database, use its TLS connection settings. Keep the file private. Set dedicated testnet RPC URLs when available. OpenRouter is optional and starts disabled.
2. Start the app and the read-only workers.

   ```sh
   docker compose --env-file .env.deploy up -d --build
   docker compose --env-file .env.deploy ps -a
   docker compose --env-file .env.deploy logs --tail=30 migrate web fees decisions receipts
   ```

3. Check that migrations exited successfully, the web service is healthy, and the three workers are running. Open the public HTTPS URL and sign in with 1Shot. Open **Agents → Settlement → Check routes** for the current decision. Open **Setup → Route diagnostics** and confirm the scan block advances across checks for a created treasury.

To show project-funded swaps in the hosted app, set the required `JARX_RECORDING_*` environment variables for the chosen network and include its verified deployment manifest in the image. The web service receives these dedicated project keys because it manages the batch. Each worker gets only its own required credentials.

The fee worker resumes from database checkpoints. The decision worker refreshes enabled treasury rules. The receipt worker follows known, verified source burns through Circle until JarX can confirm the destination mint, even with the browser closed. If the browser closes before the source burn is first verified, reopen it or paste the source transaction under **Recover a delivery**.

A local production check started the web app, fee indexer and decision worker against an isolated database. The receipt worker independently verified a public Base-to-Ethereum transfer and restarted without creating a duplicate delivery record. Public HTTPS and an always-on host are still needed for the hosted walkthrough. [Verified source burn](https://sepolia.basescan.org/tx/0x1c39099e2ea6420389ede97bcc218af289bc596258090ccbd627d90ce4627805) · [Destination mint](https://sepolia.etherscan.io/tx/0x1fefbb9bf8043fd0dbd0b3fe2133ceaf3219ab962c0c9d54f7486b8142e0050f)

To enable automatic Base Sepolia → Ethereum Sepolia delivery, set the separate funded Base Sepolia operator key that matches the deployment manifest. Enable the operator profile with `docker compose --env-file .env.deploy --profile operator up -d --build`. Owners still need to authorize a capped delivery grant on-chain. Passkey approvals and receipt tracking work with the default services.

## Collector walkthrough

Use the testnets and the verified deployments in this repository. Have Base Sepolia test ETH for the swap input and a separate buyer wallet with Base Sepolia test USDC and funds for the transaction fees. The buyer uses test funds to purchase the basket at its displayed price.

1. On the landing page, choose **Connect wallet**, confirm your 1Shot passkey, sign the JarX message and select **Open workspace**. Create a treasury or recover your existing Base Sepolia jar. Verify its creation receipt.
2. Under **Collect fees**, quote a small Base Sepolia swap and review it in 1Shot. After it confirms, open the swap receipt and check that the WETH app fee reached the jar. The dashboard should show a jar balance and an unchanged claim balance.
3. Review the basket under **Basket buyer**. If needed, use **Set basket sale price** to choose a test price. Open the shareable purchase page with the buyer wallet, approve the exact test USDC amount, and confirm payment. Switch back to the collector wallet. Verify the sale receipt and the increase in **Available to claim**.
4. Select **Go to claim**, choose **Claim USDC** and approve an amount in 1Shot. Compare the vault balance before and after the claim and open the verified withdrawal receipt. **Daily recap** shows that UTC day’s verified swap fees by chain.
5. For cross-chain delivery, open the Ethereum Sepolia or Arc route from **Balances by network**. Review the quote, approve the required allowance and sign the burn in 1Shot. **Pending deliveries** shows a recorded source burn while Circle settles it. Confirm the destination receipt and Base vault credit before calling the transfer complete.

The README links a verified public Base swap, sale and claim, and a public Base-to-Ethereum delivery. For Ethereum-to-Base, open **Activity → Delivery tracker → Ethereum → Base**. You can deliver test USDC already held on Ethereum Sepolia, or select **Use proceeds for delivery** on a verified Uniswap WETH conversion. JarX saves that conversion across devices. You can also recover it by its Ethereum transaction hash. Keep the full amount from the conversion selected to link its receipt to the verified Circle burn and Base mint. **Go to claim balance** opens the Base vault after the destination credit confirms. A live transfer still needs the collector’s 1Shot approval. [Circle Forwarding Service](https://developers.circle.com/cctp/concepts/forwarding-service)

Arc-to-Base needs a live destination receipt once the 1Shot Arc gas estimator responds.

## Authorize automatic Ethereum-to-Base settlement

Use **Activity → Delivery tracker → Ethereum → Base → Automatic settlement to Base**. The collector signs a grant with a cumulative USDC cap, a cost limit, an expiry, and the workspace’s fixed Base vault. Then the collector approves the displayed USDC allowance on Ethereum Sepolia. **Revoke on Ethereum Sepolia** stops further operator spending even if an ERC-20 allowance remains.

- Set `JARX_INCOMING_DEPLOYER_KEY` and `JARX_INCOMING_OPERATOR_ADDRESS` for a funded Sepolia deployer and a project operator. Build with `forge build contracts/src/TreasuryDeliveryPermission.sol`. Preview deployment with `npm run deploy:delivery -- --incoming`. Add `--execute` after reviewing the gas estimate. The resulting Ethereum Sepolia manifest is verified by the web app and worker.
- Configure `JARX_INCOMING_OPERATOR_PRIVATE_KEY` and apply the migrations. Run `npm run incoming:watch -- --owner COLLECTOR --once` to record a read-only decision. With a live grant and funded operator, `npm run incoming:watch -- --owner COLLECTOR --execute` checks every five minutes and tracks its submissions. Docker Compose also offers the `incoming-operator` profile with `JARX_INCOMING_OWNER`.
- The agent waits if the available USDC, grant, or estimated all-in cost fails its checks. The operator funds Ethereum gas and the source amount covers Circle fees. The contract enforces the grant and Circle fee cap, and the worker adds an Ethereum gas estimate before signing. The Base vault updates after a verified destination credit. The collector signs withdrawals in 1Shot.

The Ethereum Sepolia permission deployment and a public incoming delivery must both be verified before calling this pilot live. The permission grant is a JarX contract transaction. [1Shot delegation support](https://1shotapi.com/docs/embedded-wallet/delegations) · [Circle forwarding](https://developers.circle.com/cctp/concepts/forwarding-service)

## Managed Base fee jars

Open **Agents → Treasury → Managed fee jars** to create both jars and set the settlement policy. The worker needs the verified factory manifest, a dedicated funded `JARX_MANAGED_OPERATOR_PRIVATE_KEY`, and the current database migrations. Use a distinct signer from the Base-to-Ethereum operator. The optional Compose profile is `managed-operator`.

The public factory deployment and three separate 2 test USDC credits to the registered vault were verified on Base Sepolia. A combined public run recording both reports and checking for duplicate credits after a restart is still pending. [Factory deployment](https://sepolia.basescan.org/tx/0x8a88b27e6c5f7a59de58b6c04fd78ee77852dacb99228651f37e1a736227f6d8) · [Latest verified credit](https://sepolia.basescan.org/tx/0x31a85e1222eb4e127e1da6e09e71c8044ea57518e236a099c9c934a123690c40)

After preparing the local contract fixtures and running `forge test --match-contract ManagedFeeJarFactoryTest`, use `npm run test:managed-worker` to exercise the worker against a disposable Base Sepolia chain and database. The test drops a signed transaction, restarts the worker, waits for the deadline to finalize with the nonce still unused, and verifies a single vault credit and both jar reports.

## Record a Base Sepolia swap run

Use a dedicated project trader and basket buyer. Put their keys in the ignored environment with `JARX_RECORDING_TRADER_KEY` and `JARX_RECORDING_BUYER_KEY`. Set `JARX_RECORDING_OWNER` to the collector wallet that owns the recording treasury. The collector signs claims with 1Shot.

The current Base Sepolia deployment lists the three project tokens, two initialized pools, and their liquidity receipts. [Recording deployment](./deployments/base-sepolia-recording.json)

1. Compile with `forge build contracts/src/RecordingToken.sol`. Preview funding with `node --env-file=.env.local --import tsx scripts/prepare-recording-pools.mts --project-dollar --fund-wallets --seed 500 --max-gas-eth 0.008`. This configuration uses 500 jxUSD per pool and trades 10 jxUSD at a time. Each swap pays an additional 0.02 Circle test USDC from the trader to the jar in the same transaction. The optional funding step sends the collector 2 test USDC, the buyer 1 test USDC, and both wallets 0.002 test ETH and 100 units of each project token.
2. Add `--execute` to deploy jxUSD, jxPEPE, and jxDOGE, seed the official Uniswap v3 pairs, and approve Permit2 for one ten-trade run. Copy the printed addresses to `JARX_RECORDING_TOKENS` and `JARX_RECORDING_INPUT_TOKEN`, apply the database migration, and restart the app. Circle test USDC remains the asset for basket payments, vault claims and Circle delivery.
3. Open **Fee sources → Collection → Review 10 swaps**. The projected 0.20 test USDC in fees must cover the basket price, buyer gas, and 0.05 test USDC margin for automatic settlement. Choose **Run 10 swaps and collect fees** at the 25 test USDC factory price. For automatic settlement, review **0.10** in **Basket sale**, approve the price in 1Shot, and review the run again before pressing **Run 10 swaps and settle**. Keep the workspace open to advance the run. Revisiting the workspace resumes it, and **Stop run** prevents future submissions while tracking a pending swap.
4. Each feed row links to an actual swap with a matching test USDC deposit into the jar. The buyer purchases the USDC from the jar once the rule clears. Open the vault credit receipt and select **Review claim** to withdraw through 1Shot.
5. Select **Review next 10 swaps** to check current liquidity, fees and buyer costs. If the previous run consumed its allowance, the review shows each exact allowance that the project trader will renew. The router’s Permit2 permission expires after two hours. Starting the batch approves only the listed amounts and saves each approval receipt. Open **Previous runs** to view earlier swaps and payouts.

Run `npx tsx tests/swap-run.mts` after compiling the token for a local Base Sepolia fork check of the same sequence. [Uniswap Base Sepolia deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments)

## Record an Ethereum Sepolia swap run

1. Configure a project trader with `JARX_ETH_RECORDING_TRADER_KEY` and `JARX_ETH_RECORDING_AMOUNT=80`. Run `forge build contracts/src/RecordingToken.sol contracts/src/EthereumFeeJarFactory.sol`. Preview provisioning with `node --env-file=.env.local --import tsx scripts/prepare-recording-pools.mts --ethereum --project-dollar`. The default batch requires 1.6 Circle test USDC plus Ethereum Sepolia test ETH. Project jxUSD provides trade input and pool liquidity.
2. Once the trader is funded, review the gas cap and repeat with `--execute`. Provisioning deploys the jar factory, jxUSD, jxPEPE, and jxDOGE, then seeds two official Uniswap v3 pools. Deploy the generated `deployments/ethereum-sepolia-jar-factory.json` with the app. Set the printed Ethereum token addresses and restart the app. Use the same provisioning arguments when resuming so the script can find its saved transactions.
3. In **Fee sources → Swaps**, choose **Ethereum Sepolia** under **Project swap run**. Create a jar once in 1Shot or select an existing jar linked to your Base vault. Review and run ten swaps to collect Circle test USDC. The fee flow and receipt list use Ethereum explorer links.
4. Select **Review Ethereum jar delivery**, then use the jar balance or enter a smaller amount. Review the current Circle fee and confirm in 1Shot. The owner authorizes this delivery to the Base vault set at creation. The claim balance updates after JarX verifies the Base receipt.

Run `npx tsx tests/swap-run.mts --ethereum` after compiling both contracts to verify the swaps and source receipt on a local Ethereum Sepolia fork. Circle cannot attest to a local fork transaction. [Uniswap Ethereum Sepolia deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments) · [Circle contract addresses](https://developers.circle.com/cctp/references/contract-addresses)

## Record an Arc Testnet swap run

1. Set `JARX_ARC_RECORDING_TRADER_KEY` for a dedicated project trader. With `JARX_ARC_RECORDING_AMOUNT=5`, the trader needs 50 test USDC for ten trades plus gas paid in Arc test USDC. Run `forge build contracts/src/EthereumFeeJarFactory.sol`.
2. Preview the factory setup with `node --env-file=.env.local --import tsx scripts/prepare-recording-pools.mts --arc`. Once the trader has gas, review the 0.25 test USDC setup cap and repeat with `--execute`. Include the verified `deployments/arc-testnet-jar-factory.json` with the app and restart. The batch uses the existing Uniswap v4 USDC/EURC pool and requires no new liquidity.
3. Open **Fee sources → Swaps → Project swap run → Arc Testnet**. Select an Arc fee jar or create one in 1Shot. Review the project-funded input, gas, and minimum EURC output before starting ten swaps. Each default swap sends 0.01 Circle test USDC to the chosen jar. Trader EURC and jar fees are both verified in the same receipt.
4. Open **Review Arc Testnet jar delivery**. The owner can send collected USDC to the Base vault after approving in 1Shot. If the Circle fee exceeds the configured limit, leave the fees to accumulate or review a different limit. The claim balance updates after the Base receipt is verified.

Run `npx tsx tests/arc-swap.mts --batch` after compiling the factory to simulate the batch against current Arc Testnet state. Simulation checks a collector-owned jar, ten transfers into that jar, and the resulting Circle burn to the configured Base vault. The public route still requires a live source transaction and a verified Base credit. [Arc testnet USDC](https://docs.arc.io/arc/references/contract-addresses) · [Circle contract addresses](https://developers.circle.com/cctp/references/contract-addresses)

## Build checks

GitHub Actions runs the production build, TypeScript checks, contract tests, storage and setup tests, delivery receipt tests, and the collector walkthrough against a disposable database and a fixture wallet. The fixture does not need project keys or live testnet liquidity. Live 1Shot passkeys and relayer behavior are checked separately at the HTTPS release URL.
