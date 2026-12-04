import { NextRequest, NextResponse } from "next/server";
import {
  decodeFunctionData, encodeFunctionData, erc20Abi, isAddressEqual, parseEventLogs,
  TransactionReceiptNotFoundError, type Hex,
} from "viem";
import { requestOrigin, sessionOwner } from "../../../../lib/session-request";
import { recordPayout, treasuryAgent, workspaceState } from "../../../../lib/workspace-store";
import { baseClient, SetupNotice } from "../../../../lib/treasury-chain";
import { runTreasuryCheck } from "../../../../lib/treasury-agent";
import { baseTestId, testUsdc, vaultAbi } from "../../../../lib/treasury-types";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function vaultFor(request: NextRequest) {
  const owner = sessionOwner(request);
  if (!owner || owner.toLowerCase() !== request.headers.get("x-jarx-account")?.toLowerCase()) return null;
  const { job } = await workspaceState(owner);
  return { owner, proof: job?.proof ?? null };
}

export async function GET(request: NextRequest) {
  try {
    const vault = await vaultFor(request);
    if (!vault) return json({ error: "Reconnect this wallet to view its vault." }, 401);
    const { owner, proof } = vault;
    if (!proof) return json({ error: "Create a treasury to view its vault." }, 409);

    const client = baseClient();
    const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
    if (chainId !== baseTestId) return json({ error: "Base Sepolia balance is unavailable." }, 503);
    const balance = await client.readContract({
      address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [proof.vault], blockNumber,
    });
    const hash = request.nextUrl.searchParams.get("claim");
    const result = { balance: String(balance), block: String(blockNumber) };
    if (!hash) return json(result);
    if (!/^0x[\da-f]{64}$/i.test(hash)) return json({ error: "Invalid claim receipt." }, 400);

    const receipt = await client.getTransactionReceipt({ hash: hash as Hex }).catch(error => {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    });
    if (!receipt || blockNumber <= receipt.blockNumber) return json({ ...result, claim: { status: "pending" } });
    if (receipt.status === "reverted") {
      if (!receipt.to || !isAddressEqual(receipt.to, proof.vault) || !isAddressEqual(receipt.from, owner)) {
        return json({ ...result, claim: { status: "unverified" } });
      }
      const tx = await client.getTransaction({ hash: hash as Hex });
      try {
        const { functionName } = decodeFunctionData({ abi: vaultAbi, data: tx.input });
        return json({ ...result, claim: { status: functionName === "withdraw" ? "reverted" : "unverified" } });
      } catch {
        return json({ ...result, claim: { status: "unverified" } });
      }
    }

    const withdrawal = parseEventLogs({ abi: vaultAbi, eventName: "Withdrawn", logs: receipt.logs })
      .find(log => isAddressEqual(log.address, proof.vault));
    // The verified vault only permits its owner to withdraw and always pays
    // that owner. The top-level sender may be 1Shot's relayer.
    const transfer = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs }).find(log =>
      isAddressEqual(log.address, testUsdc) && isAddressEqual(log.args.from, proof.vault) &&
      isAddressEqual(log.args.to, owner) && log.args.value === withdrawal?.args.amount);
    if (!transfer || transfer.args.value === 0n || receipt.blockNumber < BigInt(proof.block)) {
      return json({ ...result, claim: { status: "unverified" } });
    }
    const block = await client.getBlock({blockNumber:receipt.blockNumber});
    if (block.hash !== receipt.blockHash) return json({...result,claim:{status:"pending"}});
    await recordPayout(owner,"claim",receipt.transactionHash,{
      amount:String(transfer.args.value),block:String(receipt.blockNumber),blockHash:receipt.blockHash,
    });
    return json({ ...result, claim: { status: "confirmed", amount: String(transfer.args.value) } });
  } catch {
    return json({ error: "JarX couldn’t read your vault. Try again." }, 503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) return json({ error: "Open JarX directly." }, 403);
  try {
    const vault = await vaultFor(request);
    if (!vault) return json({ error: "Reconnect this wallet before claiming." }, 401);
    const { owner, proof } = vault;
    if (!proof) return json({ error: "Create a treasury before claiming." }, 409);
    const body = await request.json().catch(() => null);
    if (typeof body?.amount !== "string" || !/^[1-9][0-9]{0,77}$/.test(body.amount)) {
      return json({ error: "Enter an amount greater than zero." }, 400);
    }
    const amount = BigInt(body.amount);
    if (body.agentRevision !== undefined) {
      const {rule,decision} = await treasuryAgent(owner);
      if (!rule?.enabled || rule.revision !== body.agentRevision || decision?.state !== "review" ||
          decision.amount !== body.amount) {
        return json({error:"The agent’s recommendation changed. Run a new check before signing."},409);
      }
      const fresh = await runTreasuryCheck(proof);
      if (fresh.rule.revision !== body.agentRevision || fresh.decision.state !== "review" || fresh.decision.amount !== body.amount) {
        return json({error:"The payout no longer meets your rule. Review the latest agent decision."},409);
      }
    }
    const client = baseClient();
    const [chainId, collector, asset, balance] = await Promise.all([
      client.getChainId(),
      client.readContract({ address: proof.vault, abi: vaultAbi, functionName: "collector" }),
      client.readContract({ address: proof.vault, abi: vaultAbi, functionName: "asset" }),
      client.readContract({ address: testUsdc, abi: erc20Abi, functionName: "balanceOf", args: [proof.vault] }),
    ]);
    if (chainId !== baseTestId || !isAddressEqual(collector, owner) || !isAddressEqual(asset, testUsdc)) {
      return json({ error: "The chain, vault owner or settlement asset could not be verified." }, 409);
    }
    if (amount > balance) return json({ error: "Your claim exceeds the current vault balance. Refresh the amount." }, 409);
    await client.simulateContract({
      address: proof.vault, abi: vaultAbi, functionName: "withdraw", args: [amount], account: owner,
    });
    return json({ to: proof.vault, data: encodeFunctionData({ abi: vaultAbi, functionName: "withdraw", args: [amount] }) });
  } catch (error) {
    if (error instanceof SetupNotice) return json({error:error.message},409);
    return json({ error: "The claim could not be prepared on Base Sepolia. Check the balance and try again." }, 503);
  }
}
