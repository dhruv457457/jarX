import type {NextRequest} from "next/server";
import {isHash} from "viem";
import {arcWalletRpcUnavailable} from "../../../../lib/arc-relayer";
import {sourceJarCreation,sourceJarFactory,sourceJars} from "../../../../lib/source-jar";
import {createSourceJar} from "../../../../lib/source-jar-types";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {workspaceState} from "../../../../lib/workspace-store";

const json = (body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function access(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

function sourceRoute(request:NextRequest) {
  const route = request.nextUrl.searchParams.get("route") ?? "ethereum-base";
  return route === "arc-base" || route === "ethereum-base" ? route : null;
}

export async function GET(request:NextRequest) {
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to view fee jars."},401);
  const route = sourceRoute(request);
  if (!route) return json({error:"Choose a supported source network."},400);
  const hash = request.nextUrl.searchParams.get("transaction");
  if (hash && !isHash(hash)) return json({error:"Enter a valid source transaction hash."},400);
  try {
    const [deployment,{job}] = await Promise.all([sourceJarFactory(route),workspaceState(owner)]);
    if (!deployment || !job?.proof) return json({factory:null,jars:[]});
    const [jars,creation] = await Promise.all([sourceJars(deployment,owner,job.proof.vault),
      hash && isHash(hash) ? sourceJarCreation(deployment,owner,job.proof.vault,hash) : undefined]);
    return json({factory:deployment.factory,jars,creation});
  } catch { return json({error:"JarX couldn’t verify your source fee jars."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to create a fee jar."},401);
  const route = sourceRoute(request);
  if (!route) return json({error:"Choose a supported source network."},400);
  try {
    const [deployment,{job}] = await Promise.all([sourceJarFactory(route),workspaceState(owner)]);
    if (!deployment || !job?.proof) return json({error:"A verified source jar factory and Base vault are required."},409);
    const call = createSourceJar(deployment.factory,job.proof.vault);
    await deployment.client.call({...call,account:owner});
    if (route === "arc-base" && await arcWalletRpcUnavailable(owner,call)) {
      return json({error:"1Shot’s Arc gas estimator cannot reach its RPC. Try again when it recovers."},409);
    }
    return json(call);
  } catch { return json({error:"JarX couldn’t prepare source jar creation."},503); }
}
