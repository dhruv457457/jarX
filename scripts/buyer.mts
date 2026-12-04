import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { formatUnits, getAddress, isAddress, isHex, parseEther, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buyerReview, checkBuyer, verifiedBuyerProof } from "../lib/buyer";
import { buyBasket } from "../lib/buyer-execution";
import { baseClient, recoverProof, registry, validateRegistry } from "../lib/treasury-chain";
import { saveBuyerReview, workspaceState } from "../lib/workspace-store";

async function main() {
  const {values} = parseArgs({options:{
    owner:{type:"string"},execute:{type:"boolean"}, watch:{type:"boolean"},
    "max-usdc":{type:"string"}, "max-gas-eth":{type:"string"},
  }});
  if (values.watch && values.execute) throw new Error("Use --watch for repeated checks or --execute for one purchase.");
  if (!values.owner || !isAddress(values.owner)) throw new Error("Pass --owner with the collector’s Base Sepolia wallet address.");
  const owner = getAddress(values.owner);
  const [{job},config] = await Promise.all([workspaceState(owner),registry()]);
  if (!job?.proof || !config) throw new Error("Create or recover a verified JarX treasury for this owner first.");
  const client = baseClient();
  await validateRegistry(client,config);
  const proof = await recoverProof(client,config,owner);
  if (!proof || !verifiedBuyerProof(job.proof,proof)) throw new Error("The on-chain treasury does not match the saved workspace.");

  if (!values.execute) {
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
  const maxUsdc = values["max-usdc"], maxGas = values["max-gas-eth"];
  if (!maxUsdc || !/^\d+(?:\.\d{1,6})?$/.test(maxUsdc) || !maxGas || !/^\d+(?:\.\d{1,18})?$/.test(maxGas)) {
    throw new Error("Execution requires --max-usdc and --max-gas-eth with positive budgets.");
  }
  const limits = {maxUsdc:parseUnits(maxUsdc,6),maxGas:parseEther(maxGas)};
  if (!limits.maxUsdc || !limits.maxGas) throw new Error("Set both buyer budgets above zero.");
  const transaction = await buyBasket(proof,privateKeyToAccount(key),limits);
  console.log(transaction.kind === "release" ? "Payout verified:" : "Previous approval confirmed:",transaction.hash);
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error && !/https?:\/\//i.test(error.message)
    ? error.message : "The buyer could not read or submit its Base Sepolia transaction.");
  process.exitCode = 1;
}
