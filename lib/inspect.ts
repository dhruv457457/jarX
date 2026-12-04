import { erc20Abi, formatUnits, getAddress, isAddress, parseAbi, zeroAddress } from "viem";
import { testUsdc } from "./treasury-types";
import { networkClient } from "./networks";
import { swapVenues } from "./swap-types";
import { arcUsdc, arcVenue } from "./arc-swap";

const jarAbi = parseAbi(["function owner() view returns (address)", "function releaser() view returns (address)"]);

export async function inspect(chainId: string | undefined, input: string | undefined, kind: string) {
  const id = Number(chainId);
  if (!input || !isAddress(input) || !["jar", "treasury"].includes(kind) ||
      ![1,8453,84532,11155111,5042002,97].includes(id) || (id === 97 && kind === "treasury")) {
    return { error: "Enter a valid public address and choose a supported network." };
  }
  const client = networkClient(id);
  const chain = client.chain;
  const explorer = id === arcVenue.chain ? arcVenue.explorer : chain.blockExplorers.default.url;
  try {
    const address = getAddress(input);
    const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
    if (chainId !== chain.id) return { error: "The network returned a different chain ID. Try again later." };
    if (kind === "treasury") {
      const usdc = chain.id === 1 ? "0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"
        : chain.id === 84532 ? testUsdc : chain.id === 11155111 ? swapVenues[1].outputToken
        : chain.id === 5042002 ? arcUsdc : "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
      const amount = await client.readContract({ address: getAddress(usdc.toLowerCase()), abi: erc20Abi,
        functionName: "balanceOf", args: [address], blockNumber });
      return { address, balance: formatUnits(amount, 6), chain: chain.name, block: blockNumber.toString(), explorer };
    }
    const contract = { address, abi: jarAbi, blockNumber };
    const [owner, releaser] = await Promise.all([
      client.readContract({ ...contract, functionName: "owner" }),
      client.readContract({ ...contract, functionName: "releaser" }),
    ]);
    return { address, owner, releaser: releaser === zeroAddress ? "Unassigned" : releaser,
      chain: chain.name, block: blockNumber.toString(), explorer };
  } catch {
    return { error: "Could not read this address on the selected network. Check the address type or retry if the RPC is busy." };
  }
}
