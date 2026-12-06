import { NextRequest } from "next/server";
import { seal, sessionCookie } from "../app/api/session/proof";
import { GET, POST } from "../app/api/workspace/managed-jars/route";

const owner = "0x7FF2ab48125a32D60f56F4d51E422ed9CcCd20fC";
const origin = "https://localhost";
const cookie = seal({ purpose: "session", address: owner, origin, nonce: "test", issuedAt: Date.now(), expiresAt: Date.now() + 60_000 });
const headers = { host: "localhost", origin, "x-jarx-account": owner, cookie: `${sessionCookie}=${cookie}`, "content-type": "application/json" };
const post = async (body: unknown) => {
  const response = await POST(new NextRequest(`${origin}/api/workspace/managed-jars`, { method: "POST", headers, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const get = async () => {
  const response = await GET(new NextRequest(`${origin}/api/workspace/managed-jars`, { headers }));
  return { status: response.status, body: await response.json() };
};

const current = await get();
const rule = current.body.rule;
const now = current.body.block.timestamp;
const [stale, fresh, record] = await Promise.all([
  post({ action: "authorize", grant: { budget: "5000000", minimum: "1000000", expiresAt: now + 3600, revision: String(Number(rule.revision) - 1) } }),
  post({ action: "authorize", grant: { budget: "5000000", minimum: "1000000", expiresAt: now + 3600, revision: rule.revision } }),
  post({ action: "record", kind: "authorize", hash: "0x06ed9db472f2f9f71c464ee6389a2476e10f198b468759afa1bad78b4ecb8090",
    expected: { revision: "0", budget: "5000000", minimum: "1000000", expiresAt: 1796650890 } }),
]);
console.log(JSON.stringify({
  stale: { status: stale.status, code: stale.body.code, error: stale.body.error, rule: stale.body.rule },
  fresh: { status: fresh.status, code: fresh.body.code, to: fresh.body.to, expected: fresh.body.expected, grant: fresh.body.grant },
  record: { status: record.status, action: record.body.action },
}, null, 2));
