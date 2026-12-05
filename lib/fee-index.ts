import {erc20Abi,getAbiItem,isAddressEqual,type Address,type Hex} from "viem";
import {inspect} from "./inspect";
import {networkClient} from "./networks";
import {released,verifyRelease} from "./settlement";
import {verifyTreasurySwap} from "./swap-chain";
import {feeAsset,swapVenues,type SwapVenue} from "./swap-types";
import type {Source,TreasuryProof} from "./treasury-types";
import {feeCheckpoint,recordPayout,recordSwap,saveFeeWindow,workspaceState,type JarCredit} from "./workspace-store";

const transfer = getAbiItem({abi:erc20Abi,name:"Transfer"});
const overlap = 8n;
const providerRanges = new Map<number,bigint>();

function providerRange(error:unknown) {
  if (!(error instanceof Error) || !("details" in error) || typeof error.details!=="string") return null;
  const match = /up to a ([1-9]\d{0,5}) block range/i.exec(error.details);
  return match ? BigInt(match[1]) : null;
}

export async function indexFees(proof:TreasuryProof) {
  const {sources} = await workspaceState(proof.collector);
  const results = await Promise.allSettled(swapVenues.map(async venue=>{
    const targets = new Map<Address,boolean>();
    if (venue.chain === proof.chainId) targets.set(proof.jar,true);
    else targets.set(proof.collector,false);
    const saved = (sources as Source[]).filter(source=>source.kind==="jar" && source.chain===venue.chain).slice(0,12);
    for (const source of saved) {
      if (Array.from(targets.keys()).some(address=>isAddressEqual(address,source.address))) continue;
      const info = await inspect(String(venue.chain),source.address,"jar");
      if (info.owner && isAddressEqual(proof.collector,info.owner)) targets.set(source.address,true);
    }
    for (const [target,jar] of targets) await scanDestination(proof,venue,target,jar);
  }));
  return swapVenues.filter((_,index)=>results[index].status==="rejected").map(venue=>venue.network);
}

async function scanDestination(proof:TreasuryProof,venue:SwapVenue,destination:Address,jar:boolean) {
  const owner = proof.collector;
  const client = networkClient(venue.chain);
  const [chain,head,previous] = await Promise.all([client.getChainId(),client.getBlockNumber(),feeCheckpoint(owner,venue.chain,destination)]);
  if (chain!==venue.chain) throw new Error("Wrong fee network.");
  const safe = head-8n;
  if (safe<0n) return;
  const initial = safe>512n ? safe-512n : 0n;
  const begin = previous===undefined ? initial : BigInt(previous);
  if (begin>safe) return;
  const from = previous!==undefined && begin>=overlap ? begin-overlap : begin;
  let through = safe < begin+511n ? safe : begin+511n;
  let limit = providerRanges.get(venue.chain);
  if (limit && through>=from+limit*12n) through = from+limit*12n-1n;
  let credits:JarCredit[] = [];
  const swaps = new Set<Hex>();
  let releases:Hex[] = [];
  for (;;) {
    const anchor = await client.getBlock({blockNumber:through});
    try {
      const chunkSize = limit ?? through-from+1n;
      async function readRange(first:bigint) {
        const end = first+chunkSize-1n;
        const range = {fromBlock:first,toBlock:end<through ? end : through,strict:true} as const;
        return Promise.all([
          client.getLogs({event:transfer,args:jar ? {to:destination} : {from:venue.router,to:destination},
            ...(!jar ? {address:feeAsset(venue).address} : {}),...range}),
          venue.chain===proof.chainId && isAddressEqual(destination,proof.jar)
            ? client.getLogs({address:proof.releaser,event:released,...range}) : [],
        ]);
      }
      const starts:bigint[] = [];
      for (let start=from;start<=through;start+=chunkSize) starts.push(start);
      const windows:Awaited<ReturnType<typeof readRange>>[] = [];
      for (let offset=0;offset<starts.length;offset+=3) {
        windows.push(...await Promise.all(starts.slice(offset,offset+3).map(readRange)));
      }
      if ((await client.getBlock({blockNumber:through})).hash!==anchor.hash) throw new Error("Fee block changed.");
      const logs = windows.flatMap(([logs])=>logs);
      const payments = windows.flatMap(([,payments])=>payments);
      credits = logs.filter(log=>!log.removed && log.args.value>0n).map(log=>{
        if (isAddressEqual(log.args.from,venue.router) && isAddressEqual(log.address,feeAsset(venue).address)) swaps.add(log.transactionHash);
        return {hash:log.transactionHash,index:log.logIndex,block:String(log.blockNumber),blockHash:log.blockHash,token:log.address,amount:String(log.args.value)};
      });
      releases = [...new Set(payments.map(log=>log.transactionHash))];
      break;
    } catch (error) {
      const reported = providerRange(error);
      if (reported && (!limit || reported<limit)) {
        limit = reported;
        providerRanges.set(venue.chain,limit);
        if (through>=from+limit*12n) through = from+limit*12n-1n;
        continue;
      }
      if (through===begin) throw error;
      through = begin+(through-begin)/2n;
    }
  }
  for (const hash of swaps) {
    const result = await verifyTreasurySwap({collector:owner,jar:destination},hash,venue);
    if (result.status==="pending") throw new Error("Waiting for a canonical fee receipt.");
    if (result.status==="confirmed") await recordSwap(owner,result.evidence,venue.chain);
  }
  for (const hash of releases) {
    const result = await verifyRelease(proof,hash);
    if (result.status==="pending") throw new Error("Waiting for a canonical release receipt.");
    if (result.status==="confirmed") await recordPayout(owner,"release",hash,result);
  }
  await saveFeeWindow(owner,venue.chain,destination,previous,from,through,credits);
}
