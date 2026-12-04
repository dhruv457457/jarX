import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { migrate } from "../scripts/migrate.mjs";
import { claim, attach, workspaceState, startJob, recordSubmission } from "../lib/workspace-store";
import { createServer } from "node:net";

const probe = createServer();
await new Promise<void>(resolve=>probe.listen(0,"127.0.0.1",resolve));
const socket = probe.address();
if (!socket || typeof socket === "string") throw new Error("No test port");
const port = socket.port;
await new Promise<void>(resolve=>probe.close(()=>resolve()));
const password = randomBytes(18).toString("hex");
const local = new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),"jarx-pg-")),port,password,user:"postgres",persistent:false,onLog:()=>{},onError:()=>{}});
await local.initialise();
await local.start();
process.env.DATABASE_URL = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
const client = new pg.Client({connectionString:process.env.DATABASE_URL});
try {
  await client.connect();
  await migrate(client); await migrate(client);
  const a="0x0000000000000000000000000000000000000001";
  const b="0x0000000000000000000000000000000000000002";
  const hash = ("0x"+"ab".repeat(32)) as `0x${string}`;
  await Promise.all([attach(a,84532,b,"treasury"),attach(a,84532,b,"treasury"),startJob(a),startJob(a)]);
  assert.equal((await workspaceState(a)).sources.length,1);
  assert.deepEqual(await workspaceState(b),{sources:[],job:null});
  const leases = (await Promise.all([claim(a),claim(a)])).filter(Boolean);
  assert.equal(leases.length,1);
  await startJob(b);
  assert.equal(await recordSubmission(b,leases[0]!,hash,0),false);
  assert.equal(await recordSubmission(a,leases[0]!,hash,0),true);
  assert.equal(await claim(a),null);
  assert.equal((await workspaceState(b)).job.hash,null);
  assert.equal((await workspaceState(a)).job.hash,hash);
  console.log("PASS migrations twice, wallet isolation, concurrent setup, lease and durable hash");
} finally {
  await client.end();
  await (globalThis as typeof globalThis & {jarxPool?: pg.Pool}).jarxPool?.end();
  await local.stop();
}
