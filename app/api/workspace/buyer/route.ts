import { NextRequest, NextResponse } from "next/server";
import { buyerReview, checkBuyer } from "../../../../lib/buyer";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { latestBuyerResale, latestBuyerReview, saveBuyerReview, workspaceState } from "../../../../lib/workspace-store";

const json = (body: unknown,status=200) => NextResponse.json(body,{
  status,headers:{"Cache-Control":"private, no-store"},
});

function access(request: NextRequest) {
  const owner = sessionOwner(request);
  return owner?.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request: NextRequest) {
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to check your basket."},401);
  try {
    const [review,resale] = await Promise.all([latestBuyerReview(owner),latestBuyerResale(owner)]);
    return json({review,resale});
  }
  catch { return json({error:"JarX couldn’t load the last buyer check."},503); }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = access(request);
  if (!owner) return json({error:"Reconnect to check your basket."},401);
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a Base Sepolia treasury first."},409);
    const review = buyerReview(await checkBuyer(job.proof));
    await saveBuyerReview(owner,review);
    return json({review,resale:await latestBuyerResale(owner)});
  } catch {
    return json({error:"JarX couldn’t check the basket right now. Try again."},503);
  }
}
