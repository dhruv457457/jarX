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
import { createPublicClient, createTestClient, createWalletClient, erc20Abi, http, parseAbi, parseEther, zeroHash,
  type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia, sepolia } from "viem/chains";
import { inspectDelivery } from "../lib/delivery";
import { sepoliaUsdc } from "../lib/delivery-types";
import { sourceJarFactory, sourceJars } from "../lib/source-jar";
import { burnSourceJar, createSourceJar } from "../lib/source-jar-types";
import { basketPriceCall } from "../lib/release-types";
import { permit2, permitAbi } from "../lib/recording-pools";
import { swapRouter } from "../lib/swap-types";
import { changeSwapRun, planKey, planSwapRun, recordingConfig, visibleSwapRun } from "../lib/swap-run";
import type { SwapRun } from "../lib/swap-run-types";
import { recoverProof, registry, setupData } from "../lib/treasury-chain";
import { testUsdc, vaultAbi, type TreasuryProof } from "../lib/treasury-types";
import { readSwapRun, recentPayouts, recentSwapRuns, startJob } from "../lib/workspace-store";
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
const ethereum = process.argv.includes("--ethereum");
const chain = ethereum ? sepolia : baseSepolia;
const usdc = ethereum ? sepoliaUsdc : testUsdc;
const fork = spawn("anvil",["--host","127.0.0.1","--port",String(port),"--chain-id",String(chain.id),"--block-time","1","--gas-price","0",
  "--fork-url",process.env.JARX_TEST_FORK_URL ?? (ethereum ? "https://ethereum-sepolia-rpc.publicnode.com" : "https://sepolia.base.org"),
  "--fork-block-number",process.env.JARX_TEST_FORK_BLOCK ?? (ethereum ? "12277640" : "67451059"),"--silent"],
  {stdio:"ignore",windowsHide:true});
const db = new EmbeddedPostgres({databaseDir:join(dir,"pg"),port:dbPort,password:"fixture-only",user:"postgres",persistent:false,
  onLog:()=>{},onError:()=>{}});
const endpoint = "http://127.0.0.1:"+port;
const transport = http(endpoint,{retryCount:0,timeout:20000});
Object.assign(process.env,{[ethereum ? "ETH_SEPOLIA_RPC_URL" : "BASE_SEPOLIA_RPC_URL"]:endpoint,
  DATABASE_URL:`postgres://postgres:fixture-only@127.0.0.1:${dbPort}/postgres`});
const client = createPublicClient({chain,transport,cacheTime:0,pollingInterval:250});
const test = createTestClient({chain,mode:"anvil",transport});
const owner = privateKeyToAccount(generatePrivateKey());
const traderKey = generatePrivateKey(), buyerKey = generatePrivateKey();
const trader = privateKeyToAccount(traderKey), buyer = privateKeyToAccount(buyerKey);
const wallet = createWalletClient({chain,account:owner,transport});
const marketAbi = parseAbi(["function masterMinter() view returns (address)",
  "function configureMinter(address,uint256) returns (bool)","function mint(address,uint256) returns (bool)"]);
const balance = (account:Address) => client.readContract({address:usdc,abi:erc20Abi,functionName:"balanceOf",args:[account]});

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
    if (await client.getChainId().catch(()=>0) === chain.id) break;
    await delay(250);
  }
  const secondsBehind = Math.floor(Date.now()/1000)-Number((await client.getBlock()).timestamp);
  if (secondsBehind > 0) {
    await test.increaseTime({seconds:secondsBehind});
    await test.mine({blocks:1});
  }
  for (const account of [owner,trader,buyer]) await test.setBalance({address:account.address,value:parseEther("2")});
  const minter = await client.readContract({address:usdc,abi:marketAbi,functionName:"masterMinter"});
  await test.impersonateAccount({address:minter});
  await test.setBalance({address:minter,value:parseEther("1")});
  const issuer = createWalletClient({account:minter,chain,transport});
  await confirmed(await issuer.writeContract({address:usdc,abi:marketAbi,functionName:"configureMinter",args:[owner.address,10_000_000_000n]}));
  await confirmed(await wallet.writeContract({address:usdc,abi:marketAbi,functionName:"mint",args:[trader.address,20_000_000n]}));
  if (ethereum) await checkEthereumBatch();
  else await checkBaseBatches();
} finally {
  fork.kill();
  await (globalThis as typeof globalThis & {jarxPool?:pg.Pool}).jarxPool?.end();
  await db.stop();
  await rm(dir,{recursive:true,force:true});
}

