import assert from "node:assert/strict";
import { createPublicClient, formatLog, http, parseEther, toHex, type RpcLog } from "viem";
import { arcTestnet } from "viem/chains";
import { arcVenue } from "../lib/arc-swap";
import { quoteTreasurySwap, swapCredits } from "../lib/swap-chain";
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

async function simulate(minimum: bigint) {
  const {timestamp} = await client.getBlock();
  const data = buildSwap(scope.collector,scope.jar,arcVenue.outputToken,amount,minimum,timestamp+300n,arcVenue);
  const response = await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
    jsonrpc:"2.0",id:1,method:"eth_simulateV1",params:[{
      blockStateCalls:[{
        stateOverrides:{[scope.collector]:{balance:toHex(parseEther("10"))}},
        calls:[{from:scope.collector,to:arcVenue.router,data,value:toHex(amount)}],
      }],
      validation:false,
    },"latest"],
  })});
  const result = await response.json() as {result?: {calls:{status:string;logs:RpcLog[]}[]}[]; error?: {message:string}};
  assert.ok(result.result?.[0]?.calls[0],result.error?.message ?? "Missing Arc simulation");
  return result.result[0].calls[0];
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
