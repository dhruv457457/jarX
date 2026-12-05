import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createPublicClient, createTestClient, createWalletClient, erc20Abi, http, parseAbi, parseEther, toFunctionSelector, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { assessBasket, checkBuyer } from "../lib/buyer";
import { buyBasket, resumeBuyerResale } from "../lib/buyer-execution";
import { basketCall } from "../lib/release-types";
import { buildSwap, swapVenues, weth } from "../lib/swap-types";
import { quoteTreasurySwap } from "../lib/swap-chain";
import { recoverProof, registry, setupData } from "../lib/treasury-chain";
import { testUsdc } from "../lib/treasury-types";
import { latestBuyerResale, payoutActivity, startJob } from "../lib/workspace-store";
import { artifact } from "../scripts/deploy-base.mjs";
import { migrate } from "../scripts/migrate.mjs";

const threshold = 25_000_000n;
const baseline = {weth:1n,usdc:0n,resaleQuote:30_000_000n,price:threshold,gasCost:200_000n,fresh:true};
assert.equal(assessBasket(baseline).state,"eligible");
assert.equal(assessBasket({...baseline,resaleQuote:threshold}).state,"wait");
assert.equal(assessBasket({...baseline,gasCost:null}).state,"cost_unavailable");
assert.equal(assessBasket({...baseline,fresh:false}).state,"stale");
assert.equal(assessBasket({...baseline,price:null}).state,"terms_changed");

