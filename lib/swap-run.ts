import { randomUUID } from "node:crypto";
import {
  encodeFunctionData, erc20Abi, formatUnits, getAddress, isAddress, isAddressEqual, isHash, keccak256, parseEther, parseUnits,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { estimateBaseFees } from "./base-cost";
import { buyerReview, checkBuyer } from "./buyer";
import { buyBasket } from "./buyer-execution";
import { permit2, permitAbi, quoteRecordingSwap, recordingCredit, recordingFactory, recordingFactoryAbi,
  recordingDollar, recordingFee, recordingPoolFee, recordingSwap, recordingTokenNames } from "./recording-pools";
import { swapRouter } from "./swap-types";
import { recordingSwapCount, type RunAllowance, type RunPlan, type SwapRun } from "./swap-run-types";
import { baseClient, SetupNotice } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { saveBuyerReview, withSwapRunLock } from "./workspace-store";

const swapGasLimit = 400_000n;
const approvalGasLimit = 90_000n;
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
      return {token:asset,balance,allowance,permit,required,label:projectDollar ? recordingDollar[1] : "Circle test USDC"};
    })),
  ]);
  const allowances: RunAllowance[] = [];
  for (const {token,balance,allowance,permit,required,label} of funds) {
    if (balance < required) throw new SetupNotice(`The recording trader needs ${formatUnits(required,6)} ${label}.`);
    if (allowance < required) allowances.push({token,label,amount:String(required),kind:"token"});
    if (permit[0] < required || BigInt(permit[1]) < block.timestamp+3600n) {
      allowances.push({token,label,amount:String(required),kind:"permit",expiration:Number(block.timestamp)+7200});
    }
  }
  const {snapshot} = review;
  if (snapshot.total === null || snapshot.payout === null || snapshot.nonce === null ||
      review.gasCost === null || review.settlementGasWei === null) throw new SetupNotice("The basket terms or buyer costs are unavailable. Try again when the quote is ready.");
  const price = BigInt(snapshot.total);
  const buyerCost = BigInt(review.gasCost);
  const expectedFees = fee*BigInt(recordingSwapCount);
  const maxPrice = expectedFees-buyerCost-50_000n;
  let settlementIssue: string | undefined;
  if (price > maxPrice) {
    settlementIssue = `The basket costs ${formatUnits(price,6)} test USDC. This run collects ${formatUnits(expectedFees,6)}. ` +
      (maxPrice > 0n ? `The buyer can pay up to ${formatUnits(maxPrice,6)} after estimated gas and margin.` : "Estimated buyer gas and margin exceed the new fees.");
  } else if (BigInt(snapshot.balance) < price) {
    settlementIssue = `The basket costs ${formatUnits(price,6)} test USDC. The project buyer has ${formatUnits(BigInt(snapshot.balance),6)}.`;
  } else if (buyerEth < BigInt(review.settlementGasWei) || BigInt(review.settlementGasWei) > buyerGasCap) {
    settlementIssue = "The purchase exceeds the project buyer’s Base Sepolia gas balance or limit.";
  }
  const [[fees,l1],minima] = await Promise.all([
    estimateBaseFees(client,block.number),
    Promise.all(pools.map(async pool=>{
      // A five-trade quote tests depth. The minimum below uses the projected marginal output of trade five.
      const net = separateFee ? amount : amount-fee;
      const [four,five] = await Promise.all([4n,5n].map(count=>quoteRecordingSwap(client,pool,net*count,block.number,input)));
      const minimum = (five-four)*98n/100n;
      if (minimum <= 0n) throw new SetupNotice("One recording pool has insufficient test liquidity.");
      if (!allowances.length) {
        const data = recordingSwap(trader,proof.jar,pool,amount,minimum,block.timestamp+300n,input);
        const gas = await client.estimateGas({account:trader,to:swapRouter,data});
        if (gas*12n/10n > swapGasLimit) throw new SetupNotice("A recording pool exceeds the per-swap gas budget.");
      }
      return String(minimum);
    })),
  ]);
  const estimatedGas = fees && l1 !== null ? (fees.maxFeePerGas*swapGasLimit+l1)*BigInt(recordingSwapCount)
    + (fees.maxFeePerGas*approvalGasLimit+l1)*BigInt(allowances.length) : null;
  if (estimatedGas === null || estimatedGas > swapGasCap || eth < estimatedGas) {
    throw new SetupNotice("The trader’s Base Sepolia gas estimate exceeds its balance or recording budget.");
  }
  return {trader,buyer,jar:proof.jar,vault:proof.vault,pools,amount:String(amount),fee:String(fee),
    minimum:minima,price:String(price),payout:snapshot.payout,gasCap:String(swapGasCap),buyerGasCap:String(buyerGasCap),
    releaseNonce:snapshot.nonce,estimatedGas:String(estimatedGas),buyerCost:String(buyerCost),
    ...(separateFee ? {inputToken:input} : {}),settlementIssue,allowances};
}

