import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { erc20Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { managedDeployment, managedSnapshot } from "../lib/managed-jar";
import { managedReceipts, managedReports } from "../lib/managed-jar-store";
import { managedJarManifest } from "../lib/managed-jar-types";
import { recoverProof, registry } from "../lib/treasury-chain";
import { baseTestId, testUsdc } from "../lib/treasury-types";
import { confirm, database, startJob } from "../lib/workspace-store";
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

const owner = privateKeyToAccount(process.env.BASE_SEPOLIA_DEMO_PRIVATE_KEY as `0x${string}`);
const deployment = await managedDeployment();
assert.ok(deployment, "Verified managed jar deployment is required.");
const base = await registry();
assert.ok(base, "Verified Base Sepolia registry is required.");
const proof = await recoverProof(deployment.client, base, owner.address);
assert.ok(proof, "A Base treasury is required for the managed jars.");
const before = await managedSnapshot(deployment, owner.address, proof);
assert.ok(before.portfolio, "Managed jars must already exist.");
const portfolio = before.portfolio;
const manifest = JSON.parse(await readFile(join(process.cwd(), "deployments", managedJarManifest), "utf8"));

const readUsdc = (address: `0x${string}`) =>
  deployment.client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [address], blockNumber: before.block.number });

const [settleJarBefore, vaultBefore] = await Promise.all([readUsdc(portfolio.settleJar), readUsdc(portfolio.vault)]);
const chainNow = Number(before.block.timestamp);
const rule = before.rule;
const eligible = rule.expiresAt > chainNow && rule.minimum > 0n && rule.remaining > 0n && rule.remaining >= rule.minimum && settleJarBefore >= rule.minimum;
if (!eligible) {
  const minimum = rule.minimum > 0n ? rule.minimum : 1_000_000n;
  console.log(JSON.stringify({
    eligible: false,
    reason: "The current grant does not permit a settlement from the existing Auto-settle jar balance.",
    chainTimestamp: chainNow,
    grant: { remaining: String(rule.remaining), minimum: String(rule.minimum), expiresAt: rule.expiresAt, revision: String(rule.revision), sequence: String(rule.sequence) },
    jarBalance: String(settleJarBefore),
    requiredApproval: { action: "authorize", budget: String(settleJarBefore > minimum ? settleJarBefore : minimum), minimum: String(minimum),
      expiresAt: chainNow + 1800, expectedRevision: String(rule.revision) },
  }, null, 2));
  process.exitCode = 2;
} else {
  const expected = settleJarBefore < rule.remaining ? settleJarBefore : rule.remaining;
  const dbPort = await freePort();
  const password = randomBytes(16).toString("hex");
  const local = new EmbeddedPostgres({ databaseDir: await mkdtemp(join(tmpdir(), "jarx-public-managed-finish-db-")),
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

    let settled = [] as Awaited<ReturnType<typeof managedReceipts>>;
    let workerRuns = 0;
    for (let attempt = 0; attempt < 8 && settled.length === 0; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 4_000));
      await runWorker(); workerRuns += 1;
      settled = (await managedReceipts(owner.address, deployment.factory)).filter(record => record.state === "settled");
    }
    assert.equal(settled.length, 1, "Exactly one verified settlement receipt is required.");
    const receipt = settled[0];
    const receiptCount = (await managedReceipts(owner.address, deployment.factory)).length;
    const reportsAfterSettlement = await managedReports(owner.address, deployment.factory);
    const settleJarAfter = await readUsdc(portfolio.settleJar);
    const vaultAfter = await readUsdc(portfolio.vault);
    assert.equal(vaultAfter - vaultBefore, expected, "Vault credit must match the settled amount.");
    assert.equal(settleJarBefore - settleJarAfter, expected, "Auto-settle jar debit must match the settled amount.");

    for (let restart = 0; restart < 2; restart += 1) {
      await new Promise(resolve => setTimeout(resolve, 5_000));
      await runWorker(); workerRuns += 1;
    }
    const receiptsAfterRestart = await managedReceipts(owner.address, deployment.factory);
    const reportsAfterRestart = await managedReports(owner.address, deployment.factory);
    const settleJarRestart = await readUsdc(portfolio.settleJar);
    const vaultRestart = await readUsdc(portfolio.vault);
    assert.equal(receiptsAfterRestart.length, receiptCount, "Restarting the worker must not add a receipt.");
    assert.equal(receiptsAfterRestart.filter(record => record.state === "settled").length, 1, "Restarting the worker must not add a settlement.");
    assert.equal(vaultRestart, vaultAfter, "Restarting the worker must not credit the vault again.");
    assert.equal(settleJarRestart, settleJarAfter, "Restarting the worker must not debit the jar again.");
    assert.equal(reportsAfterRestart.length, 2, "Both jar reports must exist.");

    const auto = reportsAfterRestart.find(report => report.kind === "auto");
    const hold = reportsAfterRestart.find(report => report.kind === "hold");
    assert.ok(auto && hold, "Both jar reports must be present.");
    assert.ok(auto.deposits.length > 0, "Auto-settle jar deposits must be reported.");
    assert.ok(auto.receipt?.hash === receipt.hash, "Auto-settle report must link the verified receipt.");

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
      grant: { remaining: String(rule.remaining), minimum: String(rule.minimum), expiresAt: rule.expiresAt, revision: String(rule.revision), sequence: String(rule.sequence) },
      settlementReceipt: receipt,
      settlementAmount: String(expected),
      settleJarBalanceBefore: String(settleJarBefore),
      settleJarBalanceAfter: String(settleJarRestart),
      vaultBalanceBefore: String(vaultBefore),
      vaultBalanceAfter: String(vaultRestart),
      workerRuns,
      restartsAfterSettlement: 2,
      duplicateTransfer: false,
      reports: { auto, hold },
    };
    await writeFile(join(process.cwd(), "deployments", "managed-jar-base-sepolia-proof.json"), JSON.stringify(evidence, null, 2) + "\n");
    await writeFile(join(process.cwd(), "deployments", "managed-jar-base-sepolia-auto-report.json"), JSON.stringify(auto, null, 2) + "\n");
    await writeFile(join(process.cwd(), "deployments", "managed-jar-base-sepolia-hold-report.json"), JSON.stringify(hold, null, 2) + "\n");
    console.log("PUBLIC PASS", JSON.stringify({ factory: deployment.factory, receipt: receipt.hash, block: receipt.block,
      amount: String(expected), vaultBefore: String(vaultBefore), vaultAfter: String(vaultRestart),
      workerRuns, duplicateTransfer: false, reports: 2 }));
  } finally {
    await sql.end().catch(() => {});
    await database().end().catch(() => {});
    await local.stop().catch(() => {});
  }
}
