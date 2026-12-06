import assert from "node:assert/strict";
import {encodeAbiParameters,encodeEventTopics,keccak256,toHex,TransactionReceiptNotFoundError,zeroAddress,type Address,type Hex} from "viem";
import type {ManagedDeployment} from "../lib/managed-jar";
import {isRpcUnavailable,reconcileManagedAction} from "../lib/managed-jar-reconcile";
import {managedJarAbi} from "../lib/managed-jar-types";

const factory="0x995d48f2F5a88869Ceea67a97013D2710981A5e0" as Address;
const owner="0x7FF2ab48125a32D60f56F4d51E422ed9CcCd20fC" as Address;
const vault="0xe7312CFECfe8f234C75696E845399941D0155962" as Address;
const settleJar="0x55e54FCeD2E6ff3b8bd9877631364ee1b3cea1Ba" as Address;
const holdJar="0x81A0373c990D004E6063aceb7Da459e497CCf86f" as Address;
const transactionHash=keccak256(toHex("transaction")) as Hex;
const blockHash=keccak256(toHex("block")) as Hex;
const receiptBase={transactionHash,blockNumber:68213343n,blockHash,status:"success" as const,from:"0xe52fdadb83c03ab67d2d91f331bab6251347e34a" as Address,
  to:"0xdb9b1e94b5b69df7e401ddbede43491141047db3" as Address};

function ruleLog(revision=1n,budget=5_000_000n,minimum=1_000_000n,expiresAt=1_796_650_890n) {
  return {address:factory,topics:encodeEventTopics({abi:managedJarAbi,eventName:"RuleChanged",args:{owner}}),
    data:encodeAbiParameters([{type:"uint64"},{type:"uint128"},{type:"uint128"},{type:"uint48"}],[revision,budget,minimum,Number(expiresAt)]),
    blockNumber:receiptBase.blockNumber,blockHash,transactionHash,logIndex:0,transactionIndex:0,removed:false};
}
function createdLog() {
  return {address:factory,topics:encodeEventTopics({abi:managedJarAbi,eventName:"JarsCreated",args:{owner,settleJar,holdJar}}),
    data:encodeAbiParameters([{type:"address"}],[vault]),blockNumber:receiptBase.blockNumber,blockHash,transactionHash,
    logIndex:0,transactionIndex:0,removed:false};
}
function deploymentWith(client:Record<string,unknown>) {
  return {client,factory,operator:zeroAddress,registry:zeroAddress,codeHash:blockHash} as unknown as ManagedDeployment;
}
const expectedAuthorize={revision:"0",budget:"5000000",minimum:"1000000",expiresAt:1_796_650_890};
const expectedCreate={vault};
const noRpc=(error:Error)=>deploymentWith({getTransactionReceipt:async()=>{throw error;}});

const unavailable=await reconcileManagedAction({deployment:noRpc(new Error("HTTP request failed. Status: 429 Too Many Requests")),
  owner,hash:transactionHash,action:"authorize",expected:expectedAuthorize});
assert.equal(unavailable.state,"unavailable");
assert.match(unavailable.detail,/temporarily unavailable/i);
assert.ok(isRpcUnavailable(new Error("HTTP request failed. Status: 429 Too Many Requests")));
assert.ok(!isRpcUnavailable(new Error("execution reverted")));

const missing=await reconcileManagedAction({deployment:noRpc(new TransactionReceiptNotFoundError({hash:transactionHash})),
  owner,hash:transactionHash,action:"authorize",expected:expectedAuthorize});
assert.equal(missing.state,"submitted");

const reverted=await reconcileManagedAction({deployment:deploymentWith({getTransactionReceipt:async()=>({...receiptBase,status:"reverted",logs:[]}),
  getBlock:async()=>({hash:blockHash})}),owner,hash:transactionHash,action:"authorize",expected:expectedAuthorize});
assert.equal(reverted.state,"reverted");
assert.match(reverted.detail,/reverted/i);

const confirmed=await reconcileManagedAction({deployment:deploymentWith({
  getTransactionReceipt:async()=>({...receiptBase,logs:[ruleLog()]}),
  getBlock:async()=>({hash:blockHash}),
  readContract:async()=>[5_000_000n,1_000_000n,1_796_650_890n,1n,0n],
}),owner,hash:transactionHash,action:"authorize",expected:expectedAuthorize});
assert.equal(confirmed.state,"confirmed");
assert.equal(confirmed.block,"68213343");
assert.match(confirmed.detail,/revision 1/i);

const stale=await reconcileManagedAction({deployment:deploymentWith({
  getTransactionReceipt:async()=>({...receiptBase,logs:[ruleLog()]}),
  getBlock:async()=>({hash:blockHash}),
}),owner,hash:transactionHash,action:"authorize",expected:{...expectedAuthorize,revision:"1"}});
assert.equal(stale.state,"reverted");
assert.match(stale.detail,/did not match/i);

const created=await reconcileManagedAction({deployment:deploymentWith({
  getTransactionReceipt:async()=>({...receiptBase,logs:[createdLog()]}),
  getBlock:async()=>({hash:blockHash}),
  readContract:async()=>[settleJar,holdJar,vault,68_211_701n],
}),owner,hash:transactionHash,action:"create",expected:expectedCreate});
assert.equal(created.state,"confirmed");
assert.match(created.detail,/Jars created/i);

console.log("PASS managed jar reconciliation: relayer receipts, confirmed, reverted, submitted, stale and RPC-unavailable states.");
