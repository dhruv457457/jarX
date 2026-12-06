import { NextRequest, NextResponse } from "next/server";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { readOperations, runOperationsChecks } from "../../../../lib/operations";
import { readDashboard } from "../../../../lib/dashboard";
import { answerOperations } from "../../../../lib/operations-chat";
import { runRexReview } from "../../../../lib/rex-review";
import { workspaceState } from "../../../../lib/workspace-store";

function json(body: unknown,status = 200) {
  return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
}

function ownerFor(request: NextRequest) {
  const owner = sessionOwner(request);
  return owner?.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request: NextRequest) {
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to view treasury activity."},401);
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a treasury to view its activity."},409);
    return json({operations:await readDashboard(job.proof)});
  } catch {
    return json({error:"Treasury activity is temporarily unavailable."},503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to use treasury assistance."},401);
  const body = await request.json().catch(()=>null);
  if (body?.action !== "check" && body?.action !== "ask" && body?.action !== "review") return json({error:"Choose a treasury check, review, or question."},400);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (body.action === "ask" && (!question || question.length > 240)) return json({error:"Enter a question up to 240 characters."},400);
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a treasury to use treasury assistance."},409);
    if (body.action === "check") {
      const unavailable = await runOperationsChecks(job.proof,true);
      return json({unavailable,operations:await readDashboard(job.proof)});
    }
    const proof = job.proof;
    if (body.action==="review") return json({review:await runRexReview(proof)});
    const answer = await answerOperations(question,body.prior,proof,()=>readOperations(proof),body.position);
    return json({answer:{...answer,answeredAt:Date.now()}});
  } catch {
    return json({error:"JarX couldn’t complete the request. Try again."},503);
  }
}
