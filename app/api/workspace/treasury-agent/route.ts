import { NextRequest, NextResponse } from "next/server";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { runTreasuryCheck } from "../../../../lib/treasury-agent";
import { SetupNotice } from "../../../../lib/treasury-chain";
import { parseTreasuryRule } from "../../../../lib/treasury-policy";
import { saveTreasuryRule, treasuryAgent, workspaceState } from "../../../../lib/workspace-store";

const json = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});

function ownerFor(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request:NextRequest) {
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to view your payout rule."},401);
  try { return json(await treasuryAgent(owner)); }
  catch { return json({error:"JarX couldn’t load your payout rule."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to update your payout rule."},401);
  const body = await request.json().catch(()=>null);
  if (body?.action !== "save" && body?.action !== "check") return json({error:"Choose a treasury action."},400);
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a Base Sepolia treasury first."},409);
    if (body.action === "check") return json(await runTreasuryCheck(job.proof));
    const rule = parseTreasuryRule(body);
    if (!rule) return json({error:"Set a positive minimum, a maximum at least that large, and a cost limit from 0.01% to 100%."},400);
    if (!await saveTreasuryRule(owner,rule)) return json({error:"The rule changed in another window. Reload and retry."},409);
    return json(await treasuryAgent(owner));
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({error:"JarX couldn’t save the rule or check Base Sepolia. Try again."},503);
  }
}
