import { createHash } from "node:crypto";
import { formatEther } from "viem";
import { readMarketHistory, type MarketAsset } from "./market";
import { deliveryRoutes } from "./delivery-types";
import { usdcLabel, type Operations } from "./operations";
import { swapVenue } from "./swap-types";
import { reserveChatCall } from "./workspace-store";

const topics = ["summary","fees","basket","payout","delivery","market"] as const;
export type Topic = typeof topics[number];
type Answer = { topic: Topic; text: string; links: {label:string; href:string}[] };
export type ChatAnswer = Answer & { routedBy: "openrouter" | "workspace" };
const asTopic = (value: unknown) => topics.find(topic=>topic===value);

const keywordTopics: [Topic, RegExp][] = [
  ["summary",/\b(summary|overview|recap|report)\b|what (happened|changed)/i],
  ["delivery",/\b(bridge|delivery|mint|attestation|transfer|destination)\b/i],
  ["payout",/\b(claim|withdraw|payout|claimable|rule)\b|available to/i],
  ["market",/\b(market|trading)\b|\b(price|priced|prices|chart)\b.*\b(eth|ether|weth|usdc|eurc)\b|\b(eth|ether|weth|usdc|eurc)\b.*\b(price|prices)\b/i],
  ["basket",/\b(basket|buyer|buy|sell|sale|price|resale)\b/i],
  ["fees",/\b(swap|fees?|earnings|weth|arc|chart)\b/i],
];

const modelTopics = new Map<string,Topic>();
const topicSchema = {
  type:"json_schema",
  json_schema:{
    name:"treasury_topic",strict:true,
    schema:{type:"object",properties:{topic:{type:"string",enum:topics}},required:["topic"],additionalProperties:false},
  },
} as const;

async function classify(question:string) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (process.env.JARX_LLM_ENABLED !== "true" || !apiKey) return undefined;
  const sanitized = question.replace(/0x[\da-f]{40,}/gi,"[address or hash]");
  const normalized = createHash("sha256").update(sanitized.toLowerCase()).digest("hex");
  const cached = modelTopics.get(normalized);
  if (cached) return cached;
  const dailyLimit = Number(process.env.JARX_LLM_DAILY_CALL_LIMIT ?? "10");
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 10) return undefined;
  try {
    if (!await reserveChatCall(dailyLimit)) return undefined;
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions",{
      method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json"},
      body:JSON.stringify({
        model:"openrouter/free",max_tokens:220,provider:{require_parameters:true},response_format:topicSchema,
        messages:[
          {role:"system",content:"Classify a JarX treasury question. Choose summary for an overview, fees for fee records, basket for jar sales, payout for claims, delivery for bridge transfers, market for historical token prices. Choose summary for unrelated requests."},
          {role:"user",content:sanitized},
        ],
      }),signal:AbortSignal.timeout(9000),
    });
    if (!response.ok) return undefined;
    const result = await response.json();
    const content = result.choices?.[0]?.message?.content;
    const topic = typeof content === "string" ? asTopic(JSON.parse(content)?.topic) : undefined;
    if (topic) {
      if (modelTopics.size >= 64) modelTopics.clear();
      modelTopics.set(normalized,topic);
    }
    return topic;
  } catch {
    return undefined;
  }
}

export async function answerOperations(question: string, prior: unknown, operations: Operations): Promise<ChatAnswer> {
  const matched = keywordTopics.find(([,pattern])=>pattern.test(question))?.[0];
  const followup = /^(and\b|why\b|what about\b|how much\b|when\b)/i.test(question) ? asTopic(prior) : undefined;
  const aiTopic = !matched && followup ? undefined : await classify(question);
  return {...await readAnswer(matched ?? aiTopic ?? followup ?? "summary",question,operations),
    routedBy:aiTopic && (!matched || matched === aiTopic) ? "openrouter" : "workspace"};
}

