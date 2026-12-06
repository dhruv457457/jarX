import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {randomBytes} from "node:crypto";
import {mkdtemp,writeFile} from "node:fs/promises";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import {createTestClient,createWalletClient,erc20Abi,http,keccak256,parseEther,type Hex} from "viem";
import {generatePrivateKey,privateKeyToAccount} from "viem/accounts";
import {baseSepolia} from "viem/chains";
import {managedDeployment,managedSnapshot} from "../lib/managed-jar";
import {reconcileManagedAction} from "../lib/managed-jar-reconcile";
import {managedReceipts,managedReports,withManagedOperator,type ManagedIntent} from "../lib/managed-jar-store";
import {managedJarAbi,managedJarManifest} from "../lib/managed-jar-types";
import {baseClient,recoverProof} from "../lib/treasury-chain";
import {createTreasuryData,testUsdc} from "../lib/treasury-types";
import {confirm,database,startJob} from "../lib/workspace-store";
import {artifact} from "../scripts/deploy-base.mjs";
import {migrate} from "../scripts/migrate.mjs";
import {browserChain} from "./browser-chain.mjs";

async function freePort() {
  const socket=createServer();
  await new Promise<void>(resolve=>socket.listen(0,"127.0.0.1",resolve));
  const address=socket.address();
  assert.ok(address && typeof address!=="string");
  await new Promise<void>(resolve=>socket.close(()=>resolve()));
  return address.port;
}

const [dbPort,rpcPort]=await Promise.all([freePort(),freePort()]);
const directory=await mkdtemp(join(tmpdir(),"jarx-managed-contracts-"));
const password=randomBytes(16).toString("hex");
const local=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),"jarx-managed-db-")),
  port:dbPort,user:"postgres",password,persistent:false,onLog:()=>{},onError:()=>{}});
const owner=privateKeyToAccount(generatePrivateKey());
const operatorKey=generatePrivateKey();
const operator=privateKeyToAccount(operatorKey);
process.env.DATABASE_URL=`postgres://postgres:${password}@127.0.0.1:${dbPort}/postgres`;
process.env.JARX_DEPLOYMENTS_DIR=directory;
process.env.JARX_MANAGED_OPERATOR_PRIVATE_KEY=operatorKey;
const sql=new pg.Client({connectionString:process.env.DATABASE_URL});
let evm:Awaited<ReturnType<typeof browserChain>>|undefined;

async function pass() {
  await new Promise<void>((resolve,reject)=>{
    const child=spawn(process.execPath,["--import","tsx","scripts/managed-jar-worker.mts","--execute","--once"],
      {env:process.env,stdio:"inherit",windowsHide:true});
    child.once("error",reject);
    child.once("exit",code=>code===0 ? resolve() : reject(new Error("Managed worker check failed.")));
  });
}

async function pending() {
  let intent:ManagedIntent|null=null;
  await withManagedOperator(operator.address,async store=>{ intent=store.pending; });
  return intent as ManagedIntent|null;
}

