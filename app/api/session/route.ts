import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createPublicClient, getAddress, http, isAddress, recoverMessageAddress, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import { createSiweMessage } from "viem/siwe";
import { challengeCookie, challengeLifetime, readProof, seal, sessionCookie, sessionLifetime } from "./proof";
import { requestOrigin } from "../../../lib/session-request";

const headers = { "Cache-Control": "no-store" };

function options(origin: string, maxAge: number) {
  return { path: "/", httpOnly: true, sameSite: "strict" as const, secure: origin.startsWith("https:"), maxAge };
}

function messageFor(challenge: NonNullable<ReturnType<typeof readProof>>) {
  return createSiweMessage({
    domain: new URL(challenge.origin).host,
    address: challenge.address,
    statement: "Sign in to your JarX workspace.",
    uri: challenge.origin,
    version: "1",
    chainId: baseSepolia.id,
    nonce: challenge.nonce,
    issuedAt: new Date(challenge.issuedAt),
    expirationTime: new Date(challenge.expiresAt),
  });
}

async function verify(challenge: NonNullable<ReturnType<typeof readProof>>, signature: Hex) {
  const message = messageFor(challenge);
  // 1Shot's passkey controls an EVM key. Only use the RPC path for a
  // signature that needs contract-account verification on Base Sepolia.
  const recovered = await recoverMessageAddress({ message, signature }).catch(() => null);
  if (recovered === challenge.address) return true;
  const key = process.env.ALCHEMY_API_KEY;
  const rpc = key ? `https://base-sepolia.g.alchemy.com/v2/${key}` : undefined;
  const client = createPublicClient({ chain: baseSepolia, transport: http(rpc, { timeout: 5_000, retryCount: 0 }) });
  if (recovered && !await client.getCode({ address: challenge.address }).catch(() => undefined)) return false;
  return client.verifyMessage({ address: challenge.address, message, signature }).catch(() => false);
}

export async function GET(request: NextRequest) {
  const proof = readProof(request.cookies.get(sessionCookie)?.value, "session", requestOrigin(request));
  return NextResponse.json({ address: proof?.address ?? null }, { headers, status: proof ? 200 : 401 });
}

export async function POST(request: NextRequest) {
  const origin = requestOrigin(request);
  if (request.headers.get("origin") !== origin) {
    return NextResponse.json({ error: "Open JarX directly to sign in." }, { headers, status: 403 });
  }
  const body = await request.json().catch(() => null);
  if (body?.action === "disconnect") {
    const response = NextResponse.json({ address: null }, { headers });
    response.cookies.set(sessionCookie, "", options(origin, 0));
    response.cookies.set(challengeCookie, "", options(origin, 0));
    return response;
  }

  if (body?.action === "challenge" && typeof body.address === "string" && isAddress(body.address)) {
    const issuedAt = Date.now();
    const challenge = {
      purpose: "challenge" as const,
      address: getAddress(body.address),
      origin,
      nonce: randomBytes(16).toString("hex"),
      issuedAt,
      expiresAt: issuedAt + challengeLifetime * 1000,
    };
    const response = NextResponse.json({ message: messageFor(challenge) }, { headers });
    response.cookies.set(challengeCookie, seal(challenge), options(origin, challengeLifetime));
    return response;
  }

  if (body?.action === "verify" && typeof body.signature === "string" &&
      /^0x(?:[\da-f]{2}){1,4096}$/i.test(body.signature)) {
    const challenge = readProof(request.cookies.get(challengeCookie)?.value, "challenge", origin);
    const verified = challenge && await verify(challenge, body.signature);
    const result = verified ? { address: challenge.address } : challenge
      ? { error: "JarX couldn’t verify your wallet’s signature. Try signing a fresh message.", reason: "signature_unverified" }
      : { error: "Your sign-in message expired or its browser session was lost. Request a fresh message.", reason: "challenge_unavailable" };
    const response = NextResponse.json(
      result,
      { headers, status: verified ? 200 : 401 },
    );
    response.cookies.set(challengeCookie, "", options(origin, 0));
    if (verified) {
      const issuedAt = Date.now();
      response.cookies.set(sessionCookie, seal({
        ...challenge, purpose: "session", issuedAt, expiresAt: issuedAt + sessionLifetime * 1000,
      }), options(origin, sessionLifetime));
    }
    return response;
  }

  return NextResponse.json({ error: "Invalid sign-in request." }, { headers, status: 400 });
}
