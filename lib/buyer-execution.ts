import { isAddressEqual, keccak256, TransactionReceiptNotFoundError, type Address, type Hex, type PrivateKeyAccount } from "viem";
import { buyerGas, buyerReview, checkBuyer, type BuyerDecision } from "./buyer";
import { acquiredBasket, resellBasket } from "./buyer-resale";
import { basketCall } from "./release-types";
import { verifyRelease } from "./settlement";
import { weth } from "./swap-types";
import { baseClient } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { recordPayout, saveBuyerReview, withBuyerLock, type BuyerIntent } from "./workspace-store";

function requireBudget(decision: BuyerDecision, maxUsdc: bigint, gasCap: bigint, gasCost: string | null) {
  if (decision.state !== "eligible") throw new Error("Buyer decision: "+decision.state+". No purchase was sent.");
  if (decision.snapshot.total === null || BigInt(decision.snapshot.total) > maxUsdc) {
    throw new Error("The release price exceeds the buyer’s test USDC budget.");
  }
  if (gasCost === null || BigInt(gasCost) > gasCap) throw new Error("Estimated settlement gas exceeds the buyer’s budget.");
  if (Math.floor(Date.now()/1000) > decision.expiresAt) throw new Error("The buyer quote expired. Run a fresh check.");
}

