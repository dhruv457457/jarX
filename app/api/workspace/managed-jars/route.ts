import type {NextRequest} from "next/server";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {managedDeployment,managedSnapshot} from "../../../../lib/managed-jar";
import {managedReports,managedReceipts} from "../../../../lib/managed-jar-store";
import {managedJarActions,managedJarCall,type ManagedJarAction,type ManagedJarGrant} from "../../../../lib/managed-jar-types";
import {workspaceState} from "../../../../lib/workspace-store";
import {SetupNotice} from "../../../../lib/treasury-chain";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function access(request:NextRequest) {const owner=sessionOwner(request);return owner && owner.toLowerCase()===request.headers.get("x-jarx-account")?.toLowerCase()?owner:null;}
export async function GET(request:NextRequest) {
  const owner=access(request);if (!owner) return json({error:"Reconnect to view managed jars."},401);
  try {
    const [{job},deployment]=await Promise.all([workspaceState(owner),managedDeployment()]);
    if (!job?.proof) return json({error:"Create a Base treasury first."},409);
    if (!deployment) return json({factory:null,portfolio:null,rule:null,reports:[],receipts:[]});
    const {portfolio,rule,block}=await managedSnapshot(deployment,owner,job.proof);
    return json({factory:deployment.factory,portfolio:portfolio?{...portfolio,createdBlock:String(portfolio.createdBlock)}:null,
      rule:{...rule,remaining:String(rule.remaining),minimum:String(rule.minimum),revision:String(rule.revision),sequence:String(rule.sequence)},
      block:{number:String(block.number),timestamp:Number(block.timestamp)},
      reports:await managedReports(owner,deployment.factory),receipts:await managedReceipts(owner,deployment.factory)});
  } catch {return json({error:"Managed jar verification or reports are unavailable."},503);}
}
export async function POST(request:NextRequest) {
  if (request.headers.get("origin")!==requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner=access(request);if (!owner) return json({error:"Reconnect to manage jars."},401);
  const body=await request.json().catch(()=>null);
  if (!managedJarActions.includes(body?.action)) return json({error:"Choose a managed jar action."},400);
  const action=body.action as ManagedJarAction;
  try {
    const [{job},deployment]=await Promise.all([workspaceState(owner),managedDeployment()]);
    if (!job?.proof || !deployment) return json({error:"A verified Base treasury and managed jar deployment are required."},409);
    const {portfolio,rule,block}=await managedSnapshot(deployment,owner,job.proof);
    if (action==="create" ? !!portfolio : !portfolio) return json({error:"Refresh the managed jar portfolio."},409);
    let grant:ManagedJarGrant|undefined;
    if (action==="authorize") {
      grant=body.grant;
      if (!grant || grant.revision!==String(rule.revision) || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt<=Number(block.timestamp) || grant.expiresAt>Number(block.timestamp)+604800) return json({error:"Check the grant revision and expiry (up to seven days)."},400);
    }
    let call;try {call=managedJarCall(deployment.factory,action,grant);} catch {return json({error:"Invalid managed jar grant."},400);}
    await deployment.client.call({...call,account:owner});
    return json({...call,factory:deployment.factory,vault:job.proof.vault,grant});
  } catch(error) {return error instanceof SetupNotice ? json({error:error.message},409):json({error:"Could not simulate the managed jar action."},503);}
}
