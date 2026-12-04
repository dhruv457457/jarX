import { createPublicClient, erc20Abi, formatUnits, getAddress, http, isAddress, parseAbi, zeroAddress } from "viem";
import { base, baseSepolia, mainnet } from "viem/chains";
import { testUsdc } from "./treasury-types";
import { baseClient } from "./treasury-chain";

const jarAbi = parseAbi(["function owner() view returns (address)", "function releaser() view returns (address)"]);

export async function inspect(chainId: string | undefined, input: string | undefined, kind: string) {
  if (!input || !isAddress(input) || !["jar", "treasury"].includes(kind) || !["1", "8453", "84532"].includes(chainId ?? "")) {
    return { error: "Enter a valid public address and choose a supported network." };
  }
  const chain = chainId === "1" ? mainnet : chainId === "84532" ? baseSepolia : base;
  const client = chain.id === baseSepolia.id ? baseClient() : createPublicClient({
    chain, transport: http(chain.id === mainnet.id ? "https://ethereum-rpc.publicnode.com" : "https://mainnet.base.org",
      { timeout: 6500, retryCount: 1 }),
  });
  try {
    const address = getAddress(input);
    const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
    if (chainId !== chain.id) return { error: "The network returned a different chain ID. Try again later." };
    if (kind === "treasury") {
      const usdc = chain.id === 1 ? "0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" : chain.id === 84532 ? testUsdc : "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
      const amount = await client.readContract({ address: getAddress(usdc.toLowerCase()), abi: erc20Abi,
        functionName: "balanceOf", args: [address], blockNumber });
      return { address, balance: formatUnits(amount, 6), chain: chain.name, block: blockNumber.toString(), explorer: chain.blockExplorers.default.url };
    }
    const contract = { address, abi: jarAbi, blockNumber };
    const [owner, releaser] = await Promise.all([
      client.readContract({ ...contract, functionName: "owner" }),
      client.readContract({ ...contract, functionName: "releaser" }),
    ]);
    return { address, owner, releaser: releaser === zeroAddress ? "Unassigned" : releaser,
      chain: chain.name, block: blockNumber.toString(), explorer: chain.blockExplorers.default.url };
  } catch {
    return { error: "Could not read this address on the selected network. Check the address type or retry if the RPC is busy." };
  }
}
