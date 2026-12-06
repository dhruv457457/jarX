# JarX feedback for Uniswap

JarX helps fee collectors track app fees and settle eligible proceeds into a USDC vault. This feedback covers our direct integration with Uniswap v3, v4, Universal Router, and TJAR.

## What worked

- **Base Sepolia and Ethereum Sepolia, v3.** We quote ETH to test USDC and use Universal Router to wrap the input, route the WETH app fee to a collector, and swap the rest. We can verify the pool swap, user output, and fee transfer in the same receipt. [Swap code](./lib/swap-chain.ts) · [Router encoding](./lib/swap-types.ts) · [Base Sepolia receipt](https://sepolia.basescan.org/tx/0x6b8a82c62fc16b93df26f8f55cde4ff043c7c0e885fa9cc107a08cb8bdad0145)
- **Arc Testnet, v4.** We used a v4 pool to quote USDC to EURC and exercised the swap and fee logic in a simulation against testnet state. [Arc implementation](./lib/arc-swap.ts) · [Simulation test](./tests/arc-swap.mts)
- **Base Sepolia, TJAR.** We integrated the upstream jar and releaser so a buyer can pay test USDC to a collector vault and receive selected assets from the jar. The purchase and subsequent claim are independently verifiable. [Factory integration](./contracts/src/CollectorTreasuryFactory.sol) · [Release receipt](https://sepolia.basescan.org/tx/0x460a7f44127fd4338cf11e37b230f3546661ae9881c8eafa2486c1031d755972) · [Claim receipt](https://sepolia.basescan.org/tx/0xfbcc54afb56ec4594fbce77fb5c6a9d3f0f66e37d324704c322faf2235c90cf5)

## Where we spent time

1. **Finding usable testnet routes.** For each network we needed the deployed quoter, router, token addresses, pool, and a route that actually quoted. Contract addresses established where to call. We still had to verify that our specific token pair had usable liquidity. A testnet starter table with a verified pair, token decimals, pool fee or key, and a small example quote would help. [Venue configuration](./lib/swap-types.ts)
2. **Quoting and verifying the fee payment.** We needed to quote the amount left after the application fee, protect the trader's minimum output, and verify that the intended collector received the fee. A v3 and v4 Universal Router example with an app fee and decoded receipt would help integrators test all three amounts together. [Quote and receipt checks](./lib/swap-chain.ts)
3. **Following a TJAR release into an owner vault.** A jar balance, a buyer's release payment, and a collector's later claim are separate records in our UI. A worked TJAR example that traces the selected assets, payment asset, payout recipient, and receipt logs would make it easier to build a reliable collector dashboard. [TJAR integration test](./contracts/fork/TjarIntegration.t.sol)

## Most useful addition

Publish a small testnet reference app that goes from quote to swap to verified fee transfer. Include the expected event emitters and show how to verify the recipient when a relayer submits the outer transaction. Add a TJAR release example as a second step so a builder can follow the fee from the trade all the way to the payout.
