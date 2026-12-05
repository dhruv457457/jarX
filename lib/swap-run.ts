import { randomUUID } from "node:crypto";
import {
  erc20Abi, formatUnits, getAddress, isAddress, isAddressEqual, isHash, keccak256, parseEther, parseUnits,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { estimateBaseFees } from "./base-cost";
import { buyerReview, checkBuyer } from "./buyer";
import { buyBasket } from "./buyer-execution";
import { permit2, permitAbi, quoteRecordingSwap, recordingCredit, recordingFactory, recordingFactoryAbi,
  recordingDollar, recordingFee, recordingPoolFee, recordingSwap, recordingTokenNames } from "./recording-pools";
import { swapRouter } from "./swap-types";
import { recordingSwapCount, type RunPlan, type SwapRun } from "./swap-run-types";
import { baseClient, SetupNotice } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { saveBuyerReview, withSwapRunLock } from "./workspace-store";

const swapGasLimit = 400_000n;
const buyerGasCap = parseEther("0.002");
const swapGasCap = parseEther("0.01");

export function recordingConfig(owner: Address) {
  const {JARX_RECORDING_OWNER, JARX_RECORDING_TRADER_KEY, JARX_RECORDING_BUYER_KEY, JARX_RECORDING_TOKENS,
    JARX_RECORDING_USDC_PER_SWAP, JARX_RECORDING_INPUT_TOKEN} = process.env;
  if (JARX_RECORDING_OWNER?.toLowerCase() !== owner.toLowerCase() || !JARX_RECORDING_TRADER_KEY ||
      !JARX_RECORDING_BUYER_KEY || !JARX_RECORDING_TOKENS || !JARX_RECORDING_USDC_PER_SWAP) return null;
  const tokens = JARX_RECORDING_TOKENS.split(",").map(value=>value.trim());
  if (tokens.length !== 2 || !tokens.every(token=>isAddress(token,{strict:false})) ||
      isAddressEqual(tokens[0] as Address,tokens[1] as Address) ||
      !/^\d{1,3}(\.\d{1,6})?$/.test(JARX_RECORDING_USDC_PER_SWAP) ||
      !isHash(JARX_RECORDING_TRADER_KEY) || !isHash(JARX_RECORDING_BUYER_KEY)) return null;
  if (JARX_RECORDING_INPUT_TOKEN && !isAddress(JARX_RECORDING_INPUT_TOKEN,{strict:false})) return null;
  const input = JARX_RECORDING_INPUT_TOKEN ? getAddressToken(JARX_RECORDING_INPUT_TOKEN) : testUsdc;
  if (tokens.some(token=>isAddressEqual(token as Address,input) || isAddressEqual(token as Address,testUsdc))) return null;
  const amount = parseUnits(JARX_RECORDING_USDC_PER_SWAP,6);
  const trader = privateKeyToAccount(JARX_RECORDING_TRADER_KEY);
  const buyer = privateKeyToAccount(JARX_RECORDING_BUYER_KEY);
  if (!recordingFee(amount) || isAddressEqual(buyer.address,trader.address) ||
      isAddressEqual(buyer.address,owner) || isAddressEqual(trader.address,owner)) return null;
  return {trader,buyer,amount,input,tokens:tokens.map(getAddressToken)};
}

function getAddressToken(token: string) { return getAddress(token.toLowerCase()); }
type Config = NonNullable<ReturnType<typeof recordingConfig>>;

export async function planSwapRun(config: Config, proof: TreasuryProof): Promise<RunPlan> {
  const client = baseClient();
  const chain = await client.getChainId();
  if (chain !== baseTestId || proof.chainId !== baseTestId) throw new SetupNotice("Switch the recording RPC to Base Sepolia.");
  const trader = config.trader.address, buyer = config.buyer.address, {amount,input} = config;
  const separateFee = !isAddressEqual(input,testUsdc);
  const gross = amount * BigInt(recordingSwapCount);
  const fee = recordingFee(amount);
  const [block, pools, review, eth, buyerEth, funds] = await Promise.all([
    client.getBlock(),
    Promise.all(config.tokens.map(async (token,index)=>{
      const [address,symbol,decimals] = await Promise.all([
        client.readContract({address:recordingFactory,abi:recordingFactoryAbi,functionName:"getPool",args:[input,token,recordingPoolFee]}),
        client.readContract({address:token,abi:erc20Abi,functionName:"symbol"}),
        client.readContract({address:token,abi:erc20Abi,functionName:"decimals"}),
      ]);
      if (symbol !== recordingTokenNames[index][1] || decimals !== 6) throw new SetupNotice("Verify the configured JarX test tokens.");
      return {address,token,symbol};
    })),
    checkBuyer(proof,buyer,true),
    client.getBalance({address:trader}),
    client.getBalance({address:buyer}),
    Promise.all((separateFee ? [input,testUsdc] : [testUsdc]).map(async asset=>{
      const [balance,allowance,permit,symbol,decimals] = await Promise.all([
        client.readContract({address:asset,abi:erc20Abi,functionName:"balanceOf",args:[trader]}),
        client.readContract({address:asset,abi:erc20Abi,functionName:"allowance",args:[trader,permit2]}),
        client.readContract({address:permit2,abi:permitAbi,functionName:"allowance",args:[trader,asset,swapRouter]}),
        client.readContract({address:asset,abi:erc20Abi,functionName:"symbol"}),
        client.readContract({address:asset,abi:erc20Abi,functionName:"decimals"}),
      ]);
      const projectDollar = !isAddressEqual(asset,testUsdc);
      if (decimals !== 6 || (projectDollar && symbol !== recordingDollar[1])) {
        throw new SetupNotice("Verify the configured JarX Test Dollar.");
      }
      const required = projectDollar || !separateFee ? gross : fee*BigInt(recordingSwapCount);
      return {balance,allowance,permit,required,label:projectDollar ? recordingDollar[1] : "Circle test USDC"};
    })),
  ]);
  for (const {balance,allowance,permit,required,label} of funds) {
    if (balance < required) throw new SetupNotice(`The recording trader needs ${formatUnits(required,6)} ${label}.`);
    if (allowance < required || permit[0] < required || BigInt(permit[1]) < block.timestamp+3600n) {
      throw new SetupNotice("Refresh the recording trader’s scoped Permit2 allowance for "+label+".");
    }
  }
  const {snapshot} = review;
  if (snapshot.total === null || snapshot.payout === null || snapshot.nonce === null ||
      review.gasCost === null || review.settlementGasWei === null) throw new SetupNotice("The basket terms or buyer costs are unavailable. Try again when the quote is ready.");
  const price = BigInt(snapshot.total);
  const buyerCost = BigInt(review.gasCost);
  if (BigInt(snapshot.balance) < price || buyerEth < BigInt(review.settlementGasWei) || BigInt(review.settlementGasWei) > buyerGasCap) {
    throw new SetupNotice("The separate basket buyer needs more test USDC or gas within its configured budget.");
  }
  const expectedFees = fee*BigInt(recordingSwapCount);
  const requiredFees = price+buyerCost+50_000n;
  if (expectedFees < requiredFees) {
    throw new SetupNotice(`This run expects ${formatUnits(expectedFees,6)} test USDC in fees. The buyer needs at least ${formatUnits(requiredFees,6)} to cover the basket price, gas and margin.`);
  }
  const [[fees,l1],minima] = await Promise.all([
    estimateBaseFees(client,block.number),
    Promise.all(pools.map(async pool=>{
      // A five-trade quote tests depth. The minimum below uses the projected marginal output of trade five.
      const net = separateFee ? amount : amount-fee;
      const [four,five] = await Promise.all([4n,5n].map(count=>quoteRecordingSwap(client,pool,net*count,block.number,input)));
      const minimum = (five-four)*98n/100n;
      if (minimum <= 0n) throw new SetupNotice("One recording pool has insufficient test liquidity.");
      const data = recordingSwap(trader,proof.jar,pool,amount,minimum,block.timestamp+300n,input);
      const gas = await client.estimateGas({account:trader,to:swapRouter,data});
      if (gas*12n/10n > swapGasLimit) throw new SetupNotice("A recording pool exceeds the per-swap gas budget.");
      return String(minimum);
    })),
  ]);
  const estimatedGas = fees && l1 !== null ? (fees.maxFeePerGas*swapGasLimit+l1)*BigInt(recordingSwapCount) : null;
  if (estimatedGas === null || estimatedGas > swapGasCap || eth < estimatedGas) {
    throw new SetupNotice("The trader’s Base Sepolia gas estimate exceeds its balance or recording budget.");
  }
  return {trader,buyer,jar:proof.jar,vault:proof.vault,pools,amount:String(amount),fee:String(fee),
    minimum:minima,price:String(price),payout:snapshot.payout,gasCap:String(swapGasCap),buyerGasCap:String(buyerGasCap),
    releaseNonce:snapshot.nonce,estimatedGas:String(estimatedGas),buyerCost:String(buyerCost),
    ...(separateFee ? {inputToken:input} : {})};
}

export function visibleSwapRun(run: SwapRun | null) {
  if (!run) return null;
  const {pending,...view} = run;
  return {...view,pendingHash:pending?.hash};
}
export type SwapRunView = NonNullable<ReturnType<typeof visibleSwapRun>>;

export async function changeSwapRun(config: Config, proof: TreasuryProof, action: "start" | "advance" | "stop", id?: string, reviewed?: unknown) {
  return withSwapRunLock(proof.collector,config.trader.address,async (previous,save)=>{
    if (action === "start") {
      if (previous && (previous.state === "running" || previous.state === "waiting" || previous.pending)) return previous;
      const plan = await planSwapRun(config,proof);
      if (reviewed !== planKey(plan)) throw new SetupNotice("The reviewed swap terms changed. Get a fresh preflight.");
      const run: SwapRun = {id:randomUUID(),state:"running",plan,trades:[],spentGas:"0"};
      await save(run);
      return run;
    }
    if (!previous || previous.id !== id || !["running","waiting"].includes(previous.state)) return previous;
    const run = previous;
    if (!isAddressEqual(run.plan.jar,proof.jar) || !isAddressEqual(run.plan.vault,proof.vault) ||
        !isAddressEqual(run.plan.trader,config.trader.address) || !isAddressEqual(run.plan.buyer,config.buyer.address)) {
      throw new SetupNotice("Restore this run’s trader, buyer and treasury to continue.");
    }
    if (action === "stop") {
      run.stop = true;
      if (!run.pending) run.state = "stopped";
      run.reason = run.pending ? "Tracking the last signed swap." : undefined;
      await save(run);
      return run;
    }
    const client = baseClient();
    if (await client.getChainId() !== baseTestId) throw new SetupNotice("The recording RPC must be Base Sepolia.");
    const index = run.trades.length;
    if (index === recordingSwapCount) {
      const decision = await checkBuyer(proof,config.buyer.address,true);
      await saveBuyerReview(proof.collector,buyerReview(decision));
      if (decision.snapshot.nonce === run.plan.releaseNonce && decision.state !== "eligible") {
        run.state = "waiting";
        run.reason = `Buyer decision: ${decision.state.replaceAll("_"," ")}. JarX will recheck the basket.`;
      } else {
        await buyBasket(proof,config.buyer,{maxUsdc:BigInt(run.plan.price),maxGas:BigInt(run.plan.buyerGasCap),onlyUsdc:true,
          expectedNonce:run.plan.releaseNonce,async onCredit(hash,amount) {
            run.state = "settled";
            run.releaseHash = hash;
            run.credit = amount;
            delete run.reason;
            await save(run);
          }});
      }
      await save(run);
      return run;
    }
    const poolIndex = index % run.plan.pools.length;
    const pool = run.plan.pools[poolIndex], amount = BigInt(run.plan.amount), minimum = BigInt(run.plan.minimum[poolIndex]);
    const pending = run.pending;
    if (pending) {
      const receipt = await client.getTransactionReceipt({hash:pending.hash}).catch(error=>{
        if (error instanceof Error && error.name === "TransactionReceiptNotFoundError") return null;
        throw error;
      });
      if (!receipt) {
        const nonce = await client.getTransactionCount({address:config.trader.address,blockTag:"safe"});
        if (nonce > pending.nonce) {
          delete run.pending;
          run.state = "failed";
          run.reason = "Another transaction used the recording trader’s nonce. Check the submitted hash before restarting.";
          await save(run);
        } else {
          await client.sendRawTransaction({serializedTransaction:pending.raw}).catch(()=>undefined);
        }
        return run;
      }
      const head = await client.getBlockNumber({cacheTime:0});
      if (head <= receipt.blockNumber || (await client.getBlock({blockNumber:receipt.blockNumber})).hash !== receipt.blockHash) return run;
      const trade = recordingCredit(receipt,config.trader.address,proof.jar,pool,amount,minimum,run.plan.inputToken);
      delete run.pending;
      if (trade) {
        run.trades.push(trade);
        run.spentGas = String(BigInt(run.spentGas)+BigInt(pending.gasBudget));
        run.state = run.stop ? "stopped" : "running";
        delete run.reason;
      } else {
        run.state = "failed";
        run.reason = "The swap reverted or its jar credit did not match the plan. Receipt " + pending.hash;
      }
      await save(run);
      return run;
    }
    const block = await client.getBlock();
    const data = recordingSwap(config.trader.address,proof.jar,pool,amount,minimum,block.timestamp+300n,run.plan.inputToken);
    const [[fees,l1],gasEstimate,nonce] = await Promise.all([
      estimateBaseFees(client,block.number),
      client.estimateGas({account:config.trader.address,to:swapRouter,data}),
      client.getTransactionCount({address:config.trader.address,blockTag:"pending"}),
    ]);
    const gas = gasEstimate*12n/10n;
    const budget = fees && l1 !== null ? fees.maxFeePerGas*gas+l1 : null;
    if (!fees || budget === null || gas > swapGasLimit || BigInt(run.spentGas)+budget > BigInt(run.plan.gasCap)) {
      throw new SetupNotice("The next swap exceeds the remaining gas budget. Check again when costs fall.");
    }
    const raw = await config.trader.signTransaction({type:"eip1559",chainId:baseTestId,to:swapRouter,data,nonce,gas,
      maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas,value:0n});
    run.pending = {raw,hash:keccak256(raw),nonce,gasBudget:String(budget)};
    await save(run);
    await client.sendRawTransaction({serializedTransaction:raw}).catch(()=>undefined);
    return run;
  });
}

export function planKey(plan: RunPlan) {
  return JSON.stringify([plan.trader,plan.buyer,plan.jar,plan.vault,plan.pools.map(pool=>pool.address),plan.amount,
    plan.inputToken ?? testUsdc,plan.minimum,plan.price,plan.payout,plan.releaseNonce,plan.gasCap,plan.buyerGasCap]);
}
