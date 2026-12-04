import { parseAbi } from "viem";
import type { baseClient } from "./treasury-chain";

const gasOracle = "0x420000000000000000000000000000000000000F";
const oracleAbi = parseAbi(["function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)"]);

export function estimateBaseFees(client:ReturnType<typeof baseClient>,blockNumber:bigint) {
  return Promise.all([
    client.estimateFeesPerGas().catch(()=>null),
    client.readContract({address:gasOracle,abi:oracleAbi,functionName:"getL1FeeUpperBound",args:[1024n],blockNumber}).catch(()=>null),
  ]);
}
