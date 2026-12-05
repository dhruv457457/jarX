import {NextRequest,NextResponse} from "next/server";
import {isHash} from "viem";
import {conversionQuote,verifyConversion} from "../../../../lib/conversion";
import {conversionCall,conversionVenue} from "../../../../lib/conversion-types";
import {networkClient} from "../../../../lib/networks";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {workspaceState} from "../../../../lib/workspace-store";

const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const positive = (value:unknown):value is string => typeof value==="string" && /^[1-9]\d{0,23}$/.test(value);

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) {
    return json({error:"Reconnect to review your conversion."},401);
  }
  const body = await request.json().catch(()=>null);
  if (!positive(body?.amount)) return json({error:"Enter a positive WETH amount."},400);
  const amount = BigInt(body.amount);
  try {
    if (!(await workspaceState(owner)).job?.proof) return json({error:"Create a Base treasury first."},409);
    if (body.action === "verify") {
      if (typeof body.hash!=="string" || !isHash(body.hash) || !positive(body.minimum) ||
          (body.kind!=="approve" && body.kind!=="convert")) return json({error:"Enter a valid conversion receipt."},400);
      return json(await verifyConversion(owner,body.hash,body.kind,amount,BigInt(body.minimum)));
    }
    if (!["quote","approve","convert"].includes(body.action) ||
        !Number.isInteger(body.feeLimitBps) || body.feeLimitBps<1 || body.feeLimitBps>10_000) {
      return json({error:"Choose a cost limit between 0.01% and 100%."},400);
    }
    const quote = await conversionQuote(owner,amount,body.feeLimitBps);
    if (body.action === "quote") return json(quote);
    if (quote.status !== "review" || !positive(body.minimum) || BigInt(body.minimum)<BigInt(quote.minimum) ||
        !Number.isSafeInteger(body.deadline) || body.deadline<=Date.now()/1000 || body.deadline>quote.deadline ||
        (body.action==="convert" && BigInt(quote.allowance)<amount)) {
      return json({error:"The quote or allowance changed. Get a fresh quote before signing."},409);
    }
    const call = conversionCall(body.action,owner,amount,BigInt(body.minimum),BigInt(body.deadline));
    await networkClient(conversionVenue.chain).call({...call,account:owner});
    return json(call);
  } catch {
    return json({error:"JarX couldn’t verify the conversion or get a reliable Ethereum Sepolia quote."},503);
  }
}
