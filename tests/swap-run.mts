import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createPublicClient, createTestClient, createWalletClient, erc20Abi, http, parseAbi, parseEther,
  type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { basketPriceCall } from "../lib/release-types";
import { changeSwapRun, planKey, planSwapRun, recordingConfig, visibleSwapRun } from "../lib/swap-run";
import { recoverProof, registry, setupData } from "../lib/treasury-chain";
import { testUsdc, vaultAbi } from "../lib/treasury-types";
import { readSwapRun, recentPayouts, startJob } from "../lib/workspace-store";
import { migrate } from "../scripts/migrate.mjs";

async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const {port} = server.address() as {port:number};
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  return port;
}

const port = await freePort();
const [dbPort,dir] = await Promise.all([freePort(),mkdtemp(join(tmpdir(),"jarx-recording-"))]);
const fork = spawn("anvil",["--host","127.0.0.1","--port",String(port),"--chain-id","84532","--block-time","1","--gas-price","0",
  "--fork-url",process.env.JARX_TEST_FORK_URL ?? "https://sepolia.base.org","--fork-block-number","67451059","--silent"],
  {stdio:"ignore",windowsHide:true});
const db = new EmbeddedPostgres({databaseDir:join(dir,"pg"),port:dbPort,password:"fixture-only",user:"postgres",persistent:false,
  onLog:()=>{},onError:()=>{}});
const endpoint = "http://127.0.0.1:"+port;
const transport = http(endpoint,{retryCount:0,timeout:20000});
Object.assign(process.env,{BASE_SEPOLIA_RPC_URL:endpoint,DATABASE_URL:`postgres://postgres:fixture-only@127.0.0.1:${dbPort}/postgres`});
const client = createPublicClient({chain:baseSepolia,transport,cacheTime:0,pollingInterval:250});
const test = createTestClient({chain:baseSepolia,mode:"anvil",transport});
const owner = privateKeyToAccount(generatePrivateKey());
const traderKey = generatePrivateKey(), buyerKey = generatePrivateKey();
const trader = privateKeyToAccount(traderKey), buyer = privateKeyToAccount(buyerKey);
const wallet = createWalletClient({chain:baseSepolia,account:owner,transport});
const marketAbi = parseAbi(["function masterMinter() view returns (address)",
  "function configureMinter(address,uint256) returns (bool)","function mint(address,uint256) returns (bool)"]);
const balance = (account:Address) => client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[account]});

