import pg from "pg";
import { managedJarManifest } from "../lib/managed-jar-types";

const owner = "0x7FF2ab48125a32D60f56F4d51E422ed9CcCd20fC".toLowerCase();
const url = process.env.DATABASE_URL;
if (!url) { console.log(JSON.stringify({ database: "missing" })); process.exit(0); }
const client = new pg.Client({ connectionString: url });
await client.connect();
const rows = async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows;
try {
  const workspace = await rows("SELECT id,owner FROM jarx.workspaces WHERE owner=$1", [owner]);
  const jobs = workspace[0]
    ? await rows("SELECT chain_id,config_version,tx_hash,proof IS NOT NULL AS has_proof,proof FROM jarx.setup_jobs WHERE workspace_id=$1", [workspace[0].id])
    : [];
  const reports = workspace[0]
    ? await rows("SELECT factory,jar,checked_at,report FROM jarx.managed_jar_reports WHERE workspace_id=$1", [workspace[0].id])
    : [];
  const receipts = workspace[0]
    ? await rows("SELECT factory,hash,recorded_at FROM jarx.managed_jar_receipts WHERE workspace_id=$1", [workspace[0].id])
    : [];
  const actions = workspace[0]
    ? await rows("SELECT factory,hash,action,record,expected,submitted_at FROM jarx.managed_jar_actions WHERE workspace_id=$1 ORDER BY submitted_at DESC", [workspace[0].id])
    : [];
  const checkpoints = workspace[0]
    ? await rows("SELECT chain_id,destination,next_block::text FROM jarx.fee_checkpoints WHERE workspace_id=$1", [workspace[0].id])
    : [];
  const submissions = await rows("SELECT operator,owner,factory,hash FROM jarx.managed_jar_submissions");
  const delivery = await rows("SELECT chain_id,operator,owner FROM jarx.delivery_permissions WHERE owner=$1", [owner]).catch(() => []);
  const migration = await rows("SELECT to_regclass('jarx.managed_jar_reports') AS table");
  const migrations = await rows("SELECT name FROM public.schema_migrations ORDER BY name").catch(() => []);
  console.log(JSON.stringify({
    databaseHost: (() => { try { return new URL(url).host; } catch { return "custom"; } })(),
    migration, migrations: migrations.map((row: {name:string}) => row.name),
    workspace,
    proof: jobs.map((job: {chain_id:number;config_version:number;tx_hash:string;has_proof:boolean;proof:Record<string, unknown>}) => ({
      chain: job.chain_id, config: job.config_version, tx: job.tx_hash, hasProof: job.has_proof,
      collector: job.proof?.collector, factory: job.proof?.factory, vault: job.proof?.vault,
      resource: job.proof?.resource, block: String(job.proof?.block),
    })),
    reports, receipts, actions, checkpoints, submissions, delivery,
  }, null, 2));
} finally { await client.end(); }
