import { createHmac, timingSafeEqual } from "node:crypto";
import { isAddress, type Address } from "viem";

export const sessionCookie = "jarx_session";
export const challengeCookie = "jarx_challenge";
export const challengeLifetime = 300;
export const sessionLifetime = 8 * 60 * 60;

type Proof = {
  purpose: "challenge" | "session";
  address: Address;
  origin: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
};

function signingKey() {
  const secret = process.env.JARX_SESSION_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) {
    throw new Error("JARX_SESSION_SECRET must contain 32 random bytes encoded as hex.");
  }
  return Buffer.from(secret, "hex");
}

export function seal(proof: Proof) {
  const payload = Buffer.from(JSON.stringify(proof)).toString("base64url");
  return `${payload}.${createHmac("sha256", signingKey()).update(payload).digest("base64url")}`;
}

export function readProof(value: string | undefined, purpose: Proof["purpose"], origin: string) {
  if (!value || !/^[\w-]{1,1024}\.[\w-]{43}$/.test(value)) return null;
  const [payload, tag] = value.split(".");
  const expected = createHmac("sha256", signingKey()).update(payload).digest();
  const actual = Buffer.from(tag, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  const proof: Proof = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (proof.purpose !== purpose || proof.origin !== origin || !isAddress(proof.address) ||
      proof.expiresAt <= Date.now()) return null;
  return proof;
}
