import { encodeFunctionData, erc20Abi, isAddress, maxUint256, toHex, type Address, type Hex } from "viem";
import { arcTestId, arcUsdc, arcVenue } from "./arc-swap";
import { buildSwap } from "./swap-types";

const relayerUrl = "https://relayer.1shotapi.dev/relayers";
const chainId = String(arcTestId);
const unsignedEstimateSignature = "0x" + "00".repeat(65);

async function relayer(method:string,params:unknown) {
  const response = await fetch(relayerUrl,{
    method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error("1Shot estimate unavailable.");
  return response.json();
}

export async function arcRelayerRpcUnavailable(owner:Address,recipient:Address,amount:bigint,minimum:bigint,deadline:bigint) {
  const data = buildSwap(owner,recipient,arcVenue.outputToken,amount,minimum,deadline,arcVenue);
  return arcWalletRpcUnavailable(owner,{to:arcVenue.router,data,value:amount});
}

export async function arcWalletRpcUnavailable(owner:Address,work:{to:Address;data:Hex;value?:bigint}) {
  try {
    const capabilities = await relayer("relayer_getCapabilities",[chainId]);
    const {targetAddress,feeCollector} = capabilities.result?.[chainId] ?? {};
    if (typeof targetAddress !== "string" || !isAddress(targetAddress,{strict:false}) ||
        typeof feeCollector !== "string" || !isAddress(feeCollector,{strict:false})) return false;

    // The estimate method accepts unsigned work. The placeholders cannot authorize a send.
    function execution(target:Address,value:string,data:`0x${string}`,salt:bigint) {
      return {
        permissionContext:[{delegate:targetAddress,delegator:owner,authority:toHex(maxUint256),
          caveats:[],salt:toHex(salt,{size:32}),signature:unsignedEstimateSignature}],
        executions:[{target,value,data}],
      };
    }
    const fee = encodeFunctionData({abi:erc20Abi,functionName:"transfer",args:[feeCollector,10_000n]});
    const estimate = await relayer("relayer_estimate7710Transaction",{
      chainId,transactions:[execution(arcUsdc,"0",fee,1n),execution(work.to,work.value ? toHex(work.value) : "0",work.data,2n)],
    });
    const error = estimate.result?.success === false ? estimate.result.error : estimate.error?.message;
    return typeof error === "string" && /\b(?:ENOTFOUND|EAI_AGAIN)\b.*\brpc\.testnet\.arc\.network\b/i.test(error);
  } catch {
    // Other estimate errors are left to the wallet. Only this confirmed outage blocks review.
    return false;
  }
}
