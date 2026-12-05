import {NextRequest,NextResponse} from "next/server";
import {encodeFunctionData,getAddress,isAddress,isAddressEqual,isHash,zeroAddress,type Hex} from "viem";
import {attachConversionToDelivery,getDeliveryQuote,refreshDelivery} from "../../../../lib/delivery";
import {deliveryCall,deliveryRoutes,messageTransmitter,transmitterAbi} from "../../../../lib/delivery-types";
import {networkClient} from "../../../../lib/networks";
import {requestOrigin,sessionOwner} from "../../../../lib/session-request";
import {SetupNotice} from "../../../../lib/treasury-chain";
import {arcWalletRpcUnavailable} from "../../../../lib/arc-relayer";
import {verifiedSourceJar} from "../../../../lib/source-jar";
import {burnSourceJar} from "../../../../lib/source-jar-types";
import {runTreasuryCheck} from "../../../../lib/treasury-agent";
import {availableConversion,deliveryHistory,workspaceState} from "../../../../lib/workspace-store";

const json = (data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
function ownerFor(request:NextRequest) {
  const owner = sessionOwner(request);
  return owner && owner.toLowerCase() === request.headers.get("x-jarx-account")?.toLowerCase() ? owner : null;
}
function routeFor(request:NextRequest) {
  const route = request.nextUrl.searchParams.get("route") ?? "base-ethereum";
  return route === "base-ethereum" || route === "arc-base" || route === "ethereum-base" ? route : null;
}

export async function GET(request:NextRequest) {
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to view deliveries."},401);
  const route = routeFor(request);
  if (!route) return json({error:"Choose a supported delivery route."},400);
  try { return json({deliveries:await deliveryHistory(owner,undefined,route)}); }
  catch { return json({error:"Couldn’t load delivery history."},503); }
}

export async function POST(request:NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({error:"Open JarX directly."},403);
  const owner = ownerFor(request);
  if (!owner) return json({error:"Reconnect to use cross-chain delivery."},401);
  const route = routeFor(request);
  if (!route) return json({error:"Choose a supported delivery route."},400);
  const config = deliveryRoutes[route];
  const intoVault = route !== "base-ethereum";
  const body = await request.json().catch(()=>null);
  const conversionHash:Hex|undefined = body?.conversionHash;
  const sourceJar = body?.sourceJar;
  if (sourceJar !== undefined && (!intoVault || typeof sourceJar !== "string" ||
      !isAddress(sourceJar,{strict:false}) || conversionHash)) {
    return json({error:"Choose a verified source fee jar."},400);
  }
  if (conversionHash !== undefined && (route !== "ethereum-base" || typeof conversionHash !== "string" || !isHash(conversionHash))) {
    return json({error:"Choose a verified Ethereum conversion receipt."},400);
  }
  try {
    const {job} = await workspaceState(owner);
    if (!job?.proof) return json({error:"Create or recover your Base Sepolia treasury first."},409);
    if (body?.action === "track" || body?.action === "mint") {
      if (!isHash(body.sourceHash ?? "") || (body.destinationHash != null && !isHash(body.destinationHash))) {
        return json({error:"Enter a valid transaction hash."},400);
      }
      const {result,delivery} = await refreshDelivery(owner,body.sourceHash,body.destinationHash,route,intoVault ? job.proof.vault : undefined);
      if (body.action === "track") {
        const linked = conversionHash && delivery ? await attachConversionToDelivery(owner,delivery,conversionHash) : null;
        return json({state:delivery?.state ?? result?.state,delivery:linked ?? delivery,
          linkError:conversionHash && delivery && !linked ? "The burn is tracked. Its amount or receipt didn’t match an available conversion." : undefined});
      }
      if (!result) return json({error:"This delivery is already confirmed."},409);
      if (result.state === "source_pending" || result.state === "source_failed") {
        return json({error:"Wait for a confirmed source transfer."},409);
      }
      if (result.state !== "ready_to_mint" || delivery?.state !== "ready_to_mint") {
        return json({error:"Check the delivery status before submitting a destination transaction."},409);
      }
      const client = networkClient(config.destinationChain);
      const block = await client.getBlockNumber();
      if (result.expiry !== 0n && block >= result.expiry) return json({error:"The attestation expired. Check again for an updated attestation."},409);
      const args = [result.message,result.attestation] as const;
      await client.simulateContract({address:messageTransmitter,abi:transmitterAbi,functionName:"receiveMessage",args,account:owner});
      return json({to:messageTransmitter,data:encodeFunctionData({abi:transmitterAbi,functionName:"receiveMessage",args})});
    }
    if (!["quote","approve","burn"].includes(body?.action) ||
        typeof body.recipient !== "string" || !isAddress(body.recipient) || body.recipient === zeroAddress ||
        typeof body.amount !== "string" || !/^[1-9]\d{0,17}$/.test(body.amount)) {
      return json({error:`Enter a ${config.destinationName} recipient and a positive test USDC amount.`},400);
    }
    const recipient = getAddress(body.recipient);
    const amount = BigInt(body.amount);
    const jar = sourceJar ? getAddress(sourceJar.toLowerCase()) : undefined;
    if (jar && (route === "base-ethereum" || !await verifiedSourceJar(owner,job.proof.vault,jar,route) || body.action === "approve")) {
      return json({error:"Choose a fee jar owned by this wallet and linked to your Base vault."},409);
    }
    if (conversionHash && (await availableConversion(owner,conversionHash))?.received !== body.amount) {
      return json({error:"Choose the full verified conversion amount, or remove the conversion from this delivery."},409);
    }
    const arc = route === "arc-base";
    const feeLimitBps = intoVault ? body.feeLimitBps : null;
    if (intoVault && (!isAddressEqual(recipient,job.proof.vault) || body.revision != null ||
        !Number.isInteger(feeLimitBps) || feeLimitBps < 1 || feeLimitBps > 10_000)) {
      return json({error:"Choose your Base vault and a Circle fee limit from 0.01% to 100%."},400);
    }
    const checked = body.revision == null ? null : (await runTreasuryCheck(job.proof)).decision;
    if (checked && (checked.revision !== body.revision || checked.state !== "review" || !checked.delivery?.quote ||
        !isAddressEqual(checked.delivery.recipient,recipient) || checked.amount !== body.amount || checked.expiresAt*1000 <= Date.now())) {
      return json({error:"The delivery rule or amount changed. Check the agent’s rule again before signing."},409);
    }
    const quote = checked?.delivery?.quote ?? await getDeliveryQuote(jar ?? owner,amount,route);
    if (BigInt(quote.maxFee) >= amount && (!intoVault || body.action !== "quote")) {
      return json({error:"Enter an amount above the quoted delivery fee."},409);
    }
    if (body.action === "quote") {
      if (!arc || BigInt(quote.balance)<amount || BigInt(quote.maxFee)*10_000n>amount*BigInt(feeLimitBps)) return json(quote);
      const next = BigInt(quote.allowance)<amount ? "approve" : "burn";
      const call = jar ? burnSourceJar(jar,amount,BigInt(quote.maxFee),Math.floor(quote.expiresAt/1000))
        : deliveryCall(next,recipient,amount,BigInt(quote.maxFee),route);
      const walletBlocked = await arcWalletRpcUnavailable(owner,call);
      return json({...quote,walletBlocked});
    }
    if (BigInt(quote.balance) < amount) return json({error:`Your ${config.sourceName} ${jar ? "jar" : "wallet"} has insufficient test USDC.`},409);
    if (typeof body.maxFee !== "string" || !/^\d{1,18}$/.test(body.maxFee) ||
        BigInt(body.maxFee) >= amount || BigInt(body.maxFee) < BigInt(quote.estimatedFee) ||
        (checked && BigInt(body.maxFee) > BigInt(quote.maxFee)) ||
        (intoVault && (BigInt(body.maxFee) > BigInt(quote.maxFee) || BigInt(body.maxFee)*10_000n>amount*BigInt(feeLimitBps)))) {
      return json({error:"The forward fee changed. Get a fresh quote before signing."},409);
    }
    if (!jar && body.action === "burn" && BigInt(quote.allowance) < amount) return json({error:"Confirm the USDC approval first."},409);
    if (jar && (!Number.isSafeInteger(body.deadline) || body.deadline<=Date.now()/1000 || body.deadline>quote.expiresAt/1000)) {
      return json({error:"Refresh the jar delivery quote before signing."},409);
    }
    const call = jar ? burnSourceJar(jar,amount,BigInt(body.maxFee),body.deadline)
      : deliveryCall(body.action,recipient,amount,BigInt(body.maxFee),route);
    await networkClient(config.sourceChain).call({...call,account:owner});
    if (arc && await arcWalletRpcUnavailable(owner,call)) {
      return json({error:"1Shot’s Arc gas estimator cannot reach its RPC. Refresh the quote to check again."},409);
    }
    return json(call);
  } catch (error) {
    return error instanceof SetupNotice ? json({error:error.message},409)
      : json({error:"Couldn’t verify this delivery or simulate the next step. Check the receipt before retrying."},503);
  }
}