try {
  await local.initialise();
  await local.start();
  await sql.connect();
  await migrate(sql);
  evm=await browserChain(rpcPort,directory,owner);
  process.env.BASE_SEPOLIA_RPC_URL=evm.url;
  const client=baseClient();
  const transport=http(evm.url,{retryCount:0});
  const test=createTestClient({mode:"anvil",chain:baseSepolia,transport});
  const wallet=createWalletClient({account:owner,chain:baseSepolia,transport});
  const mined=async(hash:Hex)=> {
    const result=await client.waitForTransactionReceipt({hash,pollingInterval:100});
    assert.equal(result.status,"success");
    return result;
  };
  await evm.submit({from:owner.address,to:evm.registry.collectorFactory.address,data:createTreasuryData});
  const proof=await recoverProof(client,evm.registry,owner.address);
  assert.ok(proof);
  await startJob(owner.address);
  await confirm(owner.address,proof);
  await evm.fundBuyer(owner.address);
  await test.setBalance({address:operator.address,value:parseEther("0.01")});

  const build=await artifact("ManagedFeeJarFactory");
  const {contractAddress:factory}=await mined(await wallet.deployContract({
    abi:build.abi,bytecode:build.bytecode.object,args:[proof.factory,operator.address],
  }));
  assert.ok(factory);
  const code=await client.getCode({address:factory});
  assert.ok(code);
  await writeFile(join(directory,managedJarManifest),JSON.stringify({
    chainId:84532,address:factory,registry:proof.factory,operator:operator.address,codeHash:keccak256(code),
  }));
  const deployment=await managedDeployment();
  assert.ok(deployment);
  await mined(await wallet.writeContract({address:factory,abi:managedJarAbi,functionName:"createJars"}));
  const {portfolio}=await managedSnapshot(deployment,owner.address,proof);
  assert.ok(portfolio);

  const fixture=await artifact("TestSettlementAsset");
  const {contractAddress:unknown}=await mined(await wallet.deployContract({abi:fixture.abi,bytecode:fixture.bytecode.object}));
  assert.ok(unknown);
  await mined(await wallet.writeContract({address:unknown,abi:erc20Abi,functionName:"transfer",args:[portfolio.holdJar,3_000_000n]}));
  await mined(await wallet.writeContract({address:testUsdc,abi:erc20Abi,functionName:"transfer",args:[portfolio.settleJar,2_000_000n]}));
  const {timestamp}=await client.getBlock();
  const authorizeHash=await wallet.writeContract({address:factory,abi:managedJarAbi,functionName:"authorize",
    args:[2_000_000n,1_000_000n,Number(timestamp)+1800,0n]});
  const authorizeReceipt=await mined(authorizeHash);
  const reconciled=await reconcileManagedAction({deployment,owner:owner.address,hash:authorizeHash,action:"authorize",
    expected:{revision:"0",budget:"2000000",minimum:"1000000",expiresAt:Number(timestamp)+1800}});
  assert.equal(reconciled.state,"confirmed");
  assert.equal(reconciled.block,String(authorizeReceipt.blockNumber));
  await test.mine({blocks:10});

  await test.setAutomine(false);
  await pass();
  const dropped=await pending();
  assert.ok(dropped);
  assert.equal(dropped.amount,"2000000");
  await test.dropTransaction({hash:dropped.hash});
  await test.setNextBlockTimestamp({timestamp:BigInt(dropped.deadline)+1n});
  await test.mine({blocks:1});
  await pass();
  assert.equal((await pending())?.hash,dropped.hash,"Keep an intent until its deadline is finalized.");

  await test.mine({blocks:80});
  await pass();
  assert.equal(await pending(),null);
  assert.ok((await managedReceipts(owner.address,factory)).some(record=>record.hash===dropped.hash && record.state==="expired"));
  await test.setAutomine(true);
  await pass();
  const replacement=await pending();
  assert.ok(replacement);
  assert.notEqual(replacement.hash,dropped.hash);
  assert.equal(replacement.nonce,dropped.nonce);
  await test.mine({blocks:2});
  await pass();
  await pass();
  assert.equal(await pending(),null);
  const receipts=await managedReceipts(owner.address,factory);
  assert.equal(receipts.filter(record=>record.state==="settled").length,1);
  assert.ok(receipts.some(record=>record.state==="settled" && record.hash===replacement.hash));
  assert.equal(await client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[portfolio.vault]}),2_000_000n);
  assert.equal(await client.readContract({address:unknown,abi:erc20Abi,functionName:"balanceOf",args:[portfolio.holdJar]}),3_000_000n);
  const reports=await managedReports(owner.address,factory);
  assert.equal(reports.length,2);
  assert.ok(reports.some(report=>report.kind==="hold" && report.unsupported.some(asset=>asset.token.toLowerCase()===unknown.toLowerCase())));
  assert.ok(reports.some(report=>report.kind==="auto" && report.receipt?.hash===replacement.hash));
  console.log("PASS managed worker restart, finalized dropped transaction recovery, single vault credit and two jar reports.");
} finally {
  await sql.end();
  await database().end();
  evm?.close();
  await local.stop();
}
