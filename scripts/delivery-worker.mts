import {setTimeout as delay} from "node:timers/promises";
import {parseArgs} from "node:util";
import {encodeFunctionData,isAddressEqual,keccak256,parseEther,TransactionNotFoundError,type Hex} from "viem";
import {privateKeyToAccount} from "viem/accounts";
import {estimateBaseFees} from "../lib/base-cost";
import {getDeliveryQuote,refreshDelivery} from "../lib/delivery";
import {permissionDeployment,readDeliveryPermission} from "../lib/delivery-permission";
import {deliveryPermissionAbi} from "../lib/delivery-permission-types";
import {quoteWeth} from "../lib/swap-chain";
import {baseClient} from "../lib/treasury-chain";
import {baseTestId} from "../lib/treasury-types";
import {deliveryInTransit,deliveryPendingRows,enabledDeliveryRules,treasuryAgent,withDeliveryOperator,workspaceState} from "../lib/workspace-store";

const minimum = (values:bigint[])=>values.reduce((a,b)=>a<b?a:b);
let cursor: Awaited<ReturnType<typeof deliveryPendingRows>>[number] | undefined;

async function refreshReceipts() {
  const rows = await deliveryPendingRows(cursor);
  let deferred = false;
  for (const {owner,sourceHash,route} of rows) {
    try {
      const vault = route!=="base-ethereum" ? (await workspaceState(owner)).job?.proof?.vault : undefined;
      if (route!=="base-ethereum" && !vault) continue;
      await refreshDelivery(owner,sourceHash,undefined,route,vault);
    }
    catch { deferred=true; console.error("Delivery receipt check deferred",sourceHash); }
  }
  cursor = rows.length===25 ? rows.at(-1) : undefined;
  return deferred;
}

async function operatorWorker(once:boolean,track:boolean) {
  const key = process.env.JARX_DELIVERY_OPERATOR_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-f]{64}$/i.test(key)) throw new Error("Set the Base Sepolia operator key before starting automatic delivery.");
  const account = privateKeyToAccount(key as Hex);
  const client = baseClient();
  const deployment = await permissionDeployment(client);
  if (!deployment || !isAddressEqual(deployment.operator,account.address)) throw new Error("The verified contract uses a different delivery operator.");
  const broadcast = (raw:Hex) => client.request({method:"eth_sendRawTransaction",params:[raw]});
  let nextCheck = 0;
  for (;;) {
    try {
      if (track && await refreshReceipts() && once) process.exitCode=1;
      await withDeliveryOperator(account.address,async store=>{
        if (store.pending) {
          const {owner,hash,raw,deadline,ruleRevision} = store.pending;
          if (keccak256(raw) !== hash) throw new Error("Stored delivery hash mismatch.");
          const {result} = await refreshDelivery(owner,hash);
          if (result?.state === "source_pending") {
            const found = await client.getTransaction({hash}).catch(error=>{
              if (error instanceof TransactionNotFoundError) return null;
              throw error;
            });
            if (!found) {
              const [block,{rule}] = await Promise.all([client.getBlock(),treasuryAgent(owner)]);
              if (block.timestamp < BigInt(deadline) && rule?.enabled && rule.revision === ruleRevision) await broadcast(raw);
              else await store.clear();
            }
          } else {
            await store.clear();
            console.log("Reconciled automatic Base submission",hash,result?.state??"delivered");
          }
          return;
        }
        if (Date.now() < nextCheck) return;
        nextCheck = Date.now()+300_000;
        for (const rule of await enabledDeliveryRules()) {
          const {owner,deliveryRecipient:recipient} = rule;
          const [grant,block,inTransit] = await Promise.all([
            readDeliveryPermission(client,deployment.address,owner),client.getBlock(),deliveryInTransit(owner),
          ]);
          if (inTransit || !isAddressEqual(recipient,grant.recipient) || grant.expiresAt <= Number(block.timestamp) ||
              BigInt(grant.remaining)<BigInt(rule.minimum) || BigInt(grant.allowance)<BigInt(rule.minimum)) continue;
          const limit = minimum([BigInt(rule.maximum),BigInt(grant.remaining),BigInt(grant.allowance)]);
          const quote = await getDeliveryQuote(owner,limit);
          const amount = minimum([limit,BigInt(quote.balance)]);
          if (amount < BigInt(rule.minimum)) continue;
          const fee = BigInt((amount===limit ? quote : await getDeliveryQuote(owner,amount)).maxFee);
          const budget = amount*BigInt(Math.min(rule.maxCostBps,grant.maxFeeBps))/10_000n;
          if (fee >= amount || fee >= budget) continue;
          const deadline = Math.min(grant.expiresAt,Number(block.timestamp)+60);
          const data = encodeFunctionData({abi:deliveryPermissionAbi,functionName:"deliver",
            args:[owner,recipient,amount,fee,BigInt(grant.sequence),deadline]});
          const tx = {account:account.address,to:deployment.address,data};
          const [[fees,l1],estimate] = await Promise.all([
            estimateBaseFees(client,block.number), client.estimateGas(tx).catch(()=>null),
          ]);
          if (!estimate || !fees || l1 === null) continue;
          const gas = estimate*125n/100n;
          const wei = gas*fees.maxFeePerGas+l1;
          if (wei>parseEther("0.002")) continue;
          const cost = await quoteWeth(client,wei,block.number).catch(()=>0n);
          if (cost === 0n || fee+cost+1n > budget) continue;
          const [latest,balance,nonce,time] = await Promise.all([
            treasuryAgent(owner),client.getBalance({address:account.address}),
            client.getTransactionCount({address:account.address,blockTag:"pending"}),client.getBlock(),
          ]);
          if (latest.rule?.revision !== rule.revision || balance < wei || time.timestamp >= BigInt(deadline)) continue;
          const raw = await account.signTransaction({chainId:baseTestId,type:"eip1559",gas,maxFeePerGas:fees.maxFeePerGas,
            maxPriorityFeePerGas:fees.maxPriorityFeePerGas,to:deployment.address,data,nonce});
          const hash = keccak256(raw);
          await store.save({owner,hash,raw,deadline,ruleRevision:rule.revision});
          await broadcast(raw);
          console.log("Submitted automatic Base delivery",hash);
          return;
        }
      });
    } catch { console.error("Delivery check deferred. Stored submissions will be reconciled before another send."); if (once) process.exitCode=1; }
    if (once) return;
    await delay(30_000);
  }
}

async function main() {
  const {values} = parseArgs({options:{
    once:{type:"boolean",default:false},
    "track-only":{type:"boolean",default:false},
    "operator-only":{type:"boolean",default:false},
  }});
  if (values["track-only"] && values["operator-only"]) throw new Error("Choose one delivery worker mode.");
  if (!values["track-only"]) return operatorWorker(values.once,!values["operator-only"]);
  console.log("Delivery receipt tracker is running.");
  for (;;) {
    try {
      if (await refreshReceipts() && values.once) process.exitCode=1;
    } catch {
      console.error("Delivery receipt checks deferred. Saved receipts will be retried.");
      if (values.once) process.exitCode=1;
    }
    if (values.once) return;
    await delay(30_000);
  }
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error && !/https?:\/\//i.test(error.message)
    ? error.message : "Automatic delivery could not start. Verify the operator and Base Sepolia deployment.");
  process.exitCode = 1;
}
