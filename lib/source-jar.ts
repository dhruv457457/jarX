import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {erc20Abi,getAddress,isAddress,isAddressEqual,isHash,keccak256,parseEventLogs,TransactionReceiptNotFoundError,type Address,type Hex} from "viem";
import {deliveryRoutes,type SourceJarRoute} from "./delivery-types";
import {sourceJarAbi,sourceJarFactoryAbi} from "./source-jar-types";
import {networkClient} from "./networks";
import {SetupNotice} from "./treasury-chain";

export const sourceJarManifest = (route:SourceJarRoute) => route==="arc-base" ? "arc-testnet-jar-factory.json" : "ethereum-sepolia-jar-factory.json";

export async function sourceJarFactory(route:SourceJarRoute) {
  const override = process.env.JARX_DEPLOYMENTS_DIR;
  const manifest = override
    ? readFile(/*turbopackIgnore: true*/ join(override,sourceJarManifest(route)),"utf8")
    : route==="arc-base" ? readFile(join(process.cwd(),"deployments","arc-testnet-jar-factory.json"),"utf8")
      : readFile(join(process.cwd(),"deployments","ethereum-sepolia-jar-factory.json"),"utf8");
  const raw = await manifest.catch(error=>{
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!raw) return null;
  const config = JSON.parse(raw);
  const {sourceChain,sourceToken,sourceName} = deliveryRoutes[route];
  if (config.chainId!==sourceChain || !isAddress(config.address) || !isHash(config.codeHash)) {
    throw new SetupNotice(`Verify the ${sourceName} jar factory deployment.`);
  }
  const client = networkClient(sourceChain);
  const factory = getAddress(config.address as Address);
  const [code,chain] = await Promise.all([client.getCode({address:factory}),client.getChainId()]);
  if (chain!==sourceChain || !code || code==="0x" || keccak256(code)!==config.codeHash) throw new SetupNotice(`The ${sourceName} jar factory could not be verified.`);
  return {factory,client,sourceToken};
}

type Factory = NonNullable<Awaited<ReturnType<typeof sourceJarFactory>>>;
export async function verifiedSourceJar(owner:Address,vault:Address,jar:Address,route:SourceJarRoute) {
  const instance = await sourceJarFactory(route);
  if (!instance) return false;
  const {client,factory} = instance;
  const collector = await client.readContract({address:factory,abi:sourceJarFactoryAbi,functionName:"collectorOf",args:[jar]});
  if (!isAddressEqual(collector,owner)) return false;
  const recipient = await client.readContract({address:jar,abi:sourceJarAbi,functionName:"vault"});
  return isAddressEqual(recipient,vault);
}

export async function sourceJars({client,factory,sourceToken}:Factory,owner:Address,vault:Address) {
  const jars = await client.readContract({address:factory,abi:sourceJarFactoryAbi,functionName:"jarsOf",args:[owner]});
  const accounts = await Promise.all(jars.map(async address=>{
    const target = await client.readContract({address,abi:sourceJarAbi,functionName:"vault"});
    if (!isAddressEqual(target,vault)) return null;
    const balance = await client.readContract({address:sourceToken,abi:erc20Abi,functionName:"balanceOf",args:[address]});
    return {address,balance:String(balance)};
  }));
  return accounts.filter(account=>account!==null);
}

export async function sourceJarCreation({client,factory}:Factory,owner:Address,vault:Address,hash:Hex) {
  const receipt = await client.getTransactionReceipt({hash}).catch(error=>{
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return {state:"pending"} as const;
  const event = parseEventLogs({abi:sourceJarFactoryAbi,eventName:"JarCreated",logs:receipt.logs,strict:true})
    .find(log=>isAddressEqual(log.address,factory) && isAddressEqual(log.args.owner,owner) && isAddressEqual(log.args.vault,vault));
  return event && receipt.status==="success" ? {state:"confirmed",address:event.args.jar} as const : {state:"failed"} as const;
}
