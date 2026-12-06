import {encodeFunctionData,erc20Abi,getAbiItem,isAddressEqual,keccak256,parseEventLogs,parseEther,parseTransaction,TransactionReceiptNotFoundError,type Address,type PrivateKeyAccount} from "viem";
import {estimateBaseFees} from "./base-cost";
import {managedSnapshot,type ManagedDeployment} from "./managed-jar";
import {assessManagedJar} from "./managed-jar-policy";
import {managedJarAbi,type ManagedJarActionRecord,type ManagedJarReport} from "./managed-jar-types";
import {managedDepositEvidence,managedReceipts,managedReports,saveManagedReports,withManagedOperator,type ManagedIntent} from "./managed-jar-store";
import {feeCheckpoint,saveFeeWindow} from "./workspace-store";
import {baseTestId,testUsdc,type TreasuryProof} from "./treasury-types";
const transfer = getAbiItem({abi:erc20Abi,name:"Transfer"});
const gasCap = parseEther("0.002");
const checkedAt = ()=>new Date().toISOString();

function settlementData(owner:Address,amount:bigint,revision:bigint,sequence:bigint,deadline:number) {
  return encodeFunctionData({abi:managedJarAbi,functionName:"settle",args:[owner,amount,revision,sequence,deadline]});
}

async function canRetireDroppedIntent({client,operator}:ManagedDeployment,intent:ManagedIntent) {
  const finalized=await client.getBlock({blockTag:"finalized"});
  // The signed call must be past its deadline even at a finalized block.
  if (finalized.timestamp<BigInt(intent.deadline)) return false;
  const [finalizedNonce,latestNonce,pendingNonce]=await Promise.all([
    client.getTransactionCount({address:operator,blockNumber:finalized.number}),
    client.getTransactionCount({address:operator,blockTag:"latest"}),
    client.getTransactionCount({address:operator,blockTag:"pending"}),
  ]);
  // Keep the original intent if its nonce was mined or is still in the mempool.
  return finalizedNonce===intent.nonce && latestNonce===intent.nonce && pendingNonce===intent.nonce;
}

const pause=(milliseconds:number)=>new Promise(resolve=>setTimeout(resolve,milliseconds));
function rateLimited(error:unknown) {
  const message=error instanceof Error ? `${error.message} ${String(error.cause ?? "")}` : String(error);
  return /429|too many requests|rate limit/i.test(message);
}

async function indexJar(deployment:ManagedDeployment,owner:Address,jar:Address,created:bigint,head:bigint) {
  const {client}=deployment;
  const checkpoint=await feeCheckpoint(owner,baseTestId,jar);
  const next=checkpoint===undefined ? created : BigInt(checkpoint);
  const safe=head-8n;
  if (next>safe) return {indexedThrough:checkpoint===undefined ? null : String(next-1n),scanComplete:checkpoint!==undefined && next>safe};
  // Leave time for the current balance and settlement check.
  const from=next-8n>created ? next-8n : created;
  let through=next+127n<safe ? next+127n : safe;
  let throttled=0;
  if (process.env.JARX_DEBUG_SCAN==="1") console.log("SCAN",owner,jar,String(next),String(from),String(through),String(safe));
  for (;;) {
    let logs;
    try {
      const anchor=await client.getBlock({blockNumber:through});
      // Small windows allow RPCs with limited log ranges to serve this scan.
      logs=await client.getLogs({event:transfer,args:{to:jar},fromBlock:from,toBlock:through,strict:true});
      if ((await client.getBlock({blockNumber:through})).hash!==anchor.hash) throw new Error("Fee scan changed.");
    } catch(error) {
      if (rateLimited(error) && throttled<2) {
        throttled+=1;
        await pause(500*throttled);
        continue;
      }
      if (rateLimited(error) || through===next) throw error;
      through=next+(through-next)/2n;
      continue;
    }
    await saveFeeWindow(owner,baseTestId,jar,checkpoint,from,through,logs.filter(log=>!log.removed && log.args.value>0n).map(log=>({
      hash:log.transactionHash,index:log.logIndex,block:String(log.blockNumber),blockHash:log.blockHash,token:log.address,amount:String(log.args.value),
    })));
    break;
  }
  const saved=await feeCheckpoint(owner,baseTestId,jar);
  return {indexedThrough:saved===undefined ? null : String(BigInt(saved)-1n),scanComplete:saved!==undefined && BigInt(saved)>safe};
}

