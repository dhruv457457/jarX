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

export const swapVenues = [
  { chain:84532, network:"Base Sepolia", dex:"Uniswap", native:"ETH", wrappedSymbol:"WETH", outputSymbol:"USDC",
    decimals:6, router:swapRouter, pool:swapPool, quoter:swapQuoter, wrapped:weth, poolFee,
    outputToken:getAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e"), explorer:"https://sepolia.basescan.org" },
  { chain:11155111, network:"Ethereum Sepolia", dex:"Uniswap", native:"ETH", wrappedSymbol:"WETH", outputSymbol:"USDC",
    decimals:6, router:getAddress("0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b"),
    pool:getAddress("0x3289680dd4d6c10bb19b899729cda5eef58aefF1".toLowerCase()),
    quoter:getAddress("0xed1f6473345f45b75f8179591dd5ba1888cf2fb3"), wrapped:getAddress("0xfff9976782d46cc05630d1f6ebab18b2324d6b14"),
    poolFee:500, outputToken:getAddress("0x1c7d4b196cb0c7b01d743fbc6116a902379c7238"), explorer:"https://sepolia.etherscan.io" },
  { chain:97, network:"BNB Smart Chain Testnet", dex:"PancakeSwap", native:"BNB", wrappedSymbol:"WBNB", outputSymbol:"CAKE",
    decimals:18, router:getAddress("0x87fd5305e6a40f378da124864b2d479c2028bd86"),
    pool:getAddress("0x1b7cee2568cf9feE1ce46efeF0dd55dcc0440439".toLowerCase()),
    quoter:getAddress("0xbc203d7f83677c7ed3f7acec959963e7f4ecc5c2"), wrapped:getAddress("0xae13d989dac2f0debff460ac112a837c89baa7cd"),
    poolFee:500, outputToken:getAddress("0x8d008b313c1d6c7fe2982f62d32da7507cf43551"), explorer:"https://testnet.bscscan.com" },
] as const;
export type SwapVenue = typeof swapVenues[number];

export function swapVenue(chain: unknown) {
  return swapVenues.find(venue => venue.chain === chain);
}

export const poolSwapEvent = parseAbiItem(
  "event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)",
);

export function buildSwap(owner: Address, jar: Address, outputToken: Address, amount: bigint, minimum: bigint, deadline: bigint,
  venue: Pick<SwapVenue,"wrapped" | "poolFee"> = swapVenues[0]) {
  const fee = swapFee(amount);
  return encodeFunctionData({
    abi: parseAbi(["function execute(bytes commands,bytes[] inputs,uint256 deadline) payable"]),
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
