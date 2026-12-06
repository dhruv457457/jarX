import { randomUUID } from "node:crypto";
import { type Address } from "viem";
import { arcWalletRpcUnavailable } from "./arc-relayer";
import { buyerReview, checkBuyer } from "./buyer";
import { conversionQuote } from "./conversion";
import { conversionVenue } from "./conversion-types";
import { getDeliveryQuote } from "./delivery";
import { deliveryCall, deliveryRoutes, type SourceJarRoute } from "./delivery-types";
import { networkClient, tokenBalances } from "./networks";
import { bridgeEconomics, type SettlementDecision, type SettlementPosition } from "./settlement-decision";
import { sourceJarFactory, sourceJars } from "./source-jar";
import { burnSourceJar } from "./source-jar-types";
import { quotePool } from "./swap-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { saveBuyerReview, saveSettlementComparison, treasuryAgent } from "./workspace-store";

const defaultCostBps = 200;
type SourceRoute = "ethereum-base" | "arc-base";
type Holding = Pick<SettlementPosition,"id"|"network"|"holding"|"asset"|"amount"|"decimals"|"block"|"sourceJar"|"wallet"|"action"|"href">;
const noQuote = {expected:null,minimum:null,net:null,circleCap:null,sourceCost:null,expiresAt:null};

function unavailable(holding: Holding,reason: string): SettlementPosition {
  return {...holding,...noQuote,state:"unavailable",reason};
}

async function baseBasket(proof: TreasuryProof): Promise<{position:SettlementPosition;claimable:string|null}> {
  const holding = {
    id:"base-basket",network:"base",holding:"Fee jar",asset:"Basket",amount:null,decimals:6,
    block:null,wallet:false,action:"Sell basket",href:"#basket-sale",
  } as const;
  const buyer = await checkBuyer(proof).catch(()=>null);
  if (!buyer) {
    const vault = await tokenBalances(baseTestId,proof.vault,[testUsdc]).catch(()=>null);
    return {position:unavailable(holding,"Base basket data is unavailable."),claimable:vault?.amounts[0] ?? null};
  }
  const {snapshot,state} = buyer;
  await saveBuyerReview(proof.collector,buyerReview(buyer));
  const verdicts = {
    eligible:"This basket meets the buyer’s resale and margin rules. Proceeds arrive when a buyer pays for the basket.",
    wait:"The buffered resale value falls short of the buyer’s price, costs or minimum margin.",
    empty:"The Base jar is waiting for supported fee tokens.",
    stale:"The Base snapshot is stale. Refresh for current terms.",
    terms_changed:"The current on-chain sale or payout terms need review.",
    quote_unavailable:"The resale quote is unavailable.",
    cost_unavailable:"The buyer’s network cost estimate is unavailable.",
    unfunded:"The selected buyer has insufficient test USDC.",
  };
  return {
    claimable:snapshot.vaultBalance,
    position:{
      ...holding,...noQuote,block:snapshot.block,amount:snapshot.estimate,
      state:state==="eligible" ? "review" : state==="empty" ? "empty" : state==="wait" || state==="unfunded" ? "waiting" : "unavailable",
      reason:verdicts[state],
      expected:state==="empty" ? null : snapshot.payout,minimum:state==="empty" ? null : snapshot.payout,
      net:state==="empty" ? null : snapshot.payout,expiresAt:state==="empty" ? null : buyer.expiresAt*1000,
      buyer:{price:snapshot.total,resale:buyer.conservativeValue,gas:buyer.gasCost},
    },
  };
}

async function sourceGas(route:SourceRoute,owner:Address,call:{to:Address;data:`0x${string}`},reserveBurn:boolean) {
  const client = networkClient(deliveryRoutes[route].sourceChain);
  const [gas,price] = await Promise.all([client.estimateGas({...call,account:owner}),client.getGasPrice()]);
  const wei = (gas*125n/100n+(reserveBurn ? 450_000n : 0n))*price;
  if (wei === 0n) return null;
  return route==="arc-base" ? (wei+999_999_999_999n)/1_000_000_000_000n
    : quotePool(client,conversionVenue,wei,await client.getBlockNumber()).then(amount=>amount+1n);
}

async function directDelivery(proof:TreasuryProof,route:SourceRoute,holding:Holding,costBps:number):Promise<SettlementPosition> {
  const amount = BigInt(holding.amount ?? 0);
  try {
    const quote = await getDeliveryQuote(holding.sourceJar ?? proof.collector,amount,route);
    if (BigInt(quote.balance)<amount) return unavailable(holding,"The balance changed during the check. Refresh the comparison.");
    const cap = BigInt(quote.maxFee);
    const approve = !holding.sourceJar && BigInt(quote.allowance)<amount;
    const call = holding.sourceJar ? burnSourceJar(holding.sourceJar,amount,cap,Math.floor(quote.expiresAt/1000))
      : deliveryCall(approve ? "approve" : "burn",proof.vault,amount,cap,route);
    const hasValue = amount>cap;
    const [gas,blocked] = await Promise.all([
      hasValue ? sourceGas(route,proof.collector,call,approve).catch(()=>null) : null,
      hasValue && route==="arc-base" ? arcWalletRpcUnavailable(proof.collector,call) : false,
    ]);
    const economics = bridgeEconomics({expected:amount,expectedFee:BigInt(quote.estimatedFee),minimum:amount,
      circleCap:cap,sourceCost:gas,costBps});
    return {
      ...holding,...economics,expiresAt:quote.expiresAt,
      state:blocked ? "unavailable" : economics.exceedsLimit ? "waiting" : gas===null ? "unavailable" : "review",
      reason:blocked ? "1Shot’s Arc gas estimator cannot reach its RPC."
        : economics.exceedsLimit ? "Estimated Circle and source costs exceed the settlement cost limit."
        : gas===null ? "Circle returned a quote. A reliable source network cost is unavailable."
        : holding.wallet ? "Choose how much wallet USDC to use. Check the final fee in 1Shot before signing."
        : "Estimated costs meet the limit. Review the delivery and 1Shot fee before signing.",
    };
  } catch {
    return unavailable(holding,"JarX couldn’t verify a current Circle quote for this position.");
  }
}

