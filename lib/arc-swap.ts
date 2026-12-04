import { encodeAbiParameters, getAddress, parseAbi, parseAbiItem, parseAbiParameters, zeroAddress, type Address } from "viem";

export const arcTestId = 5042002;
export const arcUsdc = "0x3600000000000000000000000000000000000000";
const arcEurc = getAddress("0x89b50855aa3be2f677cd6303cec089b5f319d72a");
export const arcUsdcScale = 10n ** 12n;
export const arcPoolKey = {currency0:arcUsdc,currency1:arcEurc,fee:500,tickSpacing:10,hooks:zeroAddress} as const;
export const arcVenue = {
  chain:arcTestId,network:"Arc Testnet",dex:"Uniswap",version:4,native:"USDC",wrappedSymbol:"USDC",
  decimals:6,outputSymbol:"EURC",outputToken:arcEurc,
  router:getAddress("0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1"),
  quoter:getAddress("0x8dc178efb8111bb0973dd9d722ebeff267c98f94"),
  poolManager:getAddress("0x8366a39cc670b4001a1121b8f6a443a643e40951"),
  poolId:"0xf775c49a5149d5d85f0667782c0b5ccde7fbaeeac0cdbe0ea3b47eea8d7829ea",
  explorer:"https://testnet.arcscan.app",
} as const;
const keyType = "(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)";
export const arcQuoterAbi = parseAbi([
  "function quoteExactInputSingle(("+keyType+" poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData)) returns (uint256,uint256)",
]);
export const arcSwapEvent = parseAbiItem(
  "event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)",
);

export function arcSwapInputs(recipient: Address, amountIn: bigint, fee: bigint, minimum: bigint) {
  const input = amountIn / arcUsdcScale;
  // Arc native value funds the router. The ERC-20 interface spends that same
  // balance in six decimals, so the fee emits an ERC-20 Transfer.
  const sendFee = encodeAbiParameters(parseAbiParameters("address,address,uint256"),[arcUsdc,recipient,fee / arcUsdcScale]);
  const swap = encodeAbiParameters(parseAbiParameters(
    "("+keyType+" poolKey,bool zeroForOne,uint128 amountIn,uint128 amountOutMinimum,uint256 minHopPriceX36,bytes hookData)",
  ),[{poolKey:arcPoolKey,zeroForOne:true,amountIn:input,amountOutMinimum:minimum,minHopPriceX36:0n,hookData:"0x"}]);
  const settle = encodeAbiParameters(parseAbiParameters("address,uint256,bool"),[arcUsdc,input,false]);
  const take = encodeAbiParameters(parseAbiParameters("address,uint256"),[arcEurc,minimum]);
  const actions = encodeAbiParameters(parseAbiParameters("bytes,bytes[]"),["0x060b0f",[swap,settle,take]]);
  return [sendFee,actions] as const;
}
