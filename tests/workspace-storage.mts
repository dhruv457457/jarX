import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { migrate } from "../scripts/migrate.mjs";
import { claim, attach, workspaceState, startJob, recordSubmission, recordSwap, recentSwaps, dailyFees, reserveChatCall,
  feeCheckpoint, saveFeeWindow, indexedFees,
  settlementComparison, saveSettlementComparison,
  recordPayout, payoutActivity, latestBuyerReview, saveBuyerReview, withBuyerLock,
  treasuryAgent, saveTreasuryRule, saveTreasuryDecision, deliveryHistory, recordDelivery, deliveryInTransit, withDeliveryOperator,
  availableConversion, linkDeliveryConversion, recordConversion, incomingDecisions, saveIncomingDecision } from "../lib/workspace-store";
import { assessTreasury, parseTreasuryRule } from "../lib/treasury-policy";
import { bridgeEconomics, estimatedIncoming, reviewableVaultCredit, settlementState, type SettlementDecision, type SettlementPosition } from "../lib/settlement-decision";
import { answerOperations, chooseReviewAction } from "../lib/operations-chat";
import type { TreasuryProof } from "../lib/treasury-types";
import { createServer } from "node:net";

const probe = createServer();
await new Promise<void>(resolve=>probe.listen(0,"127.0.0.1",resolve));
const socket = probe.address();
if (!socket || typeof socket === "string") throw new Error("No test port");
const port = socket.port;
await new Promise<void>(resolve=>probe.close(()=>resolve()));
const password = randomBytes(18).toString("hex");
const local = new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),"jarx-pg-")),port,password,user:"postgres",persistent:false,onLog:()=>{},onError:()=>{}});
await local.initialise();
await local.start();
process.env.DATABASE_URL = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
const client = new pg.Client({connectionString:process.env.DATABASE_URL});
try {
  await client.connect();
  await migrate(client); await migrate(client);
  const a="0x0000000000000000000000000000000000000001";
  const b="0x0000000000000000000000000000000000000002";
  const hash = ("0x"+"ab".repeat(32)) as `0x${string}`;
  await Promise.all([attach(a,84532,b,"treasury"),attach(a,84532,b,"treasury"),startJob(a),startJob(a)]);
  assert.equal((await workspaceState(a)).sources.length,1);
  assert.deepEqual(await workspaceState(b),{sources:[],job:null});
  const leases = (await Promise.all([claim(a),claim(a)])).filter(Boolean);
  assert.equal(leases.length,1);
  await startJob(b);
  assert.equal(await recordSubmission(b,leases[0]!,hash,0),false);
  assert.equal(await recordSubmission(a,leases[0]!,hash,0),true);
  assert.equal(await claim(a),null);
  assert.equal((await workspaceState(b)).job.hash,null);
  assert.equal((await workspaceState(a)).job.hash,hash);
  const swap = { hash, block:"102", blockHash:hash, time:100, index:4, fee:"2", input:"1000", output:"1" };
  await Promise.all([recordSwap(a,swap),recordSwap(a,swap)]);
  assert.deepEqual(await recentSwaps(a),[swap]);
  assert.deepEqual(await recentSwaps(b),[]);
  await recordSwap(a,swap,97);
  assert.deepEqual(await recentSwaps(a,97),[swap]);
  assert.deepEqual(await recentSwaps(a,11155111),[]);
  await recordSwap(a,{...swap,time:86500,fee:"1234567"},5042002);
  assert.deepEqual(await dailyFees(a,86400),[{day:1,chain:5042002,amount:"1234567",count:1}]);
  assert.deepEqual(await dailyFees(b,0),[]);
  assert.equal((await Promise.all(Array.from({length:6},()=>reserveChatCall(a,2)))).filter(Boolean).length,2);
  assert.equal(await reserveChatCall(b,2),false);
  const originalFetch = globalThis.fetch;
  const originalLlm = process.env.JARX_LLM_ENABLED;
  const originalKey = process.env.OPENROUTER_API_KEY;
  const originalLimit = process.env.JARX_LLM_DAILY_CALL_LIMIT;
  try {
    process.env.JARX_LLM_ENABLED = "true";
    process.env.OPENROUTER_API_KEY = "fixture";
    process.env.JARX_LLM_DAILY_CALL_LIMIT = "10";
    let suggested = "delivery";
    globalThis.fetch = async (input,init)=>{
      assert.equal(input,"https://openrouter.ai/api/v1/chat/completions");
      const schema = JSON.parse(String(init?.body)).response_format.json_schema.schema;
      assert.deepEqual(schema.properties.action.enum,["claim","delivery"]);
      return Response.json({choices:[{message:{content:JSON.stringify({action:suggested})}}]});
    };
    const candidates = [{id:"claim",evidence:"2 test USDC can be claimed."},{id:"delivery",evidence:"Awaiting attestation."}];
    assert.equal(await chooseReviewAction(a,candidates),"delivery");
    suggested = "submit-transfer";
    assert.equal(await chooseReviewAction(a,candidates),undefined);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key,value] of Object.entries({JARX_LLM_ENABLED:originalLlm,OPENROUTER_API_KEY:originalKey,JARX_LLM_DAILY_CALL_LIMIT:originalLimit})) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
  const estimate = bridgeEconomics({expected:5_000_000n,expectedFee:60_000n,minimum:5_000_000n,
    circleCap:70_000n,sourceCost:30_000n,costBps:200});
  assert.equal(estimate.minimum,"4930000");
  assert.equal(estimate.net,"4900000");
  assert.equal(estimate.exceedsLimit,false);
  assert.equal(bridgeEconomics({expected:5_000_000n,expectedFee:60_000n,minimum:5_000_000n,
    circleCap:70_000n,sourceCost:null,costBps:200}).net,null);
  const expiry = Date.now()+60_000;
  const position: SettlementPosition = {id:"arc-jar",network:"arc",amount:"5000000",decimals:6,holding:"Owned fee jar",
    asset:"USDC",wallet:false,action:"Deliver USDC",block:"111",href:"#arc-to-base",state:"review",
    expiresAt:expiry,reason:"Ready for Arc delivery review.",...estimate};
  const comparison: SettlementDecision = {id:"first",checkedAt:Date.now(),costBps:200,policyRevision:null,claimable:"0",
    positions:[position,{...position,id:"ethereum-jar",network:"ethereum",wallet:true}]};
  assert.equal(estimatedIncoming(comparison),"4940000");
  assert.equal(estimatedIncoming(comparison,expiry),null);
  assert.equal(settlementState(position,expiry),"unavailable");
  assert.deepEqual(await saveSettlementComparison(a,b,comparison),comparison);
  await saveSettlementComparison(a,b,{...comparison,id:"older",checkedAt:comparison.checkedAt-1});
  assert.equal((await settlementComparison(a,b))?.id,"first");
  assert.equal(await settlementComparison(b,b),null);
  assert.equal(await settlementComparison(a,a),null);
  const proof: TreasuryProof = {collector:a,vault:b,jar:a,releaser:a,factory:a,jarFactory:a,
    chainId:84532,resource:b,recipient:b,threshold:"1",block:"102",hash};
  const noActivity = async()=>{throw new Error("The conversation unexpectedly read the activity endpoint.");};
  assert.match((await answerOperations("hi",null,proof,noActivity)).text,/^Hi\./);
  const compare = await answerOperations("Compare settlement routes",null,proof,noActivity);
  const arc = await answerOperations("What about Arc?",compare.context,proof,noActivity);
  assert.equal(arc.context.position,"arc-jar");
  assert.ok(arc.facts?.some(fact=>fact.label==="Minimum vault credit" && fact.value==="4.93 test USDC"));
  const basket: SettlementPosition = {...position,id:"base-basket",network:"base",asset:"Basket",state:"waiting",
    minimum:"100000",expected:"100000",buyer:{price:"100000",resale:"7074",gas:"20011"},
    reason:"Estimated resale proceeds fall short of the buyer’s costs."};
  assert.equal(reviewableVaultCredit(basket),null);
  assert.equal(reviewableVaultCredit(position,expiry),null);
  await saveSettlementComparison(a,b,{...comparison,checkedAt:Date.now(),positions:[basket]});
  const buyerAnswer = await answerOperations("Why is the buyer waiting?",null,proof,noActivity);
  assert.ok(buyerAnswer.facts?.some(fact=>fact.label==="Vault receives if sold" && fact.value==="0.1 test USDC"));
  assert.ok(!buyerAnswer.facts?.some(fact=>fact.label==="Minimum vault credit"));
  const release = {amount:"25000000",block:"103",blockHash:hash};
  const withdrawal = {amount:"10000000",block:"104",blockHash:hash};
  await recordPayout(a,"release",hash,release);
  await Promise.all([recordPayout(a,"claim",hash,withdrawal),recordPayout(a,"claim",hash,withdrawal)]);
  assert.deepEqual(await payoutActivity(a),{claimed:"10000000",receipts:[
    {kind:"claim",hash,amount:"10000000"},{kind:"release",hash,amount:"25000000"},
  ]});
  assert.deepEqual(await payoutActivity(b),{claimed:"0",receipts:[]});
  const review = {state:"wait",block:"102",checkedAt:102,estimate:"10000",conservativeValue:"9900",total:"25000000",gasCost:null} as const;
  await saveBuyerReview(a,review);
  await saveBuyerReview(a,{...review,checkedAt:101,state:"empty"});
  assert.deepEqual(await latestBuyerReview(a),review);
  assert.equal(await latestBuyerReview(b),null);
  await withBuyerLock(b,a,async store=>{
    assert.equal(store.pending,null);
    await assert.rejects(withBuyerLock(b,a,async()=>{}),/already working/);
    await store.save({kind:"release",hash,nonce:7});
  });
  await assert.rejects(withBuyerLock(b,b,async()=>{}),/previous collector/);
  await withBuyerLock(b,a,async store=>{
    assert.equal(store.pending?.hash,hash);
    await store.clear();
  });
  const rule = parseTreasuryRule({revision:0,enabled:true,minimum:"5",maximum:"75",costPercent:"2"});
  assert.ok(rule);
  assert.equal(assessTreasury(rule,25_000_000n,1_000_000n).state,"cost_over_limit");
  assert.deepEqual(assessTreasury(rule,100_000_000n,1_000_000n),{state:"review",amount:"75000000"});
  assert.equal(assessTreasury(rule,5_000_000n,null).state,"cost_unavailable");
  assert.equal(await saveTreasuryRule(a,rule),true);
  assert.equal(await saveTreasuryRule(a,rule),false);
  const decision = {revision:1,state:"waiting",balance:"2",amount:"2",gasCost:null,block:"123",
    checkedAt:10,expiresAt:100} as const;
  assert.equal(await saveTreasuryDecision(a,decision),true);
  assert.deepEqual((await treasuryAgent(a)).decision,decision);
  assert.equal((await treasuryAgent(b)).rule,null);
  assert.equal(await saveTreasuryRule(a,{...rule,revision:1,enabled:false}),true);
  assert.equal(await saveTreasuryDecision(a,decision),false);
  const delivery = {sourceHash:hash,destinationHash:null,recipient:b,amount:"1000000",maxFee:"60140",
    received:null,state:"waiting_attestation"} as const;
  const saved = await recordDelivery(a,delivery);
  assert.equal((await deliveryHistory(a,hash))[0].recipient,b);
  assert.deepEqual(await deliveryHistory(b),[]);
  const mintHash = ("0x"+"cd".repeat(32)) as `0x${string}`;
  await recordDelivery(a,{...delivery,destinationHash:mintHash,received:"950000",state:"delivered"},saved);
  await recordDelivery(a,{...delivery,state:"ready_to_mint"},saved);
  assert.equal((await deliveryHistory(a,hash))[0].state,"delivered");
  await recordDelivery(a,{...delivery,route:"arc-base"});
  assert.equal((await deliveryHistory(a,hash,"arc-base"))[0].state,delivery.state);
  assert.equal((await deliveryHistory(a,hash,"base-ethereum"))[0].state,"delivered");
  const conversion = {hash:mintHash,block:"101",blockHash:hash,index:1,amount:"200000000000",received:"1000000"};
  await recordConversion(a,conversion);
  await recordConversion(a,conversion);
  assert.deepEqual(await availableConversion(a),conversion);
  assert.equal(await availableConversion(b,mintHash),null);
  assert.equal(await linkDeliveryConversion(a,hash,mintHash),null);
  await recordDelivery(a,{...delivery,route:"ethereum-base",amount:"999999"});
  assert.equal(await linkDeliveryConversion(a,hash,mintHash),null);
  await recordDelivery(a,{...delivery,route:"ethereum-base"},(await deliveryHistory(a,hash,"ethereum-base"))[0]);
  const linked = await linkDeliveryConversion(a,hash,mintHash);
  assert.equal(linked?.conversionHash,mintHash);
  assert.equal(await availableConversion(a),null);
  await recordDelivery(a,{...delivery,route:"ethereum-base",sourceHash:mintHash});
  assert.equal(await linkDeliveryConversion(a,mintHash,mintHash),null);
  await recordDelivery(a,{...delivery,route:"ethereum-base",destinationHash:mintHash,received:"950000",state:"delivered"},linked!);
  assert.equal((await deliveryHistory(a,hash,"ethereum-base"))[0].conversionHash,mintHash);
  await saveFeeWindow(a,84532,b,undefined,100n,102n,[
    {hash,index:0,block:"102",blockHash:hash,token:a,amount:"1"},
  ]);
  assert.equal(await feeCheckpoint(a,84532,b),"103");
  assert.equal((await indexedFees(a)).length,1);
  await saveFeeWindow(a,84532,b,undefined,100n,103n,[]);
  assert.equal(await feeCheckpoint(a,84532,b),"103");
  await saveFeeWindow(a,84532,b,"103",100n,105n,[]);
  assert.equal(await feeCheckpoint(a,84532,b),"106");
  assert.deepEqual(await indexedFees(a),[]);
  assert.equal(await feeCheckpoint(b,84532,b),undefined);
  assert.equal(await saveTreasuryRule(a,{...rule,revision:2,deliveryRecipient:b}),true);
  const deliveryRule = (await treasuryAgent(a)).rule;
  assert.ok(deliveryRule?.deliveryRecipient === b);
  const queued = {owner:a,hash,raw:"0xab",deadline:200,ruleRevision:3} as const;
  await withDeliveryOperator(b,async operator=>{
    assert.equal(operator.pending,null);
    await operator.save(queued);
    await withDeliveryOperator(b,async()=>assert.fail("A second worker obtained the same operator lock"));
    await withDeliveryOperator(b,async incoming=>{
      assert.equal(incoming.pending,null);
      await incoming.save({...queued,hash:mintHash,ruleRevision:null});
    },11155111);
  });
  assert.equal(await deliveryInTransit(a),true);
  assert.equal(await deliveryInTransit(b),false);
  await withDeliveryOperator(b,async operator=>{
    assert.deepEqual(operator.pending,queued);
    await operator.clear();
  });
  assert.equal(await deliveryInTransit(a),false);
  await withDeliveryOperator(b,async incoming=>{
    assert.equal(incoming.pending?.hash,mintHash);
    await incoming.clear();
  },11155111);
  const outcome = {state:"wait",reason:"The delivery is above the cost limit.",checkedAt:123,amount:"1000000",circleFee:"62000"} as const;
  await saveIncomingDecision(a,outcome);
  assert.deepEqual(await incomingDecisions(a),[outcome]);
  assert.deepEqual(await incomingDecisions(b),[]);
  console.log("PASS migrations twice, wallet isolation, concurrent setup, lease and durable hash");
} finally {
  await client.end();
  await (globalThis as typeof globalThis & {jarxPool?: pg.Pool}).jarxPool?.end();
  await local.stop();
}
