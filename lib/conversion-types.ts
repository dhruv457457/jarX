import {encodeFunctionData,erc20Abi,getAddress,parseAbi,type Address,type Hex} from "viem";
import {swapVenues} from "./swap-types";

export const conversionVenue = swapVenues[1];
export const conversionRouter = getAddress("0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E");
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns(uint256)",
  "function multicall(uint256 deadline,bytes[] data) payable returns(bytes[])",
]);

export type ConversionQuote = {
  amount:string; output:string; minimum:string; allowance:string; balance:string; deadline:number;
  circleFee:string|null; networkBudget:string|null; status:"review"|"cost"|"unavailable"|"balance";
};
export type ConversionReceipt = {
  hash:Hex; block:string; blockHash:Hex; index:number; amount:string; received:string;
};

export function conversionCall(action:"approve"|"convert",owner:Address,amount:bigint,minimum:bigint,deadline:bigint) {
  const {wrapped,outputToken,poolFee} = conversionVenue;
  if (action === "approve") return {to:wrapped,data:encodeFunctionData({
    abi:erc20Abi,functionName:"approve",args:[conversionRouter,amount],
  })};
  const exactInput = encodeFunctionData({abi:routerAbi,functionName:"exactInputSingle",args:[{
    tokenIn:wrapped,tokenOut:outputToken,fee:poolFee,recipient:owner,amountIn:amount,amountOutMinimum:minimum,sqrtPriceLimitX96:0n,
  }]});
  return {to:conversionRouter,data:encodeFunctionData({abi:routerAbi,functionName:"multicall",args:[deadline,[exactInput]]})};
}
