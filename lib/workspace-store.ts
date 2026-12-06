import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { Address, Hex } from "viem";
import type { TreasuryProof } from "./treasury-types";
import { baseTestId } from "./treasury-types";
import type { SwapReceipt } from "./swap-types";
import type { BuyerReview } from "./buyer";
import type { TreasuryDecision, TreasuryRule } from "./treasury-policy";
import { pendingDeliveryStates, type DeliveryRecord, type DeliveryRoute } from "./delivery-types";
import type { SwapRun } from "./swap-run-types";
import type { ConversionReceipt } from "./conversion-types";
import type { IncomingDecision } from "./delivery-permission-types";
import type { SettlementDecision } from "./settlement-decision";
import type { BuyerResaleActivity, BuyerResaleLot } from "./buyer-resale";

const poolSlot = globalThis as typeof globalThis & { jarxPool?: Pool };
export function database() {
  if (!process.env.DATABASE_URL) throw new Error("Missing workspace database.");
  return poolSlot.jarxPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 6000,
    idleTimeoutMillis: 20000, statement_timeout: 6000, allowExitOnIdle: true });
}
async function workspaceId(owner: Address) {
  const { rows } = await database().query(
    "INSERT INTO jarx.workspaces(owner) VALUES ($1) ON CONFLICT(owner) DO UPDATE SET owner=excluded.owner RETURNING id",
    [owner.toLowerCase()]);
  return rows[0].id as string;
}

export async function readSwapRun(owner: Address): Promise<SwapRun | null> {
  const {rows:[row]} = await database().query("SELECT run FROM jarx.swap_runs WHERE owner=$1",[owner.toLowerCase()]);
  return row?.run ?? null;
}

export async function recentSwapRuns(owner: Address): Promise<SwapRun[]> {
  const {rows} = await database().query<{run:SwapRun}>(`SELECT run FROM jarx.swap_run_history
    WHERE owner=$1 ORDER BY archived_at DESC, run_id DESC LIMIT 10`,[owner.toLowerCase()]);
  return rows.map(row=>row.run);
}

export async function withSwapRunLock<T>(owner: Address, trader: Address, work: (
  run: SwapRun | null, save: (run: SwapRun) => Promise<void>,
) => Promise<T>) {
  const connection = await database().connect();
  let discard = false;
  try {
    await connection.query("BEGIN");
    const {rows:[lock]} = await connection.query(`SELECT pg_try_advisory_xact_lock(hashtextextended($1,9076)) AS trader,
      pg_try_advisory_xact_lock(hashtextextended($2,9078)) AS workspace`,[trader.toLowerCase(),owner.toLowerCase()]);
    if (!lock.trader || !lock.workspace) return null;
    const {rows:[row]} = await connection.query("SELECT run FROM jarx.swap_runs WHERE owner=$1",[owner.toLowerCase()]);
    return await work(row?.run ?? null, async run => {
      // Commit the intent before broadcasting it. The other connection holds the trader and workspace locks.
      await database().query(`WITH archive AS (
        INSERT INTO jarx.swap_run_history(owner,run_id,run)
        SELECT owner,(run->>'id')::uuid,run FROM jarx.swap_runs WHERE owner=$1 AND (run->>'id') <> ($2::jsonb->>'id')
        ON CONFLICT DO NOTHING
      )
      INSERT INTO jarx.swap_runs(owner,run) VALUES ($1,$2)
        ON CONFLICT(owner) DO UPDATE SET run=excluded.run`,[owner.toLowerCase(),run]);
    });
  } finally {
    try {
      await connection.query("ROLLBACK");
    } catch { discard = true; }
    connection.release(discard);
  }
}
const scope = "(SELECT id FROM jarx.workspaces WHERE owner=$1)";
const scopedJob = `workspace_id=${scope} AND chain_id=84532 AND config_version=1`;
const deliveryColumns = `source_hash AS "sourceHash",destination_hash AS "destinationHash",recipient,amount::text,
  max_fee::text AS "maxFee",received::text,state,route,conversion_hash AS "conversionHash",updated_at AS "updatedAt",xmin::text AS "rowVersion"`;
