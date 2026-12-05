import { NextRequest, NextResponse } from "next/server";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { compareSettlement } from "../../../../lib/settlement-coordinator";
import { settlementComparison, workspaceState } from "../../../../lib/workspace-store";

async function handle(request: NextRequest,refresh: boolean) {
  const json = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
  if (refresh && request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to review settlements."},401);
  }
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a treasury to review settlements."},409);
    const decision = refresh ? await compareSettlement(job.proof) : await settlementComparison(owner,job.proof.vault);
    return json({decision});
  } catch {
    return json({error:"The settlement comparison is temporarily unavailable."},503);
  }
}

export async function GET(request: NextRequest) { return handle(request,false); }
export async function POST(request: NextRequest) { return handle(request,true); }
