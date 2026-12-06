import { createHmac } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const base = process.env.JARX_VERIFY_BASE ?? "https://localhost:3443";
const out = process.env.JARX_VERIFY_OUT ?? "C:/Users/DHRUV/AppData/Local/Temp/opencode/jarx-shots";
const routes = (process.env.JARX_VERIFY_ROUTES ?? "agents,fee-sources,overview,activity").split(",");
const label = process.env.JARX_VERIFY_LABEL ?? "before";
const address = "0x7ff2ab48125a32d60f56f4d51e422ed9cccd20fc";

const env = Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/)
  .filter(line => line && !line.startsWith("#") && line.includes("="))
  .map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
const secret = Buffer.from(env.JARX_SESSION_SECRET, "hex");
const origin = new URL(base).origin;
const now = Date.now();
const proof = { purpose: "session", address, origin, nonce: "0".repeat(32), issuedAt: now, expiresAt: now + 8 * 3600_000 };
const payload = Buffer.from(JSON.stringify(proof)).toString("base64url");
const cookie = `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const sizes = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 900, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
];
for (const size of sizes) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
  await context.addCookies([{ name: "jarx_session", value: cookie, url: base, httpOnly: true, secure: base.startsWith("https") }]);
  await context.addInitScript(() => localStorage.setItem("jarx.connectOnReturn", "yes"));
  const page = await context.newPage();
  for (const route of routes) {
    await page.goto(`${base}/workspace#${route}`, { waitUntil: "networkidle", timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${label}-${route}-${size.name}.png`, fullPage: true });
    console.log(`${label}-${route}-${size.name}`, await page.title());
  }
  await context.close();
}
await browser.close();