type StoredDelivery = DeliveryRecord & {rowVersion:string};

export async function recordConversion(owner:Address,receipt:ConversionReceipt) {
  await database().query(`INSERT INTO jarx.conversion_receipts
    (workspace_id,tx_hash,block_number,block_hash,tx_index,amount_in,received)
    VALUES (${scope},$2,$3,$4,$5,$6,$7)
    ON CONFLICT (workspace_id,tx_hash) DO UPDATE SET
    block_number=excluded.block_number,block_hash=excluded.block_hash,tx_index=excluded.tx_index,
    amount_in=excluded.amount_in,received=excluded.received`,
    [owner.toLowerCase(),receipt.hash.toLowerCase(),receipt.block,receipt.blockHash.toLowerCase(),receipt.index,receipt.amount,receipt.received]);
}

export async function availableConversion(owner:Address,hash?:Hex,source?:Hex) {
  const {rows:[row]} = await database().query<ConversionReceipt>(`SELECT tx_hash AS hash,block_number::text AS block,
    block_hash AS "blockHash",tx_index AS index,amount_in::text AS amount,received::text
    FROM jarx.conversion_receipts c WHERE workspace_id=${scope} AND ($2::text IS NULL OR tx_hash=$2)
    AND NOT EXISTS (SELECT 1 FROM jarx.deliveries d WHERE d.workspace_id=c.workspace_id AND d.conversion_hash=c.tx_hash
      AND d.source_hash IS DISTINCT FROM $3::text)
    ORDER BY block_number DESC,tx_index DESC LIMIT 1`,[owner.toLowerCase(),hash?.toLowerCase()??null,source?.toLowerCase()??null]);
  return row ?? null;
}

export async function linkDeliveryConversion(owner:Address,source:Hex,conversion:Hex) {
  const {rows:[row]} = await database().query<StoredDelivery>(`UPDATE jarx.deliveries d SET conversion_hash=$3
    WHERE d.workspace_id=${scope} AND d.route='ethereum-base' AND d.source_hash=$2
      AND d.state IN ('waiting_attestation','ready_to_mint','destination_pending','delivered')
      AND (d.conversion_hash IS NULL OR d.conversion_hash=$3)
      AND EXISTS (SELECT 1 FROM jarx.conversion_receipts c
        WHERE c.workspace_id=d.workspace_id AND c.tx_hash=$3 AND c.received=d.amount)
    RETURNING ${deliveryColumns}`,[owner.toLowerCase(),source.toLowerCase(),conversion.toLowerCase()]).catch(error=>{
    if (error?.code === "23505") return {rows:[]};
    throw error;
  });
  return row ?? null;
}

export async function deliveryHistory(owner:Address, hash?:Hex,route?:DeliveryRoute):Promise<StoredDelivery[]> {
  const {rows} = await database().query(`SELECT ${deliveryColumns} FROM jarx.deliveries WHERE workspace_id=${scope}
    AND ($2::text IS NULL OR source_hash=$2) AND ($3::text IS NULL OR route=$3) ORDER BY updated_at DESC LIMIT 15`,
    [owner.toLowerCase(),hash?.toLowerCase()??null,route??null]);
  return rows;
}

export async function pendingDeliveries(owner:Address) {
  const {rows} = await database().query<StoredDelivery & {count:number}>(`SELECT ${deliveryColumns},
    count(*) OVER ()::int AS count FROM jarx.deliveries WHERE workspace_id=${scope}
    AND state=ANY($2::text[]) ORDER BY updated_at DESC,route,source_hash LIMIT 5`,
    [owner.toLowerCase(),pendingDeliveryStates]);
  return {count:rows[0]?.count ?? 0,records:rows.map(({count:_,rowVersion:__,...record})=>record)};
}

