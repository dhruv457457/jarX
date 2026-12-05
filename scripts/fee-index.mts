import {setTimeout as delay} from "node:timers/promises";
import {indexFees} from "../lib/fee-index";
import {feeWorkspaces} from "../lib/workspace-store";

const once = process.argv.includes("--once");
do {
  try {
    for (const {proof} of await feeWorkspaces()) {
      const unavailable = await indexFees(proof);
      if (unavailable.length) {
        console.error("Fee scan will retry",unavailable.join(", "));
        if (once) process.exitCode=1;
      }
    }
  } catch {
    console.error("Fee indexing deferred. Saved checkpoints are available for retry.");
    if (once) process.exitCode=1;
  }
  if (!once) await delay(30_000);
} while (!once);
