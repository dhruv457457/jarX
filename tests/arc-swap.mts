import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPublicClient, encodeDeployData, formatLog, getContractAddress, http, parseEther, parseEventLogs, toHex,
  type Address, type Hex, type RpcLog } from "viem";
import { arcTestnet } from "viem/chains";
import { arcUsdcScale, arcVenue } from "../lib/arc-swap";
import { deliverySource } from "../lib/delivery";
import { arcRecordingCall, arcRecordingCredit, recordingFee } from "../lib/recording-pools";
import { createSourceJar, burnSourceJar, sourceJarFactoryAbi } from "../lib/source-jar-types";
import { quotePool, quoteTreasurySwap, swapCredits } from "../lib/swap-chain";
import { recordingSwapCount } from "../lib/swap-run-types";
import { buildSwap, venueFee } from "../lib/swap-types";

const rpc = process.env.ARC_SIMULATION_RPC_URL ?? "https://rpc.drpc.testnet.arc.io";
process.env.ARC_TESTNET_RPC_URL = rpc;
const client = createPublicClient({chain:arcTestnet,transport:http(rpc)});
const scope = {collector:"0x000000000000000000000000000000008da20118",jar:"0x000000000000000000000000000000009fe98706"} as const;
const amount = parseEther("0.01");
const quote = await quoteTreasurySwap(scope,amount,arcVenue);
const minimum = BigInt(quote.minimum);
assert.ok(minimum > 0n);
assert.equal(BigInt(quote.fee),venueFee(amount,arcVenue.chain));

type SimCall = {from:Address;to?:Address;data:Hex;value?:Hex};
type SimResult = {status:string;logs:RpcLog[];returnData:Hex};
async function simulateCalls(calls:SimCall[],accounts:Address[],block:"latest"|Hex = "latest") {
  const response = await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
    jsonrpc:"2.0",id:1,method:"eth_simulateV1",params:[{
      blockStateCalls:[{stateOverrides:Object.fromEntries(accounts.map(account=>[account,{balance:toHex(parseEther("100")),nonce:"0x0"}])),calls}],
      validation:false,
    },block],
  })});
  const result = await response.json() as {result?: {calls:SimResult[]}[]; error?: {message:string}};
  assert.ok(result.result?.[0]?.calls,result.error?.message ?? "Missing Arc simulation");
  return result.result[0].calls;
}

async function simulate(minimum: bigint) {
  const {timestamp} = await client.getBlock();
  const data = buildSwap(scope.collector,scope.jar,arcVenue.outputToken,amount,minimum,timestamp+300n,arcVenue);
  return (await simulateCalls([{from:scope.collector,to:arcVenue.router,data,value:toHex(amount)}],[scope.collector]))[0];
}

const success = await simulate(minimum);
assert.equal(success.status,"0x1");
const logs = success.logs.map(log=>formatLog(log)) as Parameters<typeof swapCredits>[0];
const credits = swapCredits(logs,scope,arcVenue);
assert.ok(credits,"The simulated receipt must contain the fee transfer, pool swap and EURC output.");
assert.equal(BigInt(credits.input),amount);
assert.equal(credits.fee,quote.fee);
assert.equal(credits.recipient.toLowerCase(),scope.jar);
assert.ok(BigInt(credits.output) >= minimum);
assert.equal(swapCredits(logs,{...scope,collector:scope.jar},arcVenue),null);
const failed = await simulate(BigInt(quote.output)*2n);
assert.equal(failed.status,"0x0");
assert.equal(failed.logs?.length ?? 0,0);
console.log("PASS Arc Testnet live pool quote, atomic fee and EURC simulation, receipt isolation and no fee on revert.");

if (process.argv.includes("--batch")) {
  const artifact = JSON.parse(await readFile(new URL("../out/EthereumFeeJarFactory.sol/ArcFeeJarFactory.json",import.meta.url),"utf8"));
  const owner = "0x000000000000000000000000000000008da20229";
  const trader = scope.collector;
  const vault = "0xe7312CFECfe8f234C75696E845399941D0155962";
  const factory = getContractAddress({from:owner,nonce:0n});
  const jar = getContractAddress({from:factory,nonce:1n});
  const block = await client.getBlock();
  const amount = 5_000_000n;
  const fee = recordingFee(amount);
  const count = BigInt(recordingSwapCount);
  const net = (amount-fee)*arcUsdcScale;
  const [before,after] = await Promise.all([quotePool(client,arcVenue,net*(count-1n),block.number),
    quotePool(client,arcVenue,net*count,block.number)]);
  const minimum = (after-before)*98n/100n;
  assert.ok(minimum>0n);
  const deadline = Number(block.timestamp)+300;
  const swap = arcRecordingCall(trader,jar,amount,minimum,BigInt(deadline));
  const burn = burnSourceJar(jar,fee*count,90_000n,deadline);
  const calls = await simulateCalls([{from:owner,data:encodeDeployData({abi:artifact.abi,bytecode:artifact.bytecode.object})},
    {from:owner,...createSourceJar(factory,vault)},
    ...Array.from({length:recordingSwapCount},()=>({from:trader,...swap,value:toHex(swap.value)})),
    {from:trader,...burn},{from:owner,...burn}],[owner,trader],toHex(block.number));
  assert.equal(calls[0].status,"0x1","factory deployment");
  const formatted = (call:SimResult) => call.logs.map(log=>formatLog(log)) as Parameters<typeof swapCredits>[0];
  const [created] = parseEventLogs({abi:sourceJarFactoryAbi,eventName:"JarCreated",logs:formatted(calls[1])});
  assert.equal(created.args.jar,jar);
  assert.equal(created.args.vault,vault);
  for (const [index,call] of calls.slice(2,2+recordingSwapCount).entries()) {
    const receipt = {status:call.status==="0x1" ? "success" : "reverted",from:trader,to:swap.to,
      logs:formatted(call),blockNumber:block.number+1n,transactionHash:toHex(index+1,{size:32})} as const;
    assert.equal(arcRecordingCredit(receipt,trader,jar,amount,minimum)?.fee,String(fee),`Arc fee for swap ${index+1}`);
    assert.equal(arcRecordingCredit(receipt,trader,owner,amount,minimum),null);
  }
  assert.equal(calls.at(-2)?.status,"0x0","only the collector can deliver");
  assert.equal(calls.at(-1)?.status,"0x1","collector burned the batch proceeds");
  const delivery = deliverySource(formatted(calls.at(-1)!),jar,"arc-base");
  assert.equal(delivery?.amount,String(fee*count));
  assert.equal(delivery?.recipient,vault);
  console.log("PASS Arc factory, ten sequential swaps into the selected jar, owner-only Circle burn, and Base vault destination.");
}
