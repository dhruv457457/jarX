import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {erc20Abi,getAddress,isAddress,isAddressEqual,isHash,keccak256,parseEventLogs,TransactionReceiptNotFoundError,type Address,type Hex} from "viem";
import {sepoliaId,sepoliaUsdc} from "./delivery-types";
import {ethereumJarAbi,ethereumJarFactoryAbi} from "./ethereum-jar-types";
import {networkClient} from "./networks";
import {SetupNotice} from "./treasury-chain";

export async function ethereumJarFactory() {
  const path = join(process.env.JARX_DEPLOYMENTS_DIR ?? join(process.cwd(),"deployments"),"ethereum-sepolia-jar-factory.json");
  const raw = await readFile(path,"utf8").catch(error=>{
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!raw) return null;
  const config = JSON.parse(raw);
  if (config.chainId!==sepoliaId || !isAddress(config.address) || !isHash(config.codeHash)) {
    throw new SetupNotice("Verify the Ethereum jar factory deployment.");
  }
  const client = networkClient(sepoliaId);
  const factory = getAddress(config.address as Address);
  const [code,chain] = await Promise.all([client.getCode({address:factory}),client.getChainId()]);
  if (chain!==sepoliaId || !code || code==="0x" || keccak256(code)!==config.codeHash) throw new SetupNotice("The Ethereum jar factory could not be verified.");
  return {factory,client};
}

type Factory = NonNullable<Awaited<ReturnType<typeof ethereumJarFactory>>>;
export async function verifiedEthereumJar(owner:Address,vault:Address,jar:Address,deployment?:Factory) {
  const instance = deployment ?? await ethereumJarFactory();
  if (!instance) return false;
  const {client,factory} = instance;
  const collector = await client.readContract({address:factory,abi:ethereumJarFactoryAbi,functionName:"collectorOf",args:[jar]});
  if (!isAddressEqual(collector,owner)) return false;
  const recipient = await client.readContract({address:jar,abi:ethereumJarAbi,functionName:"vault"});
  return isAddressEqual(recipient,vault);
}

export async function ethereumJars(deployment:Factory,owner:Address,vault:Address) {
  const {client,factory} = deployment;
  const jars = await client.readContract({address:factory,abi:ethereumJarFactoryAbi,functionName:"jarsOf",args:[owner]});
  const accounts = await Promise.all(jars.map(async address=>{
    const target = await client.readContract({address,abi:ethereumJarAbi,functionName:"vault"});
    if (!isAddressEqual(target,vault)) return null;
    const balance = await client.readContract({address:sepoliaUsdc,abi:erc20Abi,functionName:"balanceOf",args:[address]});
    return {address,balance:String(balance)};
  }));
  return accounts.filter(account=>account!==null);
}

export async function ethereumJarCreation({client,factory}:Factory,owner:Address,vault:Address,hash:Hex) {
  const receipt = await client.getTransactionReceipt({hash}).catch(error=>{
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return {state:"pending"} as const;
  const event = parseEventLogs({abi:ethereumJarFactoryAbi,eventName:"JarCreated",logs:receipt.logs,strict:true})
    .find(log=>isAddressEqual(log.address,factory) && isAddressEqual(log.args.owner,owner) && isAddressEqual(log.args.vault,vault));
  return event && receipt.status==="success" ? {state:"confirmed",address:event.args.jar} as const : {state:"failed"} as const;
}
