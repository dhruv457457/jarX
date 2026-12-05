import { createPublicClient, erc20Abi, http, type Address } from "viem";
import { arcTestnet, base, bscTestnet, mainnet, sepolia } from "viem/chains";
import { baseClient } from "./treasury-chain";

export function networkClient(id: number) {
  if (id === 84532) return baseClient();
  const chain = [mainnet,base,sepolia,arcTestnet,bscTestnet].find(candidate=>candidate.id === id);
  if (!chain) throw new Error("Unsupported network.");
  const url = chain.id === sepolia.id
    ? process.env.ETH_SEPOLIA_RPC_URL || (process.env.ALCHEMY_API_KEY
      ? "https://eth-sepolia.g.alchemy.com/v2/" + process.env.ALCHEMY_API_KEY : "https://ethereum-sepolia-rpc.publicnode.com")
    : chain.id === arcTestnet.id ? process.env.ARC_TESTNET_RPC_URL ?? "https://rpc.testnet.arc.io"
    : chain.id === bscTestnet.id ? process.env.BSC_TESTNET_RPC_URL ?? "https://bsc-testnet-rpc.publicnode.com"
    : chain.id === mainnet.id ? "https://ethereum-rpc.publicnode.com" : undefined;
  return createPublicClient({chain,transport:http(url,{timeout:7000,retryCount:1})});
}

export async function tokenBalances(chain: number, holder: Address, tokens: readonly Address[]) {
  const client = networkClient(chain);
  const [id,block] = await Promise.all([client.getChainId(),client.getBlockNumber()]);
  if (id !== chain) throw new Error("Wrong balance network.");
  const amounts = await Promise.all(tokens.map(address=>client.readContract({
    address,abi:erc20Abi,functionName:"balanceOf",args:[holder],blockNumber:block,
  })));
  return {amounts:amounts.map(String),block:String(block)};
}
