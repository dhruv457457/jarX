import {erc20Abi,isAddressEqual,parseEventLogs,TransactionReceiptNotFoundError,type Address,type Hex} from "viem";
import {conversionRouter,conversionVenue,type ConversionQuote,type ConversionReceipt} from "./conversion-types";
import {getDeliveryQuote} from "./delivery";
import {tokenMessenger} from "./delivery-types";
import {networkClient} from "./networks";
import {quotePool} from "./swap-chain";
import {poolSwapEvent} from "./swap-types";

export async function conversionQuote(owner:Address,amount:bigint,limitBps:number):Promise<ConversionQuote> {
  const {chain,wrapped,outputToken} = conversionVenue;
  const client = networkClient(chain);
  const [head,actualChain] = await Promise.all([client.getBlock(),client.getChainId()]);
  if (actualChain !== chain) throw new Error("Ethereum Sepolia is unavailable.");
  const [balance,allowance,output,gasPrice,bridgeAllowance] = await Promise.all([
    client.readContract({address:wrapped,abi:erc20Abi,functionName:"balanceOf",args:[owner],blockNumber:head.number}),
    client.readContract({address:wrapped,abi:erc20Abi,functionName:"allowance",args:[owner,conversionRouter],blockNumber:head.number}),
    quotePool(client,conversionVenue,amount,head.number),
    client.getGasPrice().catch(()=>null),
    client.readContract({address:outputToken,abi:erc20Abi,functionName:"allowance",args:[owner,tokenMessenger],blockNumber:head.number}),
  ]);
  const minimum = output*995n/1000n;
  // Budget for both approvals if needed, the swap and the Circle burn. Wallet quotes are separate.
  const gasUnits = 650_000n+(allowance<amount ? 80_000n : 0n)+(bridgeAllowance<minimum ? 80_000n : 0n);
  const [bridge,networkBudget] = await Promise.all([
    minimum ? getDeliveryQuote(owner,minimum,"ethereum-base").catch(()=>null) : null,
    gasPrice ? quotePool(client,conversionVenue,gasPrice*gasUnits*2n,head.number).then(quote=>quote+1n).catch(()=>null) : null,
  ]);
  const circleFee = bridge ? BigInt(bridge.maxFee) : null;
  const status = balance<amount ? "balance" : !minimum || circleFee===null || networkBudget===null ? "unavailable"
    : (circleFee+networkBudget)*10_000n>minimum*BigInt(limitBps) || circleFee+networkBudget>=minimum ? "cost" : "review";
  return {amount:String(amount),output:String(output),minimum:String(minimum),allowance:String(allowance),balance:String(balance),
    deadline:Number(head.timestamp)+240,circleFee:circleFee?.toString()??null,networkBudget:networkBudget?.toString()??null,status};
}

export async function verifyConversion(owner:Address,hash:Hex,kind:"approve"|"convert",amount?:bigint,minimum=1n) {
  const {chain,wrapped,outputToken,pool} = conversionVenue;
  const client = networkClient(chain);
  if (await client.getChainId() !== chain) throw new Error("Ethereum Sepolia is unavailable.");
  const receipt = await client.getTransactionReceipt({hash}).catch(error=>{
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0})<=receipt.blockNumber ||
      (await client.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash) return {status:"pending"};
  if (receipt.status !== "success") return {status:"reverted"};
  if (kind==="approve") {
    const approval = parseEventLogs({abi:erc20Abi,eventName:"Approval",logs:receipt.logs,strict:true}).some(event=>
      isAddressEqual(event.address,wrapped) && isAddressEqual(event.args.owner,owner) &&
      isAddressEqual(event.args.spender,conversionRouter) && event.args.value===amount);
    return {status:approval ? "confirmed" : "unverified"};
  }
  // A relayer can submit the outer transaction. The pool and token logs identify the wallet that paid and received.
  const swap = parseEventLogs({abi:[poolSwapEvent],logs:receipt.logs,strict:true}).filter(event=>
    isAddressEqual(event.address,pool) && isAddressEqual(event.args.sender,conversionRouter) && isAddressEqual(event.args.recipient,owner));
  const transfers = parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs:receipt.logs,strict:true});
  const same = (a:Address,b:Address)=>isAddressEqual(a,b);
  const paid = transfers.filter(event=>same(event.address,wrapped)&&same(event.args.from,owner)&&same(event.args.to,pool));
  const credits = transfers.filter(event=>same(event.address,outputToken)&&same(event.args.from,pool)&&same(event.args.to,owner));
  const inputIsToken0 = wrapped.toLowerCase() < outputToken.toLowerCase();
  const input = swap[0] && (inputIsToken0 ? swap[0].args.amount0 : swap[0].args.amount1);
  const output = swap[0] && -(inputIsToken0 ? swap[0].args.amount1 : swap[0].args.amount0);
  if (swap.length!==1 || input<=0n || (amount!==undefined && input!==amount) || output<minimum ||
      paid.length!==1 || paid[0].args.value!==input || credits.length!==1 || credits[0].args.value!==output) {
    return {status:"unverified"};
  }
  const evidence:ConversionReceipt = {hash:receipt.transactionHash,block:String(receipt.blockNumber),blockHash:receipt.blockHash,
    index:receipt.transactionIndex,amount:String(input),received:String(output)};
  return {status:"confirmed",received:evidence.received,evidence};
}
