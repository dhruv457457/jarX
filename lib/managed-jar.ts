import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {getAddress,isAddress,isAddressEqual,isHash,keccak256,parseAbi,zeroAddress,type Address,type Hex} from "viem";
import {baseClient,registry,validateRegistry,SetupNotice} from "./treasury-chain";
import {baseTestId,testUsdc,vaultAbi,type TreasuryProof} from "./treasury-types";
import {managedJarAbi,managedJarManifest} from "./managed-jar-types";

const registryAbi = parseAbi(["function vaultOf(address owner) view returns (address)"]);
const jarAbi = parseAbi(["function owner() view returns (address)","function vault() view returns (address)"]);
type Client = ReturnType<typeof baseClient>;
export type ManagedDeployment = {client:Client;factory:Address;operator:Address;registry:Address;codeHash:Hex};

export async function managedDeployment(client = baseClient()):Promise<ManagedDeployment|null> {
  const override = process.env.JARX_DEPLOYMENTS_DIR;
  const manifest = override
    ? readFile(/*turbopackIgnore: true*/ join(override,managedJarManifest),"utf8")
    : readFile(join(process.cwd(),"deployments","managed-jar-factory-base-sepolia.json"),"utf8");
  const raw = await manifest.catch(error=>{
    if (error.code==="ENOENT") return null;
    throw error;
  });
  if (!raw) return null;
  const config = JSON.parse(raw);
  const base = await registry();
  if (!base || config.chainId!==baseTestId || !isAddress(config.address) || !isAddress(config.operator) ||
      !isAddress(config.registry) || !isHash(config.codeHash) || !isAddressEqual(config.registry,base.collectorFactory.address) ||
      isAddressEqual(config.operator,zeroAddress)) throw new SetupNotice("Verify the managed jar deployment manifest.");
  await validateRegistry(client,base);
  const factory = getAddress(config.address);
  const target = {address:factory,abi:managedJarAbi};
  const [chain,code,asset,boundRegistry,operator] = await Promise.all([
    client.getChainId(),client.getCode({address:factory}),client.readContract({...target,functionName:"asset"}),
    client.readContract({...target,functionName:"registry"}),client.readContract({...target,functionName:"operator"}),
  ]);
  if (chain!==baseTestId || !code || code==="0x" || keccak256(code)!==config.codeHash || !isAddressEqual(asset,testUsdc) ||
      !isAddressEqual(boundRegistry,base.collectorFactory.address) || !isAddressEqual(operator,config.operator)) {
    throw new SetupNotice("Managed jar deployment verification failed.");
  }
  return {client,factory,operator,registry:boundRegistry,codeHash:config.codeHash};
}

export type ManagedFeePortfolio = {deployment:ManagedDeployment;settleJar:Address;holdJar:Address;vault:Address};

// Resolves the collector's verified managed jars for fee routing. Returns null when the
// deployment or portfolio does not exist yet; a mismatched deployment still throws SetupNotice.
export async function managedFeePortfolio(owner:Address,proof:TreasuryProof):Promise<ManagedFeePortfolio|null> {
  const deployment = await managedDeployment();
  if (!deployment) return null;
  const snapshot = await managedSnapshot(deployment,owner,proof);
  if (!snapshot.portfolio) return null;
  const {settleJar,holdJar,vault}=snapshot.portfolio;
  if (!isAddressEqual(vault,proof.vault)) throw new SetupNotice("Managed jars do not match the registered Base vault.");
  return {deployment,settleJar,holdJar,vault};
}

export async function managedSnapshot(deployment:ManagedDeployment,owner:Address,proof:TreasuryProof) {
  const {client,factory,registry:boundRegistry}=deployment;
  if (proof.chainId!==baseTestId || !isAddressEqual(proof.collector,owner) || !isAddressEqual(proof.factory,boundRegistry) ||
      !isAddressEqual(proof.resource,testUsdc)) throw new SetupNotice("A matching Base treasury is required.");
  const block = await client.getBlock();
  const blockNumber = block.number;
  const target = {address:factory,abi:managedJarAbi,blockNumber};
  const [registered,collector,asset,portfolio,rule] = await Promise.all([
    client.readContract({address:boundRegistry,abi:registryAbi,functionName:"vaultOf",args:[owner],blockNumber}),
    client.readContract({address:proof.vault,abi:vaultAbi,functionName:"collector",blockNumber}),
    client.readContract({address:proof.vault,abi:vaultAbi,functionName:"asset",blockNumber}),
    client.readContract({...target,functionName:"portfolios",args:[owner]}),
    client.readContract({...target,functionName:"rules",args:[owner]}),
  ]);
  if (!isAddressEqual(registered,proof.vault) || !isAddressEqual(collector,owner) || !isAddressEqual(asset,testUsdc))
    throw new SetupNotice("The registered Base vault does not match the collector.");
  const [settleJar,holdJar,vault,createdBlock]=portfolio;
  const [remaining,minimum,expiresAt,revision,sequence]=rule;
  const exists = !isAddressEqual(settleJar,zeroAddress);
  if (exists) {
    if (isAddressEqual(holdJar,zeroAddress) || isAddressEqual(holdJar,settleJar) || !isAddressEqual(vault,registered))
      throw new SetupNotice("Managed jar portfolio does not match the vault.");
    for (const jar of [settleJar,holdJar]) {
      const [jarOwner,jarVault] = await Promise.all([
        client.readContract({address:jar,abi:jarAbi,functionName:"owner",blockNumber}),
        client.readContract({address:jar,abi:jarAbi,functionName:"vault",blockNumber}),
      ]);
      if (!isAddressEqual(jarOwner,owner) || !isAddressEqual(jarVault,vault)) throw new SetupNotice("Managed jar ownership mismatch.");
    }
  }
  if ((await client.getBlock({blockNumber})).hash!==block.hash) throw new SetupNotice("Base snapshot changed; retry.");
  return {block,portfolio:exists ? {settleJar,holdJar,vault,createdBlock} : null,rule:{remaining,minimum,expiresAt,revision,sequence}};
}
