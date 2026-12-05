import {
  erc20Abi, getAddress, hexToBigInt, isAddressEqual, isHash, isHex, padHex, parseEventLogs, parseUnits, size, sliceHex, toHex,
  TransactionReceiptNotFoundError, zeroAddress, zeroHash, type Address, type Hex, type TransactionReceipt,
} from "viem";
import {
  deliveryRoutes, forwardingHook, messageTransmitter, messengerAbi,
  standardFinality, tokenMessenger, transmitterAbi, type DeliveryQuote, type DeliveryRecord, type DeliveryRoute,
} from "./delivery-types";
import {networkClient} from "./networks";
import {permissionDeployment} from "./delivery-permission";
import {deliveryPermissionAbi} from "./delivery-permission-types";
import {verifiedEthereumJar} from "./ethereum-jar";
import {ethereumJarAbi} from "./ethereum-jar-types";
import {SetupNotice} from "./treasury-chain";
import {availableConversion,deliveryHistory,linkDeliveryConversion,recordDelivery} from "./workspace-store";

const iris = "https://iris-api-sandbox.circle.com";
const word = (address:Address) => padHex(address.toLowerCase() as Address,{size:32});

async function circle(path:string) {
  const response = await fetch(iris+path,{cache:"no-store",signal:AbortSignal.timeout(7_000)});
  if (response.status === 404) return null;
  if (!response.ok) throw new SetupNotice("Circle’s testnet service is unavailable. Try again shortly.");
  return response.json();
}

export async function getDeliveryQuote(owner:Address,amount:bigint,route:DeliveryRoute="base-ethereum"):Promise<DeliveryQuote> {
  const config = deliveryRoutes[route];
  const source = networkClient(config.sourceChain);
  const destination = networkClient(config.destinationChain);
  const [chain,destinationChain,remote,balance,allowance,fees] = await Promise.all([
    source.getChainId(),destination.getChainId(),
    source.readContract({address:tokenMessenger,abi:messengerAbi,functionName:"remoteTokenMessengers",args:[config.destinationDomain]}),
    source.readContract({address:config.sourceToken,abi:erc20Abi,functionName:"balanceOf",args:[owner]}),
    source.readContract({address:config.sourceToken,abi:erc20Abi,functionName:"allowance",args:[owner,tokenMessenger]}),
    circle(`/v2/burn/USDC/fees/${config.sourceDomain}/${config.destinationDomain}?forward=true`),
  ]);
  if (chain !== config.sourceChain || destinationChain !== config.destinationChain || remote.toLowerCase() !== word(tokenMessenger)) {
    throw new SetupNotice("The selected Circle route could not be verified.");
  }
  const fee = Array.isArray(fees) ? fees.find(row=>row?.finalityThreshold === standardFinality) : null;
  const bps = fee?.minimumFee;
  const forward = fee?.forwardFee?.high;
  if (typeof bps !== "number" || bps < 0 || bps > 100 || !/^\d+(\.\d{1,6})?$/.test(String(bps)) ||
      typeof forward !== "number" || !Number.isSafeInteger(forward) || forward <= 0) {
    throw new SetupNotice("Circle did not return a standard forwarding quote for this route.");
  }
  // The fee API quotes the protocol fee in basis points and forwarding in USDC base units.
  const denominator = 10_000_000_000n;
  const protocol = (amount * parseUnits(String(bps),6) + denominator-1n)/denominator;
  const maxFee = protocol + (BigInt(forward)*12n+9n)/10n;
  return {balance:String(balance),allowance:String(allowance),estimatedFee:String(protocol+BigInt(forward)),
    maxFee:String(maxFee),expiresAt:Date.now()+60_000};
}

