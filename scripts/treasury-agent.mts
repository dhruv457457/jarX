import {parseArgs} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import {getAddress,isAddress} from "viem";
import {runTreasuryCheck} from "../lib/treasury-agent";
import {runOperationsChecks} from "../lib/operations";
import {dueTreasuries,workspaceState} from "../lib/workspace-store";

async function main() {
  const {values:{owner,watch}} = parseArgs({options:{owner:{type:"string"},watch:{type:"boolean"}}});
  if (owner) {
    if (watch || !isAddress(owner)) throw new Error("Pass one valid --owner or use --watch for enabled workspaces.");
    const {job} = await workspaceState(getAddress(owner));
    if (!job?.proof) throw new Error("Create or recover that treasury before checking it.");
    console.log(JSON.stringify((await runTreasuryCheck(job.proof)).decision));
    return;
  }
  if (!watch) throw new Error("Use --owner to check one workspace or --watch to check enabled workspaces.");
  console.log("Treasury agent is watching enabled Base Sepolia workspaces.");
  for (;;) {
    try {
      const next = await dueTreasuries();
      for (const {proof,owner} of next) {
        try {
          const unavailable = await runOperationsChecks(proof,false);
          if (unavailable.length) console.error("Checks unavailable for",owner,unavailable.join(", "));
          else console.log("Refreshed basket and payout checks for",owner);
        } catch { console.error("Treasury check unavailable for",owner); }
      }
    } catch { console.error("Unable to load treasury rules. Will retry."); }
    await delay(30_000);
  }
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error && !/https?:\/\//i.test(error.message)
    ? error.message : "The treasury check could not complete. Check the saved policy, database and Base Sepolia RPC.");
  process.exitCode = 1;
}
