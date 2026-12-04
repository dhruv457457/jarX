import assert from "node:assert/strict";
import {concat,encodeAbiParameters,encodeEventTopics,erc20Abi,padHex,parseAbiParameters,toHex,zeroAddress,zeroHash,type Hex} from "viem";
import {attestDelivery,deliveryMint,deliverySource} from "../lib/delivery";
import {forwardingHook,messageTransmitter,messengerAbi,sepoliaUsdc,tokenMessenger,transmitterAbi} from "../lib/delivery-types";
import {testUsdc} from "../lib/treasury-types";

const sender = "0x000000000000000000000000000000000000000a";
const recipient = "0x000000000000000000000000000000000000000b";
const amount = 1_000_000n;
const maxFee = 60_140n;
const fee = 50_151n;
const nonce = toHex(42n,{size:32});
const pad = (value:Hex)=>padHex(value,{size:32});
const u32 = (value:number)=>toHex(value,{size:4});
const u256 = (value:bigint)=>toHex(value,{size:32});
const header = (id:Hex, finality:number)=>concat([
  u32(1),u32(6),u32(0),id,pad(tokenMessenger),pad(tokenMessenger),zeroHash,u32(2000),u32(finality),
]);
const body = (receiver:Hex,actualFee:bigint)=>concat([
  u32(1),pad(testUsdc),pad(receiver),u256(amount),pad(sender),u256(maxFee),u256(actualFee),zeroHash,forwardingHook,
]);
const sourceMessage = concat([header(zeroHash,0),body(recipient,0n)]);
const txHash = ("0x"+"a".repeat(64)) as Hex;
const source = deliverySource([
  {address:messageTransmitter,topics:encodeEventTopics({abi:transmitterAbi,eventName:"MessageSent"}),
    data:encodeAbiParameters(parseAbiParameters("bytes"),[sourceMessage]),logIndex:0,
    blockHash:txHash,transactionHash:txHash,blockNumber:10n,transactionIndex:0,removed:false},
  {address:tokenMessenger,topics:encodeEventTopics({abi:messengerAbi,eventName:"DepositForBurn",args:{burnToken:testUsdc,depositor:sender,minFinalityThreshold:2000}}),
    data:encodeAbiParameters(parseAbiParameters("uint256,bytes32,uint32,bytes32,bytes32,uint256,bytes"),
      [amount,pad(recipient),0,pad(tokenMessenger),zeroHash,maxFee,forwardingHook]),logIndex:1,
    blockHash:txHash,transactionHash:txHash,blockNumber:10n,transactionIndex:0,removed:false},
] as Parameters<typeof deliverySource>[0],sender);
assert.ok(source);
assert.equal(source.recipient.toLowerCase(),recipient);
assert.equal(attestDelivery(source,concat([header(nonce,2000),body(sender,fee)])),null);
assert.equal(attestDelivery(source,concat([header(nonce,1000),body(recipient,fee)])),null);
assert.equal(attestDelivery(source,concat([header(nonce,2000),body(recipient,maxFee+1n)])),null);
assert.equal(attestDelivery(source,sourceMessage),null);
const attested = attestDelivery(source,concat([header(nonce,2000),body(recipient,fee)]));
assert.ok(attested);
assert.equal(attested.received,amount-fee);
const mintLogs = [
  {address:sepoliaUsdc,topics:encodeEventTopics({abi:erc20Abi,eventName:"Transfer",args:{from:zeroAddress,to:recipient}}),
    data:encodeAbiParameters(parseAbiParameters("uint256"),[amount-fee]),logIndex:0,
    blockHash:txHash,transactionHash:txHash,blockNumber:20n,transactionIndex:0,removed:false},
  {address:messageTransmitter,topics:encodeEventTopics({abi:transmitterAbi,eventName:"MessageReceived",args:{caller:sender,nonce,finalityThresholdExecuted:2000}}),
    data:encodeAbiParameters(parseAbiParameters("uint32,bytes32,bytes"),[6,pad(tokenMessenger),attested.body]),logIndex:1,
    blockHash:txHash,transactionHash:txHash,blockNumber:20n,transactionIndex:0,removed:false},
] as Parameters<typeof deliveryMint>[0];
assert.ok(deliveryMint(mintLogs,source,attested));
assert.equal(deliveryMint(mintLogs,source,{...attested,nonce:toHex(43n,{size:32})}),false);
assert.equal(deliveryMint([{...mintLogs[0],address:testUsdc},mintLogs[1]],source,attested),false);
assert.equal(deliveryMint(mintLogs,source,{...attested,received:amount}),false);
console.log("PASS CCTP burn, attestation and destination mint matching, with recipient, finality, fee, nonce and token checks.");
