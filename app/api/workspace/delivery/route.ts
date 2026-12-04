import {NextRequest,NextResponse} from "next/server";
import {encodeFunctionData,getAddress,isAddress,isHash,zeroAddress,type Hex} from "viem";
import {getDeliveryQuote,inspectDelivery} from "../../../../lib/delivery";
import {deliveryCall,messageTransmitter,sepoliaId,transmitterAbi,type DeliveryRecord} from "../../../../lib/delivery-types";
import {networkClient} from "../../../../lib/networks";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {SetupNotice} from "../../../../lib/treasury-chain";
import {baseTestId} from "../../../../lib/treasury-types";
import {deliveryHistory,recordDelivery,workspaceState} from "../../../../lib/workspace-store";

const json = (data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
function ownerFor(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}

export async function GET(request:NextRequest) {
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to view deliveries."},401);
  try { return json({deliveries:await deliveryHistory(owner)}); }
  catch { return json({error:"Couldn’t load delivery history."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to use cross-chain delivery."},401);
  const body = await request.json().catch(()=>null);
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create or recover your Base Sepolia treasury first."},409);
    if (body?.action === "track" || body?.action === "mint") {
      if (!isHash(body.sourceHash ?? "") || (body.destinationHash != null && !isHash(body.destinationHash))) {
        return json({error:"Enter a valid transaction hash."},400);
      }
      const [previous] = await deliveryHistory(owner,body.sourceHash);
      if (previous?.state === "delivered") {
        if (body.action === "mint") return json({error:"This delivery is already confirmed."},409);
        return json({state:previous.state,delivery:previous});
      }
      const result = await inspectDelivery(owner,body.sourceHash,body.destinationHash,previous?.destinationHash);
      if (result.state === "source_pending" || result.state === "source_failed") {
        if (body.action === "mint") return json({error:"Wait for a confirmed source transfer."},409);
        return json({state:result.state,delivery:previous??null});
      }
      const record:Omit<DeliveryRecord,"updatedAt"> = {
        sourceHash:result.sourceHash,recipient:result.recipient,amount:result.amount,maxFee:result.maxFee,state:result.state,
        destinationHash:"destinationHash" in result ? result.destinationHash : null,
        received:result.state === "delivered" ? result.received : null,
      };
      const delivery = await recordDelivery(owner,record,previous);
      if (body.action === "track") return json({state:delivery.state,delivery});
      if (result.state !== "ready_to_mint" || delivery.state !== "ready_to_mint") {
        return json({error:"Check the delivery status before submitting a destination transaction."},409);
      }
      const client = networkClient(sepoliaId);
      const block = await client.getBlockNumber();
      if (result.expiry !== 0n && block >= result.expiry) return json({error:"The attestation expired. Check again for an updated attestation."},409);
      const args = [result.message,result.attestation] as const;
      await client.simulateContract({address:messageTransmitter,abi:transmitterAbi,functionName:"receiveMessage",args,account:owner});
      return json({to:messageTransmitter,data:encodeFunctionData({abi:transmitterAbi,functionName:"receiveMessage",args})});
    }
    if (!["quote","approve","burn"].includes(body?.action) ||
        typeof body.recipient !== "string" || !isAddress(body.recipient) || body.recipient === zeroAddress ||
        typeof body.amount !== "string" || !/^[1-9]\d{0,17}$/.test(body.amount)) {
      return json({error:"Enter an Ethereum Sepolia recipient and a positive test USDC amount."},400);
    }
    const recipient = getAddress(body.recipient);
    const amount = BigInt(body.amount);
    const quote = await getDeliveryQuote(owner,amount);
    if (body.action === "quote") return json(quote);
    if (BigInt(quote.balance) < amount) return json({error:"Your Base Sepolia wallet has insufficient test USDC."},409);
    if (typeof body.maxFee !== "string" || !/^\d{1,18}$/.test(body.maxFee) ||
        BigInt(body.maxFee) >= amount || BigInt(body.maxFee) < BigInt(quote.estimatedFee)) {
      return json({error:"The forward fee changed. Get a fresh quote before signing."},409);
    }
    if (body.action === "burn" && BigInt(quote.allowance) < amount) return json({error:"Confirm the USDC approval first."},409);
    const call = deliveryCall(body.action,recipient,amount,BigInt(body.maxFee));
    await networkClient(baseTestId).call({...call,account:owner});
    return json(call);
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({error:"Couldn’t verify this delivery or simulate the next step. Check the receipt before retrying."},503);
  }
}