export function visibleSwapRun(run: SwapRun | null) {
  if (!run) return null;
  const {pending,...view} = run;
  return {...view,pendingHash:pending?.hash,pendingApproval:Boolean(pending?.approval)};
}
export type SwapRunView = NonNullable<ReturnType<typeof visibleSwapRun>>;

function approvalCall(approval: RunAllowance) {
  const amount = BigInt(approval.amount);
  return approval.kind === "token"
    ? {to:approval.token,data:encodeFunctionData({abi:erc20Abi,functionName:"approve",args:[permit2,amount]})}
    : {to:permit2,data:encodeFunctionData({abi:permitAbi,functionName:"approve",
      args:[approval.token,swapRouter,amount,approval.expiration!]})};
}

async function minedSwapAtNonce(client: ReturnType<typeof baseClient>, address: Address, nonce: number, fromBlock: bigint) {
  const safe = await client.getBlock({blockTag:"safe"});
  let low = fromBlock, high = safe.number;
  while (low < high) {
    const middle = (low+high)/2n;
    if (await client.getTransactionCount({address,blockNumber:middle}) > nonce) high = middle;
    else low = middle+1n;
  }
  if (low > safe.number) return null;
  const block = await client.getBlock({blockNumber:low,includeTransactions:true});
  const transaction = block.transactions.find(tx=>tx.nonce === nonce && isAddressEqual(tx.from,address));
  return transaction ? client.getTransactionReceipt({hash:transaction.hash}) : null;
}

