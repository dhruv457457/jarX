import { NextRequest, NextResponse } from "next/server";
import { isHash } from "viem";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { recordSwap, recentSwaps, workspaceState } from "../../../../lib/workspace-store";
import { SetupNotice } from "../../../../lib/treasury-chain";
import { quoteTreasurySwap, verifyTreasurySwap } from "../../../../lib/swap-chain";
import { swapMax, swapMin } from "../../../../lib/swap-types";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers:{ "Cache-Control":"private, no-store" } });
}

function access(request: NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request: NextRequest) {
  const owner = access(request);
  if (!owner) return json({ error:"Reconnect to view swap activity." },401);
  try { return json({ swaps:await recentSwaps(owner) }); }
  catch { return json({ error:"JarX couldn’t load swap activity." },503); }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({ error:"Open JarX directly." },403);
  const owner = access(request);
  if (!owner) return json({ error:"Reconnect to review a swap." },401);
  const body = await request.json().catch(() => null);
  try {
    const { job } = await workspaceState(owner);
    if (!job?.proof) return json({ error:"Create a Base Sepolia treasury first." },409);
    if (body?.action === "quote" && typeof body.amount === "string" && /^[0-9]{1,17}$/.test(body.amount)) {
      const amount = BigInt(body.amount);
      if (amount < swapMin || amount > swapMax) return json({ error:"Enter 0.0001 to 0.01 test ETH." },400);
      return json(await quoteTreasurySwap(job.proof, amount));
    }
    if (body?.action === "verify" && typeof body.hash === "string" && isHash(body.hash)) {
      const result = await verifyTreasurySwap(job.proof, body.hash);
      if (result.status === "confirmed") await recordSwap(owner,result.evidence);
      return json(result);
    }
    return json({ error:"Enter a valid amount or swap transaction hash." },400);
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({ error:"JarX couldn’t check the Base Sepolia swap. Try again." },503);
  }
}