export async function recordDelivery(owner:Address,record:Omit<DeliveryRecord,"updatedAt">,previous?:StoredDelivery) {
  if (previous && previous.state === record.state && previous.received === record.received &&
      previous.destinationHash?.toLowerCase() === record.destinationHash?.toLowerCase() &&
      previous.recipient.toLowerCase() === record.recipient.toLowerCase() &&
      previous.amount === record.amount && previous.maxFee === record.maxFee) return previous;
  const route = record.route ?? "base-ethereum";
  const inputs=[owner.toLowerCase(),record.sourceHash.toLowerCase(),record.destinationHash?.toLowerCase()??null,
    record.recipient.toLowerCase(),record.amount,record.maxFee,record.received,record.state,route];
  if (!previous) {
    await database().query(`INSERT INTO jarx.deliveries
      (workspace_id,source_hash,destination_hash,recipient,amount,max_fee,received,state,route)
      VALUES (${scope},$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,inputs);
  } else {
    await database().query(`UPDATE jarx.deliveries SET destination_hash=$3,recipient=$4,amount=$5,max_fee=$6,
      received=$7,state=$8,updated_at=clock_timestamp()
      WHERE workspace_id=${scope} AND source_hash=$2 AND route=$9 AND xmin::text=$10`,
      [...inputs,previous.rowVersion]);
  }
  return (await deliveryHistory(owner,record.sourceHash,route))[0];
}

export async function treasuryAgent(owner:Address): Promise<{rule:TreasuryRule|null;decision:TreasuryDecision|null}> {
  const {rows:[row]} = await database().query(`SELECT revision,enabled,minimum::text,maximum::text,
    max_cost_bps AS "maxCostBps",delivery_recipient AS "deliveryRecipient",decision FROM jarx.treasury_agent WHERE workspace_id=${scope}`,[owner.toLowerCase()]);
  if (!row) return {rule:null,decision:null};
  const {decision,...rule} = row;
  return {rule,decision};
}

export async function saveTreasuryRule(owner:Address,rule:TreasuryRule) {
  const params = [owner.toLowerCase(),rule.enabled,rule.minimum,rule.maximum,rule.maxCostBps,rule.deliveryRecipient?.toLowerCase()??null];
  const result = rule.revision === 0
    ? await database().query(`INSERT INTO jarx.treasury_agent (workspace_id,revision,enabled,minimum,maximum,max_cost_bps,delivery_recipient)
        VALUES (${scope},1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,params)
    : await database().query(`UPDATE jarx.treasury_agent SET revision=revision+1,enabled=$2,minimum=$3,maximum=$4,
        max_cost_bps=$5,delivery_recipient=$6,decision=NULL WHERE workspace_id=${scope} AND revision=$7`,[...params,rule.revision]);
  return result.rowCount === 1;
}

export async function deliveryInTransit(owner:Address) {
  return (await database().query(`SELECT 1 FROM jarx.deliveries WHERE workspace_id=${scope}
    AND route='base-ethereum' AND state IN ('source_pending','waiting_attestation','ready_to_mint','destination_pending')
    UNION ALL SELECT 1 FROM jarx.delivery_submissions WHERE owner=$1 AND chain_id=84532 LIMIT 1`,[owner.toLowerCase()])).rowCount === 1;
}

export async function incomingInTransit(owner:Address) {
  return (await database().query(`SELECT 1 FROM jarx.deliveries WHERE workspace_id=${scope}
    AND route='ethereum-base' AND state=ANY($2::text[]) LIMIT 1`,[owner.toLowerCase(),pendingDeliveryStates])).rowCount === 1;
}

export async function saveIncomingDecision(owner:Address,decision:IncomingDecision) {
  await database().query(`INSERT INTO jarx.incoming_delivery_decisions (workspace_id,decision)
    VALUES (${scope},$2)`,[owner.toLowerCase(),decision]);
}

export async function incomingDecisions(owner:Address):Promise<IncomingDecision[]> {
  const {rows} = await database().query<{decision:IncomingDecision}>(`SELECT decision FROM jarx.incoming_delivery_decisions
    WHERE workspace_id=${scope} ORDER BY id DESC LIMIT 8`,[owner.toLowerCase()]);
  return rows.map(row=>row.decision);
}

export async function enabledDeliveryRules() {
  const {rows} = await database().query(`SELECT w.owner,a.revision,a.enabled,a.minimum::text,a.maximum::text,
    a.max_cost_bps AS "maxCostBps",a.delivery_recipient AS "deliveryRecipient"
    FROM jarx.treasury_agent a JOIN jarx.workspaces w ON w.id=a.workspace_id
    JOIN jarx.setup_jobs j ON j.workspace_id=w.id AND j.chain_id=84532 AND j.config_version=1
    WHERE a.enabled AND a.delivery_recipient IS NOT NULL AND j.proof IS NOT NULL ORDER BY a.workspace_id`);
  return rows as (TreasuryRule & {owner:Address;deliveryRecipient:Address})[];
}

type DeliveryCursor = {owner:Address;sourceHash:Hex;route:DeliveryRoute};
export async function deliveryPendingRows(after?:DeliveryCursor) {
  const {rows} = await database().query<DeliveryCursor>(`SELECT w.owner,d.source_hash AS "sourceHash",d.route
    FROM jarx.deliveries d JOIN jarx.workspaces w ON w.id=d.workspace_id
    WHERE d.state IN ('waiting_attestation','ready_to_mint','destination_pending')
    AND ($1::text IS NULL OR (w.owner,d.route,d.source_hash)>($1,$2::text,$3::text))
    ORDER BY w.owner,d.route,d.source_hash LIMIT 25`,[after?.owner??null,after?.route??null,after?.sourceHash??null]);
  return rows;
}

type DeliverySubmission = {owner:Address;hash:Hex;raw:Hex;deadline:number;ruleRevision:number|null};
export async function withDeliveryOperator(operator:Address, work:(store:{
  pending:DeliverySubmission|null;save:(submission:DeliverySubmission)=>Promise<void>;clear:()=>Promise<void>;
})=>Promise<void>,chain:number=baseTestId) {
  const db = await database().connect();
  const key = operator.toLowerCase();
  let discard = false;
  try {
    await db.query("BEGIN");
    const {rows:[lock]} = await db.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,9077)) AS locked",[key+":"+chain]);
    if (!lock.locked) return;
    const {rows:[row]} = await db.query(`SELECT owner,source_hash AS hash,signed_transaction AS raw,deadline::float8,rule_revision AS "ruleRevision"
      FROM jarx.delivery_submissions WHERE operator=$1 AND chain_id=$2`,[key,chain]);
    await work({pending:row??null,
      async save({owner,hash,raw,deadline,ruleRevision}) {
        await database().query(`INSERT INTO jarx.delivery_submissions (operator,owner,source_hash,signed_transaction,deadline,rule_revision,chain_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`,[key,owner.toLowerCase(),hash,raw,deadline,ruleRevision,chain]);
      },
      async clear() { await database().query("DELETE FROM jarx.delivery_submissions WHERE operator=$1 AND chain_id=$2",[key,chain]); },
    });
  } finally {
    try {
      await db.query("ROLLBACK");
    } catch { discard = true; }
    db.release(discard);
  }
}

