import {managedDeployment} from "../lib/managed-jar";
import {reconcileManagedAction} from "../lib/managed-jar-reconcile";
import {saveManagedAction} from "../lib/managed-jar-store";

const deployment=await managedDeployment();
if (!deployment) throw new Error("Managed deployment unavailable.");
const owner="0x7FF2ab48125a32D60f56F4d51E422ed9CcCd20fC";
const expected={revision:"0",budget:"5000000",minimum:"1000000",expiresAt:1796650890};
const record=await reconcileManagedAction({
  deployment, owner, hash:"0x06ed9db472f2f9f71c464ee6389a2476e10f198b468759afa1bad78b4ecb8090",
  action:"authorize", expected,
});
if (record.state==="confirmed") await saveManagedAction(owner,deployment.factory,"authorize",record,expected);
console.log(JSON.stringify(record,null,2));
