import {NextRequest,NextResponse} from "next/server";
import {isAddressEqual,type Address} from "viem";
import {permissionDeployment,readDeliveryPermission} from "../../../../lib/delivery-permission";
import {permissionCall,type PermissionRoute} from "../../../../lib/delivery-permission-types";
import {deliveryRoutes} from "../../../../lib/delivery-types";
import {networkClient} from "../../../../lib/networks";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {SetupNotice} from "../../../../lib/treasury-chain";
import {incomingDecisions,treasuryAgent,workspaceState} from "../../../../lib/workspace-store";

const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function ownerFor(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}
function routeFor(request:NextRequest):PermissionRoute|null {
  const route = request.nextUrl.searchParams.get("route") ?? "base-ethereum";
  return route === "base-ethereum" || route === "ethereum-base" ? route : null;
}

export async function GET(request:NextRequest) {
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to view delivery permissions."},401);
  const route = routeFor(request);
  if (!route) return json({error:"Choose a supported permission route."},400);
  const incoming = route === "ethereum-base";
  try {
    const client = networkClient(deliveryRoutes[route].sourceChain);
    const [config,outbound,decisions] = await Promise.all([permissionDeployment(client,route),
      incoming ? null : treasuryAgent(owner),incoming ? incomingDecisions(owner) : []]);
    return json({contract:config?.address??null,rule:outbound?.rule?.deliveryRecipient ? outbound.rule : null,decisions,
      permission:config ? await readDeliveryPermission(client,config.address,owner,route) : null});
  } catch { return json({error:"Couldn’t verify delivery permissions on the source network."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to change delivery permissions."},401);
  const route = routeFor(request);
  if (!route) return json({error:"Choose a supported permission route."},400);
  const incoming = route === "ethereum-base";
  const body = await request.json().catch(()=>null);
  const action = body?.action;
  if (action !== "authorize" && action !== "fund" && action !== "revoke") return json({error:"Choose a permission action."},400);
  try {
    const client = networkClient(deliveryRoutes[route].sourceChain);
    const [config,{job},outbound,block] = await Promise.all([
      permissionDeployment(client,route),workspaceState(owner),incoming ? null : treasuryAgent(owner),client.getBlock(),
    ]);
    if (!config || !job?.proof) return json({error:"Delivery authorization is unavailable for this workspace."},409);
    const grant = await readDeliveryPermission(client,config.address,owner,route);
    let recipient:Address = grant.recipient;
    let limit = BigInt(grant.remaining), expiry = grant.expiresAt, fee = grant.maxFeeBps;
    if (action !== "revoke") {
      const rule = outbound?.rule;
      const target = incoming ? job.proof.vault : rule?.enabled ? rule.deliveryRecipient : null;
      if (!target) return json({error:"Save an enabled delivery rule with a recipient first."},409);
      if (action === "authorize") {
        if (typeof body.limit !== "string" || !/^[1-9]\d{0,14}$/.test(body.limit) || BigInt(body.limit) < BigInt(rule?.minimum ?? 1) ||
            (body.hours !== 1 && body.hours !== 24 && body.hours !== 168)) {
          return json({error:"Set a spending cap at or above your minimum payout and choose an expiry."},400);
        }
        if (incoming && (!Number.isInteger(body.feeBps) || body.feeBps < 1 || body.feeBps > 10_000)) {
          return json({error:"Choose a maximum cost from 0.01% to 100%."},400);
        }
        recipient = target;
        limit = BigInt(body.limit);
        expiry = Number(block.timestamp) + body.hours*3600;
        fee = incoming ? body.feeBps : rule!.maxCostBps;
      } else if (limit === 0n || expiry <= Number(block.timestamp) || !isAddressEqual(recipient,target)) {
        return json({error:"Authorize this recipient before approving USDC."},409);
      }
    }
    const call = permissionCall(config.address,action,recipient,limit,expiry,fee,route);
    await client.call({...call,account:owner});
    return json({...call,contract:config.address,recipient,limit:String(limit),expiry,fee});
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({error:"Couldn’t simulate the permission change. Check the source network and try again."},503);
  }
}