async function freePort() {
  const socket = createServer();
  await new Promise<void>(resolve=>socket.listen(0,"127.0.0.1",resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve=>socket.close(()=>resolve()));
  return address.port;
}

const dbPort = await freePort();
const rpcPort = await freePort();
const password = randomBytes(16).toString("hex");
const local = new EmbeddedPostgres({
  databaseDir:await mkdtemp(join(tmpdir(),"jarx-buyer-")),port:dbPort,user:"postgres",password,persistent:false,onLog:()=>{},onError:()=>{},
});
process.env.DATABASE_URL = `postgres://postgres:${password}@127.0.0.1:${dbPort}/postgres`;
const pgClient = new pg.Client({connectionString:process.env.DATABASE_URL});
const forkUrl = process.env.JARX_TEST_FORK_URL ?? (process.env.ALCHEMY_API_KEY
  ? "https://base-sepolia.g.alchemy.com/v2/"+process.env.ALCHEMY_API_KEY : "https://sepolia.base.org");
const fork = spawn("anvil",["--silent","--host","127.0.0.1","--port",String(rpcPort),"--chain-id","84532",
  "--block-time","1","--fork-url",forkUrl,"--fork-block-number","67431020"],{stdio:"ignore",windowsHide:true});
process.env.BASE_SEPOLIA_RPC_URL = "http://127.0.0.1:"+rpcPort;
const transport = http(process.env.BASE_SEPOLIA_RPC_URL,{retryCount:0});
const client = createPublicClient({chain:baseSepolia,transport,cacheTime:0,pollingInterval:200});
const test = createTestClient({chain:baseSepolia,transport,mode:"anvil"});
const collector = privateKeyToAccount(generatePrivateKey());
const buyer = privateKeyToAccount(generatePrivateKey());
const collectorWallet = createWalletClient({chain:baseSepolia,transport,account:collector});
const buyerWallet = createWalletClient({chain:baseSepolia,transport,account:buyer});

try {
  await local.initialise();
  await local.start();
  await pgClient.connect();
  await migrate(pgClient);
  let ready=false;
  for(let i=0;i<50 && !ready;i++) {
    ready=await client.getChainId().then(id=>id===84532).catch(()=>false);
    if (!ready) await delay(200);
  }
  assert.ok(ready,"Buyer fork available");
  const head = await client.getBlock();
  if (head.timestamp < BigInt(Math.floor(Date.now()/1000)-30)) {
    await test.setNextBlockTimestamp({timestamp:BigInt(Math.floor(Date.now()/1000))});
    await test.mine({blocks:1});
  }
  for (const account of [buyer,collector]) await test.setBalance({address:account.address,value:parseEther("1")});
  const config = await registry();
  assert.ok(config);
  const wait = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({hash,confirmations:2,timeout:25_000});
    assert.equal(receipt.status,"success");
    return receipt;
  };
  await wait(await collectorWallet.sendTransaction({to:config.collectorFactory.address,data:setupData}));
  const proof = await recoverProof(client,config,collector.address);
  assert.ok(proof);
  await startJob(collector.address);
  assert.equal((await checkBuyer(proof,buyer.address)).state,"empty");
  const amount = parseEther("0.012");
  const venue = swapVenues[0];
  const scope = {collector:buyer.address,jar:buyer.address};
  const quote = await quoteTreasurySwap(scope,amount);
  await wait(await buyerWallet.sendTransaction({to:venue.router,value:amount,data:buildSwap(
    buyer.address,buyer.address,testUsdc,amount,BigInt(quote.minimum),BigInt(quote.deadline),
  )}));
  const unknownToken = await artifact("TestSettlementAsset");
  const unknown = (await wait(await collectorWallet.deployContract({abi:unknownToken.abi,bytecode:unknownToken.bytecode.object}))).contractAddress;
  assert.ok(unknown);
  const hold = (token:Address,account:Address) => client.readContract({address:token,abi:erc20Abi,functionName:"balanceOf",args:[account]});
  await wait(await collectorWallet.writeContract({address:unknown,abi:erc20Abi,functionName:"transfer",args:[proof.jar,1n]}));
  const fee = parseEther("0.012");
  await wait(await collectorWallet.writeContract({address:weth,abi:parseAbi(["function deposit() payable"]),functionName:"deposit",value:fee}));
  await wait(await collectorWallet.writeContract({address:weth,abi:erc20Abi,functionName:"transfer",args:[proof.jar,fee]}));
  const initial = await checkBuyer(proof,buyer.address);
  assert.equal(initial.state,"eligible");
  const stale = basketCall({...proof,collector:buyer.address},"release",initial.snapshot);
  assert.ok(stale);
  await wait(await collectorWallet.writeContract({address:proof.releaser,
    abi:parseAbi(["function setConfig(address,address,uint256,uint256)"]),functionName:"setConfig",
    args:[testUsdc,proof.vault,threshold,20n],
  }));
  await assert.rejects(client.call({...stale,account:buyer.address}),new RegExp(toFunctionSelector("InvalidNonce()"),"i"));
  await assert.rejects(buyBasket(proof,buyer,{maxUsdc:threshold-1n,maxGas:parseEther("0.005")}),/USDC budget/);
  const oldBuyer = await hold(testUsdc,buyer.address);
  const purchase = await buyBasket(proof,buyer,{maxUsdc:threshold,maxGas:parseEther("0.005")});
  assert.equal(purchase.kind,"release");
  assert.equal(await hold(testUsdc,proof.vault),threshold);
  assert.equal(oldBuyer-await hold(testUsdc,buyer.address),threshold);
  assert.equal(await hold(weth,proof.jar),0n);
  assert.equal(await hold(unknown,proof.jar),1n);
  assert.deepEqual((await payoutActivity(collector.address)).receipts,[{kind:"release",hash:purchase.hash,amount:String(threshold)}]);
  assert.equal((await checkBuyer(proof,buyer.address)).state,"empty");

  const smallerThreshold = 5_000_000n;
  await wait(await collectorWallet.writeContract({address:proof.releaser,
    abi:parseAbi(["function setConfig(address,address,uint256,uint256)"]),functionName:"setConfig",
    args:[testUsdc,proof.vault,smallerThreshold,20n],
  }));
  await wait(await collectorWallet.writeContract({address:weth,abi:parseAbi(["function deposit() payable"]),functionName:"deposit",value:fee}));
  await wait(await collectorWallet.writeContract({address:weth,abi:erc20Abi,functionName:"transfer",args:[proof.jar,fee]}));
  const originalWeth = await hold(weth,buyer.address);
  const startingUsdc = await hold(testUsdc,buyer.address);
  const gasCap = parseEther("0.005");
  const sale = await buyBasket(proof,buyer,{maxUsdc:smallerThreshold,maxGas:gasCap,autoResell:true});
  assert.equal(sale.kind,"release");
  assert.equal(await hold(weth,buyer.address),originalWeth+fee);
  const overBudget = await resumeBuyerResale(proof,buyer,1n);
  assert.equal(overBudget?.kind,"held");
  assert.match((await latestBuyerResale(collector.address))?.holdReason ?? "",/fee budget/);
  assert.equal(await hold(weth,buyer.address),originalWeth+fee);
  let resold = false;
  for (let attempt=0;attempt<16 && !resold;attempt++) {
    const result = await resumeBuyerResale(proof,buyer,gasCap);
    assert.ok(result);
    assert.notEqual(result.kind,"held",JSON.stringify(result));
    resold = result.kind==="resold";
    if (!resold) await delay(1200);
  }
  assert.ok(resold,"The opted-in resale should confirm.");
  assert.equal(await hold(weth,buyer.address),originalWeth);
  assert.ok(await hold(testUsdc,buyer.address)>startingUsdc);
  assert.equal(await hold(testUsdc,proof.vault),threshold+smallerThreshold);
  assert.equal(await resumeBuyerResale(proof,buyer,gasCap),null);
  const resale = await latestBuyerResale(collector.address);
  assert.ok(resale);
  assert.equal(resale.state,"sold");
  assert.equal(resale.releaseHash,sale.hash);
  assert.ok(resale.saleHash);
  assert.equal("raw" in resale,false);
  assert.equal(await latestBuyerResale(buyer.address),null);
  console.log("PASS buyer budget, vault credit, separate acquired lot, hold below budget and resumable Uniswap resale.");
} finally {
  fork.kill();
  await pgClient.end();
  await (globalThis as typeof globalThis & {jarxPool?:pg.Pool}).jarxPool?.end();
  await local.stop();
}
