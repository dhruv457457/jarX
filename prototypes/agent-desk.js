'use strict';
const rexDesk={agent:0,gas:.35,history:[],messages:[],draft:'',last:null,sale:null};
const roundUSDC=n=>Math.round(n*1e6)/1e6;
const amountText=n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6});
function basketEconomics({price=policy.price,weth=sources[0].usd,cost=rexDesk.gas}={}){
 const units=state.released?0:Math.min(.01245,sources[0].balance);
 const usdc=state.released?0:sources[0].baseUSDC,protocolFee=roundUSDC(price*.01);
 const gross=roundUSDC(units*weth+usdc);
 const buffered=Math.floor(Math.round(gross*1e6)*99/100)/1e6;
 const margin=roundUSDC(buffered-price-protocolFee-cost),ceiling=roundUSDC((buffered-cost-.05)/1.01);
 return {price,weth,cost,units,usdc,protocolFee,gross,buffered,margin,ceiling,gap:roundUSDC(price-ceiling),qualifies:(units>0||usdc>0)&&margin>=.05};
}
function buyerReport(q=basketEconomics()){
 if(state.released)return {mood:'rest',title:'Basket sold',why:'The buyer received the selected assets. The collector’s vault received the sale proceeds.'};
 if(!agents[0].on)return {mood:'rest',title:'Buyer paused',why:'Resume monitoring to evaluate the next purchase. The price calculation is still available below.'};
 if(q.qualifies)return {mood:'ready',title:'Ready to buy',why:`After the 1% quote buffer and ${amountText(q.cost)} USDC in costs, the buyer would keep ${amountText(q.margin)} USDC. Its minimum is 0.05 USDC.`};
 return {mood:'watch',title:'Waiting on price',why:q.ceiling>0?`The seller asks ${amountText(q.price)} USDC. The buyer can pay up to ${amountText(q.ceiling)} and keep its required margin. The gap is ${amountText(q.gap)} USDC.`:`At this quote, the assets cannot cover ${amountText(q.cost)} USDC of costs and the 0.05 USDC margin, even at a zero sale price.`};
}
function deliveryReport(){
 if(!agents[1].on)return {mood:'rest',title:'Treasury agent paused',why:`Monitoring is paused. The last recorded transfer stage is “${phases[state.stage]}”.`};
 if(policy.payout==='claim'){
  const amount=Math.min(policy.maximum,state.claimable);
  if(state.claimable<policy.minimum)return {title:'Waiting for vault funds',why:'The Base vault balance is below your minimum.',mood:'watch'};
  if(gas*100/amount>policy.cost)return {title:'Waiting for lower claim costs',why:'Estimated claim gas exceeds your payout cost limit.',mood:'watch'};
  return {title:'Claim ready to review',why:`The rule suggests claiming ${money(amount)} USDC to the Base owner wallet.`,mood:'ready'};
 }
 const transfer=latestTransfer(0);
 if(transfer?.stage<3)return {mood:'track',title:transfer.stage===2?'Waiting for the mint':'Following the transfer',why:transfer.stage===2?`Circle’s attestation is available. Rex is watching for ${money(transfer.amount-transfer.fee)} USDC on Ethereum.`:`The ${money(transfer.amount)} USDC burn is confirmed on Base. Circle’s attestation comes next.`};
 const title=deliveryDecision();
 const explanations={'Wait for claimed USDC':`The Base wallet holds ${money(state.walletBalance)} USDC. This sample route needs ${money(Math.max(policy.minimum,routeAmount))}. The vault still holds ${money(state.claimable)} USDC.`, 'Await worker permission':`The grant is ${grantStatus().toLowerCase()}. Both a grant and a capped token allowance are required.`, 'Renew spending grant':`The remaining grant is ${money(Math.max(0,policy.cap-state.spent))} USDC for a 25 USDC delivery.`, 'Reduce payout size':`The 25 USDC sample delivery exceeds the ${money(policy.maximum)} USDC per-payout limit.`, 'Wait for lower costs':`Estimated cost is 1.6% of 25 USDC. Your ceiling is ${money(policy.cost)}%.`, 'Ready for authorized delivery':'The wallet balance, spending grant, payout size and cost ceiling all cover this 25 USDC delivery.'};
 return {title,why:explanations[title]||title,mood:title==='Ready for authorized delivery'?'ready':'watch'};
}
function settleDemoBasket(agentPurchase){
 const q=basketEconomics();
 if(state.released||(agentPurchase&&(!agents[0].on||!q.qualifies)))return;
 rexDesk.sale={...q};state.released=true;sources[0].balance=roundUSDC(sources[0].balance-q.units);sources[0].baseUSDC=roundUSDC(sources[0].baseUSDC-q.usdc);state.claimable=roundUSDC(state.claimable+q.price);
 record('vault',agentPurchase?'Buyer purchased basket':'Basket released','Base Sepolia',money(q.price)+' USDC','Confirmed','Collector vault');
 closeAndRender();
}
function runAgentCheck(){
 state.checked++;
 const buyer=buyerReport(),treasury=deliveryReport();
 rexDesk.history.unshift({id:state.checked,buyer:buyer.title,treasury:treasury.title,price:policy.price,margin:basketEconomics().margin});
 rexDesk.history=rexDesk.history.slice(0,6);
 renderAgents();
 const scene=$('.rex-scene-panel');scene.classList.add('inspecting');$('#rex-check-result').textContent=`Check ${state.checked} complete. ${buyer.title}. ${treasury.title}.`;
 $('#content-agents [data-action="check"]').focus({preventScroll:true});
}
function quoteEditor(){
 show('Rehearse a buyer quote',`<form id="quote-edit"><p class="note">Reprice the selected WETH on Base and run the buyer’s rule against the new estimate.</p><label class="field"><span>Base test WETH price</span><span class="input-box"><input name="weth" type="number" min=".01" max="1000000" step=".01" value="${sources[0].usd}" required>USDC</span></label><label class="field"><span>Estimated purchase costs</span><span class="input-box"><input name="cost" type="number" min="0" max="10000" step=".000001" value="${rexDesk.gas}" required>USDC</span></label><button class="btn primary">Apply demo quote</button></form>`);
 $('#quote-edit').onsubmit=e=>{
  e.preventDefault();const f=e.currentTarget;sources[0].usd=f.elements.weth.valueAsNumber;rexDesk.gas=f.elements.cost.valueAsNumber;
  sources[0].output=roundUSDC(sources[0].units*.998*sources[0].usd);
  closeAndRender();renderEditor();runAgentCheck();
 };
}
function renderAgents(){
 const active=rexDesk.agent,buyer=active===0,q=rexDesk.sale??basketEconomics();
 const reports=[buyerReport(q),deliveryReport()],current=reports[active],running=agents.filter(a=>a.on).length;
 $('#rail-status').textContent=`${running} agent${running===1?'':'s'} monitoring`;
 const tabs=agents.map((a,i)=>`<button type="button" data-agent-pick="${i}" aria-pressed="${i===active}">${icon(a.icon)}${a.name}<span class="agent-dot ${a.on?'on':''}"></span></button>`).join('');
 const figures=buyer?row('Selected basket',`${money(q.units)} WETH + ${money(q.usdc)} USDC`)+row('Resale value after 1% buffer',`${amountText(q.buffered)} USDC`)+row('Price + protocol fee + costs',`${amountText(q.price)} + ${amountText(q.protocolFee)} + ${amountText(q.cost)} USDC`)+row('Buyer margin / minimum',`${amountText(q.margin)} / 0.05 USDC`):policy.payout==='claim'?row('Available to claim',usd(state.claimable)+' USDC')+row('Base wallet balance',usd(state.walletBalance)+' USDC')+row('Payout ceiling',money(policy.maximum)+' USDC'):row('25 USDC delivery estimate','24.75 USDC received')+row('Circle fee + network gas','0.25 + 0.15 USDC')+row('Cost / allowed ceiling',`1.6% / ${money(policy.cost)}%`)+row('Spendable grant',`${grantStatus()} · ${money(Math.max(0,policy.cap-state.spent))} USDC`);
 const actions=buyer&&state.released?link('activity','View payout receipt'):buyer?`${q.qualifies&&agents[0].on?'<button class="btn primary" data-rex="purchase">Review buyer purchase</button>':''}<button class="btn" data-rex="quote">Try a new quote</button><a class="quiet-link" href="#pricing" data-rex="basket-rules">Sale price →</a>`:(policy.payout==='claim'&&current.mood==='ready'?btn('agent-claim','Review suggested claim','primary'):link('delivery','Open delivery tracker'))+'<a class="quiet-link" href="#pricing" data-rex="delivery-rules">Payout rules →</a>';
 const chips=buyer?['Why is the buyer waiting?','What if the price were 24 USDC?']:['Where is my delivery?','What if the fee ceiling were 1%?'];
 if(buyer&&current.mood!=='watch')chips[0]='Explain the buyer decision';
 $('#content-agents').innerHTML=`<div class="agent-toolbar"><div class="agent-picks" aria-label="Choose an agent">${tabs}</div>${btn('check','Run check')}</div><div class="rex-desk"><div class="decision-column"><article class="card decision-file"><div class="rex-scene-panel ${current.mood}"><div class="rex-land"></div><span class="rex-sprite" role="img" aria-label="Rex ${current.mood==='rest'?'resting':current.mood==='track'?'tracking a delivery':current.mood==='ready'?'ready to move':'watching prices'}"></span><button class="rex-ask-button" type="button" data-rex="sniff" aria-label="Ask Rex to inspect this agent">Ask Rex ↗</button><span class="rex-caption">${buyer?'Base fee jar':policy.payout==='claim'?'Base payout vault':'Base → Ethereum'}</span></div><div class="file-body"><div class="row"><span class="kicker">${agents[active].name}</span><button class="quiet-btn" data-toggle="${active}" aria-label="${agents[active].on?'Pause':'Resume'} ${agents[active].name}">${agents[active].on?'Ⅱ Pause':'▷ Resume'}</button></div><h2>${current.title}</h2><p class="call-reason">${current.why}</p><dl class="decision-figures">${figures}</dl><div class="actionline">${actions}</div></div></article><div class="heading"><h2>Decision log</h2><small>Local session</small></div><div class="sheet rex-log">${rexDesk.history.length?rexDesk.history.map(h=>`<div><span class="log-index">#${h.id}</span><span><strong>${buyer?h.buyer:h.treasury}</strong><small>${buyer?`Sale price ${money(h.price)} · margin ${money(h.margin)} USDC`:'Base → Ethereum Sepolia'}</small></span></div>`).join(''):'<p class="empty sub">Run a check to record both agents’ decisions at the current quote.</p>'}</div></div><section class="card rex-chat"><div class="chat-heading"><span class="rex-face" aria-hidden="true"></span><div><h2>Ask Rex</h2><small>Offline treasury chat</small></div></div><div class="rex-thread" role="log" aria-label="Treasury conversation" aria-live="polite"></div><div class="rex-chips">${chips.map(c=>`<button class="quiet-btn" data-rex-prompt="${c}">${c}</button>`).join('')}</div><form class="rex-composer"><label class="vis-label" for="rex-question">Ask a treasury question</label><input id="rex-question" maxlength="280" autocomplete="off" placeholder="Ask why, or try a different price…"><button class="btn" aria-label="Send question">↑</button></form></section></div><span id="rex-check-result" class="vis-label" role="status"></span>`;
 $('#rex-question').value=rexDesk.draft;
 $('#rex-question').oninput=e=>{rexDesk.draft=e.target.value};
 $('.rex-composer').onsubmit=e=>{e.preventDefault();submitRex($('#rex-question').value)};
 displayConversation();
}
function rexAnswer(input){
 const text=input.toLowerCase().replaceAll('’',"'"),prior=rexDesk.last;
 const follow=/^(and\b|then\b|why\b|how much\b|what (?:if|about|would)\b|at\b|what next\b|show (?:me )?(?:the )?math\b)/.test(text);
 const hypo=/\b(if|suppose|assume|imagine|instead|were|drops? to|rises? to|at)\b/.test(text)||/^and\b/.test(text);
 const matches=[...text.matchAll(/[-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[-−]?\.\d+/g)];
 const num=matches.length===1?Number(matches[0][0].replaceAll(',','').replace('−','-')):null;
 const symbol=/\beurc\b/.test(text)?'EURC':/\busdc\b/.test(text)&&!/\b(eth|weth|ether)\b/.test(text)?'USDC':'ETH';
 const buyerTerms=/\b(basket|buyer|sale|weth|ether|eth|gas|margin|resale)\b/.test(text);
 const marketQuestion=/\b(market|mainnet|archived|chart)\b/.test(text)||(!hypo&&/\b(eth|eurc)\b/.test(text)&&/\b(price|close|worth)\b/.test(text));
 let topic;
 if(/\b(summary|recap|both|changed|happened|checks)\b/.test(text))topic='summary';
 else if(marketQuestion)topic='market';
 else if(/\b(deliver\w*|treasury agent|worker|bridge|attestation|burn|grant|ceiling|transfer|mint|recipient|payout|limit)\b/.test(text)||(/%/.test(text)&&!buyerTerms&&prior?.topic!=='basket'))topic='delivery';
 else if(/\b(claim\w*|vault|withdraw\w*)\b/.test(text))topic='claim';
 else if(/\b(buyer|basket|buy|sell|sale|resale|profitable|profit|margin|quote|gas|weth)\b/.test(text))topic='basket';
 else if(/\b(fees?|jar|jars|swap|sources|arc)\b/.test(text))topic='fees';
 else if(/\b(price|costs?)\b/.test(text))topic=prior?.topic==='delivery'&&follow?'delivery':'basket';
 else if(follow||/^(explain|details?|next|why)[?!. ]*$/.test(text))topic=prior?.topic||(rexDesk.agent?'delivery':'basket');
 else topic='help';
 const answer=(body,source,href,ctx={})=>({body,source,href,context:{topic,...ctx}});
 if(topic==='basket'){
  const scoped=prior?.topic===topic&&follow&&!/\b(current|saved|actual|now|reset)\b|why is the (?:buyer|agent)/.test(text)?prior:{};
  const scenario={...scoped.scenario};
  let field=/\b(gas|purchase costs?|network costs?)\b/.test(text)?'cost':/\b(weth|ether|eth|resale rate)\b/.test(text)?'weth':/\b(sale|price|basket)\b/.test(text)?'price':scoped.field||'price';
  if(hypo&&num!==null){
   if(/%/.test(text)){
    const direction=/\b(up|rise|rises|higher|increase|increases)\b/.test(text)?1:/\b(down|drops?|falls?|lower|decreases?)\b/.test(text)?-1:0;
    if(!direction||num<0)return answer('For a percentage change, include a direction, such as “what if WETH drops 10%?”','Base buyer quote','#jars');
    const base=scenario[field]??({price:policy.price,weth:sources[0].usd,cost:rexDesk.gas})[field];
    const adjusted=roundUSDC(base*(1+direction*num/100));
    if(adjusted<=0||adjusted>1000000)return answer('That change is outside the demo quote range. Try a smaller percentage.','Base buyer quote','#jars');
    scenario[field]=adjusted;
   }else{
   if(num<0||(field!=='cost'&&num===0)||num>1000000)return answer('Use a positive test USDC price up to 1,000,000, or zero or more for purchase costs.','Sale price rules','#pricing');
   scenario[field]=num;
   }
  }else if(hypo&&matches.length>1)return answer('Try one change at a time, for example “what if the sale price were 24 USDC?” Then ask about gas or the WETH quote.','Basket pricing','#pricing');
  const q=basketEconomics(scenario),sim=Object.keys(scenario).length>0;
  if(state.released)return answer(`This basket sold for ${amountText(rexDesk.sale.price)} USDC. The buyer received ${money(rexDesk.sale.units)} WETH, and the collector received USDC in the Base vault. See the payout in activity.`,'Payout activity','#activity');
  const requiredWeth=q.units?Math.ceil(((q.price+q.protocolFee+q.cost+.05)/.99-q.usdc)/q.units*100)/100:0;
  const summary=sim?`Scenario at ${amountText(q.price)} USDC per basket, ${amountText(q.weth)} per WETH and ${amountText(q.cost)} in costs. `:'';
  const verdict=!agents[0].on?'The buyer is paused. ':q.qualifies?'The basket qualifies. ':'The buyer waits. ';
  let body=summary+verdict+`The ${money(q.units)} WETH and ${money(q.usdc)} USDC quote at ${amountText(q.gross)} USDC. After the 1% buffer, ${amountText(q.buffered)} minus ${amountText(q.price+q.protocolFee)} for the basket and protocol fee and ${amountText(q.cost)} in costs leaves ${amountText(q.margin)} USDC. The buyer needs 0.05.`;
  if(/(?:how high|what.*(?:weth|ether|eth).*need|weth.*threshold)/.test(text))body+=` At this basket price, WETH needs to quote at least ${amountText(requiredWeth)} USDC.`;
  else body+=q.ceiling>0?` The highest qualifying sale price is ${amountText(q.ceiling)} USDC.`:' The current quote cannot cover costs and required margin.';
  return answer(body,'Base buyer quote & sale rule','#pricing',{field,scenario});
 }
 if(topic==='delivery'){
  const scoped=prior?.topic===topic&&follow&&!/\b(current|saved|actual|now|reset)\b|why is the (?:buyer|agent)/.test(text)?prior:{};
  const hypothetical=hypo&&num!==null;
  if(hypothetical&&(!/%|\b(ceiling|percent|limit)\b/.test(text)&&scoped.field!=='ceiling'))return answer('I can test the cost ceiling on the fixed 25 USDC delivery. For example, ask “what if the ceiling were 1%?”','Delivery cost rule','#pricing');
  if(hypothetical&&(num<=0||num>100))return answer('Enter a cost ceiling above 0% and up to 100%.','Delivery cost rule','#pricing');
  const cap=hypothetical?num:scoped.scenario?.cap??policy.cost,fee=roundUSDC(bridgeFee+gas),allowed=roundUSDC(routeAmount*cap/100),result=deliveryReport();
  return answer(`${result.title}. ${result.why} ${hypothetical||scoped.scenario?`At a hypothetical ${money(cap)}% ceiling`:`At the saved ${money(cap)}% ceiling`}, a new 25 USDC transfer allows ${amountText(allowed)} USDC in costs. The ${amountText(bridgeFee)} Circle fee plus ${amountText(gas)} estimated gas totals ${amountText(fee)} (${money(100*fee/routeAmount)}%), which ${fee<=allowed?'passes':'exceeds'} that limit. The grant has ${amountText(Math.max(0,policy.cap-state.spent))} USDC left and is ${grantStatus().toLowerCase()}.`,'Transfer receipt & worker permission','#delivery',{field:'ceiling',...(hypothetical||scoped.scenario?{scenario:{cap}}:{})});
 }
 if(topic==='fees'){
  const period=/\b(today|latest day)\b/.test(text)?1:/\b(week|7 days)\b/.test(text)?7:0;
  const selected=/\barc\b/.test(text)?[2]:/\bbase\b/.test(text)?[0]:/\bethereum\b/.test(text)?[1]:[0,1,2];
  return answer(selected.map(i=>period?`${jars[i].name} collected ${money(fees[i].slice(-period).reduce((a,v)=>a+v,0))} ${sources[i].fee} over ${period===1?'the latest sample day':'seven sample days'}.`:`${jars[i].name} holds ${money(sources[i].balance)} ${sources[i].fee}${sources[i].baseUSDC?' plus '+money(sources[i].baseUSDC)+' USDC':''}, worth an estimated ${amountText(value(i))} USDC.`).join(' '),'Fee source balances & daily fees','#jars');
 }
 if(topic==='claim')return answer(`You can claim ${amountText(state.claimable)} test USDC from the Base vault. A claim moves USDC to your owner wallet, which holds ${amountText(state.walletBalance)}. The worker uses the claimed wallet balance for delivery.`,'Vault balance & claims','#delivery');
 if(topic==='market'){
  const sym=/\b(eth|weth|ether|usdc|eurc)\b/.test(text)?symbol:prior?.symbol||'ETH',snap=marketSnapshot[sym],days=/\b(week|7 days)\b/.test(text)?7:30,points=snap.points.slice(-days),last=points.at(-1),pct=(last[1]/points[0][1]-1)*100;
  return answer(`${sym} closed at $${money(last[1])} on ${last[0]} UTC in the archived ${snap.source} snapshot. It changed ${pct.toFixed(2)}% across these ${days} daily closes. The Base buyer uses its testnet WETH quote of ${money(sources[0].usd)} USDC for basket decisions.`,'Archived market closes','#overview',{symbol:sym});
 }
 if(topic==='summary')return answer(`${buyerReport().title}. ${buyerReport().why} ${deliveryReport().why} The vault has ${amountText(state.claimable)} USDC available, with ${state.checked} manual agent checks this session.`,'Workspace activity','#activity');
 return answer('I can explain a basket decision, test a sale price or delivery ceiling, or look up a fee balance and market close. Try “why is the buyer waiting?” or “where is my delivery?”','Agent rules','#pricing');
}
function displayConversation(){
 const log=$('.rex-thread');log.replaceChildren();
 function paragraph(parent,tag,text,cls){
  const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;parent.append(node);return node;
 }
 if(!rexDesk.messages.length){
  const item=document.createElement('div');item.className='rex-intro';log.append(item);
  paragraph(item,'small',rexDesk.agent?'Tracking the route':'Watching the basket');
  paragraph(item,'p',rexDesk.agent?'I’ve picked up the scent of a USDC transfer. Ask me to follow the receipt or test a different fee ceiling.':state.released?'The sale is in the books. Ask me what the buyer received or how much you can claim.':'I sniff out the spread between the WETH quote and the seller’s ask. Give me a price and I’ll show you whether I’d bite.');
 }
 for(const turn of rexDesk.messages){
  const item=document.createElement('div');item.className='rex-turn';log.append(item);
  paragraph(item,'p',turn.question,'rex-user');paragraph(item,'p',turn.body,'rex-reply');
  const source=paragraph(item,'a',turn.source+' ↗','rex-source');source.href=turn.href;
  if(turn.href==='#pricing')source.dataset.rex=turn.context.topic==='delivery'?'delivery-rules':'basket-rules';
 }
 log.scrollTop=log.scrollHeight;
}
function submitRex(raw){
 const input=raw.trim().slice(0,280);if(!input)return;
 const answer=rexAnswer(input);rexDesk.last=answer.context;
 rexDesk.messages.push({question:input,...answer});rexDesk.messages=rexDesk.messages.slice(-24);
 rexDesk.draft='';$('#rex-question').value='';displayConversation();$('#rex-question').focus({preventScroll:true});
}
document.addEventListener('click',event=>{
 const pick=event.target.closest('[data-agent-pick]');if(pick){
  rexDesk.agent=Number(pick.dataset.agentPick);rexDesk.last=null;renderAgents();
  document.querySelector(`[data-agent-pick="${rexDesk.agent}"]`).focus({preventScroll:true});return;
 }
 const chip=event.target.closest('[data-rex-prompt]');if(chip){submitRex(chip.dataset.rexPrompt);return}
 const action=event.target.closest('[data-rex]')?.dataset.rex;
 if(action==='sniff'){
  rexDesk.last=null;
  submitRex(rexDesk.agent?'Track my delivery':'Sniff out the basket price');
  const scene=$('.rex-scene-panel');scene.classList.remove('inspecting');requestAnimationFrame(()=>scene.classList.add('inspecting'));
 }
 if(action==='quote')quoteEditor();
 if(action==='basket-rules'||action==='delivery-rules'){editor=action==='basket-rules'?'basket':'delivery';renderEditor()}
 if(action==='purchase'){
  const q=basketEconomics();if(!agents[0].on||!q.qualifies||state.released)return;
  show('Review buyer purchase',`<p class="note">The sample buyer uses its own test funds to acquire ${money(q.units)} WETH and ${money(q.usdc)} USDC on Base.</p><dl>${row('Pay to collector vault',amountText(q.price)+' USDC')}${row('Projected margin after costs',amountText(q.margin)+' USDC')}</dl>`,'<button class="btn primary" data-rex="execute">Run demo purchase</button>');
 }
 if(action==='execute')settleDemoBasket(true);
});
