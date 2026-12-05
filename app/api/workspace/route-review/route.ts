import {NextRequest,NextResponse} from "next/server";
import {routeReview} from "../../../../lib/route-review";
import {sessionOwner} from "../../../../lib/session-request";
import {workspaceState} from "../../../../lib/workspace-store";

const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});

export async function GET(request:NextRequest) {
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to view route reviews."},401);
  }
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a Base treasury first."},409);
    return json(await routeReview(job.proof));
  } catch {
    return json({error:"Route review is temporarily unavailable."},503);
  }
}
