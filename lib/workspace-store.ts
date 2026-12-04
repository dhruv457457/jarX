import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { Address, Hex } from "viem";
import type { TreasuryProof } from "./treasury-types";
import { baseTestId } from "./treasury-types";
import type { SwapReceipt } from "./swap-types";
import type { BuyerReview } from "./buyer";

const poolSlot = globalThis as typeof globalThis & { jarxPool?: Pool };
function database() {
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
const scope = "(SELECT id FROM jarx.workspaces WHERE owner=$1)";
const scopedJob = `workspace_id=${scope} AND chain_id=84532 AND config_version=1`;

export async function workspaceState(owner: Address) {
  const [sources, jobs] = await Promise.all([
    database().query(`SELECT chain_id AS chain,address,kind FROM jarx.sources WHERE workspace_id=${scope} ORDER BY chain_id,address,kind`, [owner.toLowerCase()]),
    database().query(`SELECT tx_hash AS hash,tx_nonce AS nonce,proof,lease_until AS "leaseUntil" FROM jarx.setup_jobs WHERE ${scopedJob}`, [owner.toLowerCase()]),
  ]);
  return { sources: sources.rows, job: jobs.rows[0] ?? null };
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

export async function payoutActivity(owner: Address) {
  const [history, totals] = await Promise.all([
    database().query(`SELECT kind,tx_hash AS hash,amount::text FROM jarx.payout_receipts
      WHERE workspace_id=${scope} ORDER BY block_number DESC,tx_hash DESC LIMIT 15`, [owner.toLowerCase()]),
    database().query(`SELECT coalesce(sum(amount) FILTER (WHERE kind='claim'),0)::text AS claimed
      FROM jarx.payout_receipts WHERE workspace_id=${scope}`, [owner.toLowerCase()]),
  ]);
  return { receipts:history.rows, claimed:totals.rows[0].claimed as string };
}

export type BuyerIntent = {
  kind:"approve" | "release"; hash: Hex; nonce: number;
  release?: {nonce:string; amount:string; assets:{address:Address;amount:string}[]};
};

export async function latestBuyerReview(owner: Address): Promise<BuyerReview | null> {
  const {rows:[row]} = await database().query(`SELECT review FROM jarx.buyer_reviews WHERE workspace_id=${scope}`,[owner.toLowerCase()]);
  return row?.review ?? null;
}

export async function saveBuyerReview(owner: Address, review: BuyerReview) {
  await database().query(`INSERT INTO jarx.buyer_reviews (workspace_id,checked_at,review)
    VALUES (${scope},$2,$3) ON CONFLICT (workspace_id) DO UPDATE SET checked_at=excluded.checked_at,review=excluded.review
    WHERE jarx.buyer_reviews.checked_at <= excluded.checked_at`,[owner.toLowerCase(),review.checkedAt,review]);
}

export async function withBuyerLock<T>(buyer: Address, owner: Address, work: (store: {
  pending: BuyerIntent | null; save: (intent:BuyerIntent)=>Promise<void>; clear: ()=>Promise<void>;
})=>Promise<T>) {
  const connection = await database().connect();
  const key = buyer.toLowerCase();
  let locked = false;
  try {
    const {rows:[lock]} = await connection.query("SELECT pg_try_advisory_lock(hashtextextended($1,9074)) AS locked",[key]);
    if (!lock.locked) throw new Error("This buyer is already working.");
    locked = true;
    const {rows:[row]} = await connection.query("SELECT owner,intent FROM jarx.buyer_intents WHERE buyer=$1",[key]);
    if (row && row.owner !== owner.toLowerCase()) {
      throw new Error("Resume this buyer against its previous collector before starting another basket.");
    }
    return await work({
      pending:row?.intent ?? null,
      async save(intent) {
        await connection.query("INSERT INTO jarx.buyer_intents (buyer,owner,intent) VALUES ($1,$2,$3)",[key,owner.toLowerCase(),intent]);
      },
      async clear() { await connection.query("DELETE FROM jarx.buyer_intents WHERE buyer=$1",[key]); },
    });
  } finally {
    // Discard the pooled connection if the session lock cannot be released.
    let unlocked = !locked;
    try {
      if (locked) {
        const {rows:[row]} = await connection.query("SELECT pg_advisory_unlock(hashtextextended($1,9074)) AS unlocked",[key]);
        unlocked = Boolean(row.unlocked);
      }
    } finally { connection.release(!unlocked); }
  }
}
