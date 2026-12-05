export const marketAssets = {
  ETH:{name:"Ether",source:"Coinbase",url:"https://api.exchange.coinbase.com/products/ETH-USD/candles"},
  USDC:{name:"USD Coin",source:"Kraken",url:"https://api.kraken.com/0/public/OHLC"},
  EURC:{name:"Euro Coin",source:"Coinbase",url:"https://api.exchange.coinbase.com/products/EURC-USD/candles"},
} as const;

export type MarketAsset = keyof typeof marketAssets;
export type MarketHistory = {
  asset:MarketAsset;
  source:string;
  points:{day:number;close:number}[];
};
const secondsPerDay = 86_400;

export function selectMarketAsset(value: string | null): MarketAsset | null {
  return value && Object.hasOwn(marketAssets,value) ? value as MarketAsset : null;
}

export async function readMarketHistory(asset: MarketAsset): Promise<MarketHistory> {
  const {source,url} = marketAssets[asset];
  const today = Math.floor(Date.now()/86_400_000);
  const start = today-30;
  const query = new URL(url);
  if (source === "Coinbase") {
    query.search = new URLSearchParams({
      start:new Date(start*86_400_000).toISOString(),end:new Date(today*86_400_000).toISOString(),granularity:String(secondsPerDay),
    }).toString();
  } else {
    query.search = new URLSearchParams({pair:"USDCUSD",interval:"1440",since:String(start*secondsPerDay)}).toString();
  }
  const response = await fetch(query,{next:{revalidate:300},signal:AbortSignal.timeout(6000)});
  if (!response.ok) throw new Error("Market feed unavailable.");
  const data = await response.json();
  const rows: unknown = source === "Coinbase" ? data :
    Object.values(data?.result ?? {}).find(value=>Array.isArray(value));
  if (!Array.isArray(rows)) throw new Error("Market feed returned no candles.");
  const points = new Map<number,number>();
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const day = Number(row[0])/secondsPerDay;
    const close = Number(row[4]);
    if (!Number.isInteger(day) || day<start || day>=today || !Number.isFinite(close) || close<=0) continue;
    points.set(day,close);
  }
  if (!points.size) throw new Error("Market feed returned no completed daily candles.");
  return {asset,source,points:Array.from(points,([day,close])=>({day,close})).sort((a,b)=>a.day-b.day)};
}
