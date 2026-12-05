import { encodeFunctionData, erc20Abi, padHex, parseAbi, zeroHash, type Address, type Hex } from "viem";
import {baseTestId,testUsdc} from "./treasury-types";
import {arcTestId,arcUsdc,arcVenue} from "./arc-swap";

export const sepoliaId = 11155111;
export const sepoliaUsdc = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;
export const tokenMessenger = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA" as const;
export const messageTransmitter = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275" as const;
export const baseDomain = 6;
export const sepoliaDomain = 0;
export const standardFinality = 2000;
export const forwardingHook = "0x636374702d666f72776172640000000000000000000000000000000000000000";
export const deliveryRoutes = {
  "base-ethereum": {
    sourceChain:baseTestId,destinationChain:sepoliaId,sourceDomain:baseDomain,destinationDomain:sepoliaDomain,
    sourceToken:testUsdc,destinationToken:sepoliaUsdc,sourceName:"Base Sepolia",destinationName:"Ethereum Sepolia",
    sourceExplorer:"https://sepolia.basescan.org/tx/",destinationExplorer:"https://sepolia.etherscan.io/tx/",
  },
  "arc-base": {
    sourceChain:arcTestId,destinationChain:baseTestId,sourceDomain:26,destinationDomain:baseDomain,
    sourceToken:arcUsdc,destinationToken:testUsdc,sourceName:"Arc Testnet",destinationName:"Base Sepolia",
    sourceExplorer:arcVenue.explorer+"/tx/",destinationExplorer:"https://sepolia.basescan.org/tx/",
  },
  "ethereum-base": {
    sourceChain:sepoliaId,destinationChain:baseTestId,sourceDomain:sepoliaDomain,destinationDomain:baseDomain,
    sourceToken:sepoliaUsdc,destinationToken:testUsdc,sourceName:"Ethereum Sepolia",destinationName:"Base Sepolia",
    sourceExplorer:"https://sepolia.etherscan.io/tx/",destinationExplorer:"https://sepolia.basescan.org/tx/",
  },
} as const;
export type DeliveryRoute = keyof typeof deliveryRoutes;
export type SourceJarRoute = "arc-base" | "ethereum-base";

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

export function deliveryCall(kind:"approve"|"burn",recipient:Address,amount:bigint,maxFee:bigint,route:DeliveryRoute="base-ethereum") {
  const {sourceToken,destinationDomain} = deliveryRoutes[route];
  return kind === "approve" ? {to:sourceToken,data:encodeFunctionData({
    abi:erc20Abi,functionName:"approve",args:[tokenMessenger,amount],
  })} : {to:tokenMessenger,data:encodeFunctionData({
    abi:messengerAbi,functionName:"depositForBurnWithHook",
    args:[amount,destinationDomain,padHex(recipient,{size:32}),sourceToken,zeroHash,maxFee,standardFinality,forwardingHook],
  })};
}

export type DeliveryState = "source_pending"|"source_failed"|"waiting_attestation"|"ready_to_mint"|"destination_pending"|"delivered";
export const pendingDeliveryStates: readonly DeliveryState[] = [
  "source_pending","waiting_attestation","ready_to_mint","destination_pending",
];
export const deliveryStateLabel: Record<DeliveryState,string> = {
  source_pending:"Waiting for source confirmation",
  source_failed:"The source transaction reverted",
  waiting_attestation:"Source confirmed · waiting for Circle’s attestation",
  ready_to_mint:"Attested · waiting for destination mint",
  destination_pending:"Destination submitted · waiting for confirmation",
  delivered:"Delivery confirmed",
};
export type DeliveryRecord = {
  sourceHash:Hex; destinationHash:Hex|null; recipient:Address; amount:string;
  maxFee:string; received:string|null; state:DeliveryState; updatedAt:string; route?:DeliveryRoute; conversionHash?:Hex|null;
};
export type DeliveryQuote = {balance:string; allowance:string; estimatedFee:string; maxFee:string; expiresAt:number; walletBlocked?:boolean};
