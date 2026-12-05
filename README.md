# JarX

JarX is for a wallet, swap app or protocol that earns fees in several tokens and wants one treasury payout. The collector picks the destination and sets a delivery budget. JarX follows each fee into its chain’s jar, recognizes the payment from a basket release, and groups those payments until delivery is worth the cost.

**Status.** Treasury creation and fee basket sales work on Base Sepolia. Three swap cards show verified fee receipts and the current balance at the selected fee destination. Base Sepolia and Ethereum Sepolia use Uniswap v3. Arc Testnet uses Uniswap v4. [Deployment manifest](./deployments/base-sepolia.json) · [Build plan](./BUILD_PLAN.md)

The collector dashboard shows the Base claim balance, funds held on each testnet, pending deliveries and verified receipts. Expand **Daily recap** for that UTC day’s collected fees. [Hosting and collector walkthrough](./RELEASE.md)

## Sell a Base Sepolia fee basket

1. In **Your treasury**, find **Sell fee basket**. Compare the quoted WETH and USDC value with the USDC the buyer would pay. **Check buyer decision** shows whether the configured price clears the project buyer’s cost and margin checks.
2. Open **Set basket sale price** and approve the price in 1Shot. The price applies as soon as the transaction confirms and persists for later releases. The amount is what your vault receives. The buyer may pay an additional protocol fee and network gas.
3. Share the URL from **Open shareable purchase page**. A buyer connects their own 1Shot wallet, reviews the basket, approves the exact USDC amount and pays. The receipt shows the basket transfer to the buyer and the USDC credit to the seller’s vault. The jar keeps receiving future fees.

Base swap fees go directly into the created jar. On Ethereum Sepolia and Arc, choose your connected wallet or a saved jar owned by that wallet. The receipt shows the actual recipient. The balance below the form reflects the selected address and can include other deposits. Ethereum Sepolia WETH needs conversion before Circle delivery. Arc USDC remains available on Arc until a separate delivery is executed.

## How a collector will use JarX

For the implementation order, time estimates and manual checks, see the [eight-phase build plan](./BUILD_PLAN.md).

For reported wallet issues and reproduction steps, see the [1Shot integration feedback log](./1SHOT_FEEDBACK.md).

