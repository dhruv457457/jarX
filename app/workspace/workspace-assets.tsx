import { Coins } from "lucide-react";

export const networkNames = ["Base", "Ethereum", "Arc"] as const;
const networkArtwork = [
  "/tokens/network-base.svg", "/tokens/network-ethereum.svg", "/tokens/network-arc.svg",
];

export const tokenArtwork: Record<string, string> = {
  ETH: "/tokens/eth.svg",
  WETH: "/tokens/weth.png",
  USDC: "/tokens/usdc.svg",
  EURC: "/tokens/eurc.svg",
};

export function NetworkMark({ index }: { index: number }) {
  return <img className="desk-network-mark" src={networkArtwork[index]} alt="" width={20} height={20} />;
}

export function TokenMark({ symbol, size = 24 }: { symbol: string; size?: number }) {
  return tokenArtwork[symbol]
    ? <img className="desk-token" src={tokenArtwork[symbol]} alt="" width={size} height={size} />
    : <Coins aria-hidden="true" width={size} height={size} />;
}
