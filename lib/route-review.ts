import {erc20Abi,formatEther,formatUnits,isAddressEqual,type Address} from "viem";
import {arcUsdc} from "./arc-swap";
import {arcWalletRpcUnavailable} from "./arc-relayer";
import {conversionQuote} from "./conversion";
import {getDeliveryQuote} from "./delivery";
import {deliveryCall} from "./delivery-types";
import {networkClient} from "./networks";
import {feeAsset,swapVenue,swapVenues,weth} from "./swap-types";
import {baseTestId,testUsdc,type TreasuryProof} from "./treasury-types";
import {feeCheckpoint,indexedFees} from "./workspace-store";

type ReviewLine = {name:string;href:string;state:string;detail:string};

async function balance(chain:number,token:Address,owner:Address) {
  const client = networkClient(chain);
  if (await client.getChainId()!==chain) throw new Error("Wrong review network.");
  return client.readContract({address:token,abi:erc20Abi,functionName:"balanceOf",args:[owner]});
}

export async function routeReview(proof:TreasuryProof) {
  const owner = proof.collector;
  const [arc,ethereum,indexed,coverage] = await Promise.all([
    reviewArc(owner,proof.vault),
    reviewEthereum(owner),
    indexedFees(owner),
    Promise.all(swapVenues.map(async venue=>{
      const checkpoint = await feeCheckpoint(owner,venue.chain,venue.chain===baseTestId ? proof.jar : owner);
      return {network:venue.network,block:checkpoint ? String(BigInt(checkpoint)-1n) : null};
    })),
  ]);
  const candidates = indexed.filter(item=>{
    const venue = swapVenue(item.chain);
    if (!venue) return false;
    const sourceAsset = feeAsset(venue).address;
    if (item.chain===baseTestId && isAddressEqual(item.destination,proof.jar)) {
      return ![testUsdc,weth].some(token=>isAddressEqual(token,item.token));
    }
    return !isAddressEqual(item.destination,owner) ||
      ![sourceAsset,venue.outputToken].some(token=>isAddressEqual(token,item.token));
  }).slice(0,8);
  const review = (await Promise.all(candidates.map(async item=>{
    const venue = swapVenue(item.chain)!;
    const held = await balance(item.chain,item.token,item.destination).catch(()=>null);
    return held===0n ? null : {
      ...item,network:venue.network,href:venue.explorer+"/tx/"+item.hash,
      reason:held===null ? "Token balance could not be verified."
        : isAddressEqual(feeAsset(venue).address,item.token) ? "Held in a separate jar. Review its releaser before moving funds."
          : "Token has no supported route. Review the contract and liquidity.",
    };
  }))).filter(item=>item!==null);
  return {routes:[...ethereum,arc],coverage,review};
}

async function reviewEthereum(owner:Address):Promise<ReviewLine[]> {
  const venue = swapVenues[1];
  const base = {name:"Ethereum Sepolia → Base",href:"#ethereum-to-base"};
  try {
    const [weth,usdc] = await Promise.all([
      balance(venue.chain,venue.wrapped,owner),balance(venue.chain,venue.outputToken,owner),
    ]);
    if (!weth && !usdc) return [{...base,state:"Waiting",detail:"No WETH or USDC is held in this wallet on Ethereum Sepolia."}];
    const checks = await Promise.all([
      usdc ? reviewUsdc(owner,usdc,"ethereum-base").then(delivery=>({...base,...delivery,
        name:"Ethereum Sepolia USDC → Base",detail:`${formatUnits(usdc,6)} test USDC in your wallet. ${delivery.detail}`}))
        .catch(()=>({...base,name:"Ethereum Sepolia USDC → Base",state:"Unavailable",detail:"Circle’s quote could not be checked."})) : null,
      weth ? reviewWeth(owner,weth).then(conversion=>({...base,...conversion,name:"Ethereum Sepolia WETH → USDC",href:"#conversion-title"})) : null,
    ]);
    return checks.filter(check=>check!==null);
  } catch {
    return [{...base,state:"Unavailable",detail:"The Ethereum Sepolia balances could not be checked."}];
  }
}

async function reviewWeth(owner:Address,amount:bigint) {
  const held = `${formatEther(amount)} test WETH in your wallet.`;
  const quote = await conversionQuote(owner,amount,200).catch(()=>null);
  if (quote?.status==="review") return {state:"Review",detail:held+" The conversion and bridge estimate meets the 2% review threshold."};
  if (quote?.status==="cost") return {state:"Waiting",detail:held+" The conversion and bridge estimate exceeds the 2% threshold."};
  if (quote?.status==="balance") return {state:"Waiting",detail:"The WETH balance changed. Refresh to review it again."};
  return {state:"Unavailable",detail:held+" JarX could not verify a usable conversion and bridge estimate."};
}

async function reviewArc(owner:Address,vault:Address) {
  const base = {name:"Arc Testnet → Base",href:"#arc-to-base"};
  try {
    const usdc = await balance(swapVenues[2].chain,arcUsdc,owner);
    return {...base,...await reviewUsdc(owner,usdc,"arc-base",vault)};
  } catch {
    return {...base,state:"Unavailable",detail:"The Arc balance or Circle quote could not be checked."};
  }
}

async function reviewUsdc(owner:Address,amount:bigint,route:"ethereum-base"|"arc-base",vault?:Address) {
  if (!amount) return {state:"Waiting",detail:"No test USDC is available in this wallet."};
  const quote = await getDeliveryQuote(owner,amount,route);
  if (BigInt(quote.balance)<amount) return {state:"Waiting",detail:"The wallet balance changed. Refresh to review it again."};
  const exceeds = BigInt(quote.maxFee)*10_000n>amount*200n;
  if (!exceeds && vault && route==="arc-base") {
    const kind = BigInt(quote.allowance)<amount ? "approve" : "burn";
    if (await arcWalletRpcUnavailable(owner,deliveryCall(kind,vault,amount,BigInt(quote.maxFee),route))) {
      return {state:"Unavailable",detail:"1Shot’s Arc gas estimator cannot reach its RPC."};
    }
  }
  return {state:exceeds ? "Waiting" : "Review",detail:exceeds
    ? "The maximum Circle fee exceeds the 2% review threshold."
    : `The Circle fee cap is ${formatUnits(BigInt(quote.maxFee),6)} test USDC. Review 1Shot charges separately.`};
}
