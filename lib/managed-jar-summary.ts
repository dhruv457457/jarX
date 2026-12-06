import { formatUnits } from "viem";
import type { ManagedJarActionRecord, ManagedJarReport } from "./managed-jar-types";

export const managedJarExplorer = "https://sepolia.basescan.org/tx/";

export type ManagedJarEvidence = {
  reports: ManagedJarReport[];
  receipts: ManagedJarActionRecord[];
};

const amount = (units: string | null | undefined) =>
  units === null || units === undefined ? "an unavailable balance" : `${formatUnits(BigInt(units), 6)} test USDC`;

export function managedJarSummary({ reports, receipts }: ManagedJarEvidence) {
  if (!reports.length) {
    return {
      text: "No managed jar worker report has been recorded yet. Open the managed jars to create the portfolio or authorize a settlement policy.",
      links: [{ label: "Open managed jars", href: "#managed-jars-title" }],
      facts: [] as { label: string; value: string }[],
    };
  }
  const auto = reports.find(report => report.kind === "auto");
  const hold = reports.find(report => report.kind === "hold");
  const parts: string[] = [];
  if (auto) parts.push(`The auto-settle jar ${auto.balance === null ? "has an unavailable balance" : `holds ${amount(auto.balance)}`} and is ${auto.state}. ${auto.reason}`);
  if (hold) parts.push(`The hold jar ${hold.balance === null ? "has an unavailable balance" : `holds ${amount(hold.balance)}`}; ${hold.reason}`);
  const unsupported = reports.flatMap(report => report.unsupported);
  const more = reports.some(report => report.moreUnsupported);
  if (unsupported.length || more) {
    parts.push(`${unsupported.length}${more ? "+" : ""} unsupported ${unsupported.length === 1 && !more ? "token is" : "tokens are"} flagged and left in place; the worker only moves canonical Base Sepolia test USDC under the signed rule.`);
  }
  const latest = auto?.receipt?.state==="submitted" ? auto.receipt : receipts[0] ?? auto?.receipt;
  if (latest) parts.push(`The latest settlement attempt is ${latest.state}${latest.block ? ` at block ${latest.block}` : ""}.`);
  const facts = [
    ...(auto?.remaining != null ? [{ label: "Remaining cap", value: amount(auto.remaining) }] : []),
    ...(auto?.deposits.length ? [{ label: "Indexed deposits", value: String(auto.deposits.length) }] : []),
    ...(unsupported.length ? [{ label: "Flagged tokens", value: String(unsupported.length) + (more ? "+" : "") }] : []),
  ];
  const links = [{ label: "Open managed jars", href: "#managed-jars-title" }];
  if (latest?.block) links.push({ label: "Settlement receipt", href: managedJarExplorer + latest.hash });
  if (latest?.state==="submitted") links.push({ label: "Submitted transaction", href: managedJarExplorer + latest.hash });
  if (auto?.deposits[0]?.hash) links.push({ label: "Latest deposit receipt", href: managedJarExplorer + auto.deposits[0].hash });
  return { text: parts.join(" "), links, facts };
}
