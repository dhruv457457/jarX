export function assessManagedJar(balance:bigint,rule:{remaining:bigint;minimum:bigint;expiresAt:number},now:number) {
  const wait = (reason:string)=>({state:"waiting" as const,amount:0n,reason});
  if (!rule.expiresAt || !rule.minimum) return wait("No active settlement grant.");
  if (now>=rule.expiresAt) return wait("The settlement grant expired.");
  if (rule.remaining<rule.minimum) return wait("Remaining cap is below the minimum settlement amount.");
  if (balance<rule.minimum) return wait("Canonical USDC balance is below the minimum.");
  // Settle only the amount covered by the grant; excess stays in the jar.
  return {state:"ready" as const,amount:balance<rule.remaining ? balance : rule.remaining,reason:"USDC meets the minimum and remaining cap."};
}
