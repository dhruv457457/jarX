import type { NextRequest } from "next/server";
import {getAddress,isAddress} from "viem";
import {arcTestId} from "../../../../lib/arc-swap";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { changeSwapRun, planKey, planSwapRun, recordingConfig, visibleSwapRun } from "../../../../lib/swap-run";
import { SetupNotice } from "../../../../lib/treasury-chain";
import { baseTestId,testUsdc } from "../../../../lib/treasury-types";
import { sepoliaId } from "../../../../lib/delivery-types";
import { readSwapRun, recentSwapRuns, workspaceState } from "../../../../lib/workspace-store";

function json(body: unknown, status = 200) {
  return Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
}

function access(request: NextRequest) {
  const owner = sessionOwner(request);
  return owner && request.headers.get("x-jarx-account")?.toLowerCase() === owner.toLowerCase() ? owner : null;
}

export async function GET(request: NextRequest) {
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to view the swap run."},401);
  try {
    const config = recordingConfig(owner);
    const [run,history] = await Promise.all([readSwapRun(owner),recentSwapRuns(owner)]);
    return json({enabled:Boolean(config),ethereumEnabled:Boolean(recordingConfig(owner,sepoliaId)),arcEnabled:Boolean(recordingConfig(owner,arcTestId)),
      inputAsset:config && "input" in config && config.input === testUsdc ? "test USDC" : "jxUSD",
      run:visibleSwapRun(run),history:history.map(visibleSwapRun)});
  } catch {
    return json({error:"JarX couldn’t load the swap run."},503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to manage the swap run."},401);
  const {action,id,reviewed,chain=baseTestId,jar,destination} = (await request.json().catch(()=>null)) ?? {};
  if (!["preview","start","advance","stop"].includes(action)) return json({error:"Choose a swap run action."},400);
  if ((action === "advance" || action === "stop") && typeof id !== "string") return json({error:"Choose your current run."},400);
  if (chain!==baseTestId && chain!==sepoliaId && chain!==arcTestId) return json({error:"Choose a supported recording network."},400);
  if (jar!==undefined && (typeof jar!=="string" || !isAddress(jar,{strict:false}))) return json({error:"Choose a valid fee jar."},400);
  if (destination!==undefined && destination!=="auto" && destination!=="hold") return json({error:"Choose the auto-settle or hold jar."},400);
  if (destination!==undefined && chain!==baseTestId) return json({error:"Managed fee destinations are only available on Base Sepolia."},400);
  try {
    const config = recordingConfig(owner,chain);
    if (!config) return json({error:"This workspace has no configured project recording wallets and pools."},409);
    const proof = (await workspaceState(owner)).job?.proof;
    if (!proof) return json({error:"Create or recover a Base Sepolia treasury first."},409);
    if (action === "preview") {
      const plan = await planSwapRun(config,proof,jar ? getAddress(jar.toLowerCase()) : undefined,destination);
      return json({plan,reviewed:planKey(plan)});
    }
    const run = await changeSwapRun(config,proof,action,id,reviewed,jar ? getAddress(jar.toLowerCase()) : undefined,destination);
    if (!run) return json({busy:true,run:visibleSwapRun(await readSwapRun(owner))});
    return json({run:visibleSwapRun(run),...(action === "start" ? {history:(await recentSwapRuns(owner)).map(visibleSwapRun)} : {})});
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({error:"JarX couldn’t advance the swap run. Check the network and retry."},503);
  }
}
