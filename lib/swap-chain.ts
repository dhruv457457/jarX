import {
  erc20Abi, formatEther, isAddressEqual, parseAbi, parseEventLogs, TransactionReceiptNotFoundError, type Hex,
} from "viem";
import { baseClient, SetupNotice } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { buildSwap, poolFee, poolSwapEvent, swapFee, swapPool, swapQuoter, swapRouter, weth, type SwapReceipt } from "./swap-types";

const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)",
]);
type SwapTreasury = Pick<TreasuryProof,"collector" | "jar">;

export async function quoteWeth(client: ReturnType<typeof baseClient>, amount: bigint, blockNumber: bigint) {
  const quote = await client.simulateContract({
    address:swapQuoter, abi:quoterAbi, functionName:"quoteExactInputSingle",
    args:[{ tokenIn:weth, tokenOut:testUsdc, amountIn:amount, fee:poolFee, sqrtPriceLimitX96:0n }],
    blockNumber,
  });
  return quote.result[0];
}

export async function quoteTreasurySwap(proof: SwapTreasury, amount: bigint) {
  const client = baseClient();
  const [head, chain] = await Promise.all([client.getBlock(), client.getChainId()]);
  if (chain !== baseTestId) throw new SetupNotice("The Base Sepolia swap network is unavailable.");
  const fee = swapFee(amount);
  const [output, balance] = await Promise.all([
    quoteWeth(client,amount - fee,head.number),
    client.getBalance({ address:proof.collector, blockNumber:head.number }),
  ]);
  const minimum = output * 995n / 1000n;
  if (!minimum) throw new SetupNotice("The pool returned too little test USDC for this amount.");
  const deadline = head.timestamp + 300n;
  const funded = balance >= amount;
  if (funded) {
    const data = buildSwap(proof.collector, proof.jar, testUsdc, amount, minimum, deadline);
    await client.call({ to:swapRouter, account:proof.collector, data, value:amount, blockNumber:head.number });
  }
  return { output:String(output), minimum:String(minimum), deadline:Number(deadline), fee:String(fee),
    block:String(head.number), funded, balance:formatEther(balance) };
}

export async function verifyTreasurySwap(proof: SwapTreasury, hash: Hex) {
  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new SetupNotice("The Base Sepolia swap network is unavailable.");
  const receipt = await client.getTransactionReceipt({ hash }).catch(error => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber) return { status:"pending" } as const;
  if (receipt.status !== "success") return { status:"reverted" } as const;
  // Circle test USDC is token0 in this pool. WETH is token1.
  const swaps = parseEventLogs({ abi:[poolSwapEvent], logs:receipt.logs, strict:true }).filter(log =>
    isAddressEqual(log.address,swapPool) && isAddressEqual(log.args.sender,swapRouter) &&
    isAddressEqual(log.args.recipient,proof.collector) && log.args.amount0 < 0n && log.args.amount1 > 0n);
  const transfers = parseEventLogs({ abi:erc20Abi, eventName:"Transfer", logs:receipt.logs, strict:true });
  const fees = transfers.filter(log => isAddressEqual(log.address,weth) &&
    isAddressEqual(log.args.from,swapRouter) && isAddressEqual(log.args.to,proof.jar) && log.args.value > 0n);
  const swap = swaps[0], fee = fees[0];
  const gross = swap && fee ? swap.args.amount1 + fee.args.value : 0n;
  if (swaps.length !== 1 || fees.length !== 1 || !swap || !fee || fee.logIndex >= swap.logIndex ||
      swapFee(gross) !== fee.args.value || !transfers.some(log => isAddressEqual(log.address,testUsdc) &&
        isAddressEqual(log.args.from,swapPool) && isAddressEqual(log.args.to,proof.collector) &&
        log.args.value === -swap.args.amount0)) return { status:"unverified" } as const;

  const block = await client.getBlock({ blockNumber:receipt.blockNumber });
  if (block.hash !== receipt.blockHash) return { status:"pending" } as const;
  const evidence: SwapReceipt = {
    hash:receipt.transactionHash, block:String(block.number), blockHash:block.hash,
    time:Number(block.timestamp), index:fee.logIndex, fee:String(fee.args.value),
    input:String(gross), output:String(-swap.args.amount0),
  };
  return { status:"confirmed", evidence } as const;
}
