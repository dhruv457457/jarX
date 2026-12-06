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
  do {
    const deployment=await managedDeployment();
    if (!deployment || !isAddressEqual(deployment.operator,account.address)) throw new Error("Verified managed jar deployment and matching operator required.");
    const delivery=await permissionDeployment(deployment.client);
    if (delivery && isAddressEqual(delivery.operator,account.address)) throw new Error("Use a distinct operator for managed jars and Base delivery.");
    let failed=false;
    for (const {proof} of await feeWorkspaces()) {
      try {await checkManagedOwner(deployment,proof,account);} catch {failed=true;console.error("Managed jar check failed; no new unchecked transfer.");}
    }
    if (values.once) {if (failed) process.exitCode=1;return;}
    await delay(15_000);
  } while (true);
}
try {await main();} catch {console.error("Managed worker stopped; inspect deployment, operator and database configuration.");process.exitCode=1;}