async function checkBaseBatches() {
  await confirmed(await wallet.writeContract({address:testUsdc,abi:marketAbi,functionName:"mint",args:[buyer.address,10_000_000n]}));
  const manifest = (await registry())!;
  await confirmed(await wallet.sendTransaction({to:manifest.collectorFactory.address,data:setupData}));
  const proof = (await recoverProof(createPublicClient({chain:baseSepolia,transport}),manifest,owner.address))!;
  await startJob(owner.address);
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
  const config = recordingConfig(owner.address);
  if (!config || config.chain!==baseSepolia.id) throw new Error("Expected a Base recording configuration.");
  assert.equal(recordingConfig(buyer.address),null);
  const collectionPlan = await planSwapRun(config,proof);
  assert.match(collectionPlan.settlementIssue ?? "",/basket costs 25 test USDC/i);
  const collection = (await changeSwapRun(config,proof,"start",undefined,planKey(collectionPlan)))!;
  for (let i=0;i<65;i++) {
    const current: SwapRun = (await changeSwapRun(config,proof,"advance",collection.id))!;
    if (current.state === "collected") break;
    assert.equal(current.state,"running",current.reason);
    await delay(900);
  }
  const collected = (await readSwapRun(owner.address))!;
  assert.equal(collected.state,"collected");
  assert.equal(new Set(collected.trades.map(trade=>trade.hash)).size,10);
  assert.equal(collected.releaseHash,undefined);
  assert.equal(await balance(proof.jar),10_000_000n);
  assert.equal(await balance(proof.vault),0n);

  await confirmed(await wallet.sendTransaction(basketPriceCall(proof,50_000n,2n)));
  const plan = await planSwapRun(config,proof);
  assert.equal(plan.settlementIssue,undefined);
  assert.equal(plan.allowances?.length,4);
  assert.deepEqual(plan.allowances?.map(({kind,amount})=>[kind,amount]),
    [["token","5000000000"],["permit","5000000000"],["token","10000000"],["permit","10000000"]]);
  await assert.rejects(changeSwapRun(config,proof,"start",undefined,planKey(plan)),/latest run changed/);
  const run = (await changeSwapRun(config,proof,"start",collection.id,planKey(plan)))!;
  assert.equal((await changeSwapRun(config,proof,"start",collection.id,planKey(plan)))?.id,run.id);
  assert.deepEqual((await recentSwapRuns(owner.address)).map(item=>item.id),[collection.id]);
  assert.equal((await recentSwapRuns(owner.address))[0].trades.length,10);
  assert.deepEqual(await recentSwapRuns(buyer.address),[]);
  let observedFeesBeforeSettlement = false;
  for (let i=0;i<65;i++) {
    const progress: SwapRun = (await changeSwapRun(config,proof,"advance",run.id))!;
    if (progress.pending) assert.ok(!("pending" in visibleSwapRun(progress)!));
    if (progress.state === "settled") break;
    assert.ok(["running","waiting"].includes(progress.state),progress.reason);
    if (!observedFeesBeforeSettlement && progress.trades.length > 0) {
      assert.equal(await balance(proof.jar),11_000_000n);
      assert.equal(await balance(proof.vault),0n);
      observedFeesBeforeSettlement = true;
    }
    await delay(900);
  }
  const saved = (await readSwapRun(owner.address))!;
  assert.ok(observedFeesBeforeSettlement);
  assert.equal(saved.id,run.id);
  assert.equal(saved.state,"settled");
  assert.equal(new Set(saved.approvals).size,4);
  for (const asset of [config.input,testUsdc]) {
    assert.equal(await client.readContract({address:asset,abi:erc20Abi,functionName:"allowance",args:[trader.address,permit2]}),0n);
    const [remaining] = await client.readContract({address:permit2,abi:permitAbi,functionName:"allowance",args:[trader.address,asset,swapRouter]});
    assert.equal(remaining,0n);
  }
  assert.equal(new Set(saved.trades.map(trade=>trade.hash)).size,10);
  assert.deepEqual([...new Set(saved.trades.map(trade=>trade.symbol))],["jxPEPE","jxDOGE"]);
  assert.ok(saved.trades.every(trade=>trade.fee === "1000000"));
  assert.equal(await balance(proof.vault),50_000n);
  assert.equal((await recentPayouts(owner.address))[0]?.hash,saved.releaseHash);
  await confirmed(await wallet.writeContract({address:proof.vault,abi:vaultAbi,functionName:"withdraw",args:[20_000n]}));
  assert.equal(await balance(proof.vault),30_000n);
  assert.equal(await balance(owner.address),20_000n);
  console.log("PASS two batches, four scoped allowance renewals, archived receipts, verified basket credit, and partial owner claim on the Base Sepolia fork.");
}

