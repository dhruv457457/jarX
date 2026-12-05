# JarX testnet release

## Run the web app and workers

Use an always-on host with Docker Compose, a persistent PostgreSQL database, and a trusted HTTPS endpoint for the web app. The app binds to loopback. Point your HTTPS reverse proxy at that port and forward the public `Host` header and `X-Forwarded-Proto: https`. For the hosted release, use a stable public hostname.

1. Copy `.env.example` to `.env.deploy` on the host. Set the PostgreSQL URL and a stable `JARX_SESSION_SECRET` generated with `openssl rand -hex 32`. When using a managed database, use its TLS connection settings. Keep the file private. Set dedicated testnet RPC URLs when available. OpenRouter is optional and starts disabled.
2. Start the app and the read-only workers.

   ```sh
   docker compose --env-file .env.deploy up -d --build
   docker compose --env-file .env.deploy ps -a
   docker compose --env-file .env.deploy logs --tail=30 migrate web fees decisions receipts
   ```

3. Check that migrations exited successfully, the web service is healthy, and the three workers are running. Open the public HTTPS URL and sign in with 1Shot. Open **Agent activity → Review routes and unexpected assets** and confirm the scan block advances over successive checks for a created treasury.

The fee worker resumes from database checkpoints. The decision worker refreshes enabled treasury rules. The receipt worker follows known, verified source burns through Circle until JarX can confirm the destination mint, even with the browser closed. If the browser closes before the source burn is first verified, reopen it or paste the source transaction under **Recover a delivery**.

To enable automatic Base Sepolia → Ethereum Sepolia delivery, set the separate funded Base Sepolia operator key that matches the deployment manifest. Enable the operator profile with `docker compose --env-file .env.deploy --profile operator up -d --build`. Owners still need to authorize a capped delivery grant on-chain. Passkey approvals and receipt tracking work with the default services.

## Collector walkthrough

Use the testnets and the verified deployments in this repository. Have Base Sepolia test ETH for the swap input and a separate buyer wallet with Base Sepolia test USDC and funds for the transaction fees. The buyer uses test funds to purchase the basket at its displayed price.

1. On the landing page, choose **Connect wallet**, confirm your 1Shot passkey, sign the JarX message and select **Open workspace**. Create a treasury or recover your existing Base Sepolia jar. Verify its creation receipt.
2. Under **Collect fees**, quote a small Base Sepolia swap and review it in 1Shot. After it confirms, open the swap receipt and check that the WETH app fee reached the jar. The dashboard should show a jar balance and an unchanged claim balance.
3. Review the basket under **Basket buyer**. If needed, use **Set basket sale price** to choose a test price. Open the shareable purchase page with the buyer wallet, approve the exact test USDC amount, and confirm payment. Switch back to the collector wallet. Verify the sale receipt and the increase in **Available to claim**.
4. Select **Go to claim**, choose **Claim USDC** and approve an amount in 1Shot. Compare the vault balance before and after the claim and open the verified withdrawal receipt. **Daily recap** shows that UTC day’s verified swap fees by chain.
5. For cross-chain delivery, open the Ethereum Sepolia or Arc route from **Balances by network**. Review the quote, approve the required allowance and sign the burn in 1Shot. **Pending deliveries** shows a recorded source burn while Circle settles it. Confirm the destination receipt and Base vault credit before calling the transfer complete.

The README links a verified public Base swap, sale and claim, and a public Base-to-Ethereum delivery. Ethereum-to-Base still needs a live 1Shot-approved transfer and destination receipt. Arc-to-Base needs the same check once the 1Shot Arc gas estimator responds.

## Record a Base Sepolia swap run

Use a dedicated project trader and basket buyer. Put their keys in the ignored environment with `JARX_RECORDING_TRADER_KEY` and `JARX_RECORDING_BUYER_KEY`. Set `JARX_RECORDING_OWNER` to the collector wallet that owns the recording treasury. The collector signs claims with 1Shot.

1. Compile the test token with `forge build contracts/src/RecordingToken.sol`. Run `node --env-file=.env.local --import tsx scripts/prepare-recording-pools.mts` to preview funding. The default uses 25 test USDC per pool and 10 test USDC per swap, for 150 test USDC from the trader. The separate buyer needs the reviewed basket price in test USDC. Both wallets need Base Sepolia test ETH.
2. Add `--execute` to deploy jxPEPE and jxDOGE, seed their official Uniswap v3 pairs, and approve Permit2 for the ten-trade volume. Use `--seed` and `--max-gas-eth` to set the liquidity and deployment gas limits. Copy the printed token addresses to `JARX_RECORDING_TOKENS`, apply the database migration, and restart the app.
3. Open **Fee sources → Swaps → Review 10 swaps**. The expected 0.2% fees must cover the live basket price, estimated buyer gas, and 0.05 test USDC margin. Use **Basket sale** to review the price on the recording treasury if needed. Confirm **Run 10 swaps and settle** and keep the tab open. Revisiting the page resumes the saved run. **Stop run** prevents new submissions and tracks a pending swap to its receipt.
4. Each feed row links to an actual swap with a matching test USDC deposit into the jar. The buyer purchases the USDC from the jar once the rule clears. Open the vault credit receipt and select **Review claim** to withdraw through 1Shot.

Run `npx tsx tests/swap-run.mts` after compiling the token for a local Base Sepolia fork check of the same sequence. [Uniswap Base Sepolia deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments)

## Build checks

GitHub Actions runs the production build, TypeScript checks, contract tests, storage and setup tests, delivery receipt tests, and the collector walkthrough against a disposable database and a fixture wallet. The fixture does not need project keys or live testnet liquidity. Live 1Shot passkeys and relayer behavior are checked separately at the HTTPS release URL.
