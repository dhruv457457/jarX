import type {NextRequest} from "next/server";
import {erc20Abi,isHash} from "viem";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {managedDeployment,managedSnapshot} from "../../../../lib/managed-jar";
import {managedActions,managedDepositEvidence,managedPendingActions,managedReceipts,managedReports,saveManagedAction,updateManagedAction} from "../../../../lib/managed-jar-store";
import {buildManagedTokenRoutes,type ManagedTokenRoute} from "../../../../lib/managed-token-routes";
import {isRpcUnavailable,reconcileManagedAction} from "../../../../lib/managed-jar-reconcile";
import {managedJarActions,managedJarCall,type ManagedJarAction,type ManagedJarActionExpectation,type ManagedJarGrant} from "../../../../lib/managed-jar-types";
import {testUsdc} from "../../../../lib/treasury-types";
import {workspaceState} from "../../../../lib/workspace-store";
import {SetupNotice} from "../../../../lib/treasury-chain";

const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function access(request:NextRequest) {const owner=sessionOwner(request);return owner && owner.toLowerCase()===request.headers.get("x-jarx-account")?.toLowerCase()?owner:null;}
const error=(message:string,code:string,status:number,extra?:Record<string,unknown>)=>json({error:message,code,...extra},status);
const ruleView=(rule:{remaining:bigint;minimum:bigint;expiresAt:number;revision:bigint;sequence:bigint})=>({
  remaining:String(rule.remaining),minimum:String(rule.minimum),expiresAt:rule.expiresAt,
  revision:String(rule.revision),sequence:String(rule.sequence)});

