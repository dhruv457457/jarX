import { isAddressEqual, type Address, type Hex } from "viem";
import { baseTestId, testUsdc } from "./treasury-types";

export type ManagedRouteKind = "auto" | "hold";
export type ManagedTokenPolicy = { destination: ManagedRouteKind; supported: boolean; reason: string };
export type ManagedTokenDeposit = { kind: ManagedRouteKind; token: Address; hash: Hex; block: string; index: number };
export type ManagedTokenMeta = { symbol: string | null; decimals: number | null };
export type ManagedTokenRoute = {
  chainId: typeof baseTestId; token: Address; symbol: string | null; decimals: number | null;
  destination: ManagedRouteKind; supported: boolean; reason: string;
  jars: { kind: ManagedRouteKind; jar: Address; balance: string | null; deposit: { hash: Hex; block: string } | null }[];
  latestDeposit: { hash: Hex; block: string; kind: ManagedRouteKind; jar: Address } | null;
};

// The Base managed jars are asset-specific: only canonical test USDC has a settlement path.
// Every other token is routed to the hold jar, which has no operator transfer authority.
export function managedTokenPolicy(chainId: number, token: Address): ManagedTokenPolicy {
  if (chainId === baseTestId && isAddressEqual(token, testUsdc)) {
    return { destination: "auto", supported: true,
      reason: "Canonical test USDC on Base Sepolia. USDC in the auto-settle jar can be settled to your payout vault by the managed worker." };
  }
  return { destination: "hold", supported: false,
    reason: "No sale, conversion or settlement route is configured for this token, so it stays in the hold jar until you move it yourself." };
}

const latestFirst = (a: ManagedTokenDeposit, b: ManagedTokenDeposit) => {
  const block = BigInt(b.block) - BigInt(a.block);
  return block === 0n ? b.index - a.index : block > 0n ? 1 : -1;
};

export function buildManagedTokenRoutes(input: {
  settleJar: Address; holdJar: Address;
  deposits: ManagedTokenDeposit[];
  metadata: Map<string, ManagedTokenMeta>;
  balances: Map<string, { auto: string | null; hold: string | null }>;
}): ManagedTokenRoute[] {
  const jars = { auto: input.settleJar, hold: input.holdJar } as const;
  const tokens = new Map<string, Address>([[testUsdc.toLowerCase(), testUsdc]]);
  for (const deposit of input.deposits) tokens.set(deposit.token.toLowerCase(), deposit.token);
  const deposits = [...input.deposits].sort(latestFirst);
  const routes = [...tokens.values()].map(token => {
    const key = token.toLowerCase();
    const policy = managedTokenPolicy(baseTestId, token);
    const meta = input.metadata.get(key) ?? { symbol: null, decimals: null };
    const balance = input.balances.get(key) ?? { auto: null, hold: null };
    const entries = (["auto", "hold"] as const).map(kind => {
      const deposit = deposits.find(item => item.kind === kind && item.token.toLowerCase() === key);
      return { kind, jar: jars[kind], balance: balance[kind],
        deposit: deposit ? { hash: deposit.hash, block: deposit.block } : null };
    });
    const latest = entries.reduce<(ManagedTokenRoute["latestDeposit"])>((best, entry) => {
      if (!entry.deposit) return best;
      if (!best || BigInt(entry.deposit.block) > BigInt(best.block)) return {...entry.deposit, kind: entry.kind, jar: entry.jar};
      return best;
    }, null);
    return {...policy, chainId: baseTestId as typeof baseTestId, token, symbol: meta.symbol, decimals: meta.decimals, jars: entries, latestDeposit: latest};
  });
  return routes.sort((a, b) => Number(b.supported) - Number(a.supported) ||
    (a.symbol ?? a.token).localeCompare(b.symbol ?? b.token));
}