function parseBody(body:Hex,token:Address) {
  if (size(body) < 228 || hexToBigInt(sliceHex(body,0,4)) !== 1n) return null;
  const recipient = sliceHex(body,36,68).toLowerCase();
  if (!/^0x0{24}[0-9a-f]{40}$/.test(recipient) || recipient === zeroHash) return null;
  const amount = hexToBigInt(sliceHex(body,68,100));
  const maxFee = hexToBigInt(sliceHex(body,132,164));
  if (sliceHex(body,4,36).toLowerCase() !== word(token) || !amount || maxFee >= amount) return null;
  return {
    recipient:getAddress("0x"+recipient.slice(-40)),amount:String(amount),maxFee:String(maxFee),
    payer:sliceHex(body,100,132).toLowerCase(),fee:hexToBigInt(sliceHex(body,164,196)),
    expiry:hexToBigInt(sliceHex(body,196,228)),hook:sliceHex(body,228).toLowerCase(),
  };
}

export function deliverySource(logs:TransactionReceipt["logs"],owner:Address,route:DeliveryRoute="base-ethereum") {
  const {sourceToken,sourceDomain,destinationDomain} = deliveryRoutes[route];
  const burns = parseEventLogs({abi:messengerAbi,eventName:"DepositForBurn",logs,strict:true}).filter(event=>
    isAddressEqual(event.address,tokenMessenger) && isAddressEqual(event.args.depositor,owner) &&
    isAddressEqual(event.args.burnToken,sourceToken) && event.args.destinationDomain === destinationDomain &&
    event.args.destinationTokenMessenger.toLowerCase() === word(tokenMessenger) &&
    event.args.minFinalityThreshold === standardFinality && event.args.destinationCaller === zeroHash &&
    event.args.hookData.toLowerCase() === forwardingHook);
  if (burns.length !== 1) return null;
  const burn = burns[0];
  const messages = parseEventLogs({abi:transmitterAbi,eventName:"MessageSent",logs,strict:true}).filter(event=>{
    if (!isAddressEqual(event.address,messageTransmitter) || event.logIndex >= burn.logIndex) return false;
    const message = event.args.message;
    if (size(message) < 376) return false;
    const body = parseBody(sliceHex(message,148),sourceToken);
    return sliceHex(message,0,12).toLowerCase() === `0x00000001${toHex(sourceDomain,{size:4}).slice(2)}${toHex(destinationDomain,{size:4}).slice(2)}` &&
      sliceHex(message,12,44) === zeroHash && sliceHex(message,44,76).toLowerCase() === word(tokenMessenger) &&
      sliceHex(message,76,108).toLowerCase() === word(tokenMessenger) && sliceHex(message,108,140) === zeroHash &&
      hexToBigInt(sliceHex(message,140,144)) === BigInt(standardFinality) && !!body &&
      body.payer === word(owner) && word(body.recipient) === burn.args.mintRecipient.toLowerCase() &&
      body.amount === String(burn.args.amount) && body.maxFee === String(burn.args.maxFee) && body.hook === forwardingHook;
  });
  if (messages.length !== 1) return null;
  return {route,message:messages[0].args.message,recipient:getAddress("0x"+burn.args.mintRecipient.slice(-40)),
    amount:String(burn.args.amount),maxFee:String(burn.args.maxFee)};
}

type SourceEvidence = NonNullable<ReturnType<typeof deliverySource>>;

export function attestDelivery(source:SourceEvidence,message:Hex) {
  if (size(message) !== size(source.message) || sliceHex(message,12,44) === zeroHash ||
      sliceHex(message,0,12).toLowerCase() !== sliceHex(source.message,0,12).toLowerCase() ||
      sliceHex(message,44,144).toLowerCase() !== sliceHex(source.message,44,144).toLowerCase() ||
      sliceHex(message,148,312).toLowerCase() !== sliceHex(source.message,148,312).toLowerCase() ||
      sliceHex(message,376).toLowerCase() !== sliceHex(source.message,376).toLowerCase() ||
      hexToBigInt(sliceHex(message,144,148)) < BigInt(standardFinality)) return null;
  const body = parseBody(sliceHex(message,148),deliveryRoutes[source.route].sourceToken);
  if (!body || body.fee > BigInt(source.maxFee)) return null;
  return {nonce:sliceHex(message,12,44),body:sliceHex(message,148),received:BigInt(source.amount)-body.fee,expiry:body.expiry};
}

