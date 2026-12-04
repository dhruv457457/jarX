import { NextRequest, NextResponse } from "next/server";
import { isHash } from "viem";
import { sessionOwner } from "../../../../lib/session-request";
import { readSettlement, verifyRelease } from "../../../../lib/settlement";
import { workspaceState } from "../../../../lib/workspace-store";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers:{ "Cache-Control":"private, no-store" } });
}

export async function GET(request: NextRequest) {
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to view your jar."},401);
  }
  const hash = request.nextUrl.searchParams.get("release");
  if (hash !== null && !isHash(hash)) return json({error:"Enter a Base Sepolia transaction hash."},400);
  try {
    const { job } = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create a Base Sepolia treasury first."},409);
    return json(hash ? await verifyRelease(job.proof,hash as `0x${string}`) : await readSettlement(job.proof));
  } catch {
    return json({error:"JarX couldn’t read settlement data from Base Sepolia. Try again."},503);
  }
}
