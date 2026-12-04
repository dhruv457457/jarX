import {NextRequest,NextResponse} from "next/server";
import {isAddressEqual,type Address} from "viem";
import {permissionDeployment,readDeliveryPermission} from "../../../../lib/delivery-permission";
import {permissionCall} from "../../../../lib/delivery-permission-types";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {baseClient,SetupNotice} from "../../../../lib/treasury-chain";
import {treasuryAgent,workspaceState} from "../../../../lib/workspace-store";

const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function ownerFor(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request:NextRequest) {
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to view delivery permissions."},401);
  try {
    const client = baseClient();
    const [config,{rule}] = await Promise.all([permissionDeployment(client),treasuryAgent(owner)]);
    return json({contract:config?.address??null,rule:rule?.deliveryRecipient ? rule : null,
      permission:config ? await readDeliveryPermission(client,config.address,owner) : null});
  } catch { return json({error:"Couldn’t verify delivery permissions on Base Sepolia."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to change delivery permissions."},401);
  const body = await request.json().catch(()=>null);
  const action = body?.action;
  if (action !== "authorize" && action !== "fund" && action !== "revoke") return json({error:"Choose a permission action."},400);
  try {
    const client = baseClient();
    const [config,{job},{rule},block] = await Promise.all([
      permissionDeployment(client),workspaceState(owner),treasuryAgent(owner),client.getBlock(),
    ]);
    if (!config || !job?.proof) return json({error:"Delivery authorization is unavailable for this workspace."},409);
    const grant = await readDeliveryPermission(client,config.address,owner);
    let recipient:Address = grant.recipient;
    let limit = BigInt(grant.remaining), expiry = grant.expiresAt, fee = grant.maxFeeBps;
    if (action !== "revoke") {
      if (!rule?.enabled || !rule.deliveryRecipient) return json({error:"Save an enabled delivery rule with a recipient first."},409);
      if (action === "authorize") {
        if (typeof body.limit !== "string" || !/^[1-9]\d{0,14}$/.test(body.limit) || BigInt(body.limit) < BigInt(rule.minimum) ||
            (body.hours !== 1 && body.hours !== 24 && body.hours !== 168)) {
          return json({error:"Set a spending cap at or above your minimum payout and choose an expiry."},400);
        }
        recipient = rule.deliveryRecipient;
        limit = BigInt(body.limit);
        expiry = Number(block.timestamp) + body.hours*3600;
        fee = rule.maxCostBps;
      } else if (limit === 0n || expiry <= Number(block.timestamp) || !isAddressEqual(recipient,rule.deliveryRecipient)) {
        return json({error:"Authorize this recipient before approving USDC."},409);
      }
    }
    const call = permissionCall(config.address,action,recipient,limit,expiry,fee);
    await client.call({...call,account:owner});
    return json({...call,contract:config.address,recipient,limit:String(limit),expiry,fee});
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({error:"Couldn’t simulate the permission change. Check Base Sepolia and try again."},503);
  }
}
