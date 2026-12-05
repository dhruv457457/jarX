import { tokenBalances } from "./networks";
import { readOperations } from "./operations";
import { swapVenues,feeAsset } from "./swap-types";
import { baseTestId,testUsdc,type TreasuryProof } from "./treasury-types";
import { pendingDeliveries,recentPayouts } from "./workspace-store";

const [base,ethereum,arc] = swapVenues;

export async function readDashboard(proof: TreasuryProof) {
  const owner = proof.collector;
  const [operations,ethereumWallet,arcWallet,transfers,payouts] = await Promise.all([
    readOperations(proof),
    tokenBalances(ethereum.chain,owner,[ethereum.wrapped,ethereum.outputToken]).catch(()=>null),
    tokenBalances(arc.chain,owner,[feeAsset(arc).address]).catch(()=>null),
    pendingDeliveries(owner),
    recentPayouts(owner,3),
  ]);
  const snapshot = operations.snapshot;
  const vault = snapshot ? {amount:snapshot.vaultBalance,block:snapshot.block}
    : await tokenBalances(baseTestId,proof.vault,[testUsdc]).then(({amounts,block})=>({amount:amounts[0],block})).catch(()=>null);
  return {
    ...operations,vault,transfers,payouts,
    balances:[
      {chain:base.chain,heldAt:"Fee jar",block:snapshot?.block,assets:snapshot ? [
        {symbol:"WETH",amount:snapshot.weth,decimals:18},{symbol:"USDC",amount:snapshot.usdc,decimals:6},
      ] : null},
      {chain:ethereum.chain,heldAt:"Connected wallet",block:ethereumWallet?.block,assets:ethereumWallet ? [
        {symbol:"WETH",amount:ethereumWallet.amounts[0],decimals:18},{symbol:"USDC",amount:ethereumWallet.amounts[1],decimals:6},
      ] : null},
      {chain:arc.chain,heldAt:"Connected wallet",block:arcWallet?.block,assets:arcWallet ? [
        {symbol:"USDC",amount:arcWallet.amounts[0],decimals:6},
      ] : null},
    ],
  };
}

export type Dashboard = Awaited<ReturnType<typeof readDashboard>>;
