import { NextRequest, NextResponse } from "next/server";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { compareSettlement } from "../../../../lib/settlement-coordinator";
import { settlementComparison, workspaceState } from "../../../../lib/workspace-store";

const automaticChecks = new Map<string,ReturnType<typeof compareSettlement>>();

async function automaticComparison(proof:Parameters<typeof compareSettlement>[0]) {
  const key = proof.collector.toLowerCase()+":"+proof.vault.toLowerCase();
  const stored = await settlementComparison(proof.collector,proof.vault);
  if (stored && Date.now()-stored.checkedAt < 30_000) return stored;
  const running = automaticChecks.get(key);
  if (running) return running;
  const work = compareSettlement(proof).finally(()=>automaticChecks.delete(key));
  automaticChecks.set(key,work);
  return work;
}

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
    const mode = refresh ? await request.json().then(body=>body?.mode).catch(()=>null) : null;
    const decision = mode==="auto" ? await automaticComparison(job.proof)
      : refresh ? await compareSettlement(job.proof)
        : await settlementComparison(owner,job.proof.vault);
    return json({decision});
  } catch {
    return json({error:"The settlement comparison is temporarily unavailable."},503);
  }
}

export async function GET(request: NextRequest) { return handle(request,false); }
export async function POST(request: NextRequest) { return handle(request,true); }
