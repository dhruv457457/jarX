import assert from "node:assert/strict";
import {concat,encodeAbiParameters,encodeEventTopics,erc20Abi,padHex,parseAbiParameters,toHex,zeroAddress,zeroHash,type Hex} from "viem";
import {attestDelivery,deliveryMint,deliverySource} from "../lib/delivery";
import {deliveryCall,deliveryRoutes,forwardingHook,messageTransmitter,messengerAbi,sepoliaUsdc,tokenMessenger,transmitterAbi,type DeliveryRoute} from "../lib/delivery-types";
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
const header = (id:Hex, finality:number,route:DeliveryRoute="base-ethereum")=>concat([
  u32(1),u32(deliveryRoutes[route].sourceDomain),u32(deliveryRoutes[route].destinationDomain),id,
  pad(tokenMessenger),pad(tokenMessenger),zeroHash,u32(2000),u32(finality),
]);
const body = (receiver:Hex,actualFee:bigint,route:DeliveryRoute="base-ethereum")=>concat([
  u32(1),pad(deliveryRoutes[route].sourceToken),pad(receiver),u256(amount),pad(sender),
  u256(maxFee),u256(actualFee),zeroHash,forwardingHook,
]);
const sourceMessage = concat([header(zeroHash,0),body(recipient,0n)]);
const txHash = ("0x"+"a".repeat(64)) as Hex;
const sourceLogs = (route:DeliveryRoute) => [
  {address:messageTransmitter,topics:encodeEventTopics({abi:transmitterAbi,eventName:"MessageSent"}),
    data:encodeAbiParameters(parseAbiParameters("bytes"),[concat([header(zeroHash,0,route),body(recipient,0n,route)])]),logIndex:0,
    blockHash:txHash,transactionHash:txHash,blockNumber:10n,transactionIndex:0,removed:false},
  {address:tokenMessenger,topics:encodeEventTopics({abi:messengerAbi,eventName:"DepositForBurn",args:{burnToken:deliveryRoutes[route].sourceToken,depositor:sender,minFinalityThreshold:2000}}),
    data:encodeAbiParameters(parseAbiParameters("uint256,bytes32,uint32,bytes32,bytes32,uint256,bytes"),
      [amount,pad(recipient),deliveryRoutes[route].destinationDomain,pad(tokenMessenger),zeroHash,maxFee,forwardingHook]),logIndex:1,
    blockHash:txHash,transactionHash:txHash,blockNumber:10n,transactionIndex:0,removed:false},
] as Parameters<typeof deliverySource>[0];
const source = deliverySource(sourceLogs("base-ethereum"),sender);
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
const arcSource = deliverySource(sourceLogs("arc-base"),sender,"arc-base");
assert.ok(arcSource);
assert.equal(deliverySource(sourceLogs("arc-base"),sender),null);
assert.equal(deliverySource(sourceLogs("arc-base"),recipient,"arc-base"),null);
assert.equal(attestDelivery(arcSource,concat([header(nonce,2000,"arc-base"),body(sender,fee,"arc-base")])),null);
const arcAttested = attestDelivery(arcSource,concat([header(nonce,2000,"arc-base"),body(recipient,fee,"arc-base")]));
assert.ok(arcAttested);
const arcMintLogs = [{...mintLogs[0],address:testUsdc},{...mintLogs[1],
  data:encodeAbiParameters(parseAbiParameters("uint32,bytes32,bytes"),[26,pad(tokenMessenger),arcAttested.body])}];
assert.equal(deliveryMint(mintLogs,arcSource,arcAttested),false);
assert.ok(deliveryMint(arcMintLogs,arcSource,arcAttested));
assert.equal(deliveryCall("approve",recipient,amount,maxFee,"arc-base").to,deliveryRoutes["arc-base"].sourceToken);
const ethSource = deliverySource(sourceLogs("ethereum-base"),sender,"ethereum-base");
assert.ok(ethSource);
assert.equal(deliverySource(sourceLogs("ethereum-base"),sender,"arc-base"),null);
const ethAttested = attestDelivery(ethSource,concat([header(nonce,2000,"ethereum-base"),body(recipient,fee,"ethereum-base")]));
assert.ok(ethAttested);
assert.equal(deliveryMint(arcMintLogs,ethSource,ethAttested),false);
assert.ok(deliveryMint([{...mintLogs[0],address:testUsdc},{...mintLogs[1],
  data:encodeAbiParameters(parseAbiParameters("uint32,bytes32,bytes"),[0,pad(tokenMessenger),ethAttested.body])}],ethSource,ethAttested));
console.log("PASS CCTP burn, attestation and mint matching on all three delivery routes.");
