import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiItem, type Address, type Hex } from "viem";
import { arcSwapInputs, arcTestId, arcUsdc, arcUsdcScale, arcVenue } from "./arc-swap";

export type SwapReceipt = {
  hash: Hex;
  block: string;
  blockHash: Hex;
  time: number;
  index: number;
  fee: string;
  input: string;
  output: string;
  recipient?: Address;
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
export const venueFee = (gross: bigint, chain: SwapVenue["chain"]) => chain === arcTestId
  ? swapFee(gross) / arcUsdcScale * arcUsdcScale : swapFee(gross);
export const swapAmountFits = (amount: bigint, venue: SwapVenue) => {
  if (venue.chain === arcTestId) return amount >= 1_000_000_000_000_000n && amount <= swapMax && amount % arcUsdcScale === 0n;
  return amount >= swapMin && amount <= swapMax;
};
export const swapAmountMessage = (venue: SwapVenue) => venue.chain === arcTestId
  ? "Enter 0.001 to 0.01 test USDC with up to six decimal places." : "Enter 0.0001 to 0.01 test ETH.";

export const swapVenues = [
  { chain:84532, network:"Base Sepolia", dex:"Uniswap", version:3, native:"ETH", wrappedSymbol:"WETH", outputSymbol:"USDC",
    decimals:6, router:swapRouter, pool:swapPool, quoter:swapQuoter, wrapped:weth, poolFee,
    outputToken:getAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e"), explorer:"https://sepolia.basescan.org" },
  { chain:11155111, network:"Ethereum Sepolia", dex:"Uniswap", version:3, native:"ETH", wrappedSymbol:"WETH", outputSymbol:"USDC",
    decimals:6, router:getAddress("0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b"),
    pool:getAddress("0x3289680dd4d6c10bb19b899729cda5eef58aefF1".toLowerCase()),
    quoter:getAddress("0xed1f6473345f45b75f8179591dd5ba1888cf2fb3"), wrapped:getAddress("0xfff9976782d46cc05630d1f6ebab18b2324d6b14"),
    poolFee:500, outputToken:getAddress("0x1c7d4b196cb0c7b01d743fbc6116a902379c7238"), explorer:"https://sepolia.etherscan.io" },
  arcVenue,
] as const;
export type SwapVenue = typeof swapVenues[number];

export function feeAsset(venue: SwapVenue): {address: Address; decimals: number} {
  return venue.version === 4 ? {address:arcUsdc,decimals:6} : {address:venue.wrapped,decimals:18};
}

export function swapVenue(chain: unknown) {
  return swapVenues.find(venue => venue.chain === chain);
}

export const poolSwapEvent = parseAbiItem(
  "event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)",
);

export function buildSwap(owner: Address, jar: Address, outputToken: Address, amount: bigint, minimum: bigint, deadline: bigint,
  venue: SwapVenue = swapVenues[0]) {
  const fee = venueFee(amount,venue.chain);
  const abi = parseAbi(["function execute(bytes commands,bytes[] inputs,uint256 deadline) payable"]);
  if (venue.version === 4) return encodeFunctionData({
    abi,functionName:"execute",args:["0x0510",arcSwapInputs(jar,amount-fee,fee,minimum),deadline],
  });
  return encodeFunctionData({
    abi,
    functionName: "execute",
    args: [
      // WRAP_ETH, TRANSFER, V3_SWAP_EXACT_IN. An error reverts the complete bundle.
      "0x0b0500",
      [
        encodeAbiParameters([{ type:"address" }, { type:"uint256" }], ["0x0000000000000000000000000000000000000002", amount]),
        encodeAbiParameters([{ type:"address" }, { type:"address" }, { type:"uint256" }], [venue.wrapped, jar, fee]),
        encodeAbiParameters([{ type:"address" }, { type:"uint256" }, { type:"uint256" }, { type:"bytes" }, { type:"bool" }],
          [owner, amount - fee, minimum, encodePacked(["address", "uint24", "address"], [venue.wrapped, venue.poolFee, outputToken]), false]),
      ],
      deadline,
    ],
  });
}
