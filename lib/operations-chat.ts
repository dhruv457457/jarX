import { createHash } from "node:crypto";
import { formatEther } from "viem";
import { usdcLabel, type Operations } from "./operations";
import { swapVenue } from "./swap-types";
import { reserveChatCall } from "./workspace-store";

const topics = ["summary","fees","basket","payout","delivery"] as const;
export type Topic = typeof topics[number];
export type ChatAnswer = { topic: Topic; text: string; links: {label:string; href:string}[] };
const asTopic = (value: unknown) => topics.find(topic=>topic===value);

const keywordTopics: [Topic, RegExp][] = [
  ["summary",/\b(summary|overview|recap|report)\b|what (happened|changed)/i],
  ["delivery",/\b(bridge|delivery|mint|attestation|transfer|destination)\b/i],
  ["payout",/\b(claim|withdraw|payout|claimable|rule)\b|available to/i],
  ["basket",/\b(basket|buyer|buy|sell|sale|price|resale)\b/i],
  ["fees",/\b(swap|fees?|earnings|weth|arc|chart)\b/i],
];

const modelTopics = new Map<string,Topic>();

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
        model:"openrouter/free",max_tokens:40,temperature:0,
        messages:[
          {role:"system",content:"Classify a JarX treasury question into one topic. Output exactly one lowercase word: summary, fees, basket, payout, delivery. Output summary for unrelated requests."},
          {role:"user",content:sanitized},
        ],
      }),signal:AbortSignal.timeout(3500),
    });
    if (!response.ok) return undefined;
    const result = await response.json();
    const content = result.choices?.[0]?.message?.content;
    const topic = typeof content === "string" ? asTopic(content.trim().toLowerCase()) : undefined;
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
  const topic = matched ?? followup ?? await classify(question) ?? "summary";
  const {snapshot,lastDelivery,pending,basket,payoutNext,basketNext,deliveryNext} = operations;
  const claimable = snapshot ? `Your Base vault holds ${usdcLabel(snapshot.vaultBalance)} available to claim.`
    : "The current Base vault balance is unavailable.";

  switch (topic) {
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
      return {topic,text:deliveryNext,links:transfer ? [
        {label:"Base source receipt",href:"https://sepolia.basescan.org/tx/"+transfer.sourceHash},
        ...(transfer.destinationHash ? [{label:"Ethereum destination receipt",href:"https://sepolia.etherscan.io/tx/"+transfer.destinationHash}] : []),
      ] : []};
    }
    case "summary": {
      const count = operations.fees.reduce((total,entry)=>total+entry.count,0);
      return {topic,text:`${claimable} JarX recorded ${count} fee receipts in the last 30 UTC days. ${basketNext} ${payoutNext} ${deliveryNext}`,
        links:[{label:"Open treasury activity",href:"#treasury-activity"}]};
    }
  }
}
