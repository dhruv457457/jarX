import {parseArgs} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import {isAddressEqual,isHash} from "viem";
import {privateKeyToAccount} from "viem/accounts";
import {permissionDeployment} from "../lib/delivery-permission";
import {managedDeployment} from "../lib/managed-jar";
import {checkManagedOwner} from "../lib/managed-jar-worker";
import {feeWorkspaces} from "../lib/workspace-store";
const {values}=parseArgs({options:{once:{type:"boolean"},execute:{type:"boolean"}}});
async function main() {
  if (!values.execute) throw new Error("Pass --execute explicitly to start the testnet settlement worker.");
  const key=process.env.JARX_MANAGED_OPERATOR_PRIVATE_KEY;
  if (!key || !isHash(key)) throw new Error("Configure a dedicated managed jar operator key.");
  const account=privateKeyToAccount(key);
  console.log("Managed jar watcher starting on Base Sepolia.");
  do {
    const deployment=await managedDeployment();
    if (!deployment || !isAddressEqual(deployment.operator,account.address)) throw new Error("Verified managed jar deployment and matching operator required.");
    const delivery=await permissionDeployment(deployment.client);
    if (delivery && isAddressEqual(delivery.operator,account.address)) throw new Error("Use a distinct operator for managed jars and Base delivery.");
    let failed=false;
    const workspaces=await feeWorkspaces();
    if (!workspaces.length) console.log("No verified Base workspaces to check.");
    for (const {proof} of workspaces) {
      console.log(`Checking managed jars for ${proof.collector}…`);
      try {
        const summary=await checkManagedOwner(deployment,proof,account);
        if (summary) console.log(`${summary.owner}: ${summary.state} — ${summary.reason}${summary.balance===null?"":` (${summary.balance} raw units)`}`);
      } catch (error) {
        failed=true;
        console.error(`Managed jar check failed for ${proof.collector}; no new unchecked transfer.`,error instanceof Error ? error.message : "");
      }
    }
    if (values.once) {if (failed) process.exitCode=1;return;}
    await delay(15_000);
  } while (true);
}
try {await main();} catch {console.error("Managed worker stopped; inspect deployment, operator and database configuration.");process.exitCode=1;}