export type ManagedCheckSummary = {owner:Address;state:ManagedJarReport["state"];reason:string;balance:string|null};
export async function checkManagedOwner(deployment:ManagedDeployment,proof:TreasuryProof,account:PrivateKeyAccount):Promise<ManagedCheckSummary|null> {
  const {client,factory,operator}=deployment; const owner=proof.collector;
  if (!isAddressEqual(account.address,operator)) throw new Error("Managed operator mismatch.");
  let checked=false;
  await withManagedOperator(operator,async store=>{
    checked=true;
    try {
      let snapshot=await managedSnapshot(deployment,owner,proof);
      const portfolio=snapshot.portfolio;
      if (!portfolio) return;
      let pending=store.pending;
      let outcome:ManagedJarActionRecord|undefined;
      let waitReason:string|undefined;
      if (pending && isAddressEqual(pending.owner,owner)) {
        const intent=pending;
        const signed=parseTransaction(intent.raw);
        if (!isAddressEqual(intent.factory,factory) || !isAddressEqual(intent.jar,portfolio.settleJar) ||
            !isAddressEqual(intent.vault,portfolio.vault) || keccak256(intent.raw)!==intent.hash ||
            signed.type!=="eip1559" || signed.chainId!==baseTestId || signed.nonce!==intent.nonce ||
            !signed.to || !isAddressEqual(signed.to,factory) || signed.data!==settlementData(
              owner,BigInt(intent.amount),BigInt(intent.revision),BigInt(intent.sequence),intent.deadline)) {
          throw new Error("Pending intent does not match the verified portfolio.");
        }
        const receipt=await client.getTransactionReceipt({hash:intent.hash}).catch(error=>{
          if (error instanceof TransactionReceiptNotFoundError) return null;
          throw error;
        });
        if (receipt && snapshot.block.number>receipt.blockNumber && (await client.getBlock({blockNumber:receipt.blockNumber})).hash===receipt.blockHash) {
          if (receipt.transactionHash!==intent.hash || !isAddressEqual(receipt.from,operator) || !receipt.to || !isAddressEqual(receipt.to,factory)) throw new Error("Pending transaction identity mismatch.");
          if (receipt.status==="success") {
            const settled=parseEventLogs({abi:managedJarAbi,eventName:"Settled",logs:receipt.logs,strict:true}).filter(log=>
              isAddressEqual(log.address,factory) && isAddressEqual(log.args.owner,owner) && isAddressEqual(log.args.jar,intent.jar) &&
              isAddressEqual(log.args.vault,intent.vault) && log.args.amount===BigInt(intent.amount) && log.args.revision===BigInt(intent.revision) && log.args.sequence===BigInt(intent.sequence));
            const credits=parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs:receipt.logs,strict:true}).filter(log=>
              isAddressEqual(log.address,testUsdc) && isAddressEqual(log.args.from,intent.jar) && isAddressEqual(log.args.to,intent.vault) && log.args.value===BigInt(intent.amount));
            if (settled.length!==1 || credits.length!==1) throw new Error("Settlement receipt could not be verified; operator remains paused.");
          }
          outcome={hash:intent.hash,amount:intent.amount,state:receipt.status==="success"?"settled":"failed",block:String(receipt.blockNumber),checkedAt:checkedAt()};
          await store.finish(intent,outcome); pending=null;
          snapshot=await managedSnapshot(deployment,owner,proof);
        } else {
          const nonce=await client.getTransactionCount({address:operator,blockTag:"latest"});
          waitReason=nonce>intent.nonce ? "Operator nonce consumed; waiting for the matching canonical receipt." : "Waiting for the outstanding settlement receipt.";
          if (!receipt && nonce===intent.nonce && Number(snapshot.block.timestamp)<intent.deadline && snapshot.rule.expiresAt>Number(snapshot.block.timestamp) &&
              snapshot.rule.revision===BigInt(intent.revision) && snapshot.rule.sequence===BigInt(intent.sequence)) {
            // Retry exactly the original signed bytes, never a second nonce.
            await client.sendRawTransaction({serializedTransaction:intent.raw}).catch(()=>undefined);
          } else if (!receipt && nonce===intent.nonce && Number(snapshot.block.timestamp)>=intent.deadline) {
            waitReason="Expired settlement intent. Waiting for finality and confirmation that the nonce is unused.";
            if (await canRetireDroppedIntent(deployment,intent)) {
              outcome={hash:intent.hash,amount:intent.amount,state:"expired",block:null,checkedAt:checkedAt()};
              await store.finish(intent,outcome);
              pending=null;
              waitReason="Expired settlement retired after checking finality and the unused nonce. The worker will check again.";
            }
          }
        }
      } else if (pending) waitReason="The operator is reconciling another jar settlement.";
      const {block,rule}=snapshot;
      const ownPending=pending && isAddressEqual(pending.owner,owner) ? pending : null;
      const lastReceipt=ownPending
        ? {hash:ownPending.hash,amount:ownPending.amount,state:"submitted" as const,block:null,checkedAt:checkedAt()}
        : outcome ?? (await managedReceipts(owner,factory))[0];
      const reports:ManagedJarReport[]=[];
      for (const [kind,jar] of [["auto",portfolio.settleJar],["hold",portfolio.holdJar]] as const) {
        const [balance,coverage]=await Promise.all([
          client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[jar],blockNumber:block.number}).catch(()=>null),
          indexJar(deployment,owner,jar,portfolio.createdBlock,block.number).catch(()=>({indexedThrough:null,scanComplete:false})),
        ]);
        const evidence=await managedDepositEvidence(owner,jar);
        const tokens=evidence.tokens.filter(token=>!isAddressEqual(token.token,testUsdc));
        const unsupported=await Promise.all(tokens.slice(0,20).map(async token=>({...token,balance:await client.readContract({address:token.token,abi:erc20Abi,functionName:"balanceOf",args:[jar],blockNumber:block.number}).then(String).catch(()=>null)})));
        const decision=balance===null ? {state:"unavailable" as const,reason:"Canonical USDC balance is unavailable."} : assessManagedJar(balance,rule,Number(block.timestamp));
        reports.push({jar,kind,chainId:84532,balance:balance?.toString()??null,block:String(block.number),checkedAt:checkedAt(),remaining:String(rule.remaining),
          ...coverage,unsupported,moreUnsupported:tokens.length>20,deposits:evidence.deposits,
          state:kind==="hold" ? "hold" : ownPending ? "submitted" : outcome?.state==="settled" ? "settled" : waitReason ? "waiting" : decision.state,
          reason:kind==="hold" ? "Hold policy: assets remain in this jar; no operator transfer is permitted." : waitReason ?? (outcome?.state==="settled" ? "Verified canonical USDC credit to the payout vault." : decision.reason),
          ...(kind==="auto" && lastReceipt ? {receipt:lastReceipt} : {}),
        });
      }
      const auto=reports[0];
      if (!pending && !outcome && auto.balance!==null && auto.state==="ready") {
        const decision=assessManagedJar(BigInt(auto.balance),rule,Number(block.timestamp));
        if (decision.state==="ready") {
          try {
            if (Math.floor(Date.now()/1000)>Number(block.timestamp)+90) throw new Error("Base data is stale.");
            const deadline=Math.min(rule.expiresAt,Number(block.timestamp)+60);
            const data=settlementData(owner,decision.amount,rule.revision,rule.sequence,deadline);
            const [[fees,l1],estimate,latest,pendingNonce,funds]=await Promise.all([
              estimateBaseFees(client,block.number),client.estimateGas({account:operator,to:factory,data}),
              client.getTransactionCount({address:operator,blockTag:"latest"}),client.getTransactionCount({address:operator,blockTag:"pending"}),client.getBalance({address:operator}),
            ]);
            const gas=(estimate*125n+99n)/100n;
            if (!fees || l1===null || gas*fees.maxFeePerGas+l1>gasCap || funds<gas*fees.maxFeePerGas+l1 || latest!==pendingNonce) throw new Error("Operator gas budget or nonce is unavailable.");
            if ((await client.getBlock({blockNumber:block.number})).hash!==block.hash) throw new Error("Base snapshot changed.");
            const raw=await account.signTransaction({chainId:baseTestId,type:"eip1559",to:factory,data,value:0n,gas,nonce:latest,maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas});
            const intent:ManagedIntent={owner,factory,jar:portfolio.settleJar,vault:portfolio.vault,hash:keccak256(raw),raw,nonce:latest,deadline,amount:String(decision.amount),revision:String(rule.revision),sequence:String(rule.sequence)};
            await store.save(intent);
            auto.state="submitted";auto.reason="Signed settlement saved; waiting for canonical receipt.";
            auto.receipt={hash:intent.hash,amount:intent.amount,state:"submitted",block:null,checkedAt:checkedAt()};
            await saveManagedReports(owner,factory,reports);
            await client.sendRawTransaction({serializedTransaction:raw}).catch(()=>undefined);
          } catch {
            if (auto.state!=="submitted") {auto.state="waiting";auto.reason="Settlement preparation failed or gas budget unavailable; no new broadcast.";}
          }
        }
      }
      await saveManagedReports(owner,factory,reports);
    } catch(error) {
      const previous=await managedReports(owner,factory);
      if (previous.length) await saveManagedReports(owner,factory,previous.map(report=>({...report,state:"unavailable",reason:"Verification or RPC check failed; no new settlement prepared.",balance:null,remaining:null,block:null,checkedAt:checkedAt(),scanComplete:false})));
      throw error;
    }
  });
  if (!checked) return null;
  const auto=(await managedReports(owner,factory)).find(report=>report.kind==="auto");
  return auto ? {owner,state:auto.state,reason:auto.reason,balance:auto.balance} : null;
}
