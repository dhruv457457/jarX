import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createPublicClient, formatEther, getAddress, http, isAddress, keccak256, parseAbi,
  parseAbiItem, zeroAddress, type Address, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import { baseTestId, releaseAmount, testUsdc, type TreasuryProof } from "./treasury-types";
export { createTreasuryData as setupData } from "./treasury-types";

export class SetupNotice extends Error {}
const abi = parseAbi([
  "function createTreasury() returns ((address jar,address releaser,uint256 createdBlock))",
  "function treasuries(address) view returns (address,address,uint256)", "function vaultOf(address) view returns (address)",
  "function jarFactory() view returns (address)", "function asset() view returns (address)",
  "function collector() view returns (address)", "function releasePrice() view returns (uint256)",
  "function owner() view returns (address)", "function releaser() view returns (address)", "function configSetter() view returns (address)",
  "function resource() view returns (address)", "function resourceRecipient() view returns (address)", "function threshold() view returns (uint256)",
  "function TOKEN_JAR() view returns (address)", "function FEE_CONTROLLER() view returns (address)",
]);
const created = parseAbiItem("event TreasuryCreated(address indexed collector,address vault,address jar,address releaser)");
export function baseClient() {
  const url = process.env.ALCHEMY_API_KEY ? "https://base-sepolia.g.alchemy.com/v2/" + process.env.ALCHEMY_API_KEY : undefined;
  return createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC_URL ?? url, { retryCount: 1, timeout: 7000 }) });
}
type Entry = { address: Address; codeHash: Hex };
export type Registry = { chainId: number; resource: Address; threshold: string; collectorFactory: Entry; jarFactory: Entry; feeController: Entry };
export async function registry(): Promise<Registry | null> {
  let raw;
  const directory = process.env.JARX_DEPLOYMENTS_DIR ?? join(process.cwd(), "deployments");
  try { raw = await readFile(join(directory, "base-sepolia.json"), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  const result = JSON.parse(raw);
  if (result.chainId !== baseTestId || getAddress(result.resource) !== testUsdc || result.threshold !== String(releaseAmount) ||
      ![result.collectorFactory,result.jarFactory,result.feeController].every(entry => entry && isAddress(entry.address) && /^0x[0-9a-f]{64}$/.test(entry.codeHash))) {
    throw new SetupNotice("The Base Sepolia deployment record needs verification.");
  }
  return result;
}
type Client = ReturnType<typeof baseClient>;
export async function validateRegistry(client: Client, registry: Registry) {
  const factory = registry.collectorFactory.address;
  const [chainId, codes, asset, price, upstream, controller] = await Promise.all([
    client.getChainId(),
    Promise.all([registry.collectorFactory, registry.jarFactory, registry.feeController].map(async entry => {
      const code = await client.getCode({ address: entry.address });
      return code && keccak256(code) === entry.codeHash;
    })),
    client.readContract({ address: factory, abi, functionName: "asset" }),
    client.readContract({ address: factory, abi, functionName: "releasePrice" }),
    client.readContract({ address: factory, abi, functionName: "jarFactory" }),
    client.readContract({ address: registry.jarFactory.address, abi, functionName: "FEE_CONTROLLER" }),
  ]);
  if (chainId !== registry.chainId || !codes.every(Boolean) || asset !== getAddress(registry.resource) ||
    price !== BigInt(registry.threshold) || upstream !== getAddress(registry.jarFactory.address) ||
    controller !== getAddress(registry.feeController.address)) throw new SetupNotice("The deployed factory configuration could not be verified.");
}
export async function prepareSetup(client: Client, owner: Address, factory: Address) {
  const contract = { address: factory, abi, functionName: "createTreasury" as const, account: owner };
  const balance = await client.getBalance({ address: owner });
  if (!balance) throw new SetupNotice("Add Base Sepolia test ETH to your connected wallet to pay for deployment.");
  const [gas, price] = await Promise.all([client.estimateContractGas(contract), client.getGasPrice()]);
  if (balance < gas * price) throw new SetupNotice("Your wallet needs approximately " + formatEther(gas * price) + " Base Sepolia ETH for gas.");
  await client.simulateContract(contract);
}
export async function recoverProof(client: Client, config: Registry, owner: Address): Promise<TreasuryProof | null> {
  const factory = getAddress(config.collectorFactory.address);
  const [jar, releaser, block] = await client.readContract({ address: factory, abi, functionName: "treasuries", args: [owner] });
  if (jar === zeroAddress) return null;
  if (await client.getBlockNumber({ cacheTime: 0 }) <= block) throw new SetupNotice("Deployment mined. Waiting for the next Base Sepolia block.");
  const read = (address: Address, functionName: "asset"|"collector"|"owner"|"configSetter"|"resource"|"resourceRecipient"|"releaser"|"TOKEN_JAR"|"FEE_CONTROLLER") =>
    client.readContract({ address, abi, functionName, blockNumber: block });
  const [vault, events] = await Promise.all([
    client.readContract({ address: factory, abi, functionName: "vaultOf", args: [owner], blockNumber: block }),
    client.getLogs({ address: factory, event: created, args: { collector: owner }, fromBlock: block, toBlock: block, strict: true }),
  ]);
  const event = events.find(log => log.args.vault === vault && log.args.jar === jar && log.args.releaser === releaser);
  if (!event) throw new SetupNotice("Awaiting a matching treasury creation receipt.");
  const [receipt, ownsVault, vaultAsset, jarOwner, active, releaserOwner, setter, resource, recipient, tokenJar, controller, threshold] = await Promise.all([
    client.getTransactionReceipt({ hash: event.transactionHash }), read(vault, "collector"), read(vault, "asset"),
    read(jar, "owner"), read(jar, "releaser"), read(releaser,"owner"), read(releaser,"configSetter"), read(releaser,"resource"),
    read(releaser,"resourceRecipient"), read(releaser,"TOKEN_JAR"), read(releaser,"FEE_CONTROLLER"),
    client.readContract({address: releaser, abi, functionName: "threshold", blockNumber: block}),
  ]);
  if (receipt.status !== "success" || receipt.blockHash !== event.blockHash || ownsVault !== owner || jarOwner !== owner ||
      releaserOwner !== owner || setter !== owner || active !== releaser || tokenJar !== jar ||
      resource !== getAddress(config.resource) || resource !== vaultAsset || recipient !== vault ||
      controller !== getAddress(config.feeController.address) || threshold !== BigInt(config.threshold)) {
    throw new SetupNotice("The receipt and treasury configuration disagree. Check the deployment before using it.");
  }
  return { collector: owner, vault, jar, releaser, factory, jarFactory: config.jarFactory.address, chainId: config.chainId,
    resource, recipient, threshold: String(threshold), block: String(block), hash: receipt.transactionHash };
}