1. **Connect once.** Open the 1Shot wallet and choose **Connect your treasury** or **Create a treasury**. Entering an existing address starts in view-only mode. Creation starts one resumable setup across the chosen networks. JarX can reuse shared exchange contracts, provision the collector’s jars and use a capped sponsor for testnet gas and starter assets. Show each network’s progress and any wallet approval it requires. On retry, resume from confirmed receipts.
2. **See where your fees come from.** Each source card names the app, chain, fee token, amount and receipt. An app that controls its swap integration routes its own fee to its jar. For example, an app charging 0.2% on a 100-token input could route 0.2 token to its jar and submit 99.8 to a shared pool. Link the swap and fee transfer. Keep seed funding and scheduled test trades identifiable in the activity feed.
3. **Give the agent a delivery rule.** For example, “Check every five minutes. Deliver released USDC to this vault when total delivery cost is at most 2%. Stop after 100 USDC per day.” The worker checks arrivals as well as the timer, reads the onchain balance, gets a fresh route quote and checks costs including gas. Compare the quote with an independent price source where available. An expiring, revocable permission restricts assets, amount and recipient. Show the last decision and next check in the workspace. Chat and a daily summary are optional.
4. **Review exceptions in place.** The **Review jar** is a list of holdings needing a decision. Keep an unknown token at its current address. Show its chain, contract address and the reason for review, such as unreliable pricing or insufficient liquidity. An operator can ignore it or approve further evaluation. For a public TJAR, that review policy binds JarX’s agents. Other buyers follow the onchain releaser rules.
5. **Follow the money to the treasury.** Suppose a jar holds two fee tokens and its release price is 25 test USDC. A buyer uses its own funds to pay that price, chooses the fee tokens it wants, and receives them. Any unselected token stays in the jar. The collector receives 25 test USDC. If a protocol fee is active, the buyer pays it on top. From that point the delivery agent can wait, combine credits, or send them under the collector’s rule. On the destination chain an actual vault credit completes the job. If the release already paid the final vault, the release receipt completes it. [Uniswap’s release guide](https://developers.uniswap.org/docs/protocols/tjar/guides/search-token-jars)

**Why choose a basket release?** A collector can earn an unfamiliar token without needing to price it, approve a router for it, or trade it individually. The buyer decides which assets justify the release price. To exercise this on testnet, the project can operate a separately funded buyer that quotes the assets it recognizes and skips an uneconomic basket. The collector’s agent controls delivery of proceeds. Those two roles have separate balances and permissions.

## Which testnet pools can we reuse?

These checks exercised existing liquidity with small quote requests. Testnet token prices can differ widely across networks. Refresh the quote at the intended size before executing.

| Fee source | Read-only evidence | Setup decision |
| --- | --- | --- |
| Ethereum Sepolia · 11155111 | The Uniswap Trading API quoted 0.001 test ETH into Circle test USDC through v4 at block 12,265,074. Pool ID `0x8e22e4d0f487ef7e1d8fa2f200bab7fc20b974e7b2e053191699812a7dc1505b`. | Reuse this route when it still quotes. [Uniswap API networks](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains) |
| Base Sepolia · 84532 | The API request timed out. At block 67,033,237 the Uniswap v3 factory returned four WETH/test USDC pools with active liquidity. The 0.3% pool at `0x46880b404CD35c165EDdefF7421019F8dD25F4Ad` quoted 3.614901 test USDC for 0.001 test WETH via QuoterV2. | Reuse this pool for the first collector flow. [Base contract addresses](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments) |
| Arc Testnet · 5042002 | Uniswap v4 quotes test USDC into EURC from pool `0xf775c49a5149d5d85f0667782c0b5ccde7fbaeeac0cdbe0ea3b47eea8d7829ea`. A live-state simulation verified the swap output and a USDC fee in one transaction. | Arc uses test USDC as both the swap input and the gas token. Use the quote and minimum shown in the card. The test pool can price assets differently from production markets. [Arc token addresses](https://docs.arc.io/arc/references/contract-addresses) |

**What needs deployment?** Share the exchange and its liquidity across customers on each chain. Provision an owner-controlled jar, releaser and payout configuration for each fee source that needs them. The Uniswap TJAR registry lists mainnets for Ethereum, Base and BNB. For these testnets, plan a JarX deployment from pinned upstream source, with its own published addresses and verified configuration before routing fees. Seed a shared pair only when the desired test tokens lack a usable route. [Official TJAR deployments](https://developers.uniswap.org/docs/protocols/tjar/deployments)

**First cross-chain delivery.** Claim the USDC proceeds of a Base Sepolia release and approve delivery to an Ethereum Sepolia treasury. A pending transfer retains its original source receipt across retries. [Circle network and asset support](https://developers.circle.com/cctp/concepts/supported-chains-and-domains) · [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses)

## Run locally

The application uses Next.js 16.5.0 App Router, React 19.3.1, TypeScript and the EVM entry point of the 1Shot embedded wallet package. Install from the lockfile with Node 22 LTS and npm.

```sh
npm ci
node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3045
```

Open [the landing page](http://127.0.0.1:3045). To serve an optimized build, run `npm run build`, then use the same Node command with `start` in place of `dev`. Set `JARX_SESSION_SECRET` in the ignored `.env.local` to 32 random bytes encoded as hex. Keep it stable across restarts so existing sessions remain valid.

For a real 1Shot passkey test, run `npm run dev:https` and open [JarX over HTTPS](https://localhost:3443/) in a regular browser tab. The first run uses Next.js and mkcert to set up a browser-trusted local development certificate. Run that setup only on your development machine. Keep the generated `certificates/` folder local. [Next.js HTTPS setup](https://nextjs.org/docs/app/api-reference/cli/next#using-https-during-development)

## What you can try today

1. **Follow a real release.** Click **Release trace**, select a token and inspect the payout receipt. Check the deposit map, asset list, and the recipient of 10,000 USDG against Ethereum. [Historical transaction](https://etherscan.io/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c#eventlog)
2. **Inspect your own address without changing its configuration.** Select **Treasury wallet** to read USDC at a named block, or **Uniswap fee jar** to read its owner and releaser. For the historical example, inspect Ethereum jar `0xfee5fee50000062bd986e86502c5acdf989067a0`. The result has its own URL and a link back to setup.
3. **Open the collector workspace.** On the landing page choose **Connect wallet**. Unlock 1Shot, approve the JarX sign-in message and click **Open workspace**. Use **Create a treasury**, **Find my jars**, or **Watch an address**. Find your Base Sepolia treasury by the connected wallet’s factory record. Watch an address to save its public details. Use the wallet menu to disconnect. [Wallet quickstart](https://1shotapi.com/docs/quickstarts/1shot-wallet)

## Run a treasury setup

Use Node 22, PostgreSQL and Foundry. Set `DATABASE_URL` and `JARX_SESSION_SECRET` in the ignored local environment, then run `npm run db:migrate`. Migrations only write the dedicated `jarx` schema. Start JarX over trusted HTTPS for passkeys.

1. **Save an address.** Choose **Connect your treasury**, select the chain and enter the public address. JarX checks the USDC balance or the jar interface at a named block. Refresh or sign back in with the same wallet to find it under **Saved addresses**.
2. **Prepare the shared contracts.** Run `npm run contracts:prepare`. This builds the pinned upstream Uniswap contracts and the JarX collector factory. On a funded Base Sepolia project deployer, run `npm run deploy:base`. It reads `ALCHEMY_API_KEY` and `BASE_SEPOLIA_DEMO_PRIVATE_KEY`, verifies the chain and code, and writes `deployments/base-sepolia.json` with addresses, hashes and blocks. The private signed deployment intents live in the ignored `deployments/.intents` directory. Keep them for retries. For a hosted app, mount the public manifest in the server's deployments directory.
3. **Create a treasury.** Open **Create a treasury** and select **Create with 1Shot**. JarX simulates `createTreasury()` from the collector account. 1Shot quotes the network fee in its confirmation. Its Base Sepolia relayer accepts Circle test USDC. JarX verifies the owner, active releaser, settlement asset, release price and payout vault from the creation block. The 25 test USDC basket price is paid later by the buyer. **Save setup** keeps your place while shared contracts are pending. **Check deployment status** recovers the creation after a lost browser response. [1Shot fee payment](https://1shotapi.com/docs/quickstarts/gas-sponsorship-eip7710)
4. **Check the build locally.** Run `npm run contracts:prepare`, `forge test`, `npm run test:storage`, `npm run test:setup`, `npm run build` and `npm run test:wallet`. The browser test needs installed Chrome and trusted local certificate files. The tests start disposable databases and a local EVM. The automated wallet provides test signatures. A final device check requires your own 1Shot passkey.

After test USDC arrives in the vault, **Claim USDC** opens an amount review. Choose an amount or **Max**, then sign in 1Shot. JarX checks the live vault balance and verifies the receipt against the USDC transfer to the owner. Verified claims appear in payout activity. The vault balance is read from Base Sepolia.

## Send a swap fee to your jar

Open **Swap and collect a fee** in a created treasury. Enter 0.0001 to 0.01 Base Sepolia test ETH and select **Get swap quote**. The quote shows expected test USDC, a minimum output and the 0.2% app fee in test WETH. The wallet needs test ETH for the swap input. 1Shot quotes the network fee separately. When you approve, Uniswap’s Universal Router wraps the input, sends the stated WETH fee to the treasury’s jar and swaps the remaining WETH into test USDC for the caller in one transaction. Testnet quotes use the existing 0.3% v3 pool and expire after five minutes.

**App fee activity** appears after JarX matches the pool swap, the wallet’s USDC transfer and the jar’s WETH transfer in the same receipt. **Find a swap receipt** can recover a transaction hash from 1Shot after an interrupted session. The vault balance changes when the jar’s basket is purchased or when the vault receives test USDC separately. Run `npm run test:swap` to check success and reversion against a local fork of Base Sepolia. [Uniswap v3 Base deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments)

**In your fee jar** shows WETH and USDC, an estimate, and the buyer’s live cost before gas. **Review basket purchase** is a wallet-funded purchase. Review the tokens and cost, approve the exact test USDC amount, then select **Pay and release in 1Shot**. With a very small fee the basket can be worth much less than the purchase price. An external buyer can settle the basket too. Enter their transaction hash in **Check a release receipt** to verify the actual vault credit. [How TJAR releases work](https://developers.uniswap.org/docs/protocols/tjar/guides/search-token-jars)

The three swap cards use Base Sepolia Uniswap v3, Ethereum Sepolia Uniswap v3 and Arc Testnet Uniswap v4 pools. Base sends fees to the deployed JarX jar. The other cards use the connected wallet or a saved jar with verified ownership. Each card keeps chain-specific receipts. `npm run test:arc-swap` simulates the Arc router against public testnet state and checks the fee and output logs. [Uniswap v4 swap encoding](https://developers.uniswap.org/docs/protocols/v4/guides/swapping/routing)

Quotes use the network on the selected card. Selecting **Review** switches 1Shot to that network before the wallet presents the transaction for approval. If a quote shows insufficient funds, use **Open [network] in 1Shot** to switch directly to that wallet balance. [1Shot wallet quickstart](https://1shotapi.com/docs/quickstarts/1shot-wallet)

The project test wallet ran a public Base Sepolia payout from swap to claim. The release paid 25 test USDC to the vault. A 10 test USDC withdrawal left 15 claimable. [Swap](https://sepolia.basescan.org/tx/0x6b8a82c62fc16b93df26f8f55cde4ff043c7c0e885fa9cc107a08cb8bdad0145) · [Release](https://sepolia.basescan.org/tx/0x460a7f44127fd4338cf11e37b230f3546661ae9881c8eafa2486c1031d755972) · [Claim](https://sepolia.basescan.org/tx/0xfbcc54afb56ec4594fbce77fb5c6a9d3f0f66e37d324704c322faf2235c90cf5)

### Base Sepolia basket buyer

Open **In your fee jar** and select **Check buyer decision**. The buyer values WETH with the existing Uniswap pool and counts USDC held in the jar at face value. It takes 1% off the WETH quote, includes the current release price and protocol fee, and budgets for Base gas, including L1 fees and a possible resale. It waits unless the estimate leaves at least 0.05 test USDC after those costs. Unknown assets stay in the jar. The last check is saved with its block and time.

- Run one read-only check with `node --env-file=.env.local --import tsx scripts/buyer.mts --owner YOUR_WALLET`. Add `--watch` to repeat the check every five minutes and save its result in the workspace.
- To buy one qualifying basket, set a separate funded `JARX_BUYER_PRIVATE_KEY` in the ignored environment and add `--execute --max-usdc 25 --max-gas-eth 0.001` to the same command. The buyer uses Base Sepolia, approves the exact amount, rechecks the basket before bidding, and verifies the vault credit and received tokens. Actual L1 fees can change while a transaction is pending.
- Add `--auto-resell` to buy and then quote the receipt-verified WETH lot for resale through the Base Sepolia Uniswap pool. The sale uses the buyer’s wallet, budget and minimum margin. The collector’s vault credit is recorded at release. If the quote or budget calls for waiting, use `--resume-resale --max-gas-eth 0.001` with the same owner and buyer to check the saved lot again. The Basket buyer view displays the latest recorded resale and its receipts. [Uniswap Base Sepolia deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments)

### Deliver testnet fees to the Base vault

Open **Arc to Base vault** in a created treasury. Enter an amount from the connected wallet’s Arc test USDC balance and set the maximum Circle fee percentage. JarX fixes the destination to your Base payout vault. A quote above the fee limit stays in **Wait**. 1Shot shows its own transaction charges during approval.

Open **Ethereum Sepolia to Base vault** to convert test WETH from your wallet. JarX quotes Uniswap v3, budgets Ethereum gas and the Circle fee, and checks your cost limit before you sign. Refresh after approving WETH. JarX verifies the swap receipt against the amount paid and USDC received, then fills the verified proceeds into the delivery form. Use **Review last conversion** to verify that receipt again after reloading in the same browser. The bridge can also use test USDC already in that wallet. [Uniswap v3 deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments)

Approve the exact amount and refresh the quote before confirming the transfer. JarX follows the Arc burn, Circle attestation and Base mint. Once it verifies the vault credit, **Available to claim** refreshes. Use **Recover a delivery** with the Arc transaction hash to pick up an existing transfer. The wallet must be able to estimate gas and submit on Arc. [Circle CCTP addresses](https://developers.circle.com/cctp/references/contract-addresses)

### Base Sepolia treasury agent

`npm run treasury:watch` refreshes basket and payout decisions for enabled workspaces. The separate delivery worker reconciles receipts and executes grants.

**Treasury activity** charts verified fee receipts over 7 or 30 UTC days on each network. The Base jar donut uses the current Uniswap quote for WETH and USDC before gas. It shows raw balances when pricing is unavailable.

**Token prices** shows real daily USD closes from Coinbase for ETH and EURC and Kraken for USDC. Use the chart controls to select an asset and inspect a daily close. The Base jar shows its actual testnet token amounts alongside the Uniswap valuation. [Coinbase candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) · [Kraken OHLC](https://docs.kraken.com/api-reference/market-data/get-ohlc-data)

**Run treasury checks** refreshes the Base basket buyer and any enabled payout rule, and checks the latest pending delivery receipt. The dashboard links to each agent’s own controls. Existing wallet approval and on-chain permission flows handle execution.

Run `npm run fees:watch` to track fees independently of the browser. The first scan covers recent confirmed blocks. Later scans resume per destination and reread eight overlapping blocks. The scanner splits requests when the RPC limits the block range. The worker verifies JarX swap receipts and Base release payments before recording them. Deposits into owned jars get separate records, including tokens outside the supported basket.

Open **Agent activity → Review routes and unexpected assets** to check Ethereum and Arc wallet balances against a 2% indicative cost threshold. Review Jar shows indexed deposits without a supported route and holdings in separate jars that need owner review. It links to their source receipts. Choose the final cost limit in the conversion or delivery form.

**Ask treasury** opens a drawer with answers from workspace records and market feeds. Set `JARX_LLM_ENABLED=true` and `OPENROUTER_API_KEY` on the server to let the free router classify questions. Only the question with addresses and hashes masked goes to OpenRouter. JarX calculates amounts, prices and receipts independently and falls back to built-in routing during outages or after the quota. `JARX_LLM_DAILY_CALL_LIMIT` is global and accepts 1 to 10 calls per UTC day. Run `npm run db:migrate` for the chart index and shared quota table. [OpenRouter free router](https://openrouter.ai/openrouter/free)

The [settlement agent build plan](./AGENT_BUILD_PLAN.md) defines the coordinator, collector permissions, Ask Rex and the three release milestones. The [earlier agent audit](./AGENT_REVIEW.md) records the original findings and comparisons with prior Uniswap prize winners.

Open **Agents → Settlement → Check routes** to save a comparison for the Base basket, Ethereum conversion, and Ethereum or Arc USDC delivery. Each row shows estimated vault credit, costs, quote freshness and the reason to wait or review. Ask Rex about a decision or follow up with a network name. Route reviews connect to the existing wallet flows. Apply the database migrations before starting the updated app.

Open **Available to claim → Treasury agent → Set payout rule**. Save a minimum vault balance, a maximum amount per claim, and a percentage limit on estimated network costs. Select **Check payout rule**. A qualifying balance offers **Review agent’s claim**, which refreshes the recommendation before opening the owner’s existing 1Shot claim flow. Confirm the exact fee in 1Shot. The estimate covers the Base network cost of the direct vault call. The payout rule is advisory for this path and the owner signs to withdraw to their own wallet.

Run `npm run treasury:watch` alongside the app to check enabled rules approximately every five minutes, or on the next pass after JarX records a payout receipt. The worker needs the workspace database and Base Sepolia RPC. It uses no signing key or model calls. Rule changes clear the previous recommendation. **Pause monitoring** stops future checks by the worker.

Set an **Ethereum Sepolia recipient** in the same rule to review deliveries from your Base Sepolia wallet. Claim any proceeds held in your vault first. The rule checks the confirmed wallet balance, the maximum Circle fee, and the estimated Base network costs for delivery and any required approval. **Review agent’s delivery** refreshes the rule and fills in the destination and amount. 1Shot shows its actual transaction charge before you approve.

### Deliver test USDC to Ethereum Sepolia

Open **Cross-chain delivery**. Enter the Ethereum Sepolia recipient and an amount from your Base Sepolia wallet. If your proceeds are in the Base payout vault, claim them into that wallet first. Get a quote to see the maximum Circle fee and minimum the recipient can receive. Review any separate approval or network charge in 1Shot. After an exact allowance approval confirms, refresh the quote and confirm delivery in 1Shot.

JarX uses Circle’s Standard Transfer with Forwarding Service. Standard transfers wait for source finality before Circle submits the destination mint. Refresh the workspace to resume from the saved source receipt, or paste its hash under **Recover a delivery**. JarX shows **Delivered** after matching the attested message and Ethereum Sepolia USDC mint to the original burn. If forwarding stalls, you can finish from the attestation in 1Shot on Ethereum Sepolia or provide the destination receipt hash. [Circle forwarding](https://developers.circle.com/cctp/concepts/forwarding-service)

In the public testnet run, the project wallet burned 1 test USDC and JarX verified a destination credit of 0.939860 test USDC after the Circle fee. [Base Sepolia burn receipt](https://sepolia.basescan.org/tx/0xac6b95a2f10567daad256e4e9e7301718888b077d8504d2894278a271b872909) · [Ethereum Sepolia mint receipt](https://sepolia.etherscan.io/tx/0x609c76620eccccdf8af8f81e1266bd9d87cbdb07a03d8a37bfcd2ae806d1ba9b)

### Authorize automatic delivery on Base Sepolia

1. Save an enabled treasury agent rule for a specific Ethereum Sepolia recipient. Keep the minimum and maximum per payout within your intended spending limit.
2. Open **Cross-chain delivery → Automatic delivery permission**. Choose a total spending cap and expiry, then select **Authorize in 1Shot**. Once the permission confirms, select **Approve capped USDC in 1Shot**. These are two Base Sepolia transactions. The authorization binds the destination, total spend, expiry and Circle fee ceiling onchain.
3. The worker checks authorized accounts every five minutes and waits when the amount or estimated total cost falls outside the rule. The project operator pays the source gas. The worker saves the signed transaction before broadcasting and checks its receipt before another submission. JarX records the destination receipt after Circle credits it.
4. Select **Revoke on Base Sepolia** to stop future execution under that authorization. Transactions already mined continue to settle. **Pause monitoring** pauses the JarX worker's rule while the on-chain grant remains visible until revoked, spent or expired.

The Circle route uses a JarX contract for cumulative limits and 1Shot for the owner approvals. The immutable contract fixes the token, Circle messenger and destination chain. USDC stays in the owner's wallet until each burn. Operators set `JARX_DELIVERY_OPERATOR_PRIVATE_KEY` in the server environment, apply `npm run db:migrate`, and run `npm run delivery:watch`. The key must match the address in the deployment manifest and have Base Sepolia test ETH. To deploy to a fresh environment, build with `forge build`, set `JARX_DELIVERY_OPERATOR_ADDRESS`, and run `npm run deploy:delivery` with the project deployer key. [Base Sepolia deployment](https://sepolia.basescan.org/tx/0xb952acf34cab6f8ae8ca5f6b98747e25399c1db15ac037ba9cc61aa3659646fc)

The public operator test used a 1 test USDC cap and a separately funded operator. The source receipt confirms the Circle burn. Simulations against the deployed contract reverted for a changed recipient, an amount above the remaining cap, and a stale quote. [Authorization receipt](https://sepolia.basescan.org/tx/0x6a7576aa19369b0ac6f17e697636a47960c0c7997e10c6df313b41a48104637a) · [Automatic Base burn](https://sepolia.basescan.org/tx/0x1c39099e2ea6420389ede97bcc218af289bc596258090ccbd627d90ce4627805)

## Contract verification

Install Foundry and the npm dependencies. From this directory run:

```powershell
forge test
$env:FOUNDRY_PROFILE = 'fork'
forge test --fork-url https://mainnet.base.org --fork-block-number 65610838
Remove-Item Env:FOUNDRY_PROFILE
```

The default suite covers vault ownership, retrying creation, fee collection and allowance isolation. The delivery tests exercise the pinned recipient, cumulative cap, fee ceiling, replay protection, expiry and revocation. The additional pinned-fork test calls the real Base TJAR factory to create a local jar and releaser. A separate buyer pays the release price. The test checks the vault credit, buyer balance and unselected token left in the jar. The fork uses isolated fixture tokens and makes no public chain writes.

On 4 December 2026, the production build, type check, contract suite, and database tests passed. A Chrome test with a fixture signer verified retrying a failed signature, private workspace access, saving an address, confirming treasury creation on a local EVM, and reopening the saved receipt. Dhruv confirmed that signing in with the live 1Shot wallet opened his workspace. The Base Sepolia shared factory, upstream jar factory and fee controller were deployed and independently checked against their receipts and bytecode hashes. [Deployment manifest](./deployments/base-sepolia.json) · [1Shot integration notes](./1SHOT_FEEDBACK.md)

## Base Sepolia demo wallet

| Item | Value |
| --- | --- |
| Network | Base Sepolia, chain ID **84532** |
| Public demo address | `0x420D8d28098EC5581E2297e7333795E9FF575891` |
| Purpose | Dedicated test deployer and demo funding account. Each visitor connects their own 1Shot wallet. |
| Funding | Test ETH for deployment gas or wrapping into WETH. Test USDC can come from the [Circle faucet](https://faucet.circle.com/). |

The public address was re-derived from the local environment after creation. Keep `BASE_SEPOLIA_DEMO_PRIVATE_KEY` and `UNISWAP_API_KEY` in the ignored `.env.local`. Neither belongs in a browser environment variable. The Next.js landing and read-only inspector require no private key.

**Provenance.** Landing assets and the Ethereum replay originate in the earlier JarX prototype. The collector app entry, contract implementation and fork test belong to this edition. Disclose earlier assets and research when selecting the hackathon submission class. [Event rules](https://ethglobal.com/events/agenticmarkets/info/start)
