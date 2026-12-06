import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { readFile, mkdtemp } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { toHex } from "viem";
import { browserChain } from "./browser-chain.mjs";
import { migrate } from "../scripts/migrate.mjs";

async function listen(server: http.Server | https.Server) {
  await new Promise<void>(ok => server.listen(0,"127.0.0.1",ok));
  const address=server.address();
  if (!address || typeof address==="string") throw new Error("Test listener failed");
  return address.port;
}
async function port() {
  const server=http.createServer(), value=await listen(server);
  await new Promise<void>(ok=>server.close(()=>ok()));
  return value;
}
const dbPort=await port(), appPort=await port(), password=randomBytes(16).toString("hex");
const directory=await mkdtemp(join(tmpdir(),"jarx-wallet-pg-"));
const db = new EmbeddedPostgres({databaseDir:directory,port:dbPort,user:"postgres",password,persistent:false,onLog:()=>{},onError:()=>{}});
let evm: Awaited<ReturnType<typeof browserChain>> | undefined;
const manifests=await mkdtemp(join(tmpdir(),"jarx-browser-contracts-"));
const rpc = http.createServer(async(req,res)=>{
  let body=""; for await(const chunk of req) body+=chunk;
  if (req.url==="/sepolia" || req.url==="/arc") {
    const r=JSON.parse(body);
    const chain=req.url==="/arc" ? 5042002 : 11155111;
    const balance=chain===5042002 ? 40_000_000n : 0n;
    const result=r.method==="eth_chainId" ? toHex(chain) : r.method==="eth_blockNumber" ? "0x123"
      : r.method==="eth_call" ? toHex(balance,{size:32}) : null;
    res.setHeader("content-type","application/json");
    res.end(JSON.stringify({jsonrpc:"2.0",id:r.id,result}));return;
  }
  if(evm){
    const upstream=await fetch(evm.url,{method:"POST",body,headers:{"Content-Type":"application/json"}});
    res.setHeader("content-type","application/json");res.end(await upstream.text());return;
  }
  const r=JSON.parse(body);
  const result = r.method==="eth_chainId" ? "0x14a34" : r.method==="eth_blockNumber" ? "0x123" : toHex(3250000n,{size:32});
  res.setHeader("content-type","application/json"); res.end(JSON.stringify({jsonrpc:"2.0",id:r.id,result}));
});
const rpcPort=await listen(rpc);
const tls=https.createServer({cert:await readFile("certificates/localhost.pem"),key:await readFile("certificates/localhost-key.pem")},(req,res)=>{
  const upstream=http.request({hostname:"127.0.0.1",port:appPort,path:req.url,method:req.method,headers:{...req.headers,"x-forwarded-proto":"https"}},reply=>{
    res.writeHead(reply.statusCode ?? 500,reply.headers); reply.pipe(res);
  });
  upstream.on("error",()=>{
    if (!res.headersSent) res.writeHead(503);
    res.end();
  });
  res.on("close",()=>upstream.destroy());
  req.pipe(upstream);
});
const url="https://localhost:"+await listen(tls);
const databaseUrl=`postgres://postgres:${password}@127.0.0.1:${dbPort}/postgres`;
const env={...process.env,DATABASE_URL:databaseUrl,JARX_SESSION_SECRET:randomBytes(32).toString("hex"),JARX_LLM_ENABLED:"false",
  JARX_DEPLOYMENTS_DIR:manifests,BASE_SEPOLIA_RPC_URL:"http://127.0.0.1:"+rpcPort,
  ETH_SEPOLIA_RPC_URL:"http://127.0.0.1:"+rpcPort+"/sepolia",ARC_TESTNET_RPC_URL:"http://127.0.0.1:"+rpcPort+"/arc"};