export function deliveryMint(logs:TransactionReceipt["logs"],source:SourceEvidence,attested:NonNullable<ReturnType<typeof attestDelivery>>) {
  const {sourceDomain,destinationToken} = deliveryRoutes[source.route];
  const received = parseEventLogs({abi:transmitterAbi,eventName:"MessageReceived",logs,strict:true}).filter(event=>
    isAddressEqual(event.address,messageTransmitter) && event.args.sourceDomain === sourceDomain &&
    event.args.nonce.toLowerCase() === attested.nonce.toLowerCase() && event.args.sender.toLowerCase() === word(tokenMessenger) &&
    event.args.finalityThresholdExecuted >= standardFinality && event.args.messageBody.toLowerCase() === attested.body.toLowerCase());
  return received.length === 1 && parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs,strict:true}).some(event=>
    isAddressEqual(event.address,destinationToken) && isAddressEqual(event.args.from,zeroAddress) &&
    isAddressEqual(event.args.to,source.recipient) && event.args.value === attested.received && event.logIndex < received[0].logIndex);
}

async function confirmedReceipt(chain:number,hash:Hex) {
  const client = networkClient(chain);
  if (await client.getChainId() !== chain) throw new SetupNotice("The RPC returned a different chain.");
  const receipt = await client.getTransactionReceipt({hash}).catch(error=>{
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber ||
      (await client.getBlock({blockNumber:receipt.blockNumber})).hash !== receipt.blockHash) return null;
  return receipt;
}

export async function inspectDelivery(owner:Address,sourceHash:Hex,destinationHash?:Hex|null,savedHash?:Hex|null,
  route:DeliveryRoute="base-ethereum",expectedRecipient?:Address) {
  const config = deliveryRoutes[route];
  const sourceReceipt = await confirmedReceipt(config.sourceChain,sourceHash);
  if (!sourceReceipt) return {state:"source_pending"} as const;
  if (sourceReceipt.status !== "success") return {state:"source_failed"} as const;
  let source = deliverySource(sourceReceipt.logs,owner,route);
  if (!source && route !== "arc-base") {
    const events = parseEventLogs({abi:deliveryPermissionAbi,eventName:"DeliveryRequested",logs:sourceReceipt.logs,strict:true})
      .filter(event=>isAddressEqual(event.args.owner,owner));
    if (events.length === 1) {
      const event = events[0];
      const deployment = await permissionDeployment(undefined,route);
      if (deployment && isAddressEqual(event.address,deployment.address)) {
        const evidence = deliverySource(sourceReceipt.logs,deployment.address,route);
        if (evidence && evidence.amount === String(event.args.amount) && evidence.maxFee === String(event.args.maxFee) &&
            isAddressEqual(evidence.recipient,event.args.recipient)) source = evidence;
      }
    }
  }
  if (!source && route === "ethereum-base" && expectedRecipient) {
    const events = parseEventLogs({abi:ethereumJarAbi,eventName:"JarDelivery",logs:sourceReceipt.logs,strict:true})
      .filter(event=>isAddressEqual(event.args.owner,owner) && isAddressEqual(event.args.vault,expectedRecipient));
    if (events.length===1) {
      const event = events[0];
      const evidence = deliverySource(sourceReceipt.logs,event.address,route);
      if (evidence && evidence.amount===String(event.args.amount) && evidence.maxFee===String(event.args.maxFee) &&
          isAddressEqual(evidence.recipient,expectedRecipient) && await verifiedEthereumJar(owner,expectedRecipient,event.address)) {
        source = evidence;
      }
    }
  }
  if (!source || (expectedRecipient && !isAddressEqual(source.recipient,expectedRecipient))) {
    throw new SetupNotice("The source receipt does not match this wallet and delivery destination.");
  }
  const facts = {sourceHash,recipient:source.recipient,amount:source.amount,maxFee:source.maxFee};
  const awaitingAttestation = savedHash
    ? {...facts,state:"destination_pending" as const,destinationHash:savedHash}
    : {...facts,state:"waiting_attestation" as const};
  const irisResult = await circle(`/v2/messages/${config.sourceDomain}?transactionHash=${sourceHash}`).catch(()=>null);
  const messages = irisResult?.messages;
  if (!Array.isArray(messages) || irisResult.sourceTxHash &&
      irisResult.sourceTxHash.toLowerCase() !== sourceHash.toLowerCase()) {
    return awaitingAttestation;
  }
  const matches = messages.flatMap(item=>{
    if (item?.status !== "complete" || !isHex(item.message) || !isHex(item.attestation) ||
        size(item.attestation) < 65 || size(item.attestation)%65 !== 0) return [];
    const parsed = attestDelivery(source,item.message);
    return parsed ? [{...parsed,message:item.message as Hex,attestation:item.attestation as Hex,
      forwardTxHash:isHash(item.forwardTxHash??"") ? item.forwardTxHash as Hex : null}] : [];
  });
  if (matches.length !== 1) return awaitingAttestation;
  const attested = matches[0];
  const mintHash = destinationHash ?? attested.forwardTxHash ?? savedHash;
  if (mintHash) {
    const receipt = await confirmedReceipt(config.destinationChain,mintHash);
    if (!receipt) return {...facts,state:"destination_pending",destinationHash:mintHash} as const;
    if (receipt.status === "success" && deliveryMint(receipt.logs,source,attested)) {
      return {...facts,state:"delivered",destinationHash:mintHash,received:String(attested.received)} as const;
    }
    if (destinationHash && receipt.status === "success") {
      throw new SetupNotice("That destination receipt does not contain the matching USDC mint.");
    }
  }
  return {...facts,state:"ready_to_mint",message:attested.message,attestation:attested.attestation,
    expiry:attested.expiry} as const;
}

export async function refreshDelivery(owner:Address,sourceHash:Hex,destinationHash?:Hex|null,
  route:DeliveryRoute="base-ethereum",expectedRecipient?:Address) {
  const [previous] = await deliveryHistory(owner,sourceHash,route);
  if (previous && expectedRecipient && !isAddressEqual(previous.recipient,expectedRecipient)) {
    throw new SetupNotice("The saved destination does not match this vault.");
  }
  if (previous?.state === "delivered") return {result:null,delivery:previous};
  const result = await inspectDelivery(owner,sourceHash,destinationHash,previous?.destinationHash,route,expectedRecipient);
  if (result.state === "source_pending" || result.state === "source_failed") return {result,delivery:previous??null};
  const delivery = await recordDelivery(owner,{
    sourceHash:result.sourceHash,recipient:result.recipient,amount:result.amount,maxFee:result.maxFee,state:result.state,
    destinationHash:"destinationHash" in result ? result.destinationHash : null,
    received:result.state === "delivered" ? result.received : null,route,
  },previous);
  return {result,delivery};
}

export async function attachConversionToDelivery(owner:Address,delivery:DeliveryRecord,hash:Hex) {
  if (delivery.conversionHash?.toLowerCase() === hash.toLowerCase()) return delivery;
  const conversion = await availableConversion(owner,hash,delivery.sourceHash);
  if (!conversion || conversion.received !== delivery.amount || delivery.route !== "ethereum-base" ||
      delivery.conversionHash || delivery.state === "source_pending" || delivery.state === "source_failed") return null;
  const chain = deliveryRoutes["ethereum-base"].sourceChain;
  const [swap,burn] = await Promise.all([confirmedReceipt(chain,hash),confirmedReceipt(chain,delivery.sourceHash)]);
  if (!swap || !burn || swap.blockHash.toLowerCase() !== conversion.blockHash.toLowerCase() || burn.status !== "success" ||
      swap.blockNumber > burn.blockNumber ||
      (swap.blockNumber === burn.blockNumber && swap.transactionIndex >= burn.transactionIndex)) return null;
  return linkDeliveryConversion(owner,delivery.sourceHash,hash);
}
