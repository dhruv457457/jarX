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

async function marketRows(query:URL):Promise<unknown> {
  const response = await fetch(query,{next:{revalidate:300},signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw new Error("Market feed unavailable.");
  return response.json();
}

type Feed = {source:string;rows:unknown;timeDivisor:number;closeIndex:number};

function dailyCloses(asset:MarketAsset,feed:Feed,start:number,today:number):MarketHistory {
  const {source,rows,timeDivisor,closeIndex} = feed;
  if (!Array.isArray(rows)) throw new Error("Market feed returned no candles.");
  const points = new Map<number,number>();
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const day = Number(row[0])/timeDivisor;
    const close = Number(row[closeIndex]);
    if (!Number.isInteger(day) || day<start || day>=today || !Number.isFinite(close) || close<=0) continue;
    points.set(day,close);
  }
  if (!points.size) throw new Error("Market feed returned no completed daily candles.");
  return {asset,source,points:Array.from(points,([day,close])=>({day,close})).sort((a,b)=>a.day-b.day)};
}

export async function readMarketHistory(asset:MarketAsset):Promise<MarketHistory> {
  const {source,url} = marketAssets[asset];
  const msPerDay = secondsPerDay*1000;
  const today = Math.floor(Date.now()/msPerDay);
  const start = today-30;
  const query = new URL(url);
  if (source==="Coinbase") {
    query.search = new URLSearchParams({
      start:new Date(start*msPerDay).toISOString(),end:new Date(today*msPerDay).toISOString(),granularity:String(secondsPerDay),
    }).toString();
    return dailyCloses(asset,{source,rows:await marketRows(query),timeDivisor:secondsPerDay,closeIndex:4},start,today);
  }
  query.search = new URLSearchParams({pair:"USDCUSD",interval:"1440",since:String(start*secondsPerDay)}).toString();
  try {
    const data = await marketRows(query) as {result?:Record<string,unknown>};
    const history = dailyCloses(asset,{source,rows:data?.result?.USDCUSD,timeDivisor:secondsPerDay,closeIndex:4},start,today);
    if ((history.points.at(-1)?.day ?? 0)<today-2) throw new Error("The last Kraken close is stale.");
    return history;
  } catch {
    const backup = new URL("https://api-pub.bitfinex.com/v2/candles/trade:1D:tUDCUSD/hist");
    backup.search = new URLSearchParams({start:String(start*msPerDay),end:String(today*msPerDay-1),limit:"30"}).toString();
    return dailyCloses(asset,{source:"Bitfinex",rows:await marketRows(backup),timeDivisor:msPerDay,closeIndex:2},start,today);
  }
}
