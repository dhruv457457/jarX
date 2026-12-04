import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {erc20Abi,isAddress,isHash,isAddressEqual,keccak256,type Address,type Hex} from "viem";
import {baseClient,SetupNotice} from "./treasury-chain";
import {baseTestId,testUsdc} from "./treasury-types";
import {tokenMessenger} from "./delivery-types";
import {deliveryPermissionAbi,type DeliveryPermission} from "./delivery-permission-types";

type Deployment = {address:Address;codeHash:Hex;operator:Address};

export async function permissionDeployment(client=baseClient()):Promise<Deployment|null> {
  const path = join(process.env.JARX_DEPLOYMENTS_DIR??join(process.cwd(),"deployments"),"delivery-permission-base-sepolia.json");
  const raw = await readFile(path,"utf8").catch(error=>{
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!raw) return null;
  const config = JSON.parse(raw);
  if (config.chainId !== baseTestId || !isAddress(config.address) || !isHash(config.codeHash) || !isAddress(config.operator)) {
    throw new SetupNotice("The delivery permission deployment needs verification.");
  }
  const target = {address:config.address as Address,abi:deliveryPermissionAbi};
  const [chain,code,asset,messenger,operator] = await Promise.all([
    client.getChainId(),client.getCode({address:target.address}),
    client.readContract({...target,functionName:"asset"}),client.readContract({...target,functionName:"messenger"}),
    client.readContract({...target,functionName:"operator"}),
  ]);
  if (chain !== baseTestId || !code || keccak256(code) !== config.codeHash || !isAddressEqual(asset,testUsdc) ||
      !isAddressEqual(messenger,tokenMessenger) || !isAddressEqual(operator,config.operator)) {
    throw new SetupNotice("The delivery permission contract could not be verified.");
  }
  return {address:target.address,codeHash:config.codeHash,operator};
}

export async function readDeliveryPermission(client:ReturnType<typeof baseClient>,contract:Address,owner:Address):Promise<DeliveryPermission> {
  const [grant,allowance] = await Promise.all([
    client.readContract({address:contract,abi:deliveryPermissionAbi,functionName:"permissions",args:[owner]}),
    client.readContract({address:testUsdc,abi:erc20Abi,functionName:"allowance",args:[owner,contract]}),
  ]);
  const [recipient,remaining,expiresAt,maxFeeBps,sequence] = grant;
  return {recipient,remaining:String(remaining),expiresAt,maxFeeBps,sequence:String(sequence),allowance:String(allowance)};
}
