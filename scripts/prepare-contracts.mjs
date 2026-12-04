import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const revision = "f7642c685c051badf3056c4d7e9ed4777222e1d9";
const dir = fileURLToPath(new URL("../contracts/cache/tjar-upstream/",import.meta.url));
const root = fileURLToPath(new URL("../",import.meta.url));
const run = (command,args,cwd=dir) => execFileSync(command,args,{cwd,stdio:"inherit"});
mkdirSync(new URL("../contracts/cache/",import.meta.url),{recursive:true});
if (!existsSync(dir)) {
  run("git",["clone","--quiet","--no-checkout","https://github.com/Uniswap/tjar.git",dir],root);
  run("git",["checkout","--quiet",revision]);
}
if (execFileSync("git",["rev-parse","HEAD"],{cwd:dir,encoding:"utf8"}).trim() !== revision) {
  throw new Error("The cached upstream revision differs from the pinned TJAR source.");
}
run("git",["submodule","update","--init","--depth","1","lib/solmate","lib/v4-core","lib/forge-std"]);
run("git",["diff","--exit-code","HEAD","--","src","foundry.toml","remappings.txt","lib"]);
run("forge",["build","src/Factory.sol","src/FeeController.sol"]);
run("forge",["build","contracts/src/CollectorTreasuryFactory.sol","contracts/test/TestSettlementAsset.sol",
  "contracts/test/TestSponsoredSetup.sol"],root);