export async function saveTreasuryDecision(owner:Address,decision:TreasuryDecision) {
  return (await database().query(`UPDATE jarx.treasury_agent SET decision=$2
    WHERE workspace_id=${scope} AND revision=$3 AND (decision IS NULL OR
      ((decision->>'block')::bigint,(decision->>'checkedAt')::bigint) <= ($4::bigint,$5::bigint))`,
    [owner.toLowerCase(),decision,decision.revision,decision.block,decision.checkedAt])).rowCount === 1;
}

export async function dueTreasuries() {
  const {rows} = await database().query(`SELECT w.owner,s.proof FROM jarx.treasury_agent a
    JOIN jarx.workspaces w ON w.id=a.workspace_id JOIN jarx.setup_jobs s ON s.workspace_id=w.id
    WHERE a.enabled AND s.chain_id=84532 AND s.config_version=1 AND s.proof IS NOT NULL
      AND (coalesce((a.decision->>'checkedAt')::bigint,0) <= extract(epoch FROM now())-300 OR EXISTS (
        SELECT 1 FROM jarx.payout_receipts p WHERE p.workspace_id=a.workspace_id
          AND p.block_number > coalesce((a.decision->>'block')::bigint,0)
      ))
    ORDER BY coalesce((a.decision->>'checkedAt')::bigint,0),a.workspace_id LIMIT 25`);
  return rows as {owner:Address;proof:TreasuryProof}[];
}

