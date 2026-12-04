import {
  erc20Abi, formatEther, isAddressEqual, parseAbi, parseAbiItem, parseEventLogs, TransactionReceiptNotFoundError, type Address, type Hex,
} from "viem";
import { baseClient, SetupNotice } from "./treasury-chain";
import { networkClient } from "./networks";
import { type TreasuryProof } from "./treasury-types";
import { buildSwap, poolSwapEvent, swapFee, swapVenues, type SwapReceipt, type SwapVenue } from "./swap-types";

const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)",
]);
type SwapTreasury = Pick<TreasuryProof,"collector" | "jar">;
const pancakeSwapEvent = parseAbiItem(
  "event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint128 protocolFeesToken0,uint128 protocolFeesToken1)",
);

export async function quoteWeth(client: ReturnType<typeof baseClient>, amount: bigint, blockNumber: bigint) {
  return quotePool(client,swapVenues[0],amount,blockNumber);
}

async function quotePool(client: ReturnType<typeof networkClient>, venue: SwapVenue, amount: bigint, blockNumber: bigint) {
  const quote = await client.simulateContract({
    address:venue.quoter, abi:quoterAbi, functionName:"quoteExactInputSingle",
    args:[{ tokenIn:venue.wrapped, tokenOut:venue.outputToken, amountIn:amount, fee:venue.poolFee, sqrtPriceLimitX96:0n }],
    blockNumber,
  });
  return quote.result[0];
}

export async function quoteTreasurySwap(proof: SwapTreasury, amount: bigint, venue: SwapVenue = swapVenues[0]) {
  const client = networkClient(venue.chain);
  const [head, chain] = await Promise.all([client.getBlock(), client.getChainId()]);
  if (chain !== venue.chain) throw new SetupNotice("The selected swap network is unavailable.");
  const fee = swapFee(amount);
  const [output, balance] = await Promise.all([
    quotePool(client,venue,amount - fee,head.number),
    client.getBalance({ address:proof.collector, blockNumber:head.number }),
  ]);
  const minimum = output * 995n / 1000n;
  if (!minimum) throw new SetupNotice("The pool returned too little output for this amount.");
  const deadline = head.timestamp + 300n;
  const funded = balance >= amount;
  if (funded) {
    const data = buildSwap(proof.collector, proof.jar, venue.outputToken, amount, minimum, deadline,venue);
    await client.call({ to:venue.router, account:proof.collector, data, value:amount, blockNumber:head.number });
  }
  return { output:String(output), minimum:String(minimum), deadline:Number(deadline), fee:String(fee),
    block:String(head.number), funded, balance:formatEther(balance), recipient:proof.jar };
}

export async function verifyTreasurySwap(proof: SwapTreasury, hash: Hex, venue: SwapVenue = swapVenues[0],
  otherRecipients: Address[] = []) {
  const client = networkClient(venue.chain);
  if (await client.getChainId() !== venue.chain) throw new SetupNotice("The selected swap network is unavailable.");
  const receipt = await client.getTransactionReceipt({ hash }).catch(error => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber) return { status:"pending" } as const;
  if (receipt.status !== "success") return { status:"reverted" } as const;
  const inputIsToken0 = venue.wrapped.toLowerCase() < venue.outputToken.toLowerCase();
  const swaps = parseEventLogs({ abi:[poolSwapEvent,pancakeSwapEvent], logs:receipt.logs, strict:true }).filter(log =>
    isAddressEqual(log.address,venue.pool) && isAddressEqual(log.args.sender,venue.router) &&
    isAddressEqual(log.args.recipient,proof.collector) &&
    (inputIsToken0 ? log.args.amount0 > 0n && log.args.amount1 < 0n : log.args.amount1 > 0n && log.args.amount0 < 0n));
  const transfers = parseEventLogs({ abi:erc20Abi, eventName:"Transfer", logs:receipt.logs, strict:true });
  const destinations = [proof.jar,...otherRecipients];
  const fees = transfers.filter(log => isAddressEqual(log.address,venue.wrapped) &&
    isAddressEqual(log.args.from,venue.router) && destinations.some(address=>isAddressEqual(log.args.to,address)) &&
    log.args.value > 0n);
  const swap = swaps[0], fee = fees[0];
  const gross = swap && fee ? (inputIsToken0 ? swap.args.amount0 : swap.args.amount1) + fee.args.value : 0n;
  const output = swap ? -(inputIsToken0 ? swap.args.amount1 : swap.args.amount0) : 0n;
  if (swaps.length !== 1 || fees.length !== 1 || !swap || !fee || fee.logIndex >= swap.logIndex ||
      swapFee(gross) !== fee.args.value || !transfers.some(log => isAddressEqual(log.address,venue.outputToken) &&
        isAddressEqual(log.args.from,venue.pool) && isAddressEqual(log.args.to,proof.collector) &&
        log.args.value === output)) return { status:"unverified" } as const;

  const block = await client.getBlock({ blockNumber:receipt.blockNumber });
  if (block.hash !== receipt.blockHash) return { status:"pending" } as const;
  const evidence: SwapReceipt = {
    hash:receipt.transactionHash, block:String(block.number), blockHash:block.hash,
    time:Number(block.timestamp), index:fee.logIndex, fee:String(fee.args.value),
    input:String(gross), output:String(output), recipient:fee.args.to,
  };
  return { status:"confirmed", evidence } as const;
}