async function confirmed(hash:Hex) {
  const receipt = await client.waitForTransactionReceipt({hash,confirmations:2,timeout:30_000});
  assert.equal(receipt.status,"success");
}
try {
  await db.initialise();
  await db.start();
  const dbClient = new pg.Client({connectionString:process.env.DATABASE_URL});
  await dbClient.connect();
  try { await migrate(dbClient); } finally { await dbClient.end(); }
  for (let i=0;i<60;i++) {
    if (await client.getChainId().catch(()=>0) === baseSepolia.id) break;
    await delay(250);
  }
  const secondsBehind = Math.floor(Date.now()/1000)-Number((await client.getBlock()).timestamp);
  if (secondsBehind > 0) {
    await test.increaseTime({seconds:secondsBehind});
    await test.mine({blocks:1});
  }
  for (const account of [owner,trader,buyer]) await test.setBalance({address:account.address,value:parseEther("2")});
  const minter = await client.readContract({address:testUsdc,abi:marketAbi,functionName:"masterMinter"});
  await test.impersonateAccount({address:minter});
  await test.setBalance({address:minter,value:parseEther("1")});
  const issuer = createWalletClient({account:minter,chain:baseSepolia,transport});
  await confirmed(await issuer.writeContract({address:testUsdc,abi:marketAbi,functionName:"configureMinter",args:[owner.address,10_000_000_000n]}));
  await confirmed(await wallet.writeContract({address:testUsdc,abi:marketAbi,functionName:"mint",args:[trader.address,10_000_000n]}));
  await confirmed(await wallet.writeContract({address:testUsdc,abi:marketAbi,functionName:"mint",args:[buyer.address,10_000_000n]}));
  const manifest = (await registry())!;
  await confirmed(await wallet.sendTransaction({to:manifest.collectorFactory.address,data:setupData}));
  const proof = (await recoverProof(client,manifest,owner.address))!;
  await startJob(owner.address);
  await confirmed(await wallet.sendTransaction(basketPriceCall(proof,50_000n,2n)));
  assert.equal(await balance(proof.vault),0n);

  const env = {...process.env,JARX_RECORDING_OWNER:owner.address,JARX_RECORDING_USDC_PER_SWAP:"500",
    JARX_RECORDING_TRADER_KEY:traderKey,JARX_RECORDING_BUYER_KEY:buyerKey};
  const {stdout} = await promisify(execFile)(process.execPath,["--import","tsx","scripts/prepare-recording-pools.mts",
    "--execute","--project-dollar","--seed","2000","--max-gas-eth","0.05"],{env:{...env,JARX_DEPLOYMENTS_DIR:dir},timeout:180_000});
  const tokens = stdout.match(/^JARX_RECORDING_TOKENS=(.+)$/m)?.[1].trim();
  assert.ok(tokens,"Two real V3 pool addresses were resolved from the factory.");
  const input = stdout.match(/^JARX_RECORDING_INPUT_TOKEN=(.+)$/m)?.[1].trim();
  assert.ok(input);
  Object.assign(process.env,env,{JARX_RECORDING_TOKENS:tokens,JARX_RECORDING_INPUT_TOKEN:input});
  const config = recordingConfig(owner.address)!;
  assert.equal(recordingConfig(buyer.address),null);
  const plan = await planSwapRun(config,proof);
  const run = (await changeSwapRun(config,proof,"start",undefined,planKey(plan)))!;
  assert.equal((await changeSwapRun(config,proof,"start",undefined,planKey(plan)))?.id,run.id);
  let observedFeesBeforeSettlement = false;
  for (let i=0;i<65;i++) {
    const progress = (await changeSwapRun(config,proof,"advance",run.id))!;
    if (progress.pending) assert.ok(!("pending" in visibleSwapRun(progress)!));
    if (progress.state === "settled") break;
    assert.ok(["running","waiting"].includes(progress.state),progress.reason);
    if (!observedFeesBeforeSettlement && progress.trades.length > 0) {
      assert.equal(await balance(proof.jar),1_000_000n);
      assert.equal(await balance(proof.vault),0n);
      observedFeesBeforeSettlement = true;
    }
    await delay(900);
  }
  const saved = (await readSwapRun(owner.address))!;
  assert.ok(observedFeesBeforeSettlement);
  assert.equal(saved.id,run.id);
  assert.equal(saved.state,"settled");
  assert.equal(new Set(saved.trades.map(trade=>trade.hash)).size,10);
  assert.deepEqual([...new Set(saved.trades.map(trade=>trade.symbol))],["jxPEPE","jxDOGE"]);
  assert.ok(saved.trades.every(trade=>trade.fee === "1000000"));
  assert.equal(await balance(proof.vault),50_000n);
  assert.equal((await recentPayouts(owner.address))[0]?.hash,saved.releaseHash);
  await confirmed(await wallet.writeContract({address:proof.vault,abi:vaultAbi,functionName:"withdraw",args:[20_000n]}));
  assert.equal(await balance(proof.vault),30_000n);
  assert.equal(await balance(owner.address),20_000n);
  console.log("PASS V3 pool provisioning, ten distinct swaps, verified basket credit, persisted run, and partial owner claim on the Base Sepolia fork.");
} finally {
  fork.kill();
  await (globalThis as typeof globalThis & {jarxPool?:pg.Pool}).jarxPool?.end();
  await db.stop();
  await rm(dir,{recursive:true,force:true});
}
