import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {erc20Abi,isAddress,isHash,isAddressEqual,keccak256,type Address,type Hex} from "viem";
import {SetupNotice} from "./treasury-chain";
import {networkClient} from "./networks";
import {deliveryRoutes,tokenMessenger} from "./delivery-types";
import {deliveryPermissionAbi,type DeliveryPermission,type PermissionRoute} from "./delivery-permission-types";

type Deployment = {address:Address;codeHash:Hex;operator:Address};

export async function permissionDeployment(client:ReturnType<typeof networkClient>|undefined=undefined,
  route:PermissionRoute="base-ethereum"):Promise<Deployment|null> {
  const configRoute = deliveryRoutes[route];
  client ??= networkClient(configRoute.sourceChain);
  const network = route === "ethereum-base" ? "ethereum-sepolia" : "base-sepolia";
  const path = join(process.env.JARX_DEPLOYMENTS_DIR??join(process.cwd(),"deployments"),`delivery-permission-${network}.json`);
  const raw = await readFile(path,"utf8").catch(error=>{
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!raw) return null;
  const config = JSON.parse(raw);
  if (config.chainId !== configRoute.sourceChain || !isAddress(config.address) || !isHash(config.codeHash) || !isAddress(config.operator)) {
    throw new SetupNotice("The delivery permission deployment needs verification.");
  }
  const target = {address:config.address as Address,abi:deliveryPermissionAbi};
  const [chain,code,asset,messenger,operator,domain] = await Promise.all([
    client.getChainId(),client.getCode({address:target.address}),
    client.readContract({...target,functionName:"asset"}),client.readContract({...target,functionName:"messenger"}),
    client.readContract({...target,functionName:"operator"}),
    route === "ethereum-base" ? client.readContract({...target,functionName:"destinationDomain"}) : configRoute.destinationDomain,
  ]);
  if (chain !== configRoute.sourceChain || domain !== configRoute.destinationDomain || !code || keccak256(code) !== config.codeHash ||
      !isAddressEqual(asset,configRoute.sourceToken) ||
      !isAddressEqual(messenger,tokenMessenger) || !isAddressEqual(operator,config.operator)) {
    throw new SetupNotice("The delivery permission contract could not be verified.");
  }
  return {address:target.address,codeHash:config.codeHash,operator};
}

export async function readDeliveryPermission(client:ReturnType<typeof networkClient>,contract:Address,owner:Address,
  route:PermissionRoute="base-ethereum"):Promise<DeliveryPermission> {
  const [grant,allowance] = await Promise.all([
    client.readContract({address:contract,abi:deliveryPermissionAbi,functionName:"permissions",args:[owner]}),
    client.readContract({address:deliveryRoutes[route].sourceToken,abi:erc20Abi,functionName:"allowance",args:[owner,contract]}),
  ]);
  const [recipient,remaining,expiresAt,maxFeeBps,sequence] = grant;
  return {recipient,remaining:String(remaining),expiresAt,maxFeeBps,sequence:String(sequence),allowance:String(allowance)};
}
