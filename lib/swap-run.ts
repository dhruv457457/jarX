import { randomUUID } from "node:crypto";
import {
  encodeFunctionData, erc20Abi, formatUnits, getAddress, isAddress, isAddressEqual, isHash, keccak256, parseEther, parseUnits,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {arcTestId,arcUsdc,arcUsdcScale,arcVenue} from "./arc-swap";
import { estimateBaseFees } from "./base-cost";
import { buyerReview, checkBuyer } from "./buyer";
import { buyBasket } from "./buyer-execution";
import { arcRecordingCall, arcRecordingCredit, arcRecordingPool, permit2, permitAbi, quoteRecordingSwap, recordingCredit, recordingNetworks, recordingFactoryAbi,
  recordingDollar, recordingFee, recordingPoolFee, recordingSwap, recordingTokenNames } from "./recording-pools";
import { getDeliveryQuote } from "./delivery";
import { sepoliaId, type SourceJarRoute } from "./delivery-types";
import { managedFeePortfolio } from "./managed-jar";
import { verifiedSourceJar } from "./source-jar";
import { networkClient } from "./networks";
import { quotePool } from "./swap-chain";
import { recordingSwapCount, type RecordingChain, type RunAllowance, type RunPlan, type SwapRun, type V3RecordingChain } from "./swap-run-types";
import { baseClient, SetupNotice } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { saveBuyerReview, withSwapRunLock } from "./workspace-store";

const swapGasLimit = 400_000n;
const approvalGasLimit = 90_000n;
const buyerGasCap = parseEther("0.002");
const swapGasCap = parseEther("0.01");
const arcGasCap = parseEther("0.25");

type Config = {chain:typeof arcTestId;trader:ReturnType<typeof privateKeyToAccount>;amount:bigint} | ({
  trader: ReturnType<typeof privateKeyToAccount>;
  amount: bigint;
  input: Address;
  tokens: Address[];
} & ({chain:typeof baseTestId;buyer:ReturnType<typeof privateKeyToAccount>} | {chain:typeof sepoliaId}));

export function recordingConfig(owner: Address,chain:RecordingChain=baseTestId):Config | null {
  const incoming = chain === sepoliaId;
  const env = process.env;
  if (env.JARX_RECORDING_OWNER?.toLowerCase() !== owner.toLowerCase()) return null;
  if (chain === arcTestId) {
    const key = env.JARX_ARC_RECORDING_TRADER_KEY;
    const amountText = env.JARX_ARC_RECORDING_AMOUNT ?? "5";
    if (!key || !isHash(key) || !/^\d{1,3}(\.\d{1,6})?$/.test(amountText)) return null;
    const amount = parseUnits(amountText,6), trader = privateKeyToAccount(key);
    return recordingFee(amount) && !isAddressEqual(trader.address,owner) ? {chain,trader,amount} : null;
  }
  const traderKey = incoming ? env.JARX_ETH_RECORDING_TRADER_KEY : env.JARX_RECORDING_TRADER_KEY;
  const buyerKey = env.JARX_RECORDING_BUYER_KEY;
  const addresses = incoming ? env.JARX_ETH_RECORDING_TOKENS : env.JARX_RECORDING_TOKENS;
  const inputAddress = incoming ? env.JARX_ETH_RECORDING_INPUT_TOKEN : env.JARX_RECORDING_INPUT_TOKEN;
  const amountText = incoming ? env.JARX_ETH_RECORDING_AMOUNT : env.JARX_RECORDING_USDC_PER_SWAP;
  const {usdc} = recordingNetworks[chain];
  if (!traderKey || !addresses || !amountText ||
      (incoming ? !inputAddress : !buyerKey || !isHash(buyerKey))) return null;
  const tokens = addresses.split(",").map(value=>value.trim());
  if (tokens.length !== 2 || !tokens.every(token=>isAddress(token,{strict:false})) ||
      isAddressEqual(tokens[0] as Address,tokens[1] as Address) ||
      !/^\d{1,3}(\.\d{1,6})?$/.test(amountText) || !isHash(traderKey)) return null;
  if (inputAddress && !isAddress(inputAddress,{strict:false})) return null;
  const input = inputAddress ? getAddressToken(inputAddress) : usdc;
  if (tokens.some(token=>isAddressEqual(token as Address,input) || isAddressEqual(token as Address,usdc))) return null;
  const amount = parseUnits(amountText,6);
  const trader = privateKeyToAccount(traderKey);
  const common = {trader,amount,input,tokens:tokens.map(getAddressToken)};
  if (!recordingFee(amount) || isAddressEqual(trader.address,owner)) return null;
  if (incoming) return {...common,chain:sepoliaId};
  if (!buyerKey || !isHash(buyerKey)) return null;
  const buyer = privateKeyToAccount(buyerKey);
  if (isAddressEqual(buyer.address,trader.address) || isAddressEqual(buyer.address,owner)) return null;
  return {...common,chain:baseTestId,buyer};
}

function getAddressToken(token: string) { return getAddress(token.toLowerCase()); }

async function runGas(client:ReturnType<typeof networkClient>,chain:RecordingChain,blockNumber:bigint) {
  return chain === baseTestId ? estimateBaseFees(baseClient(),blockNumber)
    : [await client.estimateFeesPerGas().catch(()=>null),0n] as const;
}

async function bridgeTerms(jar:Address,expectedFees:bigint,route:SourceJarRoute) {
  const quote = await getDeliveryQuote(jar,expectedFees,route).catch(()=>null);
  return quote ? {bridgeFee:quote.maxFee} : {};
}

async function planArcRun(trader:Address,jar:Address,vault:Address,amount:bigint,client:ReturnType<typeof networkClient>):Promise<RunPlan> {
  const count = BigInt(recordingSwapCount);
  const fee = recordingFee(amount), input = (amount-fee)*arcUsdcScale;
  const [block,balance,bridge] = await Promise.all([client.getBlock(),client.getBalance({address:trader}),bridgeTerms(jar,fee*count,"arc-base")]);
  const [[fees],before,after] = await Promise.all([runGas(client,arcTestId,block.number),
    quotePool(client,arcVenue,input*(count-1n),block.number),quotePool(client,arcVenue,input*count,block.number)]);
  const minimum = (after-before)*98n/100n;
  if (minimum<=0n) throw new SetupNotice("The Arc pool has insufficient liquidity for this batch.");
  const estimatedGas = fees ? fees.maxFeePerGas*swapGasLimit*count : null;
  if (estimatedGas===null || estimatedGas>arcGasCap || balance<amount*arcUsdcScale*count+estimatedGas) {
    throw new SetupNotice("The Arc project trader needs enough test USDC for the batch input and its gas budget.");
  }
  const gas = await client.estimateGas({account:trader,...arcRecordingCall(trader,jar,amount,minimum,block.timestamp+300n)});
  if (gas*12n/10n>swapGasLimit) throw new SetupNotice("The Arc swap exceeds the per-swap gas budget.");
  return {chain:arcTestId,trader,jar,vault,pools:[arcRecordingPool],amount:String(amount),fee:String(fee),
    minimum:[String(minimum)],gasCap:String(arcGasCap),estimatedGas:String(estimatedGas),...bridge};
}

export async function planSwapRun(config: Config, proof: TreasuryProof,selectedJar?:Address,
  destination?:"auto" | "hold"): Promise<RunPlan> {
  const {chain,amount} = config;
  const client = networkClient(chain);
  if (await client.getChainId() !== chain || proof.chainId !== baseTestId) throw new SetupNotice("Verify the recording network and Base treasury.");
  const managed = chain === baseTestId && destination ? await managedFeePortfolio(proof.collector,proof) : null;
  if (chain === baseTestId && destination && !managed)
    throw new SetupNotice("Create the managed jars before routing Base fees into them.");
  const jar = chain === baseTestId
    ? managed ? (destination === "hold" ? managed.holdJar : managed.settleJar) : proof.jar
    : selectedJar;
  if (!jar || (chain !== baseTestId && !await verifiedSourceJar(proof.collector,proof.vault,jar,chain===arcTestId ? "arc-base" : "ethereum-base"))) {
    throw new SetupNotice(`Choose an ${chain===arcTestId ? "Arc" : "Ethereum"} jar owned by this wallet and linked to your Base vault.`);
  }
  const trader = config.trader.address;
  if (config.chain===arcTestId) return planArcRun(trader,jar,proof.vault,amount,client);
  const {input} = config;
  const {usdc,router,factory} = recordingNetworks[config.chain];
  const separateFee = !isAddressEqual(input,usdc);
  const gross = amount * BigInt(recordingSwapCount);
  const fee = recordingFee(amount);
  const expectedFees = fee*BigInt(recordingSwapCount);
  const [block, pools, settlement, eth, funds] = await Promise.all([
    client.getBlock(),
    Promise.all(config.tokens.map(async (token,index)=>{
      const [address,symbol,decimals] = await Promise.all([
        client.readContract({address:factory,abi:recordingFactoryAbi,functionName:"getPool",args:[input,token,recordingPoolFee]}),
        client.readContract({address:token,abi:erc20Abi,functionName:"symbol"}),
        client.readContract({address:token,abi:erc20Abi,functionName:"decimals"}),
      ]);
      if (symbol !== recordingTokenNames[index][1] || decimals !== 6) throw new SetupNotice("Verify the configured JarX test tokens.");
      return {address,token,symbol};
    })),
    config.chain === baseTestId ? managed ? {chain:baseTestId as typeof baseTestId,managed:destination!}
      : baseRunSettlement(config.buyer.address,proof,expectedFees)
      : bridgeTerms(jar,expectedFees,"ethereum-base").then(terms=>({chain:sepoliaId,...terms} as const)),
    client.getBalance({address:trader}),
    Promise.all((separateFee ? [input,usdc] : [usdc]).map(async asset=>{
      const [balance,allowance,permit,symbol,decimals] = await Promise.all([
        client.readContract({address:asset,abi:erc20Abi,functionName:"balanceOf",args:[trader]}),
        client.readContract({address:asset,abi:erc20Abi,functionName:"allowance",args:[trader,permit2]}),
        client.readContract({address:permit2,abi:permitAbi,functionName:"allowance",args:[trader,asset,router]}),
        client.readContract({address:asset,abi:erc20Abi,functionName:"symbol"}),
        client.readContract({address:asset,abi:erc20Abi,functionName:"decimals"}),
      ]);
      const projectDollar = !isAddressEqual(asset,usdc);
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
  const [[fees,l1],minima] = await Promise.all([
    runGas(client,chain,block.number),
    Promise.all(pools.map(async pool=>{
      // A five-trade quote tests depth. The minimum below uses the projected marginal output of trade five.
      const net = separateFee ? amount : amount-fee;
      const [four,five] = await Promise.all([4n,5n].map(count=>quoteRecordingSwap(client,pool,net*count,block.number,input,config.chain)));
      const minimum = (five-four)*98n/100n;
      if (minimum <= 0n) throw new SetupNotice("One recording pool has insufficient test liquidity.");
      if (!allowances.length) {
        const data = recordingSwap(trader,jar,pool,amount,minimum,block.timestamp+300n,input,config.chain);
        const gas = await client.estimateGas({account:trader,to:router,data});
        if (gas*12n/10n > swapGasLimit) throw new SetupNotice("A recording pool exceeds the per-swap gas budget.");
      }
      return String(minimum);
    })),
  ]);
  const estimatedGas = fees && l1 !== null ? (fees.maxFeePerGas*swapGasLimit+l1)*BigInt(recordingSwapCount)
    + (fees.maxFeePerGas*approvalGasLimit+l1)*BigInt(allowances.length) : null;
  if (estimatedGas === null || estimatedGas > swapGasCap || eth < estimatedGas) {
    throw new SetupNotice("The trader’s gas estimate exceeds its balance or recording budget on this network.");
  }
  return {...settlement,trader,jar,vault:proof.vault,pools,amount:String(amount),fee:String(fee),
    minimum:minima,gasCap:String(swapGasCap),estimatedGas:String(estimatedGas),
    ...(separateFee ? {inputToken:input} : {}),allowances};
}

async function baseRunSettlement(buyer:Address,proof:TreasuryProof,expectedFees:bigint) {
  const [review,buyerEth] = await Promise.all([checkBuyer(proof,buyer,true),baseClient().getBalance({address:buyer})]);
  const {snapshot} = review;
  if (snapshot.total === null || snapshot.payout === null || snapshot.nonce === null ||
      review.gasCost === null || review.settlementGasWei === null) throw new SetupNotice("The basket terms or buyer costs are unavailable. Try again when the quote is ready.");
  const price = BigInt(snapshot.total), buyerCost = BigInt(review.gasCost);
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
  return {chain:baseTestId as typeof baseTestId,buyer,price:String(price),payout:snapshot.payout,buyerGasCap:String(buyerGasCap),
    releaseNonce:snapshot.nonce,buyerCost:String(buyerCost),settlementIssue};
}

export function visibleSwapRun(run: SwapRun | null) {
  if (!run) return null;
  const {pending,...view} = run;
  return {...view,pendingHash:pending?.hash,pendingApproval:Boolean(pending?.approval)};
}
export type SwapRunView = NonNullable<ReturnType<typeof visibleSwapRun>>;

function approvalCall(approval: RunAllowance,chain:V3RecordingChain) {
  const amount = BigInt(approval.amount);
  return approval.kind === "token"
    ? {to:approval.token,data:encodeFunctionData({abi:erc20Abi,functionName:"approve",args:[permit2,amount]})}
    : {to:permit2,data:encodeFunctionData({abi:permitAbi,functionName:"approve",
      args:[approval.token,recordingNetworks[chain].router,amount,approval.expiration!]})};
}

async function minedSwapAtNonce(client: ReturnType<typeof networkClient>, address: Address, nonce: number, fromBlock: bigint) {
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

export async function changeSwapRun(config: Config, proof: TreasuryProof, action: "start" | "advance" | "stop", id?: string,
  reviewed?: unknown,selectedJar?:Address,destination?:"auto" | "hold"):Promise<SwapRun|null> {
  return withSwapRunLock(proof.collector,config.trader.address,async (previous,save)=>{
    if (action === "start") {
      if (previous && (previous.state === "running" || previous.state === "waiting" || previous.pending)) return previous;
      if ((previous?.id ?? null) !== (id ?? null)) throw new SetupNotice("The latest run changed. Review the next batch again.");
      const plan = await planSwapRun(config,proof,selectedJar,destination);
      if (reviewed !== planKey(plan)) throw new SetupNotice("The reviewed swap terms changed. Get a fresh preflight.");
      const run: SwapRun = {id:randomUUID(),state:"running",plan,trades:[],spentGas:"0",startedAt:Date.now()};
      await save(run);
      return run;
    }
    if (!previous || previous.id !== id || !["running","waiting"].includes(previous.state)) return previous;
    const run = previous, plan = run.plan;
    const chain = plan.chain ?? baseTestId;
    if (config.chain !== chain || !isAddressEqual(plan.vault,proof.vault) || !isAddressEqual(plan.trader,config.trader.address) ||
        ("buyer" in plan && (config.chain!==baseTestId || !isAddressEqual(plan.jar,proof.jar) ||
          !isAddressEqual(plan.buyer,config.buyer.address))) ||
        ("managed" in plan && (config.chain!==baseTestId || isAddressEqual(plan.jar,proof.jar)))) {
      throw new SetupNotice("Restore this run’s trader, buyer and treasury to continue.");
    }
    if (action === "stop") {
      run.stop = true;
      if (!run.pending) run.state = "stopped";
      run.reason = run.pending ? "Tracking the last signed swap." : undefined;
      await save(run);
      return run;
    }
    const client = networkClient(chain);
    if (await client.getChainId() !== chain) throw new SetupNotice("Verify the selected recording network.");
    const index = run.trades.length;
    if (index === recordingSwapCount) {
      if (!("buyer" in plan) || plan.settlementIssue) {
        run.state = "collected";
        run.reason = "managed" in plan
          ? plan.managed === "auto"
            ? "Fees reached your auto-settle jar. The managed worker settles eligible USDC to your vault."
            : "Fees reached your hold jar. No operator transfer is permitted from this jar."
          : !("buyer" in plan) ? "Fees reached your source jar. Review delivery to your Base vault."
            : "Fees reached your jar. Review the basket for a separate sale.";
        await save(run);
        return run;
      }
      if (config.chain !== baseTestId) throw new SetupNotice("Check the Base buyer configuration.");
      const decision = await checkBuyer(proof,config.buyer.address,true);
      await saveBuyerReview(proof.collector,buyerReview(decision));
      if (decision.snapshot.nonce === plan.releaseNonce && decision.state !== "eligible") {
        run.state = "waiting";
        run.reason = `Buyer decision: ${decision.state.replaceAll("_"," ")}. JarX will recheck the basket.`;
      } else {
        await buyBasket(proof,config.buyer,{maxUsdc:BigInt(plan.price),maxGas:BigInt(plan.buyerGasCap),onlyUsdc:true,
          expectedNonce:plan.releaseNonce,async onCredit(hash,amount) {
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
      const trade = pending.approval ? null : chain===arcTestId
        ? arcRecordingCredit(receipt,config.trader.address,plan.jar,amount,minimum)
        : recordingCredit(receipt,config.trader.address,plan.jar,pool,amount,minimum,plan.inputToken,chain);
      const tx = pending.approval && receipt.status === "success" ? await client.getTransaction({hash:receipt.transactionHash}) : null;
      const approved = pending.approval && tx?.to && isAddressEqual(tx.from,config.trader.address) &&
        isAddressEqual(tx.to,pending.approval.to) && tx.input === pending.approval.data;
      delete run.pending;
      if (trade || approved) {
        if (trade) run.trades.push({...trade,time:Number(block.timestamp)});
        else (run.approvals ??= []).push(receipt.transactionHash);
        const l1Fee = "l1Fee" in receipt ? receipt.l1Fee ?? 0n : 0n;
        const settledGas = receipt.gasUsed*receipt.effectiveGasPrice+l1Fee;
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
    const deadline = block.timestamp+300n;
    const call = chain===arcTestId ? arcRecordingCall(config.trader.address,plan.jar,amount,minimum,deadline)
      : approval ? {...approvalCall(approval,chain),value:0n}
        : {to:recordingNetworks[chain].router,value:0n,data:recordingSwap(config.trader.address,plan.jar,pool,amount,minimum,deadline,plan.inputToken,chain)};
    const [[fees,l1],gasEstimate,nonce] = await Promise.all([
      runGas(client,chain,block.number),
      client.estimateGas({account:config.trader.address,...call}),
      client.getTransactionCount({address:config.trader.address,blockTag:"pending"}),
    ]);
    const gas = gasEstimate*12n/10n;
    const budget = fees && l1 !== null ? fees.maxFeePerGas*gas+l1 : null;
    if (!fees || budget === null || gas > (approval ? approvalGasLimit : swapGasLimit) || BigInt(run.spentGas)+budget > BigInt(run.plan.gasCap)) {
      throw new SetupNotice("The next transaction exceeds the remaining gas budget. Check again when costs fall.");
    }
    const raw = await config.trader.signTransaction({type:"eip1559",chainId:chain,...call,nonce,gas,
      maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas});
    run.pending = {raw,hash:keccak256(raw),nonce,gasBudget:String(budget),fromBlock:String(block.number),
      ...(approval ? {approval:{to:call.to,data:call.data}} : {})};
    await save(run);
    await client.sendRawTransaction({serializedTransaction:raw}).catch(()=>undefined);
    return run;
  });
}

export function planKey(plan: RunPlan) {
  const baseTerms = "buyer" in plan ? [plan.buyer,plan.price,plan.payout,plan.releaseNonce,plan.buyerGasCap] : [];
  return JSON.stringify([plan.chain ?? baseTestId,plan.trader,plan.jar,plan.vault,plan.pools.map(pool=>pool.address),plan.amount,
    "managed" in plan ? plan.managed : "",
    plan.inputToken ?? (plan.chain===arcTestId ? arcUsdc : recordingNetworks[plan.chain ?? baseTestId].usdc),plan.minimum,plan.gasCap,baseTerms,
    Boolean(plan.settlementIssue),plan.allowances?.map(({token,kind,amount})=>[token,kind,amount]) ?? []]);
}
