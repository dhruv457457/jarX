import {isAddressEqual,parseEventLogs,TransactionReceiptNotFoundError,zeroAddress,type Address,type Hex} from "viem";
import type {ManagedDeployment} from "./managed-jar";
import {managedJarAbi,type ManagedJarAction,type ManagedJarActionExpectation,type ManagedJarOwnerAction} from "./managed-jar-types";

const now=()=>new Date().toISOString();
const block=(value:bigint|number)=>String(value);

export function isRpcUnavailable(error:unknown) {
  if (!error || typeof error!=="object") return false;
  const record=error as {name?:string;status?:number;message?:string;cause?:unknown};
  if (record.name==="TimeoutError"||record.name==="HttpRequestError"||record.name==="RateLimitError") return true;
  if (record.status===429||record.status===502||record.status===503||record.status===504) return true;
  const text=`${record.message??""} ${String(record.cause??"")}`;
  return /429|too many requests|rate limit|timeout|fetch failed|http request failed|econnreset|socket hang up/i.test(text);
}

function failure(hash:Hex,action:ManagedJarAction,blockNumber:string|null,detail:string,state:ManagedJarOwnerAction["state"]="unavailable"):ManagedJarOwnerAction {
  return {hash,action,state,block:blockNumber,checkedAt:now(),detail};
}

export async function reconcileManagedAction(input:{
  deployment:ManagedDeployment; owner:Address; hash:Hex; action:ManagedJarAction; expected:ManagedJarActionExpectation;
}):Promise<ManagedJarOwnerAction> {
  const {deployment,owner,hash,action,expected}=input;
  const {client,factory}=deployment;
  let receipt;
  try {
    receipt=await client.getTransactionReceipt({hash});
  } catch(error) {
    if (error instanceof TransactionReceiptNotFoundError || (error as {name?:string})?.name==="TransactionReceiptNotFoundError") {
      return failure(hash,action,null,"Submitted to 1Shot; waiting for a Base Sepolia receipt.","submitted");
    }
    return failure(hash,action,null,isRpcUnavailable(error)
      ? "Base Sepolia is temporarily unavailable; the transaction is saved and JarX will check again."
      : "The receipt could not be read; the transaction is saved and JarX will check again.");
  }
  const receiptBlock=block(receipt.blockNumber);
  let canonical;
  try {
    canonical=await client.getBlock({blockNumber:receipt.blockNumber});
  } catch(error) {
    return failure(hash,action,receiptBlock,isRpcUnavailable(error)
      ? "Base Sepolia is temporarily unavailable; the transaction is saved and JarX will check again."
      : "The receipt block could not be verified yet.");
  }
  if (canonical.hash!==receipt.blockHash) return failure(hash,action,receiptBlock,"The receipt is not in a canonical block yet. JarX will check again.","submitted");
  if (receipt.status==="reverted") {
    return failure(hash,action,receiptBlock,`The ${action} transaction reverted on Base Sepolia. No managed jar change was applied.`,"reverted");
  }

  const logs=receipt.logs.filter(log=>isAddressEqual(log.address,factory));
  try {
    if (action==="create") {
      const event=parseEventLogs({abi:managedJarAbi,eventName:"JarsCreated",logs,strict:true})
        .find(log=>isAddressEqual(log.args.owner,owner));
      if (!event) return failure(hash,action,receiptBlock,"The receipt succeeded but did not contain the expected JarsCreated event for this owner.","reverted");
      const [portfolio]=await Promise.all([
        client.readContract({address:factory,abi:managedJarAbi,functionName:"portfolios",args:[owner],blockNumber:receipt.blockNumber}),
      ]);
      const [settleJar,holdJar,vault]=portfolio;
      if (isAddressEqual(settleJar,zeroAddress)||isAddressEqual(holdJar,zeroAddress)||
          !isAddressEqual(settleJar,event.args.settleJar)||!isAddressEqual(holdJar,event.args.holdJar)||
          (expected.vault && !isAddressEqual(vault,expected.vault))) {
        return failure(hash,action,receiptBlock,"The JarsCreated event did not match the registered portfolio and vault.","reverted");
      }
      return {hash,action,state:"confirmed",block:receiptBlock,checkedAt:now(),
        detail:`Jars created at block ${receiptBlock}: auto-settle ${settleJar}, hold ${holdJar}.`};
    }

    if (action==="authorize") {
      if (!expected.revision||!expected.budget||!expected.minimum||expected.expiresAt===undefined) {
        return failure(hash,action,receiptBlock,"The reviewed policy revision is missing; refresh before checking this authorization.");
      }
      const expectedRevision=BigInt(expected.revision)+1n;
      const event=parseEventLogs({abi:managedJarAbi,eventName:"RuleChanged",logs,strict:true})
        .find(log=>isAddressEqual(log.args.owner,owner));
      if (!event||event.args.revision!==expectedRevision||event.args.budget!==BigInt(expected.budget)||
          event.args.minimum!==BigInt(expected.minimum)||Number(event.args.expiresAt)!==expected.expiresAt) {
        return failure(hash,action,receiptBlock,"The receipt succeeded but did not match the reviewed policy revision. Refresh the on-chain policy.","reverted");
      }
      const rule=await client.readContract({address:factory,abi:managedJarAbi,functionName:"rules",args:[owner]});
      const advanced=rule[3]>expectedRevision?` The policy has since advanced to revision ${rule[3]}.`:"";
      return {hash,action,state:"confirmed",block:receiptBlock,checkedAt:now(),
        detail:`Policy revision ${event.args.revision} is live with a ${event.args.budget} raw-unit cap and ${event.args.minimum} raw-unit minimum.${advanced}`};
    }

    const expectedRevision=BigInt(expected.revision??"0")+1n;
    const event=parseEventLogs({abi:managedJarAbi,eventName:"RuleChanged",logs,strict:true})
      .find(log=>isAddressEqual(log.args.owner,owner));
    if (!event||event.args.revision!==expectedRevision||event.args.budget!==0n||event.args.minimum!==0n||event.args.expiresAt!==0) {
      return failure(hash,action,receiptBlock,"The receipt succeeded but did not revoke the settlement policy for this owner.","reverted");
    }
    return {hash,action,state:"confirmed",block:receiptBlock,checkedAt:now(),
      detail:`Settlement policy revoked at revision ${event.args.revision}. Existing jars remain under owner control.`};
  } catch(error) {
    return failure(hash,action,receiptBlock,isRpcUnavailable(error)
      ? "Base Sepolia became unavailable while checking the result; the transaction is saved and JarX will check again."
      : "The on-chain result could not be verified yet; the transaction is saved and JarX will check again.");
  }
}
