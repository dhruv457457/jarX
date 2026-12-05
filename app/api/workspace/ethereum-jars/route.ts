import type {NextRequest} from "next/server";
import {isHash} from "viem";
import {ethereumJarCreation,ethereumJarFactory,ethereumJars} from "../../../../lib/ethereum-jar";
import {createEthereumJar} from "../../../../lib/ethereum-jar-types";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {workspaceState} from "../../../../lib/workspace-store";

const json = (body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
function access(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request:NextRequest) {
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to view Ethereum jars."},401);
  const hash = request.nextUrl.searchParams.get("transaction");
  if (hash && !isHash(hash)) return json({error:"Enter a valid Ethereum transaction hash."},400);
  try {
    const [deployment,{job}] = await Promise.all([ethereumJarFactory(),workspaceState(owner)]);
    if (!deployment || !job?.proof) return json({factory:null,jars:[]});
    const [jars,creation] = await Promise.all([ethereumJars(deployment,owner,job.proof.vault),
      hash && isHash(hash) ? ethereumJarCreation(deployment,owner,job.proof.vault,hash) : undefined]);
    return json({factory:deployment.factory,jars,creation});
  } catch { return json({error:"JarX couldn’t verify your Ethereum jars."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to create an Ethereum jar."},401);
  try {
    const [deployment,{job}] = await Promise.all([ethereumJarFactory(),workspaceState(owner)]);
    if (!deployment || !job?.proof) return json({error:"A verified Ethereum jar factory and Base vault are required."},409);
    const call = createEthereumJar(deployment.factory,job.proof.vault);
    await deployment.client.call({...call,account:owner});
    return json(call);
  } catch { return json({error:"JarX couldn’t prepare Ethereum jar creation."},503); }
}
