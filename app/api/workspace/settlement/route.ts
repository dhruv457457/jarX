import { NextRequest, NextResponse } from "next/server";
import { isHash, type Hex } from "viem";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { prepareRelease, readSettlement, verifyApproval, verifyRelease } from "../../../../lib/settlement";
import { payoutActivity, recordPayout, workspaceState } from "../../../../lib/workspace-store";
import { SetupNotice } from "../../../../lib/treasury-chain";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers:{ "Cache-Control":"private, no-store" } });
}

export async function GET(request: NextRequest) {
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to view your jar."},401);
  }
  const hash = request.nextUrl.searchParams.get("release");
  const approval = request.nextUrl.searchParams.get("approval");
  if ((hash !== null && !isHash(hash)) || (approval !== null && !isHash(approval))) {
    return json({error:"Enter a Base Sepolia transaction hash."},400);
  }
  try {
    const { job } = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a Base Sepolia treasury first."},409);
    if (approval) return json(await verifyApproval(job.proof,approval as Hex));
    if (hash) {
      const receipt = await verifyRelease(job.proof,hash as Hex);
      if (receipt.status === "confirmed") await recordPayout(owner,"release",hash as Hex,receipt);
      return json(receipt);
    }
    const [snapshot, activity] = await Promise.all([readSettlement(job.proof),payoutActivity(owner)]);
    return json({...snapshot,...activity});
  } catch {
    return json({error:"JarX couldn’t read settlement data from Base Sepolia. Try again."},503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to review a basket."},401);
  }
  const body = await request.json().catch(() => null);
  if (body?.action !== "approve" && body?.action !== "release") {
    return json({error:"Choose a basket action."},400);
  }
  try {
    const { job } = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a Base Sepolia treasury first."},409);
    return json(await prepareRelease(job.proof,body.action,body.terms));
  } catch (error) {
    return json({error:error instanceof SetupNotice ? error.message
      : "Base Sepolia could not simulate this transaction. Check the approval and refresh the basket."},409);
  }
}