export async function workspaceState(owner: Address) {
  const [sources, jobs] = await Promise.all([
    database().query(`SELECT chain_id AS chain,address,kind FROM jarx.sources WHERE workspace_id=${scope} ORDER BY chain_id,address,kind`, [owner.toLowerCase()]),
    database().query(`SELECT tx_hash AS hash,tx_nonce AS nonce,proof,lease_until AS "leaseUntil" FROM jarx.setup_jobs WHERE ${scopedJob}`, [owner.toLowerCase()]),
  ]);
  return { sources: sources.rows, job: jobs.rows[0] ?? null };
}

export async function feeWorkspaces() {
  const {rows} = await database().query(`SELECT w.owner,j.proof FROM jarx.setup_jobs j
    JOIN jarx.workspaces w ON w.id=j.workspace_id
    WHERE j.chain_id=84532 AND j.config_version=1 AND j.proof IS NOT NULL ORDER BY w.id`);
  return rows as {owner:Address;proof:TreasuryProof}[];
}

export type JarCredit = {hash:Hex;index:number;block:string;blockHash:Hex;token:Address;amount:string};
export async function feeCheckpoint(owner:Address,chain:number,destination:Address) {
  const {rows:[row]} = await database().query(`SELECT next_block::text AS next FROM jarx.fee_checkpoints
    WHERE workspace_id=${scope} AND chain_id=$2 AND destination=$3`,[owner.toLowerCase(),chain,destination.toLowerCase()]);
  return row?.next as string|undefined;
}