export async function changeSwapRun(config: Config, proof: TreasuryProof, action: "start" | "advance" | "stop", id?: string, reviewed?: unknown) {
  return withSwapRunLock(proof.collector,config.trader.address,async (previous,save)=>{
    if (action === "start") {
      if (previous && (previous.state === "running" || previous.state === "waiting" || previous.pending)) return previous;
      if ((previous?.id ?? null) !== (id ?? null)) throw new SetupNotice("The latest run changed. Review the next batch again.");
      const plan = await planSwapRun(config,proof);
      if (reviewed !== planKey(plan)) throw new SetupNotice("The reviewed swap terms changed. Get a fresh preflight.");
      const run: SwapRun = {id:randomUUID(),state:"running",plan,trades:[],spentGas:"0",startedAt:Date.now()};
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
      if (run.plan.settlementIssue) {
        run.state = "collected";
        run.reason = "Fees reached your jar. Review the basket for a separate sale.";
        await save(run);
        return run;
      }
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
    const approval = run.plan.allowances?.[run.approvals?.length ?? 0];
    const poolIndex = index % run.plan.pools.length;
    const pool = run.plan.pools[poolIndex], amount = BigInt(run.plan.amount), minimum = BigInt(run.plan.minimum[poolIndex]);
    const pending = run.pending;
    if (pending) {
      let receipt = await client.getTransactionReceipt({hash:pending.hash}).catch(error=>{
        if (error instanceof Error && error.name === "TransactionReceiptNotFoundError") return null;
        throw error;
      });
      if (!receipt) {
        const nonce = await client.getTransactionCount({address:config.trader.address,blockTag:"safe"});
        if (nonce > pending.nonce) {
          const from = pending.fromBlock ?? run.trades.at(-1)?.block ?? proof.block;
          receipt = await minedSwapAtNonce(client,config.trader.address,pending.nonce,BigInt(from));
          if (!receipt) throw new SetupNotice("The trader’s nonce was used. JarX couldn’t verify its receipt yet. Resume to check again.");
        } else {
          await client.sendRawTransaction({serializedTransaction:pending.raw}).catch(()=>undefined);
          return run;
        }
      }
      const head = await client.getBlockNumber({cacheTime:0});
      if (head <= receipt.blockNumber) return run;
      const block = await client.getBlock({blockNumber:receipt.blockNumber});
      if (block.hash !== receipt.blockHash) return run;
      const trade = pending.approval ? null : recordingCredit(receipt,config.trader.address,proof.jar,pool,amount,minimum,run.plan.inputToken);
      const tx = pending.approval && receipt.status === "success" ? await client.getTransaction({hash:receipt.transactionHash}) : null;
      const approved = pending.approval && tx?.to && isAddressEqual(tx.from,config.trader.address) &&
        isAddressEqual(tx.to,pending.approval.to) && tx.input === pending.approval.data;
      delete run.pending;
      if (trade || approved) {
        if (trade) run.trades.push({...trade,time:Number(block.timestamp)});
        else (run.approvals ??= []).push(receipt.transactionHash);
        const settledGas = receipt.gasUsed*receipt.effectiveGasPrice+(receipt.l1Fee ?? 0n);
        const reservedGas = BigInt(pending.gasBudget);
        run.spentGas = String(BigInt(run.spentGas)+(settledGas > reservedGas ? settledGas : reservedGas));
        run.state = run.stop ? "stopped" : "running";
        delete run.reason;
      } else {
        run.state = "failed";
        run.reason = (pending.approval ? "The allowance transaction did not match the approved plan. Receipt "
          : "The swap reverted or its jar credit did not match the plan. Receipt ") + receipt.transactionHash;
      }
      await save(run);
      return run;
    }
    const block = await client.getBlock();
    if (approval?.expiration && BigInt(approval.expiration) <= block.timestamp) {
      throw new SetupNotice("The reviewed allowance expired. Stop the run and review a fresh batch.");
    }
    const call = approval ? approvalCall(approval) : {to:swapRouter,
      data:recordingSwap(config.trader.address,proof.jar,pool,amount,minimum,block.timestamp+300n,run.plan.inputToken)};
    const [[fees,l1],gasEstimate,nonce] = await Promise.all([
      estimateBaseFees(client,block.number),
      client.estimateGas({account:config.trader.address,...call}),
      client.getTransactionCount({address:config.trader.address,blockTag:"pending"}),
    ]);
    const gas = gasEstimate*12n/10n;
    const budget = fees && l1 !== null ? fees.maxFeePerGas*gas+l1 : null;
    if (!fees || budget === null || gas > (approval ? approvalGasLimit : swapGasLimit) || BigInt(run.spentGas)+budget > BigInt(run.plan.gasCap)) {
      throw new SetupNotice("The next transaction exceeds the remaining gas budget. Check again when costs fall.");
    }
    const raw = await config.trader.signTransaction({type:"eip1559",chainId:baseTestId,...call,nonce,gas,
      maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas,value:0n});
    run.pending = {raw,hash:keccak256(raw),nonce,gasBudget:String(budget),fromBlock:String(block.number),
      ...(approval ? {approval:call} : {})};
    await save(run);
    await client.sendRawTransaction({serializedTransaction:raw}).catch(()=>undefined);
    return run;
  });
}

export function planKey(plan: RunPlan) {
  return JSON.stringify([plan.trader,plan.buyer,plan.jar,plan.vault,plan.pools.map(pool=>pool.address),plan.amount,
    plan.inputToken ?? testUsdc,plan.minimum,plan.price,plan.payout,plan.releaseNonce,plan.gasCap,plan.buyerGasCap,
    Boolean(plan.settlementIssue),plan.allowances?.map(({token,kind,amount})=>[token,kind,amount]) ?? []]);
}