async function readAnswer(topic:Topic,question:string,operations:Operations): Promise<Answer> {
  const {snapshot,lastDelivery,pending,basket,payoutNext,basketNext,deliveryNext} = operations;
  const claimable = snapshot ? `Your Base vault holds ${usdcLabel(snapshot.vaultBalance)} available to claim.`
    : "The current Base vault balance is unavailable.";

  switch (topic) {
    case "market": {
      const asset: MarketAsset = /\beurc\b|\beuro coin\b/i.test(question) ? "EURC" : /\busdc\b|\busd coin\b/i.test(question) ? "USDC" : "ETH";
      const data = await readMarketHistory(asset).catch(()=>null);
      const latest = data?.points.at(-1);
      const range = /\bmonth\b|\b30 days\b/i.test(question) ? 30 : 7;
      const first = data?.points.find(point=>latest && point.day>latest.day-range);
      const change = first && latest && first.day<latest.day ? (latest.close/first.close-1)*100 : null;
      const text = latest && data
        ? `${asset} last closed at ${latest.close.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:4})} on ${new Date(latest.day*86_400_000).toISOString().slice(0,10)} UTC according to ${data.source}.`+
          (change === null ? "" : ` Change across the daily closes in the ${range}-day window was ${change>0?"+":""}${change.toFixed(2)}%.`)
        : `The ${asset} market feed is temporarily unavailable.`;
      return {topic,text,links:[{label:"Open token price charts",href:"#market-chart-title"}]};
    }
    case "fees": {
      const receipts = operations.latest.flatMap(receipt=>{
        const venue = receipt && swapVenue(receipt.chain);
        return venue && receipt ? [{venue,receipt}] : [];
      });
      const period = /\btoday\b/i.test(question) ? 1 : /\bweek\b|\b7 days\b/i.test(question) ? 7 : 30;
      const text = receipts.map(({venue})=>{
        const entries = operations.fees.filter(entry=>entry.chain===venue.chain && entry.day>operations.day-period);
        if (!entries.length) return "";
        const total = entries.reduce((sum,entry)=>sum+BigInt(entry.amount),0n);
        return `${venue.network} recorded ${formatEther(total)} test ${venue.wrappedSymbol}.`;
      }).filter(Boolean).join(" ");
      const window = period===1 ? "today (UTC)" : `the last ${period} UTC days`;
      return {topic,text:text ? `For ${window}, ${text}` : `No verified swap fees were recorded for ${window}.`,
        links:receipts.map(({venue,receipt})=>({label:venue.network+" latest receipt",href:venue.explorer+"/tx/"+receipt.hash}))};
    }
    case "basket":
      return {topic,text:[
        snapshot?.payout != null ? `The vault gets ${usdcLabel(snapshot.payout)} per confirmed basket sale.` : "",
        snapshot?.estimate != null ? `The current pool quote values the supported jar assets at ${usdcLabel(snapshot.estimate)} before gas.` : "",
        basketNext,
        basket?.gasCost != null ? `The last buyer check estimated ${usdcLabel(basket.gasCost)} in network costs.` : "",
      ].filter(Boolean).join(" "),links:[{label:"Open the fee basket",href:"#jar-settlement-title"}]};
    case "payout":
      return {topic,text:claimable+" "+payoutNext,links:[{label:"Open payout controls",href:"#vault-balance-title"}]};
    case "delivery": {
      const transfer = pending ?? lastDelivery;
      const route = deliveryRoutes[transfer?.route ?? "base-ethereum"];
      return {topic,text:deliveryNext,links:transfer ? [
        {label:route.sourceName+" source receipt",href:route.sourceExplorer+transfer.sourceHash},
        ...(transfer.destinationHash ? [{label:route.destinationName+" destination receipt",href:route.destinationExplorer+transfer.destinationHash}] : []),
      ] : []};
    }
    case "summary": {
      const count = operations.fees.reduce((total,entry)=>total+entry.count,0);
      return {topic,text:`${claimable} JarX recorded ${count} fee receipts in the last 30 UTC days. ${basketNext} ${payoutNext} ${deliveryNext}`,
        links:[{label:"Open treasury activity",href:"#treasury-activity"}]};
    }
  }
}
