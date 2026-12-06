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

function tokenFallback(symbol: string) {
  const label = symbol.startsWith("jx") ? symbol.slice(2) : symbol;
  return label.slice(0, 5).toUpperCase();
}

export function TokenGlyph({ symbol, size = 24 }: { symbol: string; size?: number }) {
  if (tokenArtwork[symbol]) {
    return <img className="desk-token" src={tokenArtwork[symbol]} alt="" width={size} height={size} />;
  }
  return <span className="desk-token desk-token-glyph" title={symbol} aria-label={symbol}
    style={{ width: size, height: size, fontSize: Math.max(7, Math.round(size * .3)) }}>{tokenFallback(symbol)}</span>;
}

export function TokenMark({ symbol, size = 24 }: { symbol: string; size?: number }) {
  return <TokenGlyph symbol={symbol} size={size} />;
}
