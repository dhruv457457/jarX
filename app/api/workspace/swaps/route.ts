import { NextRequest, NextResponse } from "next/server";
import { isAddress, isAddressEqual, isHash, type Address } from "viem";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { recordSwap, recentSwaps, workspaceState } from "../../../../lib/workspace-store";
import { SetupNotice } from "../../../../lib/treasury-chain";
import { quoteTreasurySwap, readFeeBalance, verifyTreasurySwap } from "../../../../lib/swap-chain";
import { feeAsset, swapAmountFits, swapAmountMessage, swapVenue } from "../../../../lib/swap-types";
import { managedFeePortfolio } from "../../../../lib/managed-jar";
import { inspect } from "../../../../lib/inspect";
import { baseTestId, testUsdc, type Source, type TreasuryProof } from "../../../../lib/treasury-types";
import { arcTestId } from "../../../../lib/arc-swap";
import { arcRelayerRpcUnavailable } from "../../../../lib/arc-relayer";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers:{ "Cache-Control":"private, no-store" } });
}

function access(request: NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

type BaseDestination = { address: Address; kind: "basket" | "auto" | "hold"; label: string };

const destinations: Record<BaseDestination["kind"], string> = {
  basket: "Basket jar", auto: "Auto-settle jar", hold: "Hold jar",
};

// Only the collector's verified basket and managed jars can receive Base fees.
async function baseDestination(owner: Address, proof: TreasuryProof, requested: unknown): Promise<BaseDestination | null> {
  const kind = requested === undefined || requested === null ? "basket" : requested;
  if (kind !== "basket" && kind !== "auto" && kind !== "hold")
    return typeof kind === "string" && isAddress(kind, { strict: false }) && isAddressEqual(kind, proof.jar)
      ? { address: proof.jar, kind: "basket", label: destinations.basket } : null;
  if (kind === "basket") return { address: proof.jar, kind, label: destinations[kind] };
  const portfolio = await managedFeePortfolio(owner, proof);
  if (!portfolio) return null;
  return { address: kind === "auto" ? portfolio.settleJar : portfolio.holdJar, kind, label: destinations[kind] };
}

export async function GET(request: NextRequest) {
  const owner = access(request);
  if (!owner) return json({ error:"Reconnect to view swap activity." },401);
  const venue = swapVenue(Number(request.nextUrl.searchParams.get("chain") ?? baseTestId));
  if (!venue) return json({error:"Choose a supported test network."},400);
  try {
    const recipient = request.nextUrl.searchParams.get("recipient");
    if (recipient === null) return json({ swaps:await recentSwaps(owner,venue.chain) });
    if (!isAddress(recipient,{strict:false})) return json({error:"Choose a valid fee destination."},400);
    const {job,sources} = await workspaceState(owner);
    let allowed: boolean;
    if (venue.chain === baseTestId) {
      allowed = Boolean(job?.proof && isAddressEqual(job.proof.jar,recipient));
      if (!allowed && job?.proof) {
        const portfolio = await managedFeePortfolio(owner,job.proof).catch(()=>null);
        allowed = Boolean(portfolio && (isAddressEqual(portfolio.settleJar,recipient) || isAddressEqual(portfolio.holdJar,recipient)));
      }
    } else {
      allowed = isAddressEqual(owner,recipient) || (sources as Source[]).some(source =>
        source.chain === venue.chain && source.kind === "jar" && isAddressEqual(source.address,recipient));
    }
    if (!allowed) return json({error:"Choose a fee destination saved to your workspace."},400);
    return json(await readFeeBalance(venue,recipient));
  }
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
    if (venue.chain === baseTestId && body?.destination === "auto" && !isAddressEqual(feeAsset(venue).address,testUsdc))
      return json({error:`${venue.wrappedSymbol} has no settlement route. Send this fee to the hold jar or the basket jar.`},409);
    const destination = venue.chain === baseTestId ? job.proof.jar as Address : owner;
    const selected = venue.chain === baseTestId ? await baseDestination(owner,job.proof,body?.destination) : null;
    if (venue.chain === baseTestId && !selected)
      return json({error:"Choose a Base fee destination created for this wallet."},409);
    if (body?.action === "quote" && typeof body.amount === "string" && /^[0-9]{1,17}$/.test(body.amount)) {
      const amount = BigInt(body.amount);
      if (!swapAmountFits(amount,venue)) return json({ error:swapAmountMessage(venue) },400);
      let jar = selected?.address ?? destination;
      if (venue.chain !== baseTestId && body.recipient !== undefined) {
        const sourceJar = typeof body.recipient === "string" && isAddress(body.recipient,{strict:false})
          ? saved.find(source=>isAddressEqual(source.address,body.recipient)) : null;
        if (!sourceJar) return json({error:"Save that fee jar to your workspace before using it."},400);
        const info = await inspect(String(venue.chain),sourceJar.address,"jar");
        if (!info.owner || !isAddressEqual(info.owner,owner)) {
          return json({error:"JarX couldn’t verify that this wallet owns the selected fee jar."},409);
        }
        jar = sourceJar.address;
      }
      const quote = await quoteTreasurySwap({collector:owner,jar},amount,venue);
      if (venue.chain === arcTestId && quote.funded) {
        return json({...quote,destination:selected,relayerRpcUnavailable:
          await arcRelayerRpcUnavailable(owner,jar,amount,BigInt(quote.minimum),BigInt(quote.deadline))});
      }
      return json({...quote,destination:selected});
    }
    if (body?.action === "verify" && typeof body.hash === "string" && isHash(body.hash)) {
      const result = await verifyTreasurySwap({collector:owner,jar:selected?.address ?? destination}, body.hash,venue,
        venue.chain === baseTestId ? [] : saved.map(source=>source.address),selected?.address);
      if (result.status === "confirmed") await recordSwap(owner,result.evidence,venue.chain);
      return json(result);
    }
    return json({ error:"Enter a valid amount or swap transaction hash." },400);
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({ error:`JarX couldn’t check the ${venue.network} swap. Try again.` },503);
  }
}
