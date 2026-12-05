import {
  encodeAbiParameters, encodeFunctionData, encodePacked, erc20Abi, isAddressEqual, parseAbi, parseEventLogs,
  type Address, type TransactionReceipt,
} from "viem";
import { appFeeBps, buildSwap, poolSwapEvent, swapQuoter, swapRouter, swapVenues } from "./swap-types";
import { baseTestId, testUsdc } from "./treasury-types";
import { sepoliaId, sepoliaUsdc } from "./delivery-types";
import type { networkClient } from "./networks";
import type { RecordingPool, V3RecordingChain } from "./swap-run-types";
import {arcUsdcScale,arcVenue} from "./arc-swap";
import {swapCredits} from "./swap-chain";

export const arcRecordingPool = {address:arcVenue.poolManager,token:arcVenue.outputToken,symbol:arcVenue.outputSymbol} as const;

export function arcRecordingCall(trader:Address,jar:Address,amount:bigint,minimum:bigint,deadline:bigint) {
  const value = amount*arcUsdcScale;
  return {to:arcVenue.router,value,data:buildSwap(trader,jar,arcVenue.outputToken,value,minimum,deadline,arcVenue)};
}

export function arcRecordingCredit(receipt:Pick<TransactionReceipt,"status"|"to"|"from"|"logs"|"transactionHash"|"blockNumber">,
  trader:Address,jar:Address,amount:bigint,minimum:bigint) {
  if (receipt.status !== "success" || !receipt.to || !isAddressEqual(receipt.to,arcVenue.router) ||
      !isAddressEqual(receipt.from,trader)) return null;
  const credit = swapCredits(receipt.logs,{collector:trader,jar},arcVenue);
  if (!credit || BigInt(credit.input)!==amount*arcUsdcScale || BigInt(credit.output)<minimum) return null;
  return {hash:receipt.transactionHash,block:String(receipt.blockNumber),fee:String(BigInt(credit.fee)/arcUsdcScale),
    output:credit.output,symbol:arcVenue.outputSymbol};
}

export const recordingFactory = "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24";
export const positionManager = "0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2";
export const recordingNetworks = {
  [baseTestId]:{factory:recordingFactory,positionManager,router:swapRouter,quoter:swapQuoter,usdc:testUsdc},
  [sepoliaId]:{factory:"0x0227628f3F023bb0B980b67D528571c95c6DaC1c",positionManager:"0x1238536071E1c677A632429e3655c799b22cDA52",
    router:swapVenues[1].router,quoter:swapVenues[1].quoter,usdc:sepoliaUsdc},
} as const;
export const permit2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as const;
export const recordingPoolFee = 500;
export const recordingTokenNames = [["JarX Test PEPE","jxPEPE"],["JarX Test DOGE","jxDOGE"]] as const;
export const recordingDollar = ["JarX Test Dollar","jxUSD"] as const;
export const recordingFactoryAbi = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
export const permitAbi = parseAbi([
  "function allowance(address owner,address token,address spender) view returns (uint160 amount,uint48 expiration,uint48 nonce)",
  "function approve(address token,address spender,uint160 amount,uint48 expiration)",
]);
const quoteAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256,uint160,uint32,uint256)",
]);
const routerAbi = parseAbi(["function execute(bytes commands,bytes[] inputs,uint256 deadline) payable"]);
export const recordingFee = (amount: bigint) => amount * appFeeBps / 10_000n;

export async function quoteRecordingSwap(client: ReturnType<typeof networkClient>, pool: RecordingPool, net: bigint, blockNumber: bigint,
  inputToken?:Address,chain:V3RecordingChain=baseTestId) {
  const network = recordingNetworks[chain];
  const {result} = await client.simulateContract({address:network.quoter,abi:quoteAbi,functionName:"quoteExactInputSingle",
    args:[{tokenIn:inputToken ?? network.usdc,tokenOut:pool.token,amountIn:net,fee:recordingPoolFee,sqrtPriceLimitX96:0n}],blockNumber});
  return result[0];
}

export function recordingSwap(trader: Address, jar: Address, pool: RecordingPool, gross: bigint, minimum: bigint, deadline: bigint,
  selectedInput?:Address,chain:V3RecordingChain=baseTestId) {
  const {usdc,router} = recordingNetworks[chain];
  const inputToken = selectedInput ?? usdc;
  const fee = recordingFee(gross);
  const separateFee = !isAddressEqual(inputToken,usdc);
  const pull = (asset:Address, amount:bigint) =>
    encodeAbiParameters([{type:"address"},{type:"address"},{type:"uint160"}],[asset,router,amount]);
  const net = separateFee ? gross : gross-fee;
  return encodeFunctionData({abi:routerAbi,functionName:"execute",args:[separateFee ? "0x02050200" : "0x020500",[
    pull(usdc,separateFee ? fee : gross),
    encodeAbiParameters([{type:"address"},{type:"address"},{type:"uint256"}],[usdc,jar,fee]),
    ...(separateFee ? [pull(inputToken,gross)] : []),
    encodeAbiParameters([{type:"address"},{type:"uint256"},{type:"uint256"},{type:"bytes"},{type:"bool"}],
      [trader,net,minimum,encodePacked(["address","uint24","address"],[inputToken,recordingPoolFee,pool.token]),false]),
  ],deadline]});
}

export function recordingCredit(receipt: TransactionReceipt, trader: Address, jar: Address, pool: RecordingPool, gross: bigint, minimum: bigint,
  selectedInput?:Address,chain:V3RecordingChain=baseTestId) {
  const {usdc,router} = recordingNetworks[chain];
  const inputToken = selectedInput ?? usdc;
  if (receipt.status !== "success" || !isAddressEqual(receipt.from,trader) || !receipt.to || !isAddressEqual(receipt.to,router)) return null;
  const fee = recordingFee(gross);
  const inputIsToken0 = inputToken.toLowerCase() < pool.token.toLowerCase();
  const amountIn = isAddressEqual(inputToken,usdc) ? gross-fee : gross;
  const transfers = parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs:receipt.logs,strict:true});
  const deposit = transfers.find(log=>isAddressEqual(log.address,usdc) && isAddressEqual(log.args.from,router) &&
    isAddressEqual(log.args.to,jar) && log.args.value === fee);
  const swap = parseEventLogs({abi:[poolSwapEvent],logs:receipt.logs,strict:true}).find(log=>
    isAddressEqual(log.address,pool.address) && isAddressEqual(log.args.sender,router) &&
    isAddressEqual(log.args.recipient,trader) && (inputIsToken0 ? log.args.amount0 : log.args.amount1) === amountIn);
  if (!deposit || !swap || deposit.logIndex >= swap.logIndex) return null;
  const output = -(inputIsToken0 ? swap.args.amount1 : swap.args.amount0);
  if (output < minimum || !transfers.some(log=>isAddressEqual(log.address,pool.token) &&
      isAddressEqual(log.args.from,pool.address) && isAddressEqual(log.args.to,trader) && log.args.value === output)) return null;
  return {hash:receipt.transactionHash,block:String(receipt.blockNumber),fee:String(fee),output:String(output),symbol:pool.symbol};
}
