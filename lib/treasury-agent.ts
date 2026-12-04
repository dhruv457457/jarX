import { erc20Abi, isAddressEqual } from "viem";
import { estimateBaseFees } from "./base-cost";
import { quoteWeth } from "./swap-chain";
import { baseClient, SetupNotice } from "./treasury-chain";
import { assessTreasury, type TreasuryDecision, type TreasuryRule } from "./treasury-policy";
import { baseTestId, testUsdc, vaultAbi, type TreasuryProof } from "./treasury-types";
import { saveTreasuryDecision, treasuryAgent } from "./workspace-store";

export async function checkTreasury(proof:TreasuryProof,rule:TreasuryRule): Promise<TreasuryDecision> {
  const client = baseClient();
  const [height,chain] = await Promise.all([client.getBlockNumber({cacheTime:0}),client.getChainId()]);
  if (chain !== baseTestId || proof.chainId !== baseTestId || height <= BigInt(proof.block)) {
    throw new SetupNotice("Waiting for Base Sepolia to confirm the vault.");
  }
  const blockNumber = height-1n;
  const [block,balance,owner,asset] = await Promise.all([
    client.getBlock({blockNumber}),
    client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[proof.vault],blockNumber}),
    client.readContract({address:proof.vault,abi:vaultAbi,functionName:"collector",blockNumber}),
    client.readContract({address:proof.vault,abi:vaultAbi,functionName:"asset",blockNumber}),
  ]);
  if (!isAddressEqual(owner,proof.collector) || !isAddressEqual(asset,testUsdc)) {
    throw new SetupNotice("The collector and settlement asset could not be verified.");
  }
  const checkedAt = Math.floor(Date.now()/1000);
  const expiresAt = Number(block.timestamp)+90;
  if (checkedAt > expiresAt) throw new SetupNotice("Base Sepolia data is stale. Check again when the network catches up.");
  let gasCost:null|bigint = null;
  if (rule.enabled && balance >= BigInt(rule.minimum)) {
    const [fees,l1] = await estimateBaseFees(client,blockNumber);
    if (fees && l1 !== null) {
      // Budget for the direct vault call. 1Shot shows the exact fee and payment method at signing.
      const wei = 140_000n * fees.maxFeePerGas + l1;
      if (wei > 0n) gasCost = await quoteWeth(client,wei,blockNumber).then(value=>value === 0n ? null : value+1n).catch(()=>null);
    }
  }
  if ((await client.getBlock({blockNumber})).hash !== block.hash) {
    throw new SetupNotice("The snapshot changed on Base Sepolia. Check again.");
  }
  return {
    revision:rule.revision,...assessTreasury(rule,balance,gasCost),balance:String(balance),
    gasCost:gasCost?.toString() ?? null,block:String(blockNumber),checkedAt,expiresAt,
  };
}

export async function runTreasuryCheck(proof:TreasuryProof) {
  const {rule} = await treasuryAgent(proof.collector);
  if (!rule) throw new SetupNotice("Save a payout rule first.");
  const decision = await checkTreasury(proof,rule);
  if (!await saveTreasuryDecision(proof.collector,decision)) {
    throw new SetupNotice("The payout rule or latest check changed. Refresh and try again.");
  }
  return {rule,decision};
}
