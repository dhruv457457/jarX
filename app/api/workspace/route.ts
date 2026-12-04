import { NextRequest, NextResponse } from "next/server";
import { getAddress, isAddress, isAddressEqual, parseEventLogs, TransactionNotFoundError, TransactionReceiptNotFoundError, zeroAddress, type Address } from "viem";
import { inspect } from "../../../lib/inspect";
import { requestOrigin, sessionOwner } from "../../../lib/session-request";
import { attach, claim, clearReverted, confirm, recordSubmission, startJob, workspaceState } from "../../../lib/workspace-store";
import { baseClient, prepareSetup, recoverProof, registry, setupData, SetupNotice, treasuryCreatedEvent, validateRegistry } from "../../../lib/treasury-chain";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
function access(request: NextRequest) {
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) return null;
  return owner;
}
async function state(owner: Address) {
  const [workspace, config] = await Promise.all([workspaceState(owner), registry()]);
  return { ...workspace, factory: config?.collectorFactory.address ?? null };
}
function failed(error: unknown) {
  if (error instanceof SetupNotice) return json({ error: error.message }, 409);
  return json({ error: "JarX couldn’t load your workspace or confirm the network read. Refresh to try again." }, 503);
}
export async function GET(request: NextRequest) {
  const owner = access(request);
  if (!owner) return json({ error: "Reconnect this wallet to view its workspace." }, 401);
  try { return json(await state(owner)); } catch (error) { return failed(error); }
}
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({ error: "Open JarX directly." }, 403);
  const owner = access(request);
  if (!owner) return json({ error: "Reconnect this wallet to save changes." }, 401);
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "attach") {
      const { address, chain, kind } = body;
      if (typeof address !== "string" || !isAddress(address) || address === zeroAddress ||
          ![1,8453,84532,11155111,5042002].includes(chain) || !["jar","treasury"].includes(kind)) return json({ error: "Choose a network and enter a valid address." }, 400);
      const data = await inspect(String(chain), address, kind);
      if (data.error) return json({ error: data.error }, 422);
      await attach(owner, chain, getAddress(address), kind);
      return json({ ...await state(owner), inspection: data });
    }
    if (body?.action === "start") {
      await startJob(owner);
      return json(await state(owner));
    }
    if (body?.action === "find") {
      const workspace = await state(owner);
      if (workspace.job?.proof) return json({...workspace,notice:"Your Base Sepolia fee jar is already in this workspace."});
      const config = await registry();
      if (!config) throw new SetupNotice("JarX’s Base Sepolia factory is unavailable. You can still watch a known address.");
      const client = baseClient();
      await validateRegistry(client,config);
      const proof = await recoverProof(client,config,owner);
      if (!proof) return json({...workspace,notice:"No treasury found for this wallet in the JarX Base Sepolia factory. You can create one or watch a known address."});
      await startJob(owner);
      await confirm(owner,proof);
      return json({...await state(owner),notice:"Your Base Sepolia treasury was recovered from its creation receipt."});
    }
    if (!["prepare","reconcile","submitted","cancel"].includes(body?.action)) return json({ error: "Unknown setup action." }, 400);
    const workspace = await state(owner);
    if (!workspace.job) return json({ error: "Start treasury setup first." }, 409);
    if (workspace.job.proof) return json(workspace);
    if (["cancel","submitted"].includes(body.action) && (typeof body.lease !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.lease))) {
      return json({ error: "This setup request expired. Refresh its status." }, 400);
    }
    if (body.action === "cancel") {
      await recordSubmission(owner, body.lease, null);
      return json(await state(owner));
    }
    const config = await registry();
    if (!config) throw new SetupNotice("The shared contracts are awaiting deployment on Base Sepolia. Your setup is saved.");
    const client = baseClient();
    await validateRegistry(client, config);
    const factory = config.collectorFactory.address;
    if (body.action === "submitted") {
      if (typeof body.hash !== "string" || !/^0x[\da-f]{64}$/i.test(body.hash)) return json({ error: "A valid transaction hash is required." }, 400);
      // A node may need a moment to observe the wallet broadcast. The on-chain
      // registry also recovers the original receipt when the browser loses this response.
      const tx = await client.getTransaction({ hash: body.hash as `0x${string}` });
      const direct = tx.to && isAddressEqual(tx.to, factory) && isAddressEqual(tx.from, owner) && tx.value === 0n && tx.input === setupData;
      if (!direct) {
        const receipt = await client.getTransactionReceipt({ hash: tx.hash });
        // A relayed transaction has a different top-level sender. The trusted
        // factory emits the collector it actually created the treasury for.
        const created = receipt.status === "success" &&
          parseEventLogs({ abi: [treasuryCreatedEvent], logs: receipt.logs, strict: true })
            .some(log => isAddressEqual(log.address, factory) && isAddressEqual(log.args.collector, owner));
        if (!created) return json({ error: "This transaction does not match your setup." }, 422);
      }
      await recordSubmission(owner, body.lease, tx.hash, direct ? tx.nonce : null);
      return json(await state(owner));
    }
    const proof = await recoverProof(client, config, owner);
    if (proof) {
      await confirm(owner, proof);
      return json(await state(owner));
    }
    if (workspace.job.hash) {
      const receipt = await client.getTransactionReceipt({ hash: workspace.job.hash }).catch(error => {
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      });
      let replaced = false;
      if (!receipt) {
        const nonce = await client.getTransactionCount({ address: owner });
        replaced = workspace.job.nonce !== null && nonce > Number(workspace.job.nonce);
      }
      if (receipt?.status !== "reverted" && !replaced) return json(workspace);
      await clearReverted(owner, workspace.job.hash);
      return json({ ...await state(owner), notice: "The previous transaction did not create a treasury. You can review setup again." });
    }
    if (body.action === "reconcile") return json(workspace);
    await prepareSetup(client, owner, factory);
    const lease = await claim(owner);
    if (!lease) throw new SetupNotice("Another wallet request is open. Check the transaction before retrying.");
    return json({ ...await state(owner), request: { lease, to: factory, data: setupData } });
  } catch (error) {
    if (error instanceof TransactionNotFoundError || error instanceof TransactionReceiptNotFoundError) {
      return json({ error: "The wallet transaction is awaiting confirmation. Check setup again." }, 409);
    }
    return failed(error);
  }
}