async function convertAndDeliver(proof:TreasuryProof,holding:Holding,costBps:number):Promise<SettlementPosition> {
  try {
    const quote = await conversionQuote(proof.collector,BigInt(holding.amount!),costBps);
    if (quote.status==="balance") return unavailable(holding,"The WETH balance changed during the check.");
    if (quote.circleFee===null || quote.minimum==="0") return unavailable(holding,"A Uniswap conversion or Circle fee could not be verified.");
    const bridge = await getDeliveryQuote(proof.collector,BigInt(quote.output),"ethereum-base").catch(()=>null);
    const economics = bridgeEconomics({expected:BigInt(quote.output),
      expectedFee:BigInt(bridge?.estimatedFee ?? quote.circleFee),minimum:BigInt(quote.minimum),
      circleCap:BigInt(quote.circleFee),sourceCost:quote.networkBudget===null ? null : BigInt(quote.networkBudget),costBps});
    return {...holding,...economics,expiresAt:Math.min(quote.deadline*1000,bridge?.expiresAt ?? Date.now()+45_000),
      state:economics.exceedsLimit ? "waiting" : quote.networkBudget===null ? "unavailable" : "review",
      reason:economics.exceedsLimit ? "Conversion and delivery costs exceed the settlement limit at this size."
        : quote.networkBudget===null ? "A reliable source network cost is unavailable."
        : "Review the Uniswap conversion, then refresh the Circle quote using the USDC actually received."};
  } catch {
    return unavailable(holding,"The Uniswap conversion or Circle route is unavailable.");
  }
}

async function incoming(proof:TreasuryProof,route:SourceRoute,costBps:number) {
  const {sourceChain,sourceToken} = deliveryRoutes[route];
  const ethereum = route==="ethereum-base";
  const network = ethereum ? "ethereum" : "arc";
  const asset = {id:`${network}-wallet-usdc`,network,holding:"Connected wallet",asset:"USDC",
    amount:null,decimals:6,block:null,wallet:true,action:"Deliver USDC",
    href:ethereum ? "#ethereum-to-base" : "#arc-to-base"} as const;
  const jarRead = sourceJarFactory(route).then(factory=>factory ? sourceJars(factory,proof.collector,proof.vault) : []);
  const [balances,jars] = await Promise.allSettled([
    tokenBalances(sourceChain,proof.collector,ethereum ? [sourceToken,conversionVenue.wrapped] : [sourceToken]),jarRead,
  ]);
  const readings: Promise<SettlementPosition>[] = [];
  if (balances.status==="fulfilled") {
    const {amounts,block} = balances.value;
    if (amounts[0] !== "0") readings.push(directDelivery(proof,route,{...asset,amount:amounts[0],block},costBps));
    if (ethereum && amounts[1] !== "0") readings.push(convertAndDeliver(proof,
      {...asset,id:"ethereum-wallet-weth",asset:"WETH",decimals:18,amount:amounts[1],block,
        action:"Convert and deliver",href:"#conversion-title"},costBps));
    if (readings.length===0) readings.push(Promise.resolve({...asset,...noQuote,amount:"0",block,state:"empty",
      reason:"The connected wallet has no supported balance on this network."}));
  } else {
    readings.push(Promise.resolve(unavailable(asset,"JarX couldn’t read the wallet balance on this network.")));
  }
  if (jars.status==="fulfilled") {
    for (const jar of jars.value.filter(jar=>jar.balance!=="0")) {
      readings.push(directDelivery(proof,route,{...asset,id:`${network}-${jar.address.toLowerCase()}`,
        holding:"Owned fee jar",sourceJar:jar.address,amount:jar.balance,wallet:false},costBps));
    }
  } else {
    readings.push(Promise.resolve(unavailable({...asset,id:`${network}-jars`,holding:"Owned fee jars",wallet:false},
      "The source jar factory or its balances could not be verified.")));
  }
  return Promise.all(readings);
}

export async function compareSettlement(proof:TreasuryProof) {
  const checkedAt = Date.now();
  const {rule} = await treasuryAgent(proof.collector);
  const costBps = rule?.maxCostBps ?? defaultCostBps;
  const [base,ethereum,arc] = await Promise.all([
    baseBasket(proof),incoming(proof,"ethereum-base",costBps),incoming(proof,"arc-base",costBps),
  ]);
  const decision: SettlementDecision = {id:randomUUID(),checkedAt,costBps,policyRevision:rule?.revision ?? null,
    claimable:base.claimable,positions:[base.position,...ethereum,...arc]};
  return saveSettlementComparison(proof.collector,proof.vault,decision);
}

export async function previewSettlementAmount(proof:TreasuryProof,position:SettlementPosition,amount:bigint,costBps:number) {
  if (!position.wallet || position.network==="base" || position.amount===null ||
      amount<=0n || amount>BigInt(position.amount)) return null;
  const {id,network,holding,asset,decimals,wallet,action,href} = position;
  const preview = {id,network,holding,asset,decimals,wallet,action,href,amount:String(amount),block:null};
  return asset==="WETH" ? convertAndDeliver(proof,preview,costBps)
    : directDelivery(proof,network==="arc" ? "arc-base" : "ethereum-base",preview,costBps);
}
