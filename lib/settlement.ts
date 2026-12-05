import { erc20Abi, isAddressEqual, parseAbi, parseAbiItem, parseEventLogs, TransactionReceiptNotFoundError, type Address, type Hex } from "viem";
import { baseClient, SetupNotice } from "./treasury-chain";
import { baseTestId, testUsdc, type TreasuryProof } from "./treasury-types";
import { weth } from "./swap-types";
import { quoteWeth } from "./swap-chain";
import { basketCall, basketPriceCall, basketTerms, releaserAbi } from "./release-types";

const jarAbi = parseAbi(["function releaser() view returns (address)"]);
export const released = parseAbiItem(
  "event Released(uint256 indexed nonce,address indexed recipient,address indexed resource,address resourceRecipient,uint256 threshold,uint256 fee,address feeRecipient,address[] assets)",
);

export async function readSettlement(proof: TreasuryProof, payer = proof.collector) {
  const client = baseClient();
  const [chain, block] = await Promise.all([client.getChainId(),client.getBlockNumber()]);
  if (chain !== baseTestId) throw new SetupNotice("The Base Sepolia network is unavailable.");
  const [wethBalance, usdcBalance, vaultBalance, active] = await Promise.all([
    client.readContract({ address:weth, abi:erc20Abi, functionName:"balanceOf", args:[proof.jar], blockNumber:block }),
    client.readContract({ address:testUsdc, abi:erc20Abi, functionName:"balanceOf", args:[proof.jar], blockNumber:block }),
    client.readContract({ address:testUsdc, abi:erc20Abi, functionName:"balanceOf", args:[proof.vault], blockNumber:block }),
    client.readContract({ address:proof.jar, abi:jarAbi, functionName:"releaser", blockNumber:block }),
  ]);
  const [wethQuote, terms, balance, allowance] = await Promise.all([
    wethBalance === 0n ? Promise.resolve(0n) : quoteWeth(client,wethBalance,block).catch(() => null),
    isAddressEqual(active,proof.releaser) ? Promise.all([
      client.readContract({ address:active, abi:releaserAbi, functionName:"resource", blockNumber:block }),
      client.readContract({ address:active, abi:releaserAbi, functionName:"resourceRecipient", blockNumber:block }),
      client.readContract({ address:active, abi:releaserAbi, functionName:"releaseCost", blockNumber:block }),
      client.readContract({ address:active, abi:releaserAbi, functionName:"nonce", blockNumber:block }),
      client.readContract({ address:active, abi:releaserAbi, functionName:"TOKEN_JAR", blockNumber:block }),
      client.readContract({ address:active, abi:releaserAbi, functionName:"maxReleaseLength", blockNumber:block }).catch(()=>null),
    ]) : null,
    client.readContract({ address:testUsdc, abi:erc20Abi, functionName:"balanceOf", args:[payer], blockNumber:block }),
    client.readContract({ address:testUsdc, abi:erc20Abi, functionName:"allowance", args:[payer,proof.releaser], blockNumber:block }),
  ]);
  const verified = terms && isAddressEqual(terms[0],testUsdc) && isAddressEqual(terms[1],proof.vault) &&
    isAddressEqual(terms[4],proof.jar) && terms[2][0] > terms[2][1];
  return {
    block:String(block), weth:String(wethBalance), usdc:String(usdcBalance), vaultBalance:String(vaultBalance),
    estimate:wethQuote === null ? null : String(usdcBalance + wethQuote),
    payout:verified ? String(terms[2][0] - terms[2][1]) : null,
    total:verified ? String(terms[2][0]) : null,
    nonce:verified ? String(terms[3]) : null,
    maxAssets:verified && terms[5] !== null ? String(terms[5]) : null,
    balance:String(balance), allowance:String(allowance),
  };
}

export async function prepareBasketPrice(proof: TreasuryProof, price: bigint, reviewed: unknown) {
  const snapshot = await readSettlement(proof);
  if (snapshot.nonce === null || snapshot.maxAssets === null || snapshot.nonce !== reviewed) {
    throw new SetupNotice("The release terms changed. Refresh the basket and review the price again.");
  }
  if (snapshot.payout === String(price)) throw new SetupNotice("This is already the basket sale price.");
  const call = basketPriceCall(proof,price,BigInt(snapshot.maxAssets));
  await baseClient().call({ ...call,account:proof.collector,blockNumber:BigInt(snapshot.block) });
  return call;
}

export async function verifyBasketPrice(proof: TreasuryProof, hash: Hex) {
  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new SetupNotice("The Base Sepolia network is unavailable.");
  const receipt = await client.getTransactionReceipt({hash}).catch(error => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber) return {status:"pending"} as const;
  if (receipt.status !== "success") return {status:"reverted"} as const;
  const block = await client.getBlock({blockNumber:receipt.blockNumber});
  if (block.hash !== receipt.blockHash) return {status:"pending"} as const;
  const price = parseEventLogs({abi:releaserAbi,eventName:"ConfigSet",logs:receipt.logs,strict:true}).find(log =>
    isAddressEqual(log.address,proof.releaser) && isAddressEqual(log.args.resource,testUsdc) &&
    isAddressEqual(log.args.resourceRecipient,proof.vault) && log.args.threshold > 0n);
  return price ? {status:"confirmed",amount:String(price.args.threshold)} as const : {status:"unverified"} as const;
}

