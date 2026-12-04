import { erc20Abi, isAddressEqual } from "viem";
import { estimateBaseFees } from "./base-cost";
import { getDeliveryQuote } from "./delivery";
import { deliveryCall, type DeliveryQuote } from "./delivery-types";
import { quoteWeth } from "./swap-chain";
import { baseClient, SetupNotice } from "./treasury-chain";
import { assessTreasury, type TreasuryDecision, type TreasuryRule } from "./treasury-policy";
import { baseTestId, testUsdc, vaultAbi, type TreasuryProof } from "./treasury-types";
import { deliveryInTransit, saveTreasuryDecision, treasuryAgent } from "./workspace-store";

export async function checkTreasury(proof:TreasuryProof,rule:TreasuryRule): Promise<TreasuryDecision> {
  const client = baseClient();
  const [height,chain] = await Promise.all([client.getBlockNumber({cacheTime:0}),client.getChainId()]);
  if (chain !== baseTestId || proof.chainId !== baseTestId || height <= BigInt(proof.block)) {
    throw new SetupNotice("Waiting for Base Sepolia to confirm the vault.");
  }
  const blockNumber = height-1n;
  const recipient = rule.deliveryRecipient;
  const [block,balance,owner,asset] = await Promise.all([
    client.getBlock({blockNumber}),
    client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[recipient ? proof.collector : proof.vault],blockNumber}),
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
  let quote:DeliveryQuote|null = null;
  const inTransit = Boolean(rule.enabled && recipient && await deliveryInTransit(proof.collector));
  const {amount} = assessTreasury(rule,balance,null);
  if (rule.enabled && balance >= BigInt(rule.minimum) && !inTransit) {
      const [baseFees,deliveryQuote] = await Promise.all([
        estimateBaseFees(client,blockNumber),
        recipient ? getDeliveryQuote(proof.collector,BigInt(amount)).catch(()=>null) : null,
      ]);
      quote = deliveryQuote;
      const [fees,l1] = baseFees;
      if (fees && l1 !== null && (!recipient || quote)) {
        // 1Shot shows its own fee and payment method at signing.
        let gas:bigint|null = 140_000n;
        let transactions = 1n;
        if (recipient && quote) {
          const value = BigInt(amount);
          const approvalRequired = BigInt(quote.allowance) < value;
          const call = deliveryCall(approvalRequired ? "approve" : "burn",recipient,value,BigInt(quote.maxFee));
          const estimate = await client.estimateGas({...call,account:proof.collector}).catch(()=>null);
          // Reserve for the burn until an approval exists and the burn can be simulated directly.
          gas = estimate === null ? null : estimate*125n/100n + (approvalRequired ? 450_000n : 0n);
          transactions = approvalRequired ? 2n : 1n;
        }
        const wei = gas === null ? 0n : gas * fees.maxFeePerGas + l1 * transactions;
        if (wei > 0n) gasCost = await quoteWeth(client,wei,blockNumber).then(value=>value === 0n ? null : value+1n).catch(()=>null);
      }
  }
  if ((await client.getBlock({blockNumber})).hash !== block.hash) {
    throw new SetupNotice("The snapshot changed on Base Sepolia. Check again.");
  }
  const circleFee = quote ? BigInt(quote.maxFee) : null;
  const total = gasCost === null || (recipient && circleFee === null) ? null : gasCost+(circleFee??0n);
  const assessment = assessTreasury(rule,balance,total);
  if (recipient && circleFee !== null && circleFee >= BigInt(amount)) assessment.state = "cost_over_limit";
  return {revision:rule.revision,...assessment,state:inTransit ? "in_transit" : assessment.state,balance:String(balance),gasCost:gasCost?.toString() ?? null,
    block:String(blockNumber),checkedAt,expiresAt:Math.min(expiresAt,quote ? Math.floor(quote.expiresAt/1000) : expiresAt),
    ...(recipient ? {delivery:{recipient,circleFee:circleFee?.toString()??null,quote}} : {})};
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
