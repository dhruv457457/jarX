import type {Address,Hex} from "viem";
import type {ManagedJarAction,ManagedJarActionExpectation,ManagedJarOwnerAction,ManagedJarReport,ManagedJarActionRecord} from "./managed-jar-types";
import type {ManagedJarEvidence} from "./managed-jar-summary";
import {database} from "./workspace-store";

export type ManagedIntent = {owner:Address;factory:Address;jar:Address;vault:Address;hash:Hex;raw:Hex;nonce:number;
  amount:string;revision:string;sequence:string;deadline:number};
const scope = "(SELECT id FROM jarx.workspaces WHERE owner=$1)";
export async function managedReports(owner:Address,factory:Address) {
  const {rows}=await database().query<{report:ManagedJarReport}>(`SELECT report FROM jarx.managed_jar_reports WHERE workspace_id=${scope} AND factory=$2`,[owner.toLowerCase(),factory.toLowerCase()]);
  return rows.map(row=>row.report);
}
export async function saveManagedReports(owner:Address,factory:Address,reports:ManagedJarReport[]) {
  const db=await database().connect();
  try {
    await db.query("BEGIN");
    for (const report of reports) await db.query(`INSERT INTO jarx.managed_jar_reports(workspace_id,factory,jar,report) VALUES (${scope},$2,$3,$4)
      ON CONFLICT(workspace_id,factory,jar) DO UPDATE SET report=excluded.report,checked_at=now()`,[owner.toLowerCase(),factory.toLowerCase(),report.jar.toLowerCase(),report]);
    await db.query("COMMIT");
  } catch(error) {await db.query("ROLLBACK");throw error;} finally {db.release();}
}
export async function managedReceipts(owner:Address,factory:Address) {
  const {rows}=await database().query<{receipt:ManagedJarActionRecord}>(`SELECT receipt FROM jarx.managed_jar_receipts WHERE workspace_id=${scope} AND factory=$2 ORDER BY recorded_at DESC LIMIT 20`,[owner.toLowerCase(),factory.toLowerCase()]);
  return rows.map(row=>row.receipt);
}
export async function managedActions(owner:Address,factory:Address) {
  const {rows}=await database().query<{record:ManagedJarOwnerAction}>(`SELECT record FROM jarx.managed_jar_actions WHERE workspace_id=${scope} AND factory=$2 ORDER BY submitted_at DESC LIMIT 20`,[owner.toLowerCase(),factory.toLowerCase()]);
  return rows.map(row=>row.record);
}
export async function managedPendingActions(owner:Address,factory:Address) {
  const {rows}=await database().query<{record:ManagedJarOwnerAction;expected:ManagedJarActionExpectation}>(`SELECT record,expected FROM jarx.managed_jar_actions
    WHERE workspace_id=${scope} AND factory=$2 AND record->>'state' IN ('submitted','unavailable') ORDER BY checked_at ASC LIMIT 5`,
  [owner.toLowerCase(),factory.toLowerCase()]);
  return rows;
}
export async function saveManagedAction(owner:Address,factory:Address,action:ManagedJarAction,record:ManagedJarOwnerAction,expected:ManagedJarActionExpectation) {
  await database().query(`INSERT INTO jarx.managed_jar_actions(workspace_id,factory,hash,action,record,expected)
    VALUES (${scope},$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,factory,hash)
    DO UPDATE SET record=excluded.record,expected=excluded.expected,checked_at=now()`,
  [owner.toLowerCase(),factory.toLowerCase(),record.hash.toLowerCase(),action,record,expected]);
}
export async function updateManagedAction(owner:Address,factory:Address,record:ManagedJarOwnerAction) {
  const result=await database().query(`UPDATE jarx.managed_jar_actions SET record=$4,checked_at=now()
    WHERE workspace_id=${scope} AND factory=$2 AND hash=$3`,[owner.toLowerCase(),factory.toLowerCase(),record.hash.toLowerCase(),record]);
  return Boolean(result.rowCount);
}
export async function managedOwnerEvidence(owner:Address):Promise<ManagedJarEvidence> {
  const [reports,receipts]=await Promise.all([
    database().query<{report:ManagedJarReport}>(`SELECT report FROM jarx.managed_jar_reports WHERE workspace_id=${scope} ORDER BY checked_at DESC`,[owner.toLowerCase()]),
    database().query<{receipt:ManagedJarActionRecord}>(`SELECT receipt FROM jarx.managed_jar_receipts WHERE workspace_id=${scope} ORDER BY recorded_at DESC LIMIT 20`,[owner.toLowerCase()]),
  ]);
  return {reports:reports.rows.map(row=>row.report),receipts:receipts.rows.map(row=>row.receipt)};
}
export async function managedDepositEvidence(owner:Address,jar:Address) {
  const args=[owner.toLowerCase(),jar.toLowerCase()];
  const [deposits,tokens]=await Promise.all([
    database().query<ManagedJarReport["deposits"][number]>(`SELECT token,tx_hash AS hash,amount::text,block_number::text AS block,log_index AS index FROM jarx.jar_credits WHERE workspace_id=${scope} AND chain_id=84532 AND destination=$2 ORDER BY block_number DESC,log_index DESC LIMIT 20`,args),
    database().query<{token:Address;hash:Hex}>(`SELECT DISTINCT ON(token) token,tx_hash AS hash FROM jarx.jar_credits WHERE workspace_id=${scope} AND chain_id=84532 AND destination=$2 ORDER BY token,block_number DESC,log_index DESC LIMIT 101`,args),
  ]);
  return {deposits:deposits.rows,tokens:tokens.rows};
}
export async function withManagedOperator(operator:Address,work:(store:{pending:ManagedIntent|null;save:(intent:ManagedIntent)=>Promise<void>;finish:(intent:ManagedIntent,receipt:ManagedJarActionRecord)=>Promise<void>})=>Promise<void>) {
  const lock=await database().connect(); const key=operator.toLowerCase(); let discard=false;
  try {
    await lock.query("BEGIN");
    // Same lock namespace as the delivery worker. Still requires a dedicated signer.
    const {rows:[result]}=await lock.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,9077)) AS locked",[key+":84532"]);
    if (!result.locked) return;
    if ((await lock.query("SELECT 1 FROM jarx.delivery_submissions WHERE operator=$1 AND chain_id=84532",[key])).rowCount) throw new Error("Managed operator has a delivery intent. Use a separate signer.");
    const {rows:[row]}=await lock.query<{intent:ManagedIntent}>("SELECT intent FROM jarx.managed_jar_submissions WHERE operator=$1",[key]);
    await work({pending:row?.intent??null,
      async save(intent) {
        // Separate connection commits the signed intent before any broadcast.
        await database().query("INSERT INTO jarx.managed_jar_submissions(operator,owner,factory,hash,intent) VALUES ($1,$2,$3,$4,$5)",[key,intent.owner.toLowerCase(),intent.factory.toLowerCase(),intent.hash.toLowerCase(),intent]);
      },
      async finish(intent,receipt) {
        const db=await database().connect();
        try {
          await db.query("BEGIN");
          await db.query(`INSERT INTO jarx.managed_jar_receipts(workspace_id,factory,hash,receipt) VALUES (${scope},$2,$3,$4) ON CONFLICT DO NOTHING`,[intent.owner.toLowerCase(),intent.factory.toLowerCase(),intent.hash.toLowerCase(),receipt]);
          const removed=await db.query("DELETE FROM jarx.managed_jar_submissions WHERE operator=$1 AND hash=$2",[key,intent.hash.toLowerCase()]);
          if (removed.rowCount!==1) throw new Error("Pending intent changed.");
          await db.query("COMMIT");
        } catch(error) {await db.query("ROLLBACK");throw error;} finally {db.release();}
      },
    });
  } finally {try {await lock.query("ROLLBACK");} catch {discard=true;} lock.release(discard);}
}