export async function GET(request:NextRequest) {
  const owner=access(request);if (!owner) return error("Reconnect to view managed jars.","unauthorized",401);
  let job;
  try {({job}=await workspaceState(owner));} catch {return error("The saved workspace is temporarily unavailable.","database-unavailable",503);}
  if (!job?.proof) return error("Create a Base treasury first.","no-treasury",409);
  let deployment;
  try {deployment=await managedDeployment();} catch(cause) {
    if (cause instanceof SetupNotice) return error(cause.message,"deployment-invalid",409);
    return error(isRpcUnavailable(cause)?"Base Sepolia is temporarily unavailable.":"The managed jar deployment could not be verified.","rpc-unavailable",503);
  }
  if (!deployment) return json({factory:null,portfolio:null,rule:null,reports:[],receipts:[],actions:[],tokens:[],moreTokens:0,
    balances:null,legacyRecipient:job.proof.jar,evidenceStatus:{state:"ok",detail:""}});

  let snapshot;
  try {snapshot=await managedSnapshot(deployment,owner,job.proof);} catch(cause) {
    if (cause instanceof SetupNotice) return error(cause.message,"verification-failed",409);
    return error(isRpcUnavailable(cause)?"Base Sepolia is temporarily unavailable.":"Managed jar state could not be verified.","rpc-unavailable",503);
  }
  const {portfolio,rule,block}=snapshot;

  let balances:{settleJar:string;holdJar:string}|null=null;
  try {
    if (portfolio) {
      const read=(address:`0x${string}`)=>deployment.client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[address],blockNumber:block.number});
      const [settleJar,holdJar]=await Promise.all([read(portfolio.settleJar),read(portfolio.holdJar)]);
      balances={settleJar:String(settleJar),holdJar:String(holdJar)};
    }
  } catch(cause) {
    if (isRpcUnavailable(cause)) return error("Base Sepolia is temporarily unavailable.","rpc-unavailable",503);
  }

  const inventory:ManagedTokenRoute[]=[];
  let moreTokens=0;
  try {
    if (portfolio) {
      const [settle,hold]=await Promise.all([
        managedDepositEvidence(owner,portfolio.settleJar),managedDepositEvidence(owner,portfolio.holdJar),
      ]);
      const deposits=[
        ...settle.deposits.map(deposit=>({...deposit,kind:"auto" as const})),
        ...hold.deposits.map(deposit=>({...deposit,kind:"hold" as const})),
      ];
      // Always include canonical USDC, then bound metadata reads so spam tokens cannot
      // turn one page load into many RPC calls.
      const seen=new Set([testUsdc.toLowerCase(),...deposits.map(deposit=>deposit.token.toLowerCase())]);
      const tokens=[...seen].slice(0,8);
      moreTokens=Math.max(0,seen.size-tokens.length);
      const metadata=new Map<string,{symbol:string|null;decimals:number|null}>();
      const tokenBalances=new Map<string,{auto:string|null;hold:string|null}>();
      await Promise.all(tokens.map(async token=>{
        const address=token as `0x${string}`;
        const balance=(jar:`0x${string}`)=>deployment.client.readContract({address,abi:erc20Abi,functionName:"balanceOf",args:[jar],blockNumber:block.number}).then(String).catch(()=>null);
        const [symbol,decimals,auto,hold]=await Promise.all([
          deployment.client.readContract({address,abi:erc20Abi,functionName:"symbol",blockNumber:block.number}).catch(()=>null),
          deployment.client.readContract({address,abi:erc20Abi,functionName:"decimals",blockNumber:block.number}).catch(()=>null),
          balance(portfolio.settleJar),balance(portfolio.holdJar),
        ]);
        metadata.set(token,{symbol,decimals});
        tokenBalances.set(token,{auto,hold});
      }));
      // Reuse the balances already read above for canonical USDC.
      if (tokenBalances.has(testUsdc.toLowerCase())) {
        const usdc=tokenBalances.get(testUsdc.toLowerCase())!;
        tokenBalances.set(testUsdc.toLowerCase(),{auto:balances?.settleJar ?? usdc.auto,hold:balances?.holdJar ?? usdc.hold});
      }
      inventory.push(...buildManagedTokenRoutes({settleJar:portfolio.settleJar,holdJar:portfolio.holdJar,deposits,
        metadata,balances:tokenBalances}));
    }
  } catch { /* Token inventory is optional; jar reports below still render. */ }

  let reports=[] as Awaited<ReturnType<typeof managedReports>>;
  let receipts=[] as Awaited<ReturnType<typeof managedReceipts>>;
  let actions=[] as Awaited<ReturnType<typeof managedActions>>;
  let pending=[] as Awaited<ReturnType<typeof managedPendingActions>>;
  let evidenceStatus={state:"ok",detail:""};
  try {
    [reports,receipts,actions,pending]=await Promise.all([
      managedReports(owner,deployment.factory),managedReceipts(owner,deployment.factory),
      managedActions(owner,deployment.factory),managedPendingActions(owner,deployment.factory),
    ]);
  } catch {
    evidenceStatus={state:"unavailable",detail:"Worker reports and saved managed jar actions are temporarily unavailable. On-chain policy and balances above are current."};
  }

  for (const item of pending) {
    if (Date.now()-Date.parse(item.record.checkedAt)<4_000) continue;
    const next=await reconcileManagedAction({deployment,owner,hash:item.record.hash,action:item.record.action,expected:item.expected});
    try {
      const updated=await updateManagedAction(owner,deployment.factory,next);
      if (!updated) await saveManagedAction(owner,deployment.factory,item.record.action,next,item.expected);
    } catch { evidenceStatus={state:"unavailable",detail:"The managed jar action was checked on-chain, but its saved status could not be updated."}; }
    const index=actions.findIndex(record=>record.hash===next.hash&&record.action===next.action);
    if (index>=0) actions[index]=next; else actions.unshift(next);
  }

  return json({factory:deployment.factory,portfolio:portfolio?{...portfolio,createdBlock:String(portfolio.createdBlock)}:null,
    rule:ruleView(rule),block:{number:String(block.number),timestamp:Number(block.timestamp)},
    balances,legacyRecipient:job.proof.jar,tokens:inventory,moreTokens,reports,receipts,actions,evidenceStatus});
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin")!==requestOrigin(request)) return error("Open JarX directly.","origin",403);
  const owner=access(request);if (!owner) return error("Reconnect to manage jars.","unauthorized",401);
  const body=await request.json().catch(()=>null);
  if (!body||typeof body!=="object") return error("Choose a managed jar action.","invalid-action",400);

  let job;
  try {({job}=await workspaceState(owner));} catch {return error("The saved workspace is temporarily unavailable.","database-unavailable",503);}
  if (!job?.proof) return error("A verified Base treasury is required.","no-treasury",409);
  let deployment;
  try {deployment=await managedDeployment();} catch(cause) {
    if (cause instanceof SetupNotice) return error(cause.message,"deployment-invalid",409);
    return error(isRpcUnavailable(cause)?"Base Sepolia is temporarily unavailable.":"The managed jar deployment could not be verified.","rpc-unavailable",503);
  }
  if (!deployment) return error("A verified managed jar deployment is required.","deployment-missing",409);

  if (body.action==="record") {
    if (!managedJarActions.includes(body.kind)||!isHash(body.hash)) return error("Choose a managed jar action and receipt.","invalid-action",400);
    const kind=body.kind as ManagedJarAction;
    const expected=body.expected;
    if (!expected||typeof expected!=="object") return error("The reviewed managed jar action is missing.","invalid-expected",400);
    const record=await reconcileManagedAction({deployment,owner,hash:body.hash,action:kind,expected:expected as ManagedJarActionExpectation});
    try {await saveManagedAction(owner,deployment.factory,kind,record,expected as ManagedJarActionExpectation);}
    catch {return json({action:record,evidenceStatus:{state:"unavailable",detail:"The receipt was checked, but the saved action status could not be stored."}});}
    return json({action:record});
  }

  if (!managedJarActions.includes(body.action)) return error("Choose a managed jar action.","invalid-action",400);
  const action=body.action as ManagedJarAction;
  let snapshot;
  try {snapshot=await managedSnapshot(deployment,owner,job.proof);} catch(cause) {
    if (cause instanceof SetupNotice) return error(cause.message,"verification-failed",409);
    return error(isRpcUnavailable(cause)?"Base Sepolia is temporarily unavailable. Nothing was signed.":"Managed jar state could not be verified. Nothing was signed.","rpc-unavailable",503);
  }
  const {portfolio,rule,block}=snapshot;
  if (action==="create" && portfolio) return error("Managed jars already exist. Refresh the portfolio.","already-created",409);
  if (action!=="create" && !portfolio) return error("Refresh the managed jar portfolio.","portfolio-missing",409);

  let grant:ManagedJarGrant|undefined;
  if (action==="authorize") {
    grant=body.grant;
    if (!grant||typeof grant!=="object"||grant.revision!==String(rule.revision)||!Number.isSafeInteger(grant.expiresAt)||
        grant.expiresAt<=Number(block.timestamp)||grant.expiresAt>Number(block.timestamp)+604800) {
      if (grant&&typeof grant==="object"&&grant.revision!==String(rule.revision)) {
        return error(`The settlement policy changed on-chain to revision ${rule.revision}. Refresh and review before signing.`,
          "stale-revision",409,{rule:ruleView(rule)});
      }
      if (grant&&typeof grant==="object"&&Number.isSafeInteger(grant.expiresAt)&&grant.expiresAt<=Number(block.timestamp)) {
        return error("The reviewed grant expiry has passed. Refresh and choose a new expiry.","expired-grant",409,{rule:ruleView(rule)});
      }
      return error("Check the grant revision and expiry (up to seven days).","invalid-grant",400,{rule:ruleView(rule)});
    }
  }

  let call;
  try {call=managedJarCall(deployment.factory,action,grant);} catch {return error("Invalid managed jar grant.","invalid-grant",400);}
  try {
    await deployment.client.call({...call,account:owner});
  } catch(cause) {
    if (isRpcUnavailable(cause)) return error("Base Sepolia is temporarily unavailable. Nothing was signed.","rpc-unavailable",503);
    let fresh;
    try {fresh=await managedSnapshot(deployment,owner,job.proof);} catch {}
    if (fresh&&action==="authorize"&&grant&&grant.revision!==String(fresh.rule.revision)) {
      return error(`The settlement policy changed on-chain to revision ${fresh.rule.revision}. Refresh and review before signing.`,
        "stale-revision",409,{rule:ruleView(fresh.rule)});
    }
    if (fresh&&action==="create"&&fresh.portfolio) return error("Managed jars already exist. Refresh the portfolio.","already-created",409);
    return error("Base Sepolia rejected this action. Review the on-chain policy and refresh before signing again.","contract-rejection",409);
  }

  const expected:ManagedJarActionExpectation=action==="create" ? {vault:job.proof.vault}
    : action==="authorize"&&grant ? {revision:grant.revision,budget:grant.budget,minimum:grant.minimum,expiresAt:grant.expiresAt}
      : {revision:String(rule.revision)};
  return json({...call,factory:deployment.factory,vault:job.proof.vault,grant,expected});
}
