import { encodeFunctionData, erc20Abi, padHex, parseAbi, zeroHash, type Address, type Hex } from "viem";
import {testUsdc} from "./treasury-types";

export const sepoliaId = 11155111;
export const sepoliaUsdc = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;
export const tokenMessenger = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA" as const;
export const messageTransmitter = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275" as const;
export const baseDomain = 6;
export const sepoliaDomain = 0;
export const standardFinality = 2000;
export const forwardingHook = "0x636374702d666f72776172640000000000000000000000000000000000000000";

export const messengerAbi = parseAbi([
  "function remoteTokenMessengers(uint32 domain) view returns(bytes32)",
  "function depositForBurnWithHook(uint256 amount,uint32 destinationDomain,bytes32 mintRecipient,address burnToken,bytes32 destinationCaller,uint256 maxFee,uint32 minFinalityThreshold,bytes hookData)",
  "event DepositForBurn(address indexed burnToken,uint256 amount,address indexed depositor,bytes32 mintRecipient,uint32 destinationDomain,bytes32 destinationTokenMessenger,bytes32 destinationCaller,uint256 maxFee,uint32 indexed minFinalityThreshold,bytes hookData)",
]);
export const transmitterAbi = parseAbi([
  "function localDomain() view returns(uint32)",
  "function usedNonces(bytes32 nonce) view returns(uint256)",
  "function receiveMessage(bytes message,bytes attestation) returns(bool)",
  "event MessageSent(bytes message)",
  "event MessageReceived(address indexed caller,uint32 sourceDomain,bytes32 indexed nonce,bytes32 sender,uint32 indexed finalityThresholdExecuted,bytes messageBody)",
]);

export function deliveryCall(kind:"approve"|"burn",recipient:Address,amount:bigint,maxFee:bigint) {
  return kind === "approve" ? {to:testUsdc,data:encodeFunctionData({
    abi:erc20Abi,functionName:"approve",args:[tokenMessenger,amount],
  })} : {to:tokenMessenger,data:encodeFunctionData({
    abi:messengerAbi,functionName:"depositForBurnWithHook",
    args:[amount,sepoliaDomain,padHex(recipient,{size:32}),testUsdc,zeroHash,maxFee,standardFinality,forwardingHook],
  })};
}

export type DeliveryState = "source_pending"|"source_failed"|"waiting_attestation"|"ready_to_mint"|"destination_pending"|"delivered";
export type DeliveryRecord = {
  sourceHash:Hex; destinationHash:Hex|null; recipient:Address; amount:string;
  maxFee:string; received:string|null; state:DeliveryState; updatedAt:string;
};
export type DeliveryQuote = {balance:string; allowance:string; estimatedFee:string; maxFee:string; expiresAt:number};
