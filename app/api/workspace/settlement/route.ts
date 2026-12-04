import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, isAddressEqual, isHash, type Address, type Hex } from "viem";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { prepareBasketPrice, prepareRelease, readSettlement, verifyApproval, verifyBasketPrice, verifyRelease } from "../../../../lib/settlement";
import { parseBasketPrice } from "../../../../lib/release-types";
import { payoutActivity, recordPayout, workspaceState } from "../../../../lib/workspace-store";
import { baseClient, recoverProof, registry, SetupNotice } from "../../../../lib/treasury-chain";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers:{ "Cache-Control":"private, no-store" } });
}

async function basketProof(owner: Address, seller: Address | null) {
  if (!seller) return (await workspaceState(owner)).job?.proof;
  const config = await registry();
  return config && await recoverProof(baseClient(),config,getAddress(seller));
}

export async function GET(request: NextRequest) {
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to view your jar."},401);
  }
  const hash = request.nextUrl.searchParams.get("release");
  const approval = request.nextUrl.searchParams.get("approval");
  const priceHash = request.nextUrl.searchParams.get("price");
  const seller = request.nextUrl.searchParams.get("seller");
  if (seller !== null && !isAddress(seller)) return json({error:"Enter a valid seller address."},400);
  if (seller && priceHash) return json({error:"Open your treasury to manage the sale price."},400);
  if ([hash,approval,priceHash].some(value=>value !== null && !isHash(value))) {
    return json({error:"Enter a Base Sepolia transaction hash."},400);
  }
  try {
    const proof = await basketProof(owner,seller as Address|null);
    if (!proof) return json({error:seller ? "No JarX treasury was found for this seller." : "Create a Base Sepolia treasury first."},409);
    if (priceHash) return json(await verifyBasketPrice(proof,priceHash as Hex));
    if (approval) return json(await verifyApproval(proof,approval as Hex,owner));
    if (hash) {
      const receipt = await verifyRelease(proof,hash as Hex,undefined,seller ? owner : undefined);
      if (receipt.status === "confirmed") {
        const saved = seller ? (await workspaceState(proof.collector)).job?.proof : proof;
        if (saved && isAddressEqual(saved.vault,proof.vault)) await recordPayout(proof.collector,"release",hash as Hex,receipt);
      }
      return json(receipt);
    }
    if (seller) return json({...await readSettlement(proof,owner),proof});
    const [snapshot, activity] = await Promise.all([readSettlement(proof),payoutActivity(owner)]);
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
  const seller = request.nextUrl.searchParams.get("seller");
  if (seller !== null && !isAddress(seller)) return json({error:"Enter a valid seller address."},400);
  if (seller && body?.action === "price") return json({error:"Open your treasury to manage the sale price."},400);
  if (body?.action !== "approve" && body?.action !== "release" && body?.action !== "price") {
    return json({error:"Choose a basket action."},400);
  }
  try {
    const proof = await basketProof(owner,seller as Address|null);
    if (!proof) return json({error:seller ? "No JarX treasury was found for this seller." : "Create a Base Sepolia treasury first."},409);
    if (body.action === "price") {
      const price = parseBasketPrice(body.price);
      if (price === null) return json({error:"Enter a positive USDC price with up to six decimals."},400);
      return json(await prepareBasketPrice(proof,price,body.nonce));
    }
    return json(await prepareRelease(proof,body.action,body.terms,owner));
  } catch (error) {
    return json({error:error instanceof SetupNotice ? error.message
      : "Base Sepolia could not simulate this transaction. Check the approval and refresh the basket."},409);
  }
}