export async function buyBasket(proof: TreasuryProof, account: PrivateKeyAccount, limits: {
  maxUsdc:bigint; maxGas:bigint;
  onlyUsdc?: boolean;
  autoResell?: boolean;
  expectedNonce?: string;
  onCredit?: (hash:Hex, amount:string) => Promise<void>;
}) {
  if (proof.chainId !== baseTestId || isAddressEqual(proof.collector,account.address)) {
    throw new Error("Use a separate buyer wallet on Base Sepolia.");
  }
  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new Error("The buyer RPC must be Base Sepolia.");
  return withBuyerLock(account.address,proof.collector,async store=>{
    async function settleIntent(intent: BuyerIntent) {
      const receipt = await client.waitForTransactionReceipt({hash:intent.hash,confirmations:2,timeout:35_000})
        .catch(()=>null);
      if (!receipt) throw new Error("Awaiting the submitted transaction "+intent.hash+". Resume with the same buyer and collector.");
      if ((await client.getBlock({blockNumber:receipt.blockNumber})).hash !== receipt.blockHash) {
        throw new Error("Awaiting canonical confirmation of "+intent.hash+".");
      }
      if (receipt.transactionHash !== intent.hash) {
        await store.clear();
        throw new Error("The buyer transaction was replaced. Review "+receipt.transactionHash+" before retrying.");
      }
      if (receipt.status !== "success") {
        await store.clear();
        throw new Error("The buyer’s "+intent.kind+" reverted. Receipt "+intent.hash);
      }
      if (intent.release) {
        const release = intent.release;
        const verified = await verifyRelease(proof,intent.hash,{
          payer:account.address,nonce:BigInt(release.nonce),amount:BigInt(release.amount),
          assets:release.assets.map(asset=>({address:asset.address,amount:BigInt(asset.amount)})),
        });
        if (verified.status !== "confirmed") throw new Error("Review the buyer receipt before retrying "+intent.hash+".");
        await recordPayout(proof.collector,"release",intent.hash,verified);
        if (release.resale) await store.addResale(await acquiredBasket(proof,account,receipt,release.resale));
        if (release.nonce === limits.expectedNonce) await limits.onCredit?.(intent.hash,verified.amount);
      }
      await store.clear();
      if (intent.release) {
        // A quote outage must not invalidate a verified payout.
        await checkBuyer(proof,account.address).then(decision=>saveBuyerReview(proof.collector,buyerReview(decision))).catch(()=>undefined);
      }
      return {kind:intent.kind,hash:intent.hash};
    }

    if (store.pending) {
      const pending = store.pending;
      const known = await client.getTransactionReceipt({hash:pending.hash}).catch(error=>{
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      });
      if (!known && await client.getTransactionCount({address:account.address,blockTag:"safe"}) > pending.nonce) {
        await store.clear();
        throw new Error("Another transaction used the reserved buyer nonce. Recheck the wallet before retrying.");
      }
      return settleIntent(pending);
    }
    if (limits.autoResell && await store.resale()) {
      throw new Error("Resume the buyer’s acquired lot before purchasing another basket.");
    }

    async function submit(kind: BuyerIntent["kind"], decision: BuyerDecision) {
      const {snapshot} = decision;
      const call = basketCall({...proof,collector:account.address},kind,snapshot);
      if (!call || decision.maxFeePerGas === null || decision.maxPriorityFeePerGas === null) {
        throw new Error("The buyer’s transaction could not be prepared.");
      }
      const gas = buyerGas[kind];
      const [used,nonce] = await Promise.all([
        client.estimateGas({account:account.address,to:call.to,data:call.data}),
        client.getTransactionCount({address:account.address,blockTag:"pending"}),
      ]);
      if (used > gas || Math.floor(Date.now()/1000) > decision.expiresAt) {
        throw new Error("The transaction exceeds the gas estimate or the quote expired.");
      }
      const raw = await account.signTransaction({
        type:"eip1559",chainId:baseTestId,to:call.to,data:call.data,gas,nonce,value:0n,
        maxFeePerGas:BigInt(decision.maxFeePerGas),maxPriorityFeePerGas:BigInt(decision.maxPriorityFeePerGas),
      });
      const intent: BuyerIntent = {kind,hash:keccak256(raw),nonce};
      if (kind === "release") {
        intent.release = {
          nonce:snapshot.nonce!,amount:snapshot.payout!,
          assets:([{address:weth,amount:snapshot.weth},{address:testUsdc,amount:snapshot.usdc} satisfies {address:Address;amount:string}])
            .filter(asset=>asset.amount!=="0"),
          ...(limits.autoResell ? {resale:{price:snapshot.total!,purchaseGas:decision.settlementGasWei!,gasCap:String(limits.maxGas)}} : {}),
        };
      }
      await store.save(intent);
      try { await client.sendRawTransaction({serializedTransaction:raw}); }
      catch { /* Submission may have reached the node. Reconcile the saved hash first. */ }
      return settleIntent(intent);
    }

    let decision = await checkBuyer(proof,account.address,limits.onlyUsdc);
    function reviewTerms() {
      if (limits.expectedNonce !== undefined && decision.snapshot.nonce !== limits.expectedNonce) {
        throw new Error("The basket nonce changed. Review the latest sale before resuming.");
      }
    }
    reviewTerms();
    await saveBuyerReview(proof.collector,buyerReview(decision));
    requireBudget(decision,limits.maxUsdc,limits.maxGas,decision.settlementGasWei);
    const reserved = limits.autoResell ? decision.fullGasWei : decision.settlementGasWei;
    if (reserved===null || BigInt(reserved)>limits.maxGas) {
      throw new Error("Estimated purchase and resale gas exceeds the buyer’s budget.");
    }
    if (await client.getBalance({address:account.address}) < BigInt(reserved)) {
      throw new Error("The buyer wallet needs Base Sepolia test ETH for the enabled steps.");
    }
    let gasRemaining = limits.maxGas;
    if (decision.snapshot.allowance !== decision.snapshot.total) {
      gasRemaining -= BigInt(decision.approvalGasWei!);
      await submit("approve",decision);
      decision = await checkBuyer(proof,account.address,limits.onlyUsdc);
      reviewTerms();
      await saveBuyerReview(proof.collector,buyerReview(decision));
    }
    requireBudget(decision,limits.maxUsdc,gasRemaining,decision.releaseGasWei);
    if (decision.snapshot.allowance !== decision.snapshot.total) {
      throw new Error("The basket price changed after approval. Review it before retrying.");
    }
    return submit("release",decision);
  });
}

export async function resumeBuyerResale(proof:TreasuryProof,account:PrivateKeyAccount,gasCap:bigint) {
  if (proof.chainId!==baseTestId || isAddressEqual(proof.collector,account.address)) {
    throw new Error("Use a separate buyer wallet on Base Sepolia.");
  }
  if (await baseClient().getChainId()!==baseTestId) throw new Error("The buyer RPC must be Base Sepolia.");
  return withBuyerLock(account.address,proof.collector,async store=>{
    if (store.pending) return null;
    const lot = await store.resale();
    return lot ? resellBasket(lot,account,store,gasCap) : null;
  });
}
