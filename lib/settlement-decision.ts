export type SettlementNetwork = "base" | "ethereum" | "arc";
export type SettlementState = "review" | "waiting" | "unavailable" | "empty";
export type SettlementPosition = {
  id: string;
  network: SettlementNetwork;
  holding: string;
  asset: "Basket" | "WETH" | "USDC";
  amount: string | null;
  decimals: number;
  block: string | null;
  sourceJar?: `0x${string}`;
  wallet: boolean;
  action: "Sell basket" | "Convert and deliver" | "Deliver USDC";
  href: string;
  state: SettlementState;
  reason: string;
  expected: string | null;
  minimum: string | null;
  net: string | null;
  circleCap: string | null;
  sourceCost: string | null;
  buyer?: { price: string | null; resale: string | null; gas: string | null };
  expiresAt: number | null;
};

export type SettlementDecision = {
  id: string;
  checkedAt: number;
  costBps: number;
  policyRevision: number | null;
  claimable: string | null;
  positions: SettlementPosition[];
};

export function bridgeEconomics(input: {
  expected: bigint;
  expectedFee: bigint;
  minimum: bigint;
  circleCap: bigint;
  sourceCost: bigint | null;
  costBps: number;
}) {
  const {expected,expectedFee,minimum,circleCap,sourceCost,costBps} = input;
  const credit = minimum > circleCap ? minimum-circleCap : 0n;
  const cost = sourceCost === null ? null : circleCap+sourceCost;
  const exceedsLimit = credit === 0n || circleCap*10_000n > minimum*BigInt(costBps) ||
    (cost !== null && (cost >= minimum || cost*10_000n > minimum*BigInt(costBps)));
  return {
    expected:String(expected > expectedFee ? expected-expectedFee : 0n),
    minimum:String(credit),net:sourceCost === null ? null : String(credit-sourceCost),
    circleCap:String(circleCap),sourceCost:sourceCost?.toString() ?? null,exceedsLimit,
  };
}

export function settlementQuoteExpired(position:SettlementPosition,now = Date.now()) {
  return position.expiresAt !== null && now >= position.expiresAt;
}

export function settlementState(position: SettlementPosition, now = Date.now()): SettlementState {
  return settlementQuoteExpired(position,now) ? "unavailable" : position.state;
}

export const settlementNetworks = {base:"Base Sepolia",ethereum:"Ethereum Sepolia",arc:"Arc Testnet"} as const;

export function settlementReason(position: SettlementPosition, now = Date.now()) {
  return settlementQuoteExpired(position,now)
    ? "This quote expired. Refresh the comparison for current terms." : position.reason;
}

export function reviewableVaultCredit(position:SettlementPosition,now = Date.now()) {
  return settlementState(position,now)==="review" ? position.minimum : null;
}

export function estimatedIncoming(decision: SettlementDecision, now = Date.now()) {
  const eligible = decision.positions.filter(position => !position.wallet &&
    reviewableVaultCredit(position,now) !== null && position.expected !== null);
  return eligible.length ? String(eligible.reduce((sum,position) => sum+BigInt(position.expected!),0n)) : null;
}
