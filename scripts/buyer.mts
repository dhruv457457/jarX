import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { formatUnits, getAddress, isAddress, isHex, parseEther, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buyerReview, checkBuyer, verifiedBuyerProof } from "../lib/buyer";
import { buyBasket, resumeBuyerResale } from "../lib/buyer-execution";
import { baseClient, recoverProof, registry, validateRegistry } from "../lib/treasury-chain";
import { saveBuyerReview, workspaceState } from "../lib/workspace-store";

async function main() {
  const {values} = parseArgs({options:{
    owner:{type:"string"},execute:{type:"boolean"}, watch:{type:"boolean"},
    "auto-resell":{type:"boolean"}, "resume-resale":{type:"boolean"},
    "max-usdc":{type:"string"}, "max-gas-eth":{type:"string"},
  }});
  if (values.watch && (values.execute || values["resume-resale"])) throw new Error("Use --watch for read-only repeated checks.");
  if (values["auto-resell"] && !values.execute) throw new Error("Use --execute --auto-resell to purchase and then manage the acquired lot.");
  if (values["resume-resale"] && values.execute) throw new Error("Choose either a new purchase or resuming an acquired lot.");
  if (!values.owner || !isAddress(values.owner)) throw new Error("Pass --owner with the collector’s Base Sepolia wallet address.");
  const owner = getAddress(values.owner);
  const [{job},config] = await Promise.all([workspaceState(owner),registry()]);
  if (!job?.proof || !config) throw new Error("Create or recover a verified JarX treasury for this owner first.");
  const client = baseClient();
  await validateRegistry(client,config);
  const proof = await recoverProof(client,config,owner);
  if (!proof || !verifiedBuyerProof(job.proof,proof)) throw new Error("The on-chain treasury does not match the saved workspace.");

  if (!values.execute && !values["resume-resale"]) {
    const display = (units:string|null)=>units === null ? null : formatUnits(BigInt(units),6);
    do {
      try {
        const decision = await checkBuyer(proof);
        await saveBuyerReview(owner,buyerReview(decision));
        console.log(JSON.stringify({
          decision:decision.state,block:decision.snapshot.block,jar:proof.jar,vault:proof.vault,
          quotedTestUsdc:display(decision.snapshot.estimate),releaseTestUsdc:display(decision.snapshot.total),
          estimatedGasTestUsdc:display(decision.gasCost),
        },null,2));
      } catch (error) {
        if (!values.watch) throw error;
        console.error("The buyer check could not read Base Sepolia or save its result. Retrying in five minutes.");
      }
      if (values.watch) await delay(300_000);
    } while (values.watch);
    return;
  }
  const key = process.env.JARX_BUYER_PRIVATE_KEY;
  if (!key || !isHex(key) || key.length !== 66) throw new Error("Configure a separate JARX_BUYER_PRIVATE_KEY for testnet execution.");
  const buyer = privateKeyToAccount(key);
  const maxUsdc = values["max-usdc"], maxGas = values["max-gas-eth"];
  if (!maxGas || !/^\d+(?:\.\d{1,18})?$/.test(maxGas) || !parseEther(maxGas)) {
    throw new Error("Set --max-gas-eth above zero.");
  }
  const gasCap = parseEther(maxGas);
  async function resume() {
    for (let attempt=0;attempt<12;attempt++) {
      const result = await resumeBuyerResale(proof!,buyer,gasCap);
      if (!result) {
        console.log("No acquired lot is ready. A pending purchase must confirm first.");
        return;
      }
      if (result.kind!=="resale_pending" && result.kind!=="resale_approval") {
        console.log(JSON.stringify(result));
        return;
      }
      console.log(result.kind,result.hash);
      await delay(4_000);
    }
    console.log("The resale is still pending. Use --resume-resale to continue checking it.");
  }
  if (values["resume-resale"]) return resume();
  if (!maxUsdc || !/^\d+(?:\.\d{1,6})?$/.test(maxUsdc) || !parseUnits(maxUsdc,6)) {
    throw new Error("Set --max-usdc above zero for a basket purchase.");
  }
  const limits = {maxUsdc:parseUnits(maxUsdc,6),maxGas:gasCap,autoResell:values["auto-resell"]};
  const transaction = await buyBasket(proof,buyer,limits);
  console.log(transaction.kind === "release" ? "Payout verified:" : "Previous approval confirmed:",transaction.hash);
  if (transaction.kind==="release" && limits.autoResell) await resume();
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error && !/https?:\/\//i.test(error.message)
    ? error.message : "The buyer could not read or submit its Base Sepolia transaction.");
  process.exitCode = 1;
}
