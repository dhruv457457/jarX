import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { createWalletClient, erc20Abi, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { managedDeployment, managedSnapshot } from "../lib/managed-jar";
import { managedReceipts, managedReports } from "../lib/managed-jar-store";
import { managedJarAbi, managedJarManifest } from "../lib/managed-jar-types";
import { baseClient, recoverProof, registry, validateRegistry } from "../lib/treasury-chain";
import { baseTestId, testUsdc } from "../lib/treasury-types";
import { confirm, database, startJob } from "../lib/workspace-store";
import { artifact } from "./deploy-base.mjs";
import { migrate } from "./migrate.mjs";

async function freePort() {
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return address.port;
}

async function runWorker() {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/managed-jar-worker.mts", "--execute", "--once"],
      { env: process.env, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error("Managed worker check failed.")));
  });
}

const owner = privateKeyToAccount(process.env.BASE_SEPOLIA_DEMO_PRIVATE_KEY as Hex);
const operator = privateKeyToAccount(process.env.JARX_MANAGED_OPERATOR_PRIVATE_KEY as Hex);
const rpc = process.env.BASE_SEPOLIA_RPC_URL;
const client = baseClient();
const wallet = createWalletClient({ account: owner, chain: baseSepolia, transport: http(rpc) });
const config = await registry();
assert.ok(config);
await validateRegistry(client, config);
const proof = await recoverProof(client, config, owner.address);
assert.ok(proof);
const deployment = await managedDeployment(client);
assert.ok(deployment);
assert.equal(deployment.operator.toLowerCase(), operator.address.toLowerCase());
const manifest = JSON.parse(await readFile(join(process.cwd(), "deployments", managedJarManifest), "utf8"));

const [dbPort] = await Promise.all([freePort()]);
const password = randomBytes(16).toString("hex");
const local = new EmbeddedPostgres({ databaseDir: await mkdtemp(join(tmpdir(), "jarx-public-managed-db-")),
  port: dbPort, user: "postgres", password, persistent: false, onLog: () => {}, onError: () => {} });
const sql = new pg.Client({ connectionString: `postgres://postgres:${password}@127.0.0.1:${dbPort}/postgres` });
try {
  await local.initialise();
  await local.start();
  await sql.connect();
  process.env.DATABASE_URL = `postgres://postgres:${password}@127.0.0.1:${dbPort}/postgres`;
  await migrate(sql);
  await startJob(owner.address);
  await confirm(owner.address, proof);

  const mined = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 2, timeout: 120_000 });
    assert.equal(receipt.status, "success");
    return receipt;
  };

  let snapshot = await managedSnapshot(deployment, owner.address, proof);
  if (!snapshot.portfolio) {
    await mined(await wallet.writeContract({ address: deployment.factory, abi: managedJarAbi, functionName: "createJars" }));
    snapshot = await managedSnapshot(deployment, owner.address, proof);
  }
  const portfolio = snapshot.portfolio;
  assert.ok(portfolio);
  const build = await artifact("TestSettlementAsset");
  const unsupportedToken = (await mined(await wallet.deployContract({ abi: build.abi, bytecode: build.bytecode.object }))).contractAddress;
  assert.ok(unsupportedToken);
  await mined(await wallet.writeContract({ address: unsupportedToken, abi: erc20Abi, functionName: "transfer", args: [portfolio.holdJar, 3_000_000n] }));
  const usdcBalance = await client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [owner.address] });
  assert.ok(usdcBalance >= 2_000_000n, "Owner needs at least 2 test USDC.");
  await mined(await wallet.writeContract({ address: testUsdc, abi: erc20Abi, functionName: "transfer", args: [portfolio.settleJar, 2_000_000n] }));
  const now = Number((await client.getBlock()).timestamp);
  await mined(await wallet.writeContract({ address: deployment.factory, abi: managedJarAbi, functionName: "authorize",
    args: [2_000_000n, 1_000_000n, now + 1800, snapshot.rule.revision] }));

  const usdc = (amount: bigint) => amount.toString();
  const before = await client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [portfolio.vault] });
  const holdBefore = await client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [portfolio.holdJar] });
  let settled = [] as Awaited<ReturnType<typeof managedReceipts>>;
  let workerRuns = 0;
  for (let attempt = 0; attempt < 6 && settled.length === 0; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 8_000));
    await runWorker(); workerRuns += 1;
    settled = (await managedReceipts(owner.address, deployment.factory)).filter(record => record.state === "settled");
  }
  assert.equal(settled.length, 1, "Exactly one settlement receipt expected.");
  const receiptCount = (await managedReceipts(owner.address, deployment.factory)).length;
  for (let restart = 0; restart < 3; restart += 1) {
    await new Promise(resolve => setTimeout(resolve, 6_000));
    await runWorker(); workerRuns += 1;
  }
  const afterReceipts = await managedReceipts(owner.address, deployment.factory);
  const afterReports = await managedReports(owner.address, deployment.factory);
  const after = await client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [portfolio.vault] });
  const holdAfter = await client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [portfolio.holdJar] });
  console.log("REPORTS", JSON.stringify(afterReports.map(report => ({ kind: report.kind, state: report.state, balance: report.balance,
    deposits: report.deposits.length, unsupported: report.unsupported.map(asset => asset.token), scanComplete: report.scanComplete,
    indexedThrough: report.indexedThrough }))));
  assert.equal(afterReceipts.length, receiptCount, "Restarting the worker must not create another receipt.");
  assert.equal(afterReceipts.filter(record => record.state === "settled").length, 1, "Restarts must not add a settlement.");
  assert.equal(after - before, 2_000_000n, "Vault credit should be exactly 2 test USDC.");
  assert.equal(holdAfter, holdBefore, "Hold jar canonical balance should not change.");
  assert.equal(afterReports.length, 2, "Both jar reports should exist.");
  assert.ok(afterReports.some(report => report.deposits.length > 0), "Indexed deposits should be reported.");
  const unsupported = afterReports.flatMap(report => report.unsupported);
  assert.ok(unsupported.some(asset => asset.token.toLowerCase() === unsupportedToken.toLowerCase()), "Unsupported holding should be reported.");

  const evidence = {
    recordedAt: new Date().toISOString(),
    network: "Base Sepolia",
    chainId: baseTestId,
    factory: deployment.factory,
    factoryReceipt: manifest.hash,
    factoryBlock: manifest.block,
    factoryCodeHash: manifest.codeHash,
    operator: deployment.operator,
    owner: owner.address,
    vault: portfolio.vault,
    settleJar: portfolio.settleJar,
    holdJar: portfolio.holdJar,
    unsupportedToken,
    policy: { budget: "2000000", minimum: "1000000", expiry: (await managedSnapshot(deployment, owner.address, proof)).rule.expiresAt },
    settlementReceipt: settled[0],
    vaultBalanceBefore: usdc(before),
    vaultBalanceAfter: usdc(after),
    holdJarBalanceBefore: usdc(holdBefore),
    holdJarBalanceAfter: usdc(holdAfter),
    workerRuns,
    restartsAfterSettlement: 3,
    duplicateTransfer: false,
    receipts: afterReceipts,
    reports: afterReports,
  };
  await writeFile(join(process.cwd(), "deployments", "managed-jar-base-sepolia-proof.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log("PUBLIC PASS", JSON.stringify({ factory: deployment.factory, receipt: settled[0].hash, block: settled[0].block,
    reports: afterReports.length, vault: usdc(after), duplicateTransfer: false }));
} finally {
  await sql.end().catch(() => {});
  await database().end().catch(() => {});
  await local.stop().catch(() => {});
}