let server: ReturnType<typeof spawn> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await db.initialise(); await db.start();
  const sql=new pg.Client({connectionString:databaseUrl});
  await sql.connect(); try { await migrate(sql); } finally { await sql.end(); }
  server=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","-H","127.0.0.1","-p",String(appPort)],{env,windowsHide:true,stdio:"ignore"});
  let up=false;
  for(let i=0;i<80 && !up;i++) { up=await fetch("http://127.0.0.1:"+appPort+"/api/session").then(r=>r.status===401).catch(()=>false); if(!up) await delay(150); }
  assert.ok(up,"Test server must be running with a production build");
  browser=await chromium.launch({channel:process.env.JARX_TEST_BROWSER==="bundled" ? undefined : "chrome",headless:true});
  const ctx=await browser.newContext({ignoreHTTPSErrors:process.env.JARX_TEST_SELF_SIGNED==="true"});
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
  let account=privateKeyToAccount(generatePrivateKey());
  const challenges: string[]=[];
  let connects=0, failOnce=true, selectedChain="0x13b2", arcAdded=false, fundedArc=false, blockArcSwitch=false, arcRelayDown=false;
  const arcCalls: string[] = [];
  await ctx.exposeBinding("fixtureWalletRequest",async({frame},method:string,params:unknown[])=>{
    assert.equal(new URL(frame.url()).hostname,"wallet.1shotapi.com");
    if(method==="eth_requestAccounts"){connects++;return [account.address]}
    if(method==="eth_accounts") return [account.address];
    if(method==="eth_chainId") return selectedChain;
    if(method==="wallet_switchEthereumChain") {
      const {chainId}=params[0] as {chainId:string};
      if (chainId === "0x4cef52") {
        arcCalls.push("switch");
        if (!arcAdded) return {rpcError:{code:4902,message:"Unknown chain"}};
        if (blockArcSwitch) return null;
      }
      selectedChain=chainId;
      return null;
    }
    if(method==="wallet_addEthereumChain") {
      const chain=params[0] as {chainId:string;nativeCurrency:{symbol:string}};
      assert.equal(chain.chainId,"0x4cef52");
      assert.equal(chain.nativeCurrency.symbol,"USDC");
      arcCalls.push("add");
      arcAdded=true;
      return null;
    }
    if(method==="eth_sendTransaction" && evm) {
      const transaction=params[0] as Parameters<typeof evm.submit>[0] & {chainId:string};
      if (transaction.chainId === "0x4cef52") {
        assert.equal(selectedChain,transaction.chainId);
        arcCalls.push("send");
        return "0x"+"a".repeat(64);
      }
      assert.equal(transaction.chainId,"0x14a34");
      assert.equal(selectedChain,transaction.chainId);
      return evm.submit(transaction,account);
    }
    if(method==="personal_sign"){
      assert.equal(selectedChain,"0x14a34");
      challenges.push(String(params[0]));
      if(failOnce){failOnce=false;throw new Error("NotAllowedError: authenticator did not complete");}
      // 1Shot's personal_sign handler passes string input through to its EIP-191 signer.
      return account.signMessage({message:String(params[0])});
    }
    return null;
  });
  // Only the external signer transport is replaced. Cookies, challenge generation,
  // verification, HTTPS, route handling, persistence and browser navigation are real.
  await ctx.route("https://wallet.1shotapi.com/**",route=>route.fulfill({contentType:"text/html",body:`<!doctype html><body><script>
    window.addEventListener("message",async event=>{
      const m=event.data;
      if(!m || m.type!=="application/x-postmate-v1+json" || event.source!==parent) return;
      const send=payload=>parent.postMessage({type:m.type,...payload},event.origin);
      if(m.postmate==="handshake"){send({postmate:"handshake-reply"});return;}
      if(m.postmate!=="call" || !m.data) return;
      const q=typeof m.data==="string"?JSON.parse(m.data):m.data;
      let envelope;
      try {
        const result=await window.fixtureWalletRequest(q.method,q.params);
        envelope=result?.rpcError ? {callId:q.callId,success:false,error:result.rpcError} : {callId:q.callId,success:true,result};
      }
      catch(e){envelope={callId:q.callId,success:false,error:{code:-32603,message:"NotAllowedError: authenticator did not complete"}};}
      send({postmate:"emit",value:{name:"ows:rpcCallback",data:JSON.stringify(envelope)}});
    });
    </script>`}));
  const page=await ctx.newPage();
  await page.route("**/api/workspace/swaps",async route=>{
    const body=route.request().method()==="POST" ? route.request().postDataJSON() : null;
    if (body?.chain !== 5042002) return route.continue();
    if (body.action === "verify") return route.fulfill({json:{status:"pending"}});
    await route.fulfill({json:{minimum:"100",output:"105",fee:"20000000000000",deadline:Math.floor(Date.now()/1000)+300,
      block:"100",funded:fundedArc,balance:fundedArc?"2":"0",recipient:account.address,relayerRpcUnavailable:arcRelayDown}});
  });
  await page.route("**/api/market?asset=*",async route=>{
    const asset = new URL(route.request().url()).searchParams.get("asset");
    const end = Math.floor(Date.now()/86_400_000)-1;
    const source = asset === "USDC" ? "Kraken" : "Coinbase";
    await route.fulfill({json:{asset,source,points:Array.from({length:30},(_,i)=>({
      day:end-29+i,close:asset === "USDC" ? 1+i/100_000 : 1700+i,
    }))}});
  });
  await page.goto(url);
  assert.equal(await page.evaluate(()=>window.isSecureContext),true);
  await page.getByRole("button",{name:"Connect wallet",exact:true}).first().click();
  await expect(page.getByRole("button",{name:"Retry signature"})).toBeVisible({timeout:20000});
  assert.equal(await page.evaluate(async () => (await fetch("/api/session")).status),401);
  await page.getByRole("button",{name:"Retry signature"}).click();
  await page.getByRole("link",{name:"Open workspace"}).first().click();
  await expect(page.getByRole("heading",{name:"Choose your treasury"})).toBeVisible();
  assert.equal(await page.evaluate(async () => (await fetch("/api/workspace",{headers:{"x-jarx-account":"0x0000000000000000000000000000000000000001"}})).status),401);
  assert.equal(connects,1); assert.equal(challenges.length,2); assert.notEqual(challenges[0],challenges[1]);
  assert.ok(challenges.every(message => message.startsWith(new URL(url).host + " wants you to sign in")));
  const missingChallenge = await page.evaluate(async () => {
    const response = await fetch("/api/session", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "verify", signature: "0x12" }),
    });
    return { status: response.status, reason: (await response.json()).reason };
  });
  assert.deepEqual(missingChallenge, { status: 401, reason: "challenge_unavailable" });
  await page.getByRole("link",{name:"Watch an address"}).click();
  await page.getByLabel("Public address").fill(account.address);
  await page.getByRole("button",{name:"Check and save address"}).click();
  await expect(page.getByText(/3.25 USDC at block 291/)).toBeVisible();
  await page.getByRole("link",{name:/Inspect →/}).click();
  await expect(page.getByText("3.25 USDC",{exact:true})).toBeVisible();
  await expect(page.getByRole("link",{name:"← Back to your workspace"})).toHaveAttribute("href","/workspace?setup=connect");
  await page.getByRole("link",{name:"← Back to your workspace"}).click();
  await expect(page.getByRole("heading",{name:"Watch an existing address"})).toBeVisible();
  await page.getByRole("link",{name:"← Your workspace"}).click();
  await page.getByRole("link",{name:/Create a treasury/}).click();
  await expect(page.getByRole("heading",{name:"Create your treasury", exact:true})).toBeVisible();
  await expect(page.getByText("25 test USDC", { exact:true })).toBeVisible();
  await page.setViewportSize({ width: 1878, height: 921 });
  const flow = await page.locator(".fee-route").boundingBox();
  const review = await page.locator(".treasury-review").boundingBox();
  assert.ok(flow && review && flow.x >= 0 && flow.x + flow.width <= review.x);
  assert.ok(review.x + review.width <= 1878);
  await page.getByRole("button", { name:"Pause motion" }).click();
  await expect(page.locator(".route-field span").first()).toHaveCSS("animation-play-state", "paused");
  await page.getByRole("button", { name:"Play motion" }).click();
  await expect(page.locator(".route-field span").first()).toHaveCSS("animation-play-state", "running");
  await page.emulateMedia({ reducedMotion:"reduce" });
  await expect(page.locator(".route-field span").first()).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion:"no-preference" });
  {
    await page.getByRole("button",{name:"Save setup",exact:true}).click();
    await expect(page.getByText(/Setup saved/)).toBeVisible();
  }
  await page.reload();
  await expect(page.getByRole("heading",{name:"Create your treasury", exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Check availability"}).click();
  await expect(page.getByRole("status").getByText(/Checked at .* shared Base Sepolia contracts are still pending/)).toBeVisible();
  assert.equal(challenges.length,2);
  evm=await browserChain(await port(),manifests,account);
  await page.getByRole("button",{name:"Check availability"}).click();
  await expect(page.getByText("Contracts available. You can now create your treasury with 1Shot.")).toBeVisible();
  const submission = page.waitForResponse(response => response.url().endsWith("/api/workspace")
    && response.request().method() === "POST" && response.request().postDataJSON()?.action === "submitted");
  await page.getByRole("button",{name:"Create with 1Shot"}).click();
  assert.equal((await submission).status(), 200, "Accept the relayed receipt as the wallet's submission");
  const workspaceNav = page.getByRole("navigation", { name: "Workspace pages" });
  async function openSection(name: string) {
    const link = workspaceNav.getByRole("link", {name, exact:true});
    const href = await link.getAttribute("href");
    assert.ok(href && href.includes("#"));
    await link.click();
    await expect(page.locator("#" + href.split("#")[1])).toBeVisible();
  }
  async function openBasketSale() {
    await openSection("Fee sources");
    await page.getByRole("navigation",{name:"Section views"}).getByRole("link",{name:"Basket sale",exact:true}).click();
    await expect(page.locator("#basket-sale")).toBeVisible();
  }
  async function openTreasuryAgent() {
    await openSection("Agents");
    await page.getByRole("navigation",{name:"Treasury crew"}).getByRole("link",{name:"Treasury",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Payout rules",exact:true})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Basket buyer",exact:true})).toBeHidden();
  }
  const openDelivery = (name: string) => page.getByRole("navigation", {name:"Delivery routes"}).getByRole("link", {name, exact:true}).click();
  await expect(page.getByRole("heading", { name: "Treasury overview", exact: true })).toBeVisible({timeout:30000});
  await openTreasuryAgent();
  await expect(page.getByRole("heading", { name: "Payout rules", exact: true })).toBeVisible();
  await openSection("Activity");
  await page.getByRole("link", {name:"Delivery tracker", exact:true}).click();
  await openDelivery("Base → Ethereum");
  await expect(page).toHaveURL(/#delivery-title$/);
  await expect(page.locator("#delivery-title")).toBeInViewport();
  const deliveryForm = page.getByRole("region",{name:"Cross-chain delivery"});
  await expect(deliveryForm.getByLabel("Ethereum Sepolia recipient")).toHaveValue(account.address);
  await deliveryForm.getByLabel("Amount in test USDC").fill("0");
  await deliveryForm.getByRole("button",{name:"Get delivery quote"}).click();
  await expect(deliveryForm.getByRole("alert")).toHaveText("Enter a positive test USDC amount.");
  const arcDelivery = page.getByRole("region",{name:"Deliver Arc USDC to your Base vault"});
  await openDelivery("Arc → Base");
  const lockedVault = await arcDelivery.getByLabel("Base Sepolia payout vault").inputValue();
  assert.match(lockedVault,/^0x[0-9a-f]{40}$/i);
  await expect(arcDelivery.getByLabel("Base Sepolia payout vault")).toHaveAttribute("readonly","");
  const arcQuotePattern = "**/api/workspace/delivery?route=arc-base";
  const quoteMismatch = await page.evaluate(async ({owner})=>(await fetch("/api/workspace/delivery?route=arc-base",{
    method:"POST",headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},
    body:JSON.stringify({action:"quote",recipient:owner,amount:"10000000",feeLimitBps:200}),
  })).status,{owner:account.address});
  assert.equal(quoteMismatch,400,"An Arc delivery can only quote the current Base vault");
  await page.route(arcQuotePattern,async route=>{
    if (route.request().method()!=="POST") return route.continue();
    const body=route.request().postDataJSON();
    assert.equal(body.action,"quote");
    assert.equal(body.recipient.toLowerCase(),lockedVault.toLowerCase());
    await route.fulfill({json:{balance:"40000000",allowance:"0",estimatedFee:"52309",maxFee:"62771",
      expiresAt:Date.now()+60_000,walletBlocked:body.amount==="10000000"}});
  });
  await arcDelivery.getByLabel("Amount in test USDC").fill("0.01");
  await arcDelivery.getByRole("button",{name:"Get delivery quote"}).click();
  await expect(arcDelivery.getByText("Wait. The maximum Circle fee would use the entire transfer.")).toBeVisible();
  await arcDelivery.getByLabel("Amount in test USDC").fill("10");
  await arcDelivery.getByRole("button",{name:"Get delivery quote"}).click();
  await expect(arcDelivery.getByText(/1Shot’s Arc gas estimator cannot reach/)).toBeVisible();
  await expect(arcDelivery.getByRole("button",{name:"Approve USDC in 1Shot"})).toHaveCount(0);
  await page.unroute(arcQuotePattern);
  const ethConversion = page.getByRole("region",{name:"Convert Ethereum Sepolia WETH"});
  const ethDelivery = page.getByRole("region",{name:"Deliver Ethereum Sepolia USDC to your Base vault"});
  const conversionUrl = "**/api/workspace/conversion";
  let savedConversion = false;
  const verifiedConversion = {hash:"0x"+"9".repeat(64),block:"102",blockHash:"0x"+"8".repeat(64),index:0,
    amount:"200000000000",received:"1000000"};
  await page.route(conversionUrl,async route=>{
    if (route.request().method()==="GET") {
      return route.fulfill({json:{conversion:savedConversion ? verifiedConversion : null}});
    }
    const body = route.request().postDataJSON();
    if (body.action==="verify") {
      assert.equal(body.hash,"0x"+"9".repeat(64));
      savedConversion = true;
      return route.fulfill({json:{status:"confirmed",received:"1000000",evidence:verifiedConversion}});
    }
    assert.equal(body.action,"quote");
    return route.fulfill({json:{amount:body.amount,output:"900",minimum:"895",allowance:"0",balance:body.amount,
      deadline:Math.floor(Date.now()/1000)+240,circleFee:"62771",networkBudget:"5000",status:"cost"}});
  });
  const routeReviewUrl = "**/api/workspace/route-review";
  await page.route(routeReviewUrl,route=>route.fulfill({json:{
    routes:[
      {name:"Ethereum Sepolia USDC → Base",href:"#ethereum-to-base",state:"Review",detail:"1 test USDC in your wallet."},
      {name:"Ethereum Sepolia WETH → USDC",href:"#conversion-title",state:"Waiting",detail:"Estimated cost exceeds 2%."},
    ],review:[],coverage:[{network:"Ethereum Sepolia",block:"101"}],
  }}));
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  await page.getByText("Route diagnostics",{exact:true}).click();
  await expect(page.getByText("Ethereum Sepolia · Scanned through block 101")).toBeVisible();
  await page.getByRole("link",{name:"Ethereum Sepolia WETH → USDC"}).click();
  await expect(ethConversion).toBeVisible();
  await expect(ethDelivery.getByLabel("Base Sepolia payout vault")).toHaveValue(lockedVault);
  await ethDelivery.getByText("Automatic settlement to Base",{exact:true}).click();
  await expect(ethDelivery.getByText("Automatic settlement needs a verified Ethereum Sepolia permission deployment.")).toBeVisible();
  await ethConversion.getByLabel("Amount in test WETH").fill("0.0000002");
  await ethConversion.getByRole("button",{name:"Get conversion quote"}).click();
  await expect(ethConversion.getByRole("status")).toContainText("Wait. Estimated route costs");
  await expect(ethConversion.getByRole("button",{name:/Approve WETH/})).toHaveCount(0);
  await page.evaluate(({owner})=>localStorage.setItem("jarx.conversion."+owner.toLowerCase()+".confirmed",JSON.stringify({
    hash:"0x"+"9".repeat(64),kind:"convert",amount:"200000000000",minimum:"895",
  })),{owner:account.address});
  await page.reload();
  await ethConversion.getByRole("button",{name:"Review last conversion"}).click();
  await expect(ethDelivery.getByLabel("Amount in test USDC")).toHaveValue("1");
  await expect(ethConversion.getByRole("link",{name:/View Ethereum receipt/})).toHaveAttribute("href",/sepolia\.etherscan\.io\/tx\/0x9/);
  await page.reload();
  await ethConversion.getByRole("button",{name:"Use proceeds for delivery"}).click();
  await expect(ethDelivery.getByLabel("Amount in test USDC")).toHaveValue("1");
  await expect(ethDelivery.getByRole("link",{name:/verified Uniswap conversion/})).toBeVisible();
  await page.unroute(conversionUrl);
  await page.unroute(routeReviewUrl);
  await openSection("Fee sources");
  await expect(page.getByRole("region",{name:"Fee flow"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Project swap run",exact:true})).toBeVisible();
  await page.getByRole("link",{name:"Swaps",exact:true}).click();
  await page.getByRole("heading",{name:"Project swap run",exact:true}).waitFor();
  await expect(page.getByRole("heading",{name:"Swap and collect a fee"})).toBeVisible();
  const swapNetwork = page.getByRole("group",{name:"Swap network"});
  await swapNetwork.getByRole("button",{name:"Ethereum",exact:true}).click();
  await swapNetwork.getByRole("button",{name:"Arc",exact:true}).click();
  const cards = page.locator(".source-card");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1)).toBeHidden();
  await expect(cards.nth(2)).toBeVisible();
  await expect(cards.nth(2)).toContainText("EURC");
  const arcCard = cards.nth(2);
  await expect(arcCard.getByRole("combobox")).toHaveCount(0);
  await arcCard.getByRole("button",{name:"Get swap quote"}).click();
  const openArc = arcCard.getByRole("button",{name:"Open Arc Testnet in 1Shot"});
  await expect(openArc).toBeVisible();
  assert.equal(arcCalls.length,0);
  await openArc.click();
  await expect.poll(()=>arcCalls).toEqual(["switch","add","switch"]);
  await page.getByRole("button",{name:"Close wallet"}).click();
  assert.equal(selectedChain,"0x4cef52");
  fundedArc=true;
  arcRelayDown=true;
  await arcCard.getByRole("button",{name:"Refresh quote"}).click();
  const reviewArc = arcCard.getByRole("button",{name:"Review on Arc Testnet in 1Shot"});
  await expect(arcCard.getByText(/1Shot can’t reach its Arc gas estimation endpoint/)).toBeVisible();
  await expect(reviewArc).toHaveCount(0);
  assert.ok(!arcCalls.includes("send"));
  arcRelayDown=false;
  await arcCard.getByRole("button",{name:"Check 1Shot again"}).click();
  selectedChain="0x14a34";
  blockArcSwitch=true;
  await reviewArc.click();
  await expect(arcCard.getByRole("alert")).toContainText("1Shot couldn’t select Arc Testnet");
  assert.ok(!arcCalls.includes("send"));
  blockArcSwitch=false;
  await reviewArc.click();
  await expect.poll(()=>arcCalls.at(-1)).toBe("send");
  await arcCard.getByRole("button",{name:"Stop tracking"}).click();
  await swapNetwork.getByRole("button",{name:"Base",exact:true}).click();
  await expect(cards.first().getByText("Your first confirmed swap fee will appear here.")).toBeVisible();
  await openSection("Overview");
  const overview = page.locator("#overview");
  const activity = page.locator("#activity");
  const agents = page.locator("#agents");
  await expect(overview.getByRole("region",{name:"Available to claim"})).toContainText("0 test USDC");
  await expect(overview.getByRole("region",{name:"Balances by network"})).toContainText("40 test USDC");
  const market = overview.getByRole("region",{name:"Token prices"});
  await expect(market.getByRole("img",{name:/ETH daily USD closes/})).toBeVisible();
  await market.getByLabel("Market token").selectOption("USDC");
  await market.getByRole("button",{name:"7D"}).click();
  await expect(market.getByText(/daily market closes in USD · Kraken/i)).toBeVisible();
  await expect(market.getByRole("img",{name:/USDC daily USD closes/})).toBeVisible();
  await openSection("Fee sources");
  const collection = page.locator("#fee-sources");
  await expect(collection.getByRole("region",{name:"Base jar assets"})).toContainText("Wrapped Ether");
  const charts = collection.getByRole("region",{name:"Fees collected"});
  await expect(charts.getByText("No verified fees in this period on Base Sepolia.")).toBeVisible();
  const dailyReceipt = {hash:"0x"+"5".repeat(64),block:"1",blockHash:"0x"+"6".repeat(64),
    time:Math.floor(Date.now()/1000),index:0,fee:"2000000000000",input:"1000000000000000",output:"200"};
  const chartDb = new pg.Client({connectionString:databaseUrl});
  await chartDb.connect();
  try {
    await chartDb.query(`INSERT INTO jarx.swap_receipts
      (workspace_id,chain_id,tx_hash,log_index,block_number,block_hash,evidence)
      SELECT id,5042002,$2,0,1,$3,$4::jsonb FROM jarx.workspaces WHERE owner=$1`,
      [account.address.toLowerCase(),dailyReceipt.hash,dailyReceipt.blockHash,JSON.stringify(dailyReceipt)]);
    await chartDb.query(`INSERT INTO jarx.deliveries
      (workspace_id,route,source_hash,recipient,amount,max_fee,state)
      SELECT id,'arc-base',$2,$3,10000000,62771,'waiting_attestation' FROM jarx.workspaces WHERE owner=$1`,
      [account.address.toLowerCase(),"0x"+"8".repeat(64),lockedVault.toLowerCase()]);
  } finally { await chartDb.end(); }
  await openSection("Overview");
  await overview.getByRole("button",{name:"Run treasury checks"}).click();
  await expect(overview.getByText("Treasury checks updated.")).toBeVisible();
  await openSection("Activity");
  const pendingTransfers=activity.getByRole("region",{name:"Pending deliveries · 1"});
  await expect(pendingTransfers).toContainText("waiting for Circle’s attestation");
  await expect(pendingTransfers.getByRole("link",{name:/Source receipt/})).toHaveAttribute("href",/testnet\.arcscan\.app\/tx\/0x8/);
  await activity.getByText("Daily recap · UTC",{exact:true}).click();
  await expect(activity.locator(".dashboard-recap")).toContainText("0.000002 test USDC · 1 receipt");
  await openSection("Fee sources");
  await collection.getByRole("button",{name:"Replay",exact:true}).click();
  await expect(collection.locator(".desk-flying-token")).toBeVisible();
  await charts.getByLabel("Fee network").selectOption("5042002");
  await charts.getByRole("button",{name:"30D"}).click();
  await expect(charts.getByText(/0\.000002 test USDC · 1 receipt/)).toBeVisible();
  await openSection("Agents");
  const chat = agents.getByRole("region",{name:"Ask Rex"});
  await chat.getByRole("button",{name:"What can I claim?"}).click();
  await expect(chat.getByText(/Your Base vault holds 0 test USDC available to claim/)).toBeVisible();
  await chat.getByLabel("Ask about your treasury").fill("Show my fees");
  await chat.getByRole("button",{name:"Send"}).click();
  await expect(chat.getByRole("link",{name:/Arc Testnet latest receipt/})).toHaveAttribute("href",/testnet\.arcscan\.app\/tx\/0x/);
  await openSection("Fee sources");
  await page.getByRole("link",{name:"Swaps",exact:true}).click();
  await cards.first().getByLabel("Pay in test ETH").fill("0");
  await cards.first().getByRole("button",{name:"Get swap quote"}).click();
  await expect(page.getByRole("alert").getByText("Enter 0.0001 to 0.01 test ETH.")).toBeVisible();
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  const feeJar = await page.locator(".treasury-address").innerText();
  assert.match(feeJar, /^0x[0-9a-f]{40}$/i);
  await openSection("Fee sources");
  await expect(page.locator("#jar-settlement")).toBeHidden();
  await charts.getByLabel("Fee network").selectOption("84532");
  await collection.getByRole("link",{name:/Review basket/}).click();
  await expect(page.getByRole("heading",{name:"Base fee basket"})).toBeVisible();
  await openSection("Agents");
  await page.getByRole("navigation",{name:"Treasury crew"}).getByRole("link",{name:"Basket buyer",exact:true}).click();
  await page.getByRole("button",{name:"Check buyer decision"}).click();
  await expect(page.getByText("Waiting for the first fee.")).toBeVisible();
  await openBasketSale();
  await page.getByText("Payout history",{exact:true}).click();
  await expect(page.getByText("No payout receipts recorded yet.")).toBeVisible();
  await expect(page.getByText(/^Estimated resale value/)).toBeVisible();
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  await page.getByRole("button",{name:"Copy fee jar address"}).click();
  await expect(page.getByRole("status").getByText("Address copied.")).toBeVisible();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), feeJar);
  await openSection("Overview");
  await expect(page.locator(".vault-amount")).toHaveText("0 test USDC");
  await openTreasuryAgent();
  await page.getByText("Set payout rule",{exact:true}).click();
  await page.getByLabel("Maximum per payout").fill("10");
  await page.getByRole("button",{name:"Save payout rule"}).click();
  await expect(page.getByText("Payout rule saved.")).toBeVisible();
  await page.getByRole("button",{name:"Check payout rule"}).click();
  await expect(page.getByText("Waiting for the vault to reach your minimum.")).toBeVisible();
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  await page.getByText("Contract addresses", { exact:true }).click();
  const releaser = (await page.getByText("Releaser at setup",{exact:true}).locator("xpath=following-sibling::dd[1]").innerText()).trim();
  assert.match(releaser, /^0x[0-9a-f]{40}$/i);
  const creationHref = await page.getByRole("link",{name:/View creation receipt/}).getAttribute("href");
  await evm.seedBasket(feeJar as `0x${string}`);
  await openBasketSale();
  await page.getByText("Check a release receipt", { exact:true }).click();
  const releaseInput = page.getByLabel("Base Sepolia release transaction hash");
  await releaseInput.fill(creationHref!.split("/").at(-1)!);
  await page.getByRole("button",{name:"Verify release"}).click();
  await expect(page.getByText("This receipt has no verified release payment into your vault.")).toBeVisible();
  await page.getByRole("button",{name:"Refresh jar"}).click();
  await expect(page.getByRole("button",{name:"Review basket purchase"})).toHaveCount(0);
  await page.getByRole("link",{name:/Open shareable purchase page/}).click();
  await page.getByRole("button",{name:"Review basket purchase"}).click();
  await page.getByRole("button",{name:"Approve exact USDC amount"}).click();
  await expect(page.getByText("USDC approved. Review the current basket before paying.")).toBeVisible({timeout:15000});
  await page.getByRole("button",{name:"Pay and release in 1Shot"}).click();
  await expect(page.getByText(/Basket payment of 25 test USDC confirmed/)).toBeVisible({timeout:15000});
  await page.goto(url+"/workspace#basket-sale");
  await page.getByText("Payout history",{exact:true}).click();
  await expect(page.getByText("Buyer payment · 25 test USDC")).toBeVisible();
  await expect(page.locator("#basket-sale").getByText("Available to claim",{exact:true}).locator("xpath=following-sibling::dd")).toHaveText("25 test USDC");
  await openSection("Overview");
  await expect(page.locator(".vault-amount")).toHaveText("25 test USDC");
  await openSection("Activity");
  await expect(activity.getByRole("region",{name:"Recent verified receipts"})).toContainText("Basket sale");
  await openTreasuryAgent();
  await page.getByRole("button",{name:"Check payout rule"}).click();
  await page.getByRole("button",{name:"Review agent’s claim"}).click();
  await expect(page.locator("#claim-amount")).toHaveValue("10");
  await page.getByRole("button", { name:"Review in 1Shot" }).click();
  await expect(page.getByText("Claimed 10 test USDC", { exact:true })).toBeVisible({timeout:15000});
  await expect(page.locator(".vault-amount")).toHaveText("15 test USDC");
  await openBasketSale();
  await expect(page.getByText("Owner claim · 10 test USDC")).toBeVisible();
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  const receipt=await page.getByRole("link",{name:/View creation receipt/}).getAttribute("href");
  assert.match(receipt ?? "",/\/tx\/0x[0-9a-f]{64}$/);
  await page.reload();
  await expect(page.getByRole("link",{name:/View creation receipt/})).toHaveAttribute("href",receipt!);
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  await expect(page.locator(".treasury-address")).toHaveText(feeJar);
  await openSection("Overview");
  await expect(page.getByText("Claimed 10 test USDC", { exact:true })).toBeVisible();
  await openTreasuryAgent();
  await page.getByText("Edit payout rule",{exact:true}).click();
  await expect(page.getByLabel("Maximum per payout")).toHaveValue("10");
  await page.getByRole("button",{name:"Pause monitoring"}).click();
  await expect(page.getByText("Monitoring paused.",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Check payout rule"})).toHaveCount(0);
  await openSection("Overview");
  await page.getByRole("button", { name:"Claim USDC" }).click();
  await page.getByRole("button", { name:"Max", exact:true }).click();
  await page.getByRole("button", { name:"Review in 1Shot" }).click();
  await expect(page.getByText("Claimed 15 test USDC", { exact:true })).toBeVisible({timeout:15000});
  await expect(page.locator(".vault-amount")).toHaveText("0 test USDC");
  await openTreasuryAgent();
  const agentMinimum = page.getByLabel("Minimum balance (test USDC)");
  const ruleDetails = page.locator("details").filter({has:agentMinimum});
  await expect(ruleDetails).toBeVisible();
  if (!await ruleDetails.evaluate((element: HTMLDetailsElement)=>element.open)) {
    await ruleDetails.locator("summary").click();
  }
  await agentMinimum.fill("100");
  await page.getByLabel("Maximum per payout").fill("100");
  const destination = "0x0000000000000000000000000000000000000002";
  await page.getByLabel("Ethereum Sepolia recipient (optional)").fill(destination);
  await page.getByRole("button",{name:"Save payout rule"}).click();
  await expect(page.getByText("Payout rule saved.")).toBeVisible();
  await page.getByRole("button",{name:"Check payout rule"}).click();
  await expect(page.getByText(/Waiting for the Base wallet to reach your minimum/)).toBeVisible();
  await openSection("Activity");
  await page.getByRole("link",{name:"Delivery tracker",exact:true}).click();
  await openDelivery("Base → Ethereum");
  await page.getByText("Automatic delivery permission",{exact:true}).click();
  await page.getByRole("button",{name:"Authorize in 1Shot",exact:true}).click();
  await expect(page.getByText(/Authorized for.*until/)).toContainText(destination,{timeout:20000});
  await page.getByRole("button",{name:"Approve capped USDC in 1Shot"}).click();
  await expect(page.getByText(/Token allowance 100 test USDC/)).toBeVisible({timeout:20000});
  await page.getByRole("button",{name:"Revoke on Base Sepolia"}).click();
  await expect(page.getByText("No active permission.")).toBeVisible({timeout:20000});
  const repair=new pg.Client({connectionString:databaseUrl});
  await repair.connect();
  try { await repair.query("DELETE FROM jarx.setup_jobs"); } finally { await repair.end(); }
  await page.goto(url+"/workspace");
  await page.getByRole("button",{name:"Find my jars"}).click();
  await expect(page.getByText("Your Base Sepolia treasury was recovered from its creation receipt.")).toBeVisible();
  await page.getByRole("link",{name:"Setup",exact:true}).click();
  await expect(page.locator(".treasury-address")).toHaveText(feeJar);
  await evm.seedBasket(feeJar as `0x${string}`);
  await openBasketSale();
  await page.getByText("Set basket sale price",{exact:true}).click();
  await page.getByLabel("USDC paid to your vault per sale").fill("1");
  await page.getByRole("button",{name:"Review sale price"}).click();
  await page.getByRole("button",{name:"Confirm price in 1Shot"}).click();
  await expect(page.getByText("Sale price of 1 test USDC confirmed.")).toBeVisible({timeout:15000});
  const offer = await page.getByRole("link",{name:/Open shareable purchase page/}).getAttribute("href");
  assert.ok(offer);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await openSection("Agents");
  const agentPicker = page.getByRole("navigation",{name:"Treasury crew"});
  await expect(agentPicker.getByRole("link")).toHaveCount(4);
  await expect.poll(()=>agentPicker.locator("img").evaluateAll(images=>
    images.filter(image=>image instanceof HTMLImageElement && image.complete && image.naturalWidth>0).length)).toBe(4);
  await page.getByRole("button",{name:"Run treasury review"}).click();
  const rexReview=page.getByRole("region",{name:"Treasury review"});
  await expect(rexReview.getByText(/Rule-based review/)).toBeVisible({timeout:35_000});
  await expect(rexReview.getByRole("link")).toBeVisible();
  await expect(page.locator("#agents").getByText("Projected jar proceeds",{exact:true})).toHaveCount(0);
  const rexTools=page.getByRole("navigation",{name:"Rex tools"});
  await rexTools.getByRole("link",{name:"Prices & risk",exact:true}).click();
  const priceList = page.getByRole("group",{name:"Token price list"});
  await expect(priceList.getByRole("button",{name:/USDC \/ USD/})).toContainText("$1.0003");
  await priceList.getByRole("button",{name:/USDC \/ USD/}).click();
  await expect(page.locator("#agent-prices").getByLabel("Market token")).toHaveValue("USDC");
  await rexTools.getByRole("link",{name:"Settlement routes",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Settlement comparison"})).toBeVisible();
  const basketPosition = page.getByRole("rowheader",{name:/Base Sepolia · Basket/});
  await expect(basketPosition).toBeVisible({timeout:35_000});
  const assetLabel = await basketPosition.getByText("Base Sepolia · Basket",{exact:true}).boundingBox();
  const custodyLabel = await basketPosition.getByText("Fee jar",{exact:true}).boundingBox();
  assert.ok(assetLabel && custodyLabel && custodyLabel.y>=assetLabel.y+assetLabel.height);
  await agentPicker.getByRole("link",{name:"Rex",exact:true}).click();
  await page.getByRole("textbox",{name:"Ask about your treasury"}).fill("hi");
  await page.getByRole("button",{name:"Send",exact:true}).click();
  await expect(page.getByRole("region",{name:"Ask Rex"}).getByText("Hi. Want to check what you can claim or compare settlement routes?")).toBeVisible();
  const rexChat = page.getByRole("region",{name:"Ask Rex"});
  await rexChat.getByRole("textbox").fill("Which tokens are flagged?");
  await rexChat.getByRole("button",{name:"Send"}).click();
  await rexChat.getByRole("link",{name:/Open managed jars/}).click();
  await expect(page.getByRole("heading",{name:"Managed fee jars"})).toBeVisible();
  await expect(page.getByRole("region",{name:"Crew activity"})).toContainText("Hi. Want to check");
  await agentPicker.getByRole("link",{name:"Rex",exact:true}).click();
  await rexTools.getByRole("link",{name:"Settlement routes",exact:true}).click();
  await page.reload();
  await expect(page.getByRole("rowheader",{name:/Base Sepolia · Basket/})).toBeVisible({timeout:15_000});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await openTreasuryAgent();
  await expect(page.getByRole("navigation",{name:"Treasury crew"}).getByRole("link",{name:"Basket buyer"})).toBeVisible();
  await openBasketSale();
  await expect(workspaceNav.getByRole("link")).toHaveCount(4);
  for (const name of ["Overview", "Fee sources", "Agents", "Activity"]) {
    await expect(workspaceNav.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("link",{name:"Swaps",exact:true}).click();
  await page.getByRole("link",{name:"Add a fee jar"}).click();
  await expect(page.getByRole("heading",{name:"Saved addresses"})).toBeVisible();
  await page.getByLabel("Wallet account").click();
  const walletMenu = page.locator(".workspace-account > div");
  await expect(walletMenu).toBeVisible();
  const triggerBounds = (await page.getByLabel("Wallet account").boundingBox())!;
  const menuBounds = (await walletMenu.boundingBox())!;
  assert.ok(menuBounds.y >= triggerBounds.y+triggerBounds.height && menuBounds.y-triggerBounds.y < 65);
  assert.ok(menuBounds.x >= 0 && menuBounds.x+menuBounds.width <= 390);
  await walletMenu.getByRole("button",{name:"Disconnect wallet"}).click();
  await expect(page.getByRole("heading",{name:"Open your workspace"})).toBeVisible();
  account=privateKeyToAccount(generatePrivateKey());
  await page.getByRole("button",{name:"Connect wallet",exact:true}).click();
  await page.getByRole("link",{name:"← Your workspace"}).click();
  await expect(page.getByRole("heading",{name:"Choose your treasury"})).toBeVisible();
  assert.equal(await page.getByRole("heading",{name:"Saved addresses"}).count(),0);
  await evm.fundBuyer(account.address);
  await page.goto(url+offer);
  await expect(page.getByRole("heading",{name:"Buy fee basket"})).toBeVisible({timeout:20_000});
  await page.getByRole("button",{name:"Review basket purchase"}).click();
  await page.getByRole("button",{name:"Approve exact USDC amount"}).click();
  await expect(page.getByText("USDC approved. Review the current basket before paying.")).toBeVisible({timeout:15000});
  await page.getByRole("button",{name:"Pay and release in 1Shot"}).click();
  await expect(page.getByText(/Basket payment of 1 test USDC confirmed/)).toBeVisible({timeout:15000});
  console.log("PASS wallet retry, workspace isolation, relayed creation, separate buyer sale, TJAR release receipt, and relayed claims.");
} catch(error) {
  const page=browser?.contexts()[0]?.pages()[0];
  if(page) console.error("Browser stopped at",new URL(page.url()).pathname, (await page.locator("main").innerText({timeout:1500}).catch(()=>"")).slice(0,700));
  throw error;
} finally {
  await browser?.close(); server?.kill(); evm?.close();
  tls.closeAllConnections(); tls.close(); rpc.closeAllConnections(); rpc.close();
  await db.stop();
}
