import {
  encodeFunctionData, erc20Abi, isAddressEqual, keccak256, parseAbi, parseEventLogs, TransactionReceiptNotFoundError,
  type Hex, type PrivateKeyAccount, type TransactionReceipt,
} from "viem";
import { estimateBaseFees } from "./base-cost";
import { buyerGas, buyerMinimumMargin } from "./buyer";
import { quoteWeth } from "./swap-chain";
import { swapPool, swapVenues, weth } from "./swap-types";
import { baseClient } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import type { BuyerIntent } from "./workspace-store";

const router = "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4";
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns(uint256)",
  "function multicall(uint256 deadline,bytes[] data) payable returns(bytes[])",
]);

export type BuyerResaleLot = {
  releaseHash:Hex; weth:string; usdc:string; previousWeth:string;
  price:string; purchaseGas:string; gasCap:string; spentGas:string;
  pending?:{kind:"approve"|"swap";hash:Hex;raw:Hex;nonce:number;deadline:number;minimum:string;gasBudget:string};
  saleHash?:Hex; received?:string; holdReason?:string;
};
export type BuyerResaleActivity = {state:"open"|"sold"|"retained_usdc";releaseHash:Hex;saleHash:Hex|null;
  weth:string;received:string|null;holdReason:string|null;pending:boolean};
type Store = {updateResale:(lot:BuyerResaleLot,state:"open"|"sold"|"retained_usdc")=>Promise<void>};

export async function acquiredBasket(proof:TreasuryProof,buyer:PrivateKeyAccount,receipt:TransactionReceipt,
  resale:NonNullable<NonNullable<BuyerIntent["release"]>["resale"]>):Promise<BuyerResaleLot> {
  const credits = parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs:receipt.logs,strict:true}).filter(log=>
    isAddressEqual(log.args.from,proof.jar) && isAddressEqual(log.args.to,buyer.address));
  const sum = (token:typeof weth)=>credits.filter(log=>isAddressEqual(log.address,token))
    .reduce((total,log)=>total+log.args.value,0n);
  const wrapped = sum(weth);
  const balance = wrapped > 0n ? await baseClient().readContract({address:weth,abi:erc20Abi,functionName:"balanceOf",
    args:[buyer.address],blockNumber:receipt.blockNumber}) : 0n;
  if (balance < wrapped) throw new Error("The buyer moved acquired WETH before inventory was recorded.");
  return {...resale,releaseHash:receipt.transactionHash,weth:String(wrapped),usdc:String(sum(testUsdc)),
    previousWeth:String(balance-wrapped),spentGas:"0"};
}

