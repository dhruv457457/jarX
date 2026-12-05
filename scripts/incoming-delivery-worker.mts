import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { encodeFunctionData, erc20Abi, getAddress, isAddress, isAddressEqual, isHash, keccak256, parseEther,
  parseTransaction, TransactionNotFoundError, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getDeliveryQuote, refreshDelivery } from "../lib/delivery";
import { permissionDeployment, readDeliveryPermission } from "../lib/delivery-permission";
import { deliveryPermissionAbi, type IncomingDecision } from "../lib/delivery-permission-types";
import { deliveryRoutes, pendingDeliveryStates } from "../lib/delivery-types";
import { networkClient } from "../lib/networks";
import { conversionVenue } from "../lib/conversion-types";
import { quotePool } from "../lib/swap-chain";
import { baseClient, recoverProof, registry, validateRegistry } from "../lib/treasury-chain";
import { deliveryHistory, incomingInTransit, saveIncomingDecision, withDeliveryOperator, workspaceState } from "../lib/workspace-store";

const route = "ethereum-base";
const {sourceChain,sourceToken} = deliveryRoutes[route];
const gasCap = parseEther("0.002");
const minimum = (...values:bigint[])=>values.reduce((a,b)=>a<b ? a : b);

async function verifiedVault(owner:Address) {
  const [{job},manifest] = await Promise.all([workspaceState(owner),registry()]);
  if (!job?.proof || !manifest) throw new Error("Create or recover the collector’s Base vault first.");
  const client = baseClient();
  await validateRegistry(client,manifest);
  const recovered = await recoverProof(client,manifest,owner);
  if (!recovered || !isAddressEqual(job.proof.vault,recovered.vault)) throw new Error("The Base factory and workspace vault disagree.");
  return recovered.vault;
}

