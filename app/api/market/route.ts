import { NextRequest, NextResponse } from "next/server";
import { readMarketHistory, selectMarketAsset } from "../../../lib/market";

export async function GET(request:NextRequest) {
  const asset = selectMarketAsset(request.nextUrl.searchParams.get("asset"));
  if (!asset) return NextResponse.json({error:"Choose ETH, USDC or EURC."},{status:400});
  try {
    return NextResponse.json(await readMarketHistory(asset),{
      headers:{"Cache-Control":"public, max-age=60, s-maxage=300, stale-while-revalidate=900"},
    });
  } catch {
    return NextResponse.json({error:"Market prices are temporarily unavailable."},{status:503});
  }
}