export async function resellBasket(lot:BuyerResaleLot,account:PrivateKeyAccount,store:Store,allowedGas:bigint) {
  const client = baseClient();
  const amount = BigInt(lot.weth);
  const hold = async (reason:string)=>{
    await store.updateResale({...lot,holdReason:reason},"open");
    return {kind:"held" as const,hash:lot.releaseHash,reason};
  };
  if (amount===0n) {
    await store.updateResale({...lot,received:lot.usdc},"retained_usdc");
    return {kind:"retained_usdc" as const,hash:lot.releaseHash,received:lot.usdc};
  }

  async function settlePending(pending:NonNullable<BuyerResaleLot["pending"]>) {
    const receipt = await client.getTransactionReceipt({hash:pending.hash}).catch(error=>{
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    });
    if (!receipt) {
      if (await client.getTransactionCount({address:account.address,blockTag:"safe"})>pending.nonce) {
        // Hold for manual reconciliation when the finalized nonce moved without the saved receipt.
        return hold("The buyer nonce changed. Reconcile the recorded transaction before retrying.");
      }
      if (pending.kind==="swap" && Date.now()/1000>=pending.deadline) {
        return hold("The submitted quote expired. Reconcile the saved transaction before retrying.");
      }
      await client.sendRawTransaction({serializedTransaction:pending.raw}).catch(()=>undefined);
      return {kind:"resale_pending" as const,hash:pending.hash};
    }
    if (await client.getBlockNumber({cacheTime:0})<=receipt.blockNumber ||
        (await client.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash) {
      return {kind:"resale_pending" as const,hash:pending.hash};
    }
    const next = {...lot,pending:undefined,spentGas:String(BigInt(lot.spentGas)+BigInt(pending.gasBudget))};
    if (receipt.status!=="success") {
      const reason = "The resale step reverted. The buyer still holds the lot.";
      await store.updateResale({...next,holdReason:reason},"open");
      return {kind:"held" as const,hash:lot.releaseHash,reason};
    }
    if (pending.kind==="approve") {
      await store.updateResale(next,"open");
      return {kind:"resale_approval" as const,hash:pending.hash};
    }
    const transfers = parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs:receipt.logs,strict:true});
    const debit = transfers.find(log=>isAddressEqual(log.address,weth) && isAddressEqual(log.args.from,account.address) &&
      isAddressEqual(log.args.to,swapPool) && log.args.value===amount);
    const credit = transfers.find(log=>isAddressEqual(log.address,testUsdc) && isAddressEqual(log.args.from,swapPool) &&
      isAddressEqual(log.args.to,account.address) && log.args.value>=BigInt(pending.minimum));
    if (!debit || !credit) return hold("The resale receipt requires review before any further trade.");
    const received = String(credit.args.value+BigInt(lot.usdc));
    await store.updateResale({...next,saleHash:pending.hash,received},"sold");
    return {kind:"resold" as const,hash:pending.hash,received};
  }

  if (lot.pending) return settlePending(lot.pending);
  const [head,chain] = await Promise.all([client.getBlock(),client.getChainId()]);
  if (chain!==baseTestId || Math.abs(Number(head.timestamp)-Date.now()/1000)>90) {
    return hold("The Base Sepolia price snapshot is stale.");
  }
  const [quote,[fees,l1],balance,allowance] = await Promise.all([
    quoteWeth(client,amount,head.number).catch(()=>null),estimateBaseFees(client,head.number),
    client.readContract({address:weth,abi:erc20Abi,functionName:"balanceOf",args:[account.address],blockNumber:head.number}),
    client.readContract({address:weth,abi:erc20Abi,functionName:"allowance",args:[account.address,router],blockNumber:head.number}),
  ]);
  if (balance < BigInt(lot.previousWeth)+amount) return hold("The recorded WETH lot is no longer available in the buyer wallet.");
  if (quote===null || !fees || l1===null) return hold("A fresh resale or network fee quote is unavailable.");
  const needsApproval = allowance!==amount;
  const remainingGas = (needsApproval ? buyerGas.approve*fees.maxFeePerGas+l1 : 0n)+buyerGas.resale*fees.maxFeePerGas+l1;
  const totalGas = BigInt(lot.purchaseGas)+BigInt(lot.spentGas)+remainingGas;
  const originalCap = BigInt(lot.gasCap);
  if (totalGas>originalCap || totalGas>allowedGas || await client.getBalance({address:account.address})<remainingGas) {
    return hold("The resale exceeds the buyer’s network fee budget.");
  }
  const gasInUsdc = await quoteWeth(client,totalGas,head.number).catch(()=>null);
  const minimum = quote*99n/100n;
  if (gasInUsdc===null || minimum===0n || minimum+BigInt(lot.usdc)<BigInt(lot.price)+gasInUsdc+1n+buyerMinimumMargin) {
    return hold("The fresh quote falls below the buyer’s minimum proceeds after costs.");
  }
  const deadline = Number(head.timestamp)+90;
  const swap = encodeFunctionData({abi:routerAbi,functionName:"exactInputSingle",args:[{
    tokenIn:weth, tokenOut:testUsdc, fee:swapVenues[0].poolFee, recipient:account.address,
    amountIn:amount, amountOutMinimum:minimum, sqrtPriceLimitX96:0n,
  }]});
  const [to,data,gas] = needsApproval ? [weth,encodeFunctionData({
    abi:erc20Abi,functionName:"approve",args:[router,amount],
  }),buyerGas.approve] as const : [router,encodeFunctionData({
    abi:routerAbi,functionName:"multicall",args:[BigInt(deadline),[swap]],
  }),buyerGas.resale] as const;
  const [used,nonce] = await Promise.all([
    client.estimateGas({account:account.address,to,data}).catch(()=>null),
    client.getTransactionCount({address:account.address,blockTag:"pending"}),
  ]);
  if (used===null || used>gas || Date.now()/1000>=deadline) return hold("The exact resale step could not be verified at the current quote.");
  const raw = await account.signTransaction({type:"eip1559",chainId:baseTestId,to,data,value:0n,gas,nonce,
    maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas});
  const pending = {kind:needsApproval ? "approve" as const : "swap" as const,hash:keccak256(raw),raw,nonce,deadline,
    minimum:String(minimum),gasBudget:String(gas*fees.maxFeePerGas+l1)};
  await store.updateResale({...lot,pending,holdReason:undefined},"open");
  await client.sendRawTransaction({serializedTransaction:raw}).catch(()=>undefined);
  // The next tick or CLI invocation verifies the saved transaction. Persisting
  // the signed payload before send also permits an identical safe rebroadcast.
  return {kind:"resale_pending" as const,hash:pending.hash};
}