async function main() {
  const {values} = parseArgs({options:{owner:{type:"string"},execute:{type:"boolean"},once:{type:"boolean"}}});
  if (!values.owner || !isAddress(values.owner,{strict:false})) throw new Error("Pass --owner with the collector’s Ethereum Sepolia address.");
  const owner = getAddress(values.owner.toLowerCase());
  const client = networkClient(sourceChain);
  const deployment = await permissionDeployment(client,route);
  if (!deployment) throw new Error("A verified Ethereum Sepolia permission deployment is required.");
  const key = process.env.JARX_INCOMING_OPERATOR_PRIVATE_KEY;
  const account = values.execute && key && isHash(key) ? privateKeyToAccount(key) : null;
  if (values.execute && (!account || !isAddressEqual(account.address,deployment.operator))) {
    throw new Error("Configure the deployment’s Ethereum Sepolia operator key.");
  }
  const record = async (state:IncomingDecision["state"],reason:string,evidence:Partial<IncomingDecision>={})=>{
    const decision = {...evidence,state,reason,checkedAt:Date.now()};
    await saveIncomingDecision(owner,decision);
    console.log(JSON.stringify(decision));
  };

  const evaluate = async (vault:Address) => {
    const [grant,block,balance,busy] = await Promise.all([
      readDeliveryPermission(client,deployment.address,owner,route),client.getBlock(),
      client.readContract({address:sourceToken,abi:erc20Abi,functionName:"balanceOf",args:[owner]}),
      incomingInTransit(owner),
    ]);
    if (busy) return {reason:"Waiting for the outstanding Ethereum-to-Base delivery."};
    if (grant.expiresAt <= Number(block.timestamp) || !isAddressEqual(grant.recipient,vault) || BigInt(grant.remaining)===0n) {
      return {reason:"Waiting for a current permission for this Base vault."};
    }
    const amount = minimum(BigInt(grant.remaining),BigInt(grant.allowance),balance);
    if (!amount) return {reason:"Waiting for an approved amount of Ethereum Sepolia test USDC."};
    const quote = await getDeliveryQuote(owner,amount,route);
    if (BigInt(quote.balance) < amount) return {reason:"The source wallet balance changed. Check it again."};
    const fee = BigInt(quote.maxFee);
    const evidence = {amount:String(amount),circleFee:String(fee)};
    const budget = amount*BigInt(grant.maxFeeBps)/10_000n;
    if (fee>=amount || fee>=budget) return {reason:"The maximum Circle fee reaches the authorized cost limit.",evidence};
    const deadline = Math.min(grant.expiresAt,Math.floor(quote.expiresAt/1000),Number(block.timestamp)+60);
    const data = encodeFunctionData({abi:deliveryPermissionAbi,functionName:"deliver",
      args:[owner,vault,amount,fee,BigInt(grant.sequence),deadline]});
    const [fees,estimate] = await Promise.all([client.estimateFeesPerGas(),
      client.estimateGas({account:deployment.operator,to:deployment.address,data})]);
    const gas = estimate*125n/100n;
    const wei = gas*fees.maxFeePerGas;
    if (wei>gasCap) return {reason:"Estimated Ethereum gas exceeds the operator’s budget.",evidence};
    const cost = await quotePool(client,conversionVenue,wei,block.number);
    const priced = {...evidence,gasCost:String(cost+1n)};
    if (!cost || fee+cost+1n>budget) return {reason:"Circle plus Ethereum gas exceeds the authorized cost limit.",evidence:priced};
    return {execution:{gas,wei,fees,data,deadline,priced}};
  };

  let nextCheck = 0;
  do {
    try {
      const vault = await verifiedVault(owner);
      if (!account) {
        const {reason,evidence,execution} = await evaluate(vault);
        await record(execution ? "ready" : "wait",reason ?? "Delivery fits the cap and estimated cost limit.",
          execution?.priced ?? evidence);
        return;
      }
      await withDeliveryOperator(account.address,async store=>{
        const pending = store.pending;
        if (pending) {
          if (!isAddressEqual(pending.owner,owner)) throw new Error("Resume the stored submission with its original collector.");
          if (keccak256(pending.raw)!==pending.hash) throw new Error("The stored transaction hash does not match.");
          const {result,delivery} = await refreshDelivery(owner,pending.hash,undefined,route,vault);
          if (result?.state !== "source_pending") {
            await store.clear();
            await record(delivery?.state === "delivered" ? "confirmed" : result?.state === "source_failed" ? "wait" : "submitted",
              delivery?.state === "delivered" ? "Base vault credit verified." : result?.state === "source_failed"
                ? "The Ethereum burn reverted. Check the receipt." : "Ethereum burn confirmed. Tracking the Base vault credit.",
              {sourceHash:pending.hash});
            return;
          }
          const found = await client.getTransaction({hash:pending.hash}).catch(error=>{
            if (error instanceof TransactionNotFoundError || error?.name === "TransactionNotFoundError") return null;
            throw error;
          });
          if (found) return;
          const block = await client.getBlock();
          if (block.timestamp >= BigInt(pending.deadline)) {
            await store.clear();
            await record("wait","The unmined quote expired. The next check will request fresh terms.",{sourceHash:pending.hash});
            return;
          }
          const tx = parseTransaction(pending.raw);
          if (tx.chainId !== sourceChain || !tx.to || !isAddressEqual(tx.to,deployment.address) || !tx.data) {
            throw new Error("The saved submission differs from the verified deployment.");
          }
          await client.call({account:account.address,to:tx.to,data:tx.data});
          await client.sendRawTransaction({serializedTransaction:pending.raw});
          return;
        }
        if (Date.now()<nextCheck) return;
        nextCheck = Date.now()+300_000;
        const pendingDelivery = (await deliveryHistory(owner,undefined,route)).find(row=>pendingDeliveryStates.includes(row.state));
        if (pendingDelivery) {
          const {delivery} = await refreshDelivery(owner,pendingDelivery.sourceHash,undefined,route,vault);
          await record(delivery?.state === "delivered" ? "confirmed" : "wait",
            delivery?.state === "delivered" ? "Base vault credit verified." : "Waiting for the outstanding Ethereum-to-Base delivery.",
            {sourceHash:pendingDelivery.sourceHash});
          return;
        }
        const {reason,evidence,execution} = await evaluate(vault);
        if (!execution) { await record("wait",reason,evidence); return; }
        const {gas,wei,fees,data,deadline,priced} = execution;
        const [eth,nonce,block] = await Promise.all([client.getBalance({address:account.address}),
          client.getTransactionCount({address:account.address,blockTag:"pending"}),client.getBlock()]);
        if (eth<wei || block.timestamp>=BigInt(deadline)) {
          await record("wait",eth<wei ? "The operator needs Ethereum Sepolia test ETH." : "The quote expired before submission.",priced);
          return;
        }
        const raw = await account.signTransaction({chainId:sourceChain,type:"eip1559",gas,maxFeePerGas:fees.maxFeePerGas,
          maxPriorityFeePerGas:fees.maxPriorityFeePerGas,to:deployment.address,data,nonce});
        const hash = keccak256(raw);
        await store.save({owner,hash,raw,deadline,ruleRevision:null});
        await client.sendRawTransaction({serializedTransaction:raw});
        await record("submitted","Submitted a scoped Ethereum USDC burn.",{...priced,sourceHash:hash});
      },sourceChain);
    } catch {
      await record("unavailable","JarX could not complete the current network check. Any signed submission will be checked before a retry.");
      if (values.once || !account) process.exitCode=1;
    }
    if (values.once || !account) return;
    await delay(30_000);
  } while (true);
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error ? error.message : "Couldn’t start incoming delivery.");
  process.exitCode=1;
}
