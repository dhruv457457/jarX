import { NextRequest, NextResponse } from "next/server";
import { isAddress, isAddressEqual, isHash, type Address } from "viem";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { recordSwap, recentSwaps, workspaceState } from "../../../../lib/workspace-store";
import { SetupNotice } from "../../../../lib/treasury-chain";
import { quoteTreasurySwap, verifyTreasurySwap } from "../../../../lib/swap-chain";
import { swapMax, swapMin, swapVenue } from "../../../../lib/swap-types";
import { inspect } from "../../../../lib/inspect";
import { baseTestId, type Source } from "../../../../lib/treasury-types";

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
  const venue = swapVenue(Number(request.nextUrl.searchParams.get("chain") ?? baseTestId));
  if (!venue) return json({error:"Choose a supported test network."},400);
  try { return json({ swaps:await recentSwaps(owner,venue.chain) }); }
  catch { return json({ error:"JarX couldn’t load swap activity." },503); }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({ error:"Open JarX directly." },403);
  const owner = access(request);
  if (!owner) return json({ error:"Reconnect to review a swap." },401);
  const body = await request.json().catch(() => null);
  const venue = swapVenue(body?.chain ?? baseTestId);
  if (!venue) return json({error:"Choose a supported test network."},400);
  try {
    const { job, sources } = await workspaceState(owner);
    if (venue.chain === baseTestId && !job?.proof) return json({ error:"Create a Base Sepolia treasury first." },409);
    const saved = (sources as Source[]).filter(source=>source.chain === venue.chain && source.kind === "jar");
    const destination = venue.chain === baseTestId ? job.proof.jar as Address : owner;
    if (body?.action === "quote" && typeof body.amount === "string" && /^[0-9]{1,17}$/.test(body.amount)) {
      const amount = BigInt(body.amount);
      if (amount < swapMin || amount > swapMax) return json({ error:`Enter 0.0001 to 0.01 test ${venue.native}.` },400);
      let jar = destination;
      if (venue.chain !== baseTestId && body.recipient !== undefined) {
        const selected = typeof body.recipient === "string" && isAddress(body.recipient,{strict:false})
          ? saved.find(source=>isAddressEqual(source.address,body.recipient)) : null;
        if (!selected) return json({error:"Save that fee jar to your workspace before using it."},400);
        const info = await inspect(String(venue.chain),selected.address,"jar");
        if (!info.owner || !isAddressEqual(info.owner,owner)) {
          return json({error:"JarX couldn’t verify that this wallet owns the selected fee jar."},409);
        }
        jar = selected.address;
      }
      return json(await quoteTreasurySwap({collector:owner,jar}, amount,venue));
    }
    if (body?.action === "verify" && typeof body.hash === "string" && isHash(body.hash)) {
      const result = await verifyTreasurySwap({collector:owner,jar:destination}, body.hash,venue,
        venue.chain === baseTestId ? [] : saved.map(source=>source.address));
      if (result.status === "confirmed") await recordSwap(owner,result.evidence,venue.chain);
      return json(result);
    }
    return json({ error:"Enter a valid amount or swap transaction hash." },400);
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({ error:`JarX couldn’t check the ${venue.network} swap. Try again.` },503);
  }
}
