import {
  erc20Abi, formatEther, isAddressEqual, parseAbi, parseEventLogs, TransactionReceiptNotFoundError,
  type Address, type Hex, type TransactionReceipt,
} from "viem";
import { baseClient, SetupNotice } from "./treasury-chain";
import { networkClient } from "./networks";
import { type TreasuryProof } from "./treasury-types";
import { buildSwap, feeAsset, poolSwapEvent, venueFee, swapVenues, type SwapReceipt, type SwapVenue } from "./swap-types";
import { arcPoolKey, arcQuoterAbi, arcSwapEvent, arcUsdcScale } from "./arc-swap";

const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)",
]);
type SwapTreasury = Pick<TreasuryProof,"collector" | "jar">;

export async function readFeeBalance(venue: SwapVenue, recipient: Address) {
  const client = networkClient(venue.chain);
  const [chain,blockNumber] = await Promise.all([client.getChainId(),client.getBlockNumber()]);
  if (chain !== venue.chain) throw new SetupNotice("The selected swap network is unavailable.");
  const asset = feeAsset(venue);
  const amount = await client.readContract({
    address:asset.address,abi:erc20Abi,functionName:"balanceOf",args:[recipient],blockNumber,
  });
  return { amount:amount.toString(),block:blockNumber.toString(),recipient };
}
export async function quoteWeth(client: ReturnType<typeof baseClient>, amount: bigint, blockNumber: bigint) {
  return quotePool(client,swapVenues[0],amount,blockNumber);
}

export async function quotePool(client: ReturnType<typeof networkClient>, venue: SwapVenue, amount: bigint, blockNumber: bigint) {
  if (venue.version === 4) {
    const quote = await client.simulateContract({
      address:venue.quoter,abi:arcQuoterAbi,functionName:"quoteExactInputSingle",
      args:[{poolKey:arcPoolKey,zeroForOne:true,exactAmount:amount/arcUsdcScale,hookData:"0x"}],
      blockNumber,
    });
    return quote.result[0];
  }
  const quote = await client.simulateContract({
    address:venue.quoter, abi:quoterAbi, functionName:"quoteExactInputSingle",
    args:[{ tokenIn:venue.wrapped, tokenOut:venue.outputToken, amountIn:amount, fee:venue.poolFee, sqrtPriceLimitX96:0n }],
    blockNumber,
  });
  return quote.result[0];
}

export async function quoteTreasurySwap(proof: SwapTreasury, amount: bigint, venue: SwapVenue = swapVenues[0],
  recipient?: Address) {
  const jar = recipient ?? proof.jar;
  const client = networkClient(venue.chain);
  const [head, chain] = await Promise.all([client.getBlock(), client.getChainId()]);
  if (chain !== venue.chain) throw new SetupNotice("The selected swap network is unavailable.");
  const fee = venueFee(amount,venue.chain);
  const [output, balance] = await Promise.all([
    quotePool(client,venue,amount - fee,head.number),
    client.getBalance({ address:proof.collector, blockNumber:head.number }),
  ]);
  const minimum = output * 995n / 1000n;
  if (!minimum) throw new SetupNotice("The pool returned too little output for this amount.");
  const deadline = head.timestamp + 300n;
  const funded = balance >= amount;
  if (funded) {
    const data = buildSwap(proof.collector, jar, venue.outputToken, amount, minimum, deadline,venue);
    await client.call({ to:venue.router, account:proof.collector, data, value:amount, blockNumber:head.number });
  }
  return { output:String(output), minimum:String(minimum), deadline:Number(deadline), fee:String(fee),
    block:String(head.number), funded, balance:formatEther(balance), recipient:jar };
}

export async function verifyTreasurySwap(proof: SwapTreasury, hash: Hex, venue: SwapVenue = swapVenues[0],
  otherRecipients: Address[] = [], recipient?: Address) {
  const client = networkClient(venue.chain);
  if (await client.getChainId() !== venue.chain) throw new SetupNotice("The selected swap network is unavailable.");
  const receipt = await client.getTransactionReceipt({ hash }).catch(error => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber) return { status:"pending" } as const;
  if (receipt.status !== "success") return { status:"reverted" } as const;
  const credits = swapCredits(receipt.logs,proof,venue,otherRecipients,recipient);
  if (!credits) return {status:"unverified"} as const;
  const block = await client.getBlock({ blockNumber:receipt.blockNumber });
  if (block.hash !== receipt.blockHash) return { status:"pending" } as const;
  const evidence: SwapReceipt = {
    hash:receipt.transactionHash,block:String(block.number),blockHash:block.hash,time:Number(block.timestamp),...credits,
  };
  return {status:"confirmed",evidence} as const;
}

export function swapCredits(logs: TransactionReceipt["logs"], proof: SwapTreasury, venue: SwapVenue,
  otherRecipients: Address[] = [], recipient?: Address) {
  const inputToken = feeAsset(venue).address;
  const inputIsToken0 = inputToken.toLowerCase() < venue.outputToken.toLowerCase();
  const outputSource = venue.version === 4 ? venue.poolManager : venue.pool;
  const unitScale = venue.version === 4 ? arcUsdcScale : 1n;
  const swaps = venue.version === 4
    ? parseEventLogs({abi:[arcSwapEvent],logs,strict:true}).filter(log=>
      isAddressEqual(log.address,venue.poolManager) && log.args.id.toLowerCase() === venue.poolId &&
      isAddressEqual(log.args.sender,venue.router) && log.args.amount0 < 0n && log.args.amount1 > 0n)
    : parseEventLogs({abi:[poolSwapEvent],logs,strict:true}).filter(log=>
      isAddressEqual(log.address,venue.pool) && isAddressEqual(log.args.sender,venue.router) &&
      isAddressEqual(log.args.recipient,proof.collector) &&
      (inputIsToken0 ? log.args.amount0 > 0n && log.args.amount1 < 0n : log.args.amount1 > 0n && log.args.amount0 < 0n));
  const transfers = parseEventLogs({ abi:erc20Abi, eventName:"Transfer", logs, strict:true });
  const destinations = [recipient ?? proof.jar,...otherRecipients];
  const fees = transfers.filter(log => isAddressEqual(log.address,inputToken) &&
    isAddressEqual(log.args.from,venue.router) && destinations.some(address=>isAddressEqual(log.args.to,address)) &&
    log.args.value > 0n);
  const swap = swaps[0], fee = fees[0];
  const net = swap ? venue.version === 4 ? -swap.args.amount0 : inputIsToken0 ? swap.args.amount0 : swap.args.amount1 : 0n;
  const output = swap ? venue.version === 4 ? swap.args.amount1 : -(inputIsToken0 ? swap.args.amount1 : swap.args.amount0) : 0n;
  const feeAmount = (fee?.args.value ?? 0n) * unitScale;
  const gross = net * unitScale + feeAmount;
  if (swaps.length !== 1 || fees.length !== 1 || !swap || !fee || fee.logIndex >= swap.logIndex ||
      venueFee(gross,venue.chain) !== feeAmount || !transfers.some(log => isAddressEqual(log.address,venue.outputToken) &&
        isAddressEqual(log.args.from,outputSource) && isAddressEqual(log.args.to,proof.collector) && log.logIndex > fee.logIndex &&
        log.args.value === output)) return null;
  return {index:fee.logIndex,fee:String(feeAmount),input:String(gross),output:String(output),recipient:fee.args.to};
}
