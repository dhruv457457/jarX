import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiItem, type Address, type Hex } from "viem";

export type SwapReceipt = {
  hash: Hex;
  block: string;
  blockHash: Hex;
  time: number;
  index: number;
  fee: string;
  input: string;
  output: string;
};

export const swapRouter = getAddress("0x492E6456D9528771018DeB9E87ef7750EF184104");
export const swapPool = getAddress("0x46880b404CD35c165EDdefF7421019F8dD25F4Ad");
export const swapQuoter = getAddress("0xC5290058841028F1614F3A6F0F5816cAd0df5E27");
export const weth = getAddress("0x4200000000000000000000000000000000000006");
export const poolFee = 3000;
export const appFeeBps = 20n;
export const swapMin = 100_000_000_000_000n;
export const swapMax = 10_000_000_000_000_000n;
export const swapFee = (gross: bigint) => gross * appFeeBps / 10_000n;

export const poolSwapEvent = parseAbiItem(
  "event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)",
);

export function buildSwap(owner: Address, jar: Address, outputToken: Address, amount: bigint, minimum: bigint, deadline: bigint) {
  const fee = swapFee(amount);
  return encodeFunctionData({
    abi: parseAbi(["function execute(bytes commands,bytes[] inputs,uint256 deadline) payable"]),
    functionName: "execute",
    args: [
      // WRAP_ETH, TRANSFER, V3_SWAP_EXACT_IN. An error reverts the complete bundle.
      "0x0b0500",
      [
        encodeAbiParameters([{ type:"address" }, { type:"uint256" }], ["0x0000000000000000000000000000000000000002", amount]),
        encodeAbiParameters([{ type:"address" }, { type:"address" }, { type:"uint256" }], [weth, jar, fee]),
        encodeAbiParameters([{ type:"address" }, { type:"uint256" }, { type:"uint256" }, { type:"bytes" }, { type:"bool" }],
          [owner, amount - fee, minimum, encodePacked(["address", "uint24", "address"], [weth, poolFee, outputToken]), false]),
      ],
      deadline,
    ],
  });
}
