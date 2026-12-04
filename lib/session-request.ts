import type { NextRequest } from "next/server";
import { readProof, sessionCookie } from "../app/api/session/proof";

export function requestOrigin(request: NextRequest) {
  const url = new URL(request.url);
  url.host = request.headers.get("host") ?? url.host;
  if (request.headers.get("x-forwarded-proto") === "https") url.protocol = "https:";
  return url.origin;
}

export function sessionOwner(request: NextRequest) {
  return readProof(request.cookies.get(sessionCookie)?.value, "session", requestOrigin(request))?.address;
}