export async function prepareRelease(proof: TreasuryProof, action: "approve" | "release", reviewed: unknown, payer = proof.collector) {
  const current = await readSettlement(proof,payer);
  const terms = basketTerms(current);
  if (!Array.isArray(reviewed) || reviewed.length !== terms.length || terms.some((term,i) => term !== reviewed[i])) {
    throw new SetupNotice("The basket or its price changed. Review the updated terms.");
  }
  const call = basketCall({...proof,collector:payer},action,current);
  if (!call || current.total === null) throw new SetupNotice("The basket is empty or the payout terms could not be verified.");
  const total = BigInt(current.total);
  if (BigInt(current.balance) < total) throw new SetupNotice("This wallet does not have enough Base Sepolia test USDC.");
  const client = baseClient();
  if (action === "approve" && BigInt(current.allowance) >= total) throw new SetupNotice("The approval is already in place. Refresh the basket.");
  await client.call({to:call.to,data:call.data,account:payer});
  return call;
}

export async function verifyApproval(proof: TreasuryProof, hash: Hex, payer = proof.collector) {
  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new SetupNotice("The Base Sepolia network is unavailable.");
  const receipt = await client.getTransactionReceipt({hash}).catch(error => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber) return {status:"pending"};
  if (receipt.status === "reverted") return {status:"reverted"};
  const block = await client.getBlock({blockNumber:receipt.blockNumber});
  if (block.hash !== receipt.blockHash) return {status:"pending"};
  const matches = parseEventLogs({abi:erc20Abi,eventName:"Approval",logs:receipt.logs,strict:true}).some(log=>
    isAddressEqual(log.address,testUsdc) && isAddressEqual(log.args.owner,payer) &&
    isAddressEqual(log.args.spender,proof.releaser) && log.args.value > 0n);
  return {status:matches ? "confirmed" : "unverified"};
}

export async function verifyRelease(proof: TreasuryProof, hash: Hex, expected?: {
  payer: Address; nonce: bigint; amount: bigint; assets: {address:Address;amount:bigint}[];
}, buyer?: Address) {
  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new SetupNotice("The Base Sepolia network is unavailable.");
  const receipt = await client.getTransactionReceipt({hash}).catch(error => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt || await client.getBlockNumber({cacheTime:0}) <= receipt.blockNumber) return { status:"pending" } as const;
  if (receipt.status !== "success") return { status:"reverted" } as const;
  if (receipt.blockNumber < BigInt(proof.block)) return { status:"unverified" } as const;
  const block = await client.getBlock({blockNumber:receipt.blockNumber});
  if (block.hash !== receipt.blockHash) return { status:"pending" } as const;

  const transfers = parseEventLogs({abi:erc20Abi,eventName:"Transfer",logs:receipt.logs,strict:true});
  const payouts = parseEventLogs({abi:[released],logs:receipt.logs,strict:true}).filter(log =>
    isAddressEqual(log.address,proof.releaser) && isAddressEqual(log.args.resource,testUsdc) &&
    isAddressEqual(log.args.resourceRecipient,proof.vault) && log.args.threshold > 0n &&
    (!buyer || (isAddressEqual(log.args.recipient,buyer) && log.args.assets.length > 0 && log.args.assets.every(asset =>
      transfers.some(transfer=>isAddressEqual(transfer.address,asset) && isAddressEqual(transfer.args.from,proof.jar) &&
        isAddressEqual(transfer.args.to,buyer) && transfer.args.value > 0n && transfer.logIndex < log.logIndex)))) &&
    (!expected || (isAddressEqual(log.args.recipient,expected.payer) && log.args.nonce === expected.nonce &&
      log.args.threshold === expected.amount && log.args.assets.length === expected.assets.length &&
      expected.assets.every((asset,index)=>isAddressEqual(asset.address,log.args.assets[index]) &&
        transfers.some(transfer=>isAddressEqual(transfer.address,asset.address) &&
          isAddressEqual(transfer.args.from,proof.jar) && isAddressEqual(transfer.args.to,expected.payer) &&
          transfer.args.value >= asset.amount && transfer.logIndex < log.logIndex)))));
  // Require an actual USDC credit for each release. Match in log order so
  // a single transfer can never be counted against two release events.
  const credits = transfers.filter(log => isAddressEqual(log.address,testUsdc) && isAddressEqual(log.args.to,proof.vault));
  let total = 0n;
  let previous = -1;
  for (const payout of payouts) {
    const credit = credits.find(log => log.logIndex > previous && log.logIndex < payout.logIndex &&
      log.args.value === payout.args.threshold && (!expected || isAddressEqual(log.args.from,expected.payer)) &&
      (!buyer || isAddressEqual(log.args.from,buyer)));
    previous = payout.logIndex;
    if (credit) total += credit.args.value;
  }
  return total > 0n ? { status:"confirmed", amount:String(total), block:String(receipt.blockNumber),
    blockHash:receipt.blockHash } as const
    : { status:"unverified" } as const;
}