async function checkEthereumBatch() {
  const env = {...process.env,JARX_RECORDING_OWNER:owner.address,JARX_ETH_RECORDING_AMOUNT:"80",
    JARX_ETH_RECORDING_TRADER_KEY:traderKey,JARX_DEPLOYMENTS_DIR:dir};
  const {stdout} = await promisify(execFile)(process.execPath,["--import","tsx","scripts/prepare-recording-pools.mts",
    "--execute","--ethereum","--project-dollar","--seed","2000","--max-gas-eth","0.05"],{env,timeout:180_000});
  const tokens = stdout.match(/^JARX_ETH_RECORDING_TOKENS=(.+)$/m)?.[1].trim();
  const input = stdout.match(/^JARX_ETH_RECORDING_INPUT_TOKEN=(.+)$/m)?.[1].trim();
  assert.ok(tokens && input,"Two initialized Uniswap v3 pools and their jxUSD token were deployed.");
  Object.assign(process.env,env,{JARX_ETH_RECORDING_TOKENS:tokens,JARX_ETH_RECORDING_INPUT_TOKEN:input});

  const factory = (await sourceJarFactory("ethereum-base"))!;
  const vault = "0xe7312CFECfe8f234C75696E845399941D0155962";
  await confirmed(await wallet.sendTransaction(createSourceJar(factory.factory,vault)));
  await confirmed(await wallet.sendTransaction(createSourceJar(factory.factory,vault)));
  const [first,selected] = await sourceJars(factory,owner.address,vault);
  const proof: TreasuryProof = {collector:owner.address,chainId:baseSepolia.id,vault,
    jar:owner.address,releaser:owner.address,factory:owner.address,jarFactory:owner.address,
    resource:owner.address,recipient:vault,threshold:"25000000",block:"67451059",hash:zeroHash};
  const config = recordingConfig(owner.address,sepolia.id)!;
  await assert.rejects(planSwapRun(config,proof,buyer.address),/Choose an Ethereum jar/);
  await startJob(owner.address);
  const plan = await planSwapRun(config,proof,selected.address);
  assert.equal(plan.jar,selected.address);
  assert.equal(plan.fee,"160000");
  const run = (await changeSwapRun(config,proof,"start",undefined,planKey(plan),selected.address))!;
  for (let i=0;i<65;i++) {
    const progress: SwapRun = (await changeSwapRun(config,proof,"advance",run.id))!;
    if (progress.state === "collected") break;
    assert.equal(progress.state,"running",progress.reason);
    await delay(900);
  }
  const saved = (await readSwapRun(owner.address))!;
  assert.equal(saved.state,"collected");
  assert.equal(new Set(saved.trades.map(trade=>trade.hash)).size,10);
  assert.deepEqual([...new Set(saved.trades.map(trade=>trade.symbol))],["jxPEPE","jxDOGE"]);
  assert.equal(await balance(first.address),0n);
  assert.equal(await balance(selected.address),1_600_000n);
  const deadline = Number((await client.getBlock()).timestamp) + 300;
  const hash = await wallet.sendTransaction(burnSourceJar(selected.address,1_600_000n,90_000n,deadline));
  await confirmed(hash);
  assert.equal(await balance(selected.address),0n);
  const delivery = await inspectDelivery(owner.address,hash,null,null,"ethereum-base",vault);
  assert.equal(delivery.state,"waiting_attestation");
  assert.equal(delivery.amount,"1600000");
  assert.equal(delivery.recipient,vault);
  await assert.rejects(inspectDelivery(buyer.address,hash,null,null,"ethereum-base",vault),/does not match/);
  console.log("PASS ten Ethereum Sepolia swaps, selected jar credit, Circle burn, and collector-bound receipt verification.");
}