export async function saveFeeWindow(owner:Address,chain:number,destination:Address,previous:string|undefined,
  from:bigint,through:bigint,credits:JarCredit[]) {
  const connection = await database().connect();
  const key = [owner.toLowerCase(),chain,destination.toLowerCase()];
  try {
    await connection.query("BEGIN");
    const result = previous === undefined
      ? await connection.query(`INSERT INTO jarx.fee_checkpoints (workspace_id,chain_id,destination,next_block)
          VALUES (${scope},$2,$3,$4) ON CONFLICT DO NOTHING`,[...key,String(through+1n)])
      : await connection.query(`UPDATE jarx.fee_checkpoints SET next_block=$4
          WHERE workspace_id=${scope} AND chain_id=$2 AND destination=$3 AND next_block=$5`,
        [...key,String(through+1n),previous]);
    if (result.rowCount) {
      await connection.query(`DELETE FROM jarx.jar_credits WHERE workspace_id=${scope}
        AND chain_id=$2 AND destination=$3 AND block_number BETWEEN $4 AND $5`,[...key,String(from),String(through)]);
      for (const credit of credits) {
        await connection.query(`INSERT INTO jarx.jar_credits
          (workspace_id,chain_id,destination,tx_hash,log_index,block_number,block_hash,token,amount)
          VALUES (${scope},$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
        [...key,credit.hash.toLowerCase(),credit.index,credit.block,credit.blockHash.toLowerCase(),credit.token.toLowerCase(),credit.amount]);
      }
    }
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally { connection.release(); }
}

export async function indexedFees(owner:Address) {
  const {rows} = await database().query(`SELECT DISTINCT ON (chain_id,destination,token) chain_id AS chain,
    destination,token,tx_hash AS hash,block_number::text AS block
    FROM jarx.jar_credits WHERE workspace_id=${scope}
    ORDER BY chain_id,destination,token,block_number DESC,log_index DESC LIMIT 60`,[owner.toLowerCase()]);
  return rows as {chain:number;destination:Address;token:Address;hash:Hex;block:string}[];
}
export async function attach(owner: Address, chain: number, address: Address, kind: "treasury" | "jar") {
  const id = await workspaceId(owner);
  await database().query("INSERT INTO jarx.sources VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [id,chain,address.toLowerCase(),kind]);
}
export async function startJob(owner: Address) {
  const id = await workspaceId(owner);
  await database().query("INSERT INTO jarx.setup_jobs(workspace_id,chain_id,config_version) VALUES ($1,84532,1) ON CONFLICT DO NOTHING", [id]);
}
export async function claim(owner: Address) {
  const lease = randomUUID();
  const result = await database().query(`UPDATE jarx.setup_jobs SET lease_id=$2, lease_until=now()+interval '3 minutes'
    WHERE ${scopedJob} AND proof IS NULL AND tx_hash IS NULL AND (lease_until IS NULL OR lease_until<=now())`, [owner.toLowerCase(),lease]);
  return result.rowCount ? lease : null;
}
export async function recordSubmission(owner: Address, lease: string, hash: Hex | null, nonce: number | null = null) {
  const result = await database().query(`UPDATE jarx.setup_jobs SET tx_hash=$3,tx_nonce=$4,lease_id=NULL,lease_until=NULL
    WHERE ${scopedJob} AND lease_id=$2 AND proof IS NULL AND tx_hash IS NULL`, [owner.toLowerCase(),lease,hash,nonce]);
  return Boolean(result.rowCount);
}
export async function clearReverted(owner: Address, hash: Hex) {
  await database().query(`UPDATE jarx.setup_jobs SET tx_hash=NULL,tx_nonce=NULL WHERE ${scopedJob} AND tx_hash=$2 AND proof IS NULL`, [owner.toLowerCase(),hash]);
}
export async function confirm(owner: Address, proof: TreasuryProof) {
  await database().query(`UPDATE jarx.setup_jobs SET proof=$2::jsonb, tx_hash=$3,lease_id=NULL,lease_until=NULL
    WHERE ${scopedJob} AND proof IS NULL`, [owner.toLowerCase(),JSON.stringify(proof),proof.hash]);
}

export async function recentSwaps(owner: Address, chain: number = baseTestId): Promise<SwapReceipt[]> {
  const { rows } = await database().query(
    `SELECT evidence FROM jarx.swap_receipts WHERE workspace_id=${scope} AND chain_id=$2
      ORDER BY block_number DESC, log_index DESC LIMIT 15`, [owner.toLowerCase(),chain]);
  return rows.map(row => row.evidence as SwapReceipt);
}

export type DailyFee = { day: number; chain: number; amount: string; count: number };

export async function dailyFees(owner: Address, since: number): Promise<DailyFee[]> {
  const {rows} = await database().query(`SELECT ((evidence->>'time')::bigint / 86400)::int AS day,
    chain_id AS chain, sum((evidence->>'fee')::numeric)::text AS amount, count(*)::int AS count
    FROM jarx.swap_receipts WHERE workspace_id=${scope}
    AND (evidence->>'time')::bigint >= $2 AND chain_id IN (84532,11155111,5042002)
    GROUP BY 1,2 ORDER BY 1,2`,[owner.toLowerCase(),since]);
  return rows;
}

export async function settlementComparison(owner: Address,vault: Address): Promise<SettlementDecision|null> {
  const {rows:[row]} = await database().query<{decision:SettlementDecision}>(
    `SELECT decision FROM jarx.settlement_comparisons WHERE workspace_id=${scope} AND vault=$2`,
    [owner.toLowerCase(),vault.toLowerCase()]);
  return row?.decision ?? null;
}

export async function saveSettlementComparison(owner: Address,vault: Address,decision: SettlementDecision) {
  await database().query(`INSERT INTO jarx.settlement_comparisons(workspace_id,vault,decision)
    VALUES (${scope},$2,$3::jsonb) ON CONFLICT (workspace_id,vault) DO UPDATE SET decision=excluded.decision
    WHERE (jarx.settlement_comparisons.decision->>'checkedAt')::bigint <= (excluded.decision->>'checkedAt')::bigint`,
    [owner.toLowerCase(),vault.toLowerCase(),JSON.stringify(decision)]);
  return settlementComparison(owner,vault);
}

export async function reserveChatCall(owner: Address,limit: number) {
  // Both counters update in one transaction so an exhausted global budget does
  // not charge a workspace for a request it cannot send.
  const connection = await database().connect();
  try {
    await connection.query("BEGIN");
    const workspace = await connection.query(`INSERT INTO jarx.workspace_chat_usage (workspace_id,day,calls)
      VALUES (${scope},(now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT (workspace_id,day) DO UPDATE
      SET calls=jarx.workspace_chat_usage.calls+1 WHERE jarx.workspace_chat_usage.calls<$2`,
      [owner.toLowerCase(),Math.min(limit,3)]);
    const allowed = workspace.rowCount === 1 && await reserveGlobalChatCall(connection,limit);
    await connection.query(allowed ? "COMMIT" : "ROLLBACK");
    return allowed;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}

async function reserveGlobalChatCall(connection: import("pg").PoolClient,limit: number) {
  const result = await connection.query(`INSERT INTO jarx.chat_model_usage (day,calls)
    VALUES ((now() AT TIME ZONE 'UTC')::date,1)
    ON CONFLICT (day) DO UPDATE SET calls=jarx.chat_model_usage.calls + 1
    WHERE jarx.chat_model_usage.calls < $1`,[limit]);
  return result.rowCount === 1;
}

export async function recordSwap(owner: Address, receipt: SwapReceipt, chain: number = baseTestId) {
  await database().query(
    `INSERT INTO jarx.swap_receipts(workspace_id,chain_id,tx_hash,log_index,block_number,block_hash,evidence)
      VALUES (${scope},$2,$3,$4,$5,$6,$7::jsonb)
      ON CONFLICT (workspace_id,chain_id,tx_hash,log_index) DO UPDATE
        SET block_number=excluded.block_number, block_hash=excluded.block_hash, evidence=excluded.evidence`,
    [owner.toLowerCase(),chain,receipt.hash.toLowerCase(),receipt.index,receipt.block,receipt.blockHash.toLowerCase(),JSON.stringify(receipt)]);
}

export async function recordPayout(owner: Address, kind: "release" | "claim", hash: Hex, receipt: {
  amount: string; block: string; blockHash: Hex;
}) {
  await database().query(
    `INSERT INTO jarx.payout_receipts(workspace_id,kind,tx_hash,block_number,block_hash,amount)
      VALUES (${scope},$2,$3,$4,$5,$6) ON CONFLICT (workspace_id,kind,tx_hash) DO UPDATE
      SET block_number=excluded.block_number, block_hash=excluded.block_hash, amount=excluded.amount`,
    [owner.toLowerCase(),kind,hash.toLowerCase(),receipt.block,receipt.blockHash.toLowerCase(),receipt.amount]);
}

export async function recentPayouts(owner: Address, limit=15) {
  const {rows} = await database().query<{kind:"release"|"claim";hash:Hex;amount:string}>(
    `SELECT kind,tx_hash AS hash,amount::text FROM jarx.payout_receipts WHERE workspace_id=${scope}
    ORDER BY block_number DESC,tx_hash DESC LIMIT $2`, [owner.toLowerCase(),limit]);
  return rows;
}

export async function payoutActivity(owner: Address) {
  const [history, totals] = await Promise.all([
    recentPayouts(owner),
    database().query(`SELECT coalesce(sum(amount) FILTER (WHERE kind='claim'),0)::text AS claimed
      FROM jarx.payout_receipts WHERE workspace_id=${scope}`, [owner.toLowerCase()]),
  ]);
  return { receipts:history, claimed:totals.rows[0].claimed as string };
}

export type BuyerIntent = {
  kind:"approve" | "release"; hash: Hex; nonce: number;
  release?: {nonce:string; amount:string; assets:{address:Address;amount:string}[];
    resale?:{price:string;purchaseGas:string;gasCap:string}};
};

export async function latestBuyerReview(owner: Address): Promise<BuyerReview | null> {
  const {rows:[row]} = await database().query(`SELECT review FROM jarx.buyer_reviews WHERE workspace_id=${scope}`,[owner.toLowerCase()]);
  return row?.review ?? null;
}

export async function latestBuyerResale(owner:Address):Promise<BuyerResaleActivity|null> {
  const {rows:[row]} = await database().query<BuyerResaleActivity>(`SELECT state, release_hash AS "releaseHash",
    lot->>'saleHash' AS "saleHash", lot->>'weth' AS weth, lot->>'received' AS received,
    lot->>'holdReason' AS "holdReason", lot ? 'pending' AS pending
    FROM jarx.buyer_resales WHERE owner=$1 ORDER BY acquired_at DESC,release_hash LIMIT 1`,[owner.toLowerCase()]);
  return row ?? null;
}

export async function saveBuyerReview(owner: Address, review: BuyerReview) {
  await database().query(`INSERT INTO jarx.buyer_reviews (workspace_id,checked_at,review)
    VALUES (${scope},$2,$3) ON CONFLICT (workspace_id) DO UPDATE SET checked_at=excluded.checked_at,review=excluded.review
    WHERE jarx.buyer_reviews.checked_at <= excluded.checked_at`,[owner.toLowerCase(),review.checkedAt,review]);
}

export async function withBuyerLock<T>(buyer: Address, owner: Address, work: (store: {
  pending: BuyerIntent | null; save: (intent:BuyerIntent)=>Promise<void>; clear: ()=>Promise<void>;
  resale: () => Promise<BuyerResaleLot|null>;
  addResale: (lot:BuyerResaleLot)=>Promise<void>;
  updateResale: (lot:BuyerResaleLot,state:"open"|"sold"|"retained_usdc")=>Promise<void>;
})=>Promise<T>) {
  const connection = await database().connect();
  const key = buyer.toLowerCase();
  const ownerKey = owner.toLowerCase();
  let discard = false;
  try {
    await connection.query("BEGIN");
    const {rows:[lock]} = await connection.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,9074)) AS locked",[key]);
    if (!lock.locked) throw new Error("This buyer is already working.");
    const {rows:[row]} = await connection.query("SELECT owner,intent FROM jarx.buyer_intents WHERE buyer=$1",[key]);
    if (row && row.owner !== ownerKey) {
      throw new Error("Resume this buyer against its previous collector before starting another basket.");
    }
    return await work({
      pending:row?.intent ?? null,
      async save(intent) {
        await database().query("INSERT INTO jarx.buyer_intents (buyer,owner,intent) VALUES ($1,$2,$3)",[key,ownerKey,intent]);
      },
      async clear() { await database().query("DELETE FROM jarx.buyer_intents WHERE buyer=$1",[key]); },
      async resale() {
        const {rows:[row]} = await database().query<{lot:BuyerResaleLot}>(`SELECT lot FROM jarx.buyer_resales
          WHERE buyer=$1 AND owner=$2 AND state='open' ORDER BY acquired_at,release_hash LIMIT 1`,[key,ownerKey]);
        return row?.lot ?? null;
      },
      async addResale(lot) {
        await database().query(`INSERT INTO jarx.buyer_resales(buyer,owner,release_hash,lot,state)
          VALUES ($1,$2,$3,$4,'open') ON CONFLICT (buyer,release_hash) DO NOTHING`,[key,ownerKey,lot.releaseHash,lot]);
      },
      async updateResale(lot,state) {
        await database().query(`UPDATE jarx.buyer_resales SET lot=$4,state=$5
          WHERE buyer=$1 AND owner=$2 AND release_hash=$3 AND state='open'`,[key,ownerKey,lot.releaseHash,lot,state]);
      },
    });
  } finally {
    try {
      await connection.query("ROLLBACK");
    } catch { discard = true; }
    connection.release(discard);
  }
}
