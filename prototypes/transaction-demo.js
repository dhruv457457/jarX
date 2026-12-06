'use strict';

const addressPattern=/^0x[0-9a-fA-F]{40}$/;
const receiveKinds=['Fee jar','Connected wallet','Connected wallet'];
const sampleAddresses=[
 {jar:'0x0000000000000000000000000000000000001002',treasury:'0x0000000000000000000000000000000000001001'},
 {jar:'0x0000000000000000000000000000000000002002',treasury:'0x0000000000000000000000000000000000002001'},
 {jar:'0x0000000000000000000000000000000000003002',treasury:'0x0000000000000000000000000000000000003001'}
];
const savedAddresses=[];
const watchedJarBalances=[0,0,0];
let demoTraderNetwork=0;
let activeSwapQuote,demoSwapReceipt;
let buyerApproval;
const sampleBuyerBalance=100;

function formatAsset(amount,symbol){
 return feeIcon(symbol)+' <span>'+money(amount)+' '+symbol+'</span>';
}
function selectOptions(items,selected){
 return items.map(([value,label])=>`<option value="${value}" ${String(selected)===String(value)?'selected':''}>${label}</option>`).join('');
}
function copyButton(text,label){
 return `<button type="button" class="btn" data-copy="${text}">${label}</button>`;
}
function networkTabs(selected,attribute){
 return `<div class="network-tabs" aria-label="Select network">${flowNetworks.map((network,i)=>`<button type="button" class="btn" ${attribute}="${i}" aria-pressed="${i===selected}"><span class="network-seal seal-${i}" aria-hidden="true">${jars[i].symbol}</span>${network}</button>`).join('')}</div>`;
}
function feeDestinations(network){
 if(network===0)return [['jar','Base fee jar']];
 const watched=savedAddresses.some(item=>item.network===network&&item.kind==='jar');
 return [['wallet','Treasury operator’s wallet'],...(watched?[['jar','Saved '+flowNetworks[network]+' fee jar']]:[])];
}
function sampleFeeAmount(input){
 return roundUSDC(input*.002);
}
function collectDemoFee(network,symbol,amount,destination=network===0?'jar':'wallet'){
 const source=sources[network];
 if(symbol!==source.fee){
  const held=unpricedInventory[network];
  held.set(symbol,roundUSDC((held.get(symbol)||0)+amount));
 }else{
  fees[network][6]=roundUSDC(fees[network][6]+amount);
  if(network!==0&&destination==='jar')watchedJarBalances[network]=roundUSDC(watchedJarBalances[network]+amount);
  else source.balance=roundUSDC(source.balance+amount);
 }
 const recipient=destination==='jar'?flowNetworks[network]+' fee jar':flowNetworks[network]+' wallet';
 return record('jar','Swap fee collected',jars[network].name,money(amount)+' '+symbol,'Confirmed',recipient);
}

function renderSwap() {
 const network=demoTraderNetwork,source=sources[network],[input,output]=source.pair;
 $('#content-swap').innerHTML=`
  ${networkTabs(network,'data-demo-network')}
  <div class="workspace-detail swap-layout">
   <article class="card swap-card">
    <div class="row"><div class="identity">${pair(network)}<h2>${input} → ${output}</h2></div><span class="tag neutral">Demo trade</span></div>
    <form id="swap-form" class="workflow-form">
     <label>You pay <span class="trade-field"><input name="amount" type="number" inputmode="decimal" min="${network===2?.001:.0001}" max=".01" step="${network===2?.000001:.00000001}" value="${source.units}" required><span>${asset(input,'tiny')} ${input}</span></span></label>
     <div class="trade-direction" aria-hidden="true">↓</div>
     <div class="trade-field"><span><small>Estimated receive</small><strong id="receive-estimate">—</strong></span><span>${asset(output,'tiny')} ${output}</span></div>
     <label>App fee destination <select name="destination">${selectOptions(feeDestinations(network))}</select></label>
     <button class="btn primary" type="submit">Review swap</button>
    </form>
   </article>
   <aside class="card trader-preview">
    <h2>What the treasury receives</h2>
    <dl id="swap-breakdown"></dl>
    <p class="trace-note">The demo uses a local quote. The receive amount and the fee go to separate recipients.</p>
    <details class="mapping"><summary>Network & exchange</summary><dl>${row('Network',jars[network].name)}${row('Venue',jars[network].venue)}</dl></details>
   </aside>
  </div>`;
 const form=$('#swap-form');
 function estimate(){
  const inputAmount=form.elements.amount.valueAsNumber;
  const valid=form.checkValidity(),quoted=valid?roundUSDC(inputAmount/source.units*source.output):0;
  const fee=valid?sampleFeeAmount(inputAmount):0;
  const quote={network,inputAmount,quoted,fee,destination:form.elements.destination.value};
  $('#receive-estimate').textContent=valid?money(quoted):'—';
  $('#swap-breakdown').innerHTML=row('Fee rate','0.2%')+row('App fee',formatAsset(fee,source.fee))+row('Recipient',form.elements.destination.selectedOptions[0].textContent);
  return quote;
 }
 form.oninput=estimate;
 form.onsubmit=event=>{
  event.preventDefault();
  activeSwapQuote=estimate();
  const quote=activeSwapQuote;
  show('Review demo swap',`<dl>${row('Pay',formatAsset(quote.inputAmount,input))}${row('Estimated receive',formatAsset(quote.quoted,output))}${row('Minimum received',formatAsset(roundUSDC(quote.quoted*.995),output))}${row('Fee to the '+quote.destination,formatAsset(quote.fee,source.fee))}${row('Network',jars[network].name)}</dl>`,btn('confirm-demo-swap','Confirm demo swap','primary'));
 };
 estimate();
}
function confirmDemoSwap(){
 if(!activeSwapQuote)return;
 const {network,fee,destination}=activeSwapQuote;
 activeSwapQuote=null;
 const receipt=collectDemoFee(network,sources[network].fee,fee,destination);
 demoSwapReceipt=receipt;
 state.selected=network;
 closeAndRender();
 show('Demo swap confirmed',`<dl>${row('Treasury fee',receipt[3])}${row('Received by',receipt[6])}</dl>`, '<a class="btn primary" data-go href="#jars">View fee source</a><a class="quiet-link" data-go href="#activity">Activity →</a>');
}

function renderBasket(){
 const q=rexDesk.sale??basketEconomics();
 const total=basketBuyerTotal(q);
 const approved=buyerApproval===total;
 const available=!state.released&&(q.units>0||q.usdc>0);
 $('#content-basket').innerHTML=`<a class="quiet-link back-inline" href="#jars">← Fee sources</a><div class="workspace-detail">
  <article class="card">
   <div class="row"><div class="identity">${pair(0)}<h2>Base fee basket</h2></div><span class="tag">${available?'Available':state.released?'Sold':'Empty'}</span></div>
   <p class="note">Seller <code class="addr">${owner}</code></p>
   <dl>${row('Buyer receives',formatAsset(q.units,'WETH'))}${row('Buyer receives',formatAsset(q.usdc,'USDC'))}${row('Estimated asset value',usd(q.gross)+' USDC')}</dl>
   <div class="actionline">${copyButton(location.href.split('#')[0]+'#basket','Copy local preview link')}</div>
  </article>
  <article class="card"><h2>Purchase review</h2><dl>
   ${row('Demo buyer balance',usd(state.released?Math.max(0,sampleBuyerBalance-total):sampleBuyerBalance)+' USDC')}
   ${row('Total buyer payment',usd(total)+' USDC')}${row('Of which the Base vault receives',usd(q.price)+' USDC')}
   ${row('Sample protocol fee',usd(q.protocolFee)+' USDC')}
   </dl>
   ${available?`<p class="note">${total>sampleBuyerBalance?'The demo buyer balance is below the sale price.':approved?'Purchase allowance confirmed for this price.':'Approve the exact payment first. A second confirmation completes the purchase.'}</p><div class="actionline"><button class="btn primary" data-action="${approved?'buy-demo-basket':'approve-demo-basket'}" ${total>sampleBuyerBalance?'disabled':''}>${approved?'Review payment':'Approve '+usd(total)+' USDC'}</button></div>`:`<p class="note">${state.released?'The seller’s payout is recorded in Activity.':'This offer is waiting for supported assets.'}</p>${link('activity','View activity')}`}
  </article></div>`;
}
function basketBuyerTotal(q){return roundUSDC(q.price+q.protocolFee)}
function reviewDemoBasket(){
 const q=basketEconomics(),total=basketBuyerTotal(q);
 if(state.released||buyerApproval!==total||total>sampleBuyerBalance)return;
 show('Confirm demo basket payment',`<dl>${row('Buyer pays',usd(total)+' USDC')}${row('Base vault receives',usd(q.price)+' USDC')}${row('Assets received',money(q.units)+' WETH + '+money(q.usdc)+' USDC')}</dl>`,btn('confirm-demo-basket','Pay from demo buyer wallet','primary'));
}

const bridgeRoutes=[
 {source:0,destination:1,from:'Base wallet',to:'Ethereum recipient'},
 {source:2,destination:0,from:'Arc wallet',to:'Base payout vault'},
 {source:1,destination:0,from:'Ethereum wallet',to:'Base payout vault'}
];
let bridgeRoute=0,bridgeQuote;
const transfers=[{id:1,route:0,amount:25,fee:.25,recipient:'0x0000000000000000000000000000000000002001',stage:1}];
let inspectedTransfer=1;
const bridgeGas=.15,feeRatio=.01;

function latestTransfer(route=bridgeRoute){return transfers.find(transfer=>transfer.route===route)}
function bridgeLabel(route){return flowNetworks[route.source]+' → '+flowNetworks[route.destination]}
function bridgeFunds(route){
 if(route.source===0)return state.walletBalance;
 return route.source===1?state.ethUSDC:sources[2].balance;
}
function updateBridgeFunds(route,amount){
 if(route.source===0)state.walletBalance=roundUSDC(state.walletBalance-amount);
 if(route.source===1)state.ethUSDC=roundUSDC(state.ethUSDC-amount);
 if(route.source===2)sources[2].balance=roundUSDC(sources[2].balance-amount);
}
function bridgeReceipt(transfer,title,status){
 const route=bridgeRoutes[transfer.route],credit=title==='Destination credit';
 const network=jars[credit?route.destination:route.source].name;
 const amount=credit?roundUSDC(transfer.amount-transfer.fee):transfer.amount;
 return record('route',title,network,money(amount)+' USDC',status,route.to,{route:transfer.route,transfer:transfer.id});
}
function advanceDemoDelivery(id=latestTransfer(0)?.id){
 const transfer=transfers.find(item=>item.id===id);
 if(!transfer||transfer.stage>=3)return;
 transfer.stage++;
 if(transfer.route===0)state.stage=transfer.stage;
 if(transfer.stage===3){
  const credit=roundUSDC(transfer.amount-transfer.fee);
  if(transfer.route===0)state.destination=roundUSDC(state.destination+credit);
  else state.claimable=roundUSDC(state.claimable+credit);
  bridgeReceipt(transfer,'Destination credit','Confirmed');
 }
}
function pendingTransfers(){return transfers.filter(item=>item.stage<3)}
function renderDelivery(){
 const route=bridgeRoutes[bridgeRoute],transfer=transfers.find(item=>item.id===inspectedTransfer&&item.route===bridgeRoute)??latestTransfer();
 const balance=bridgeFunds(route),active=latestTransfer()?.stage<3;
 const availableAmount=Math.min(balance,routeAmount);
 const recipient=bridgeRoute?addressBook['Collector vault']:policy.recipient;
 $('#content-delivery').innerHTML=`
  <div class="network-tabs" aria-label="Delivery routes">${bridgeRoutes.map((item,i)=>`<button class="btn" data-bridge-route="${i}" aria-pressed="${i===bridgeRoute}">${bridgeLabel(item)}</button>`).join('')}</div>
  ${bridgeRoute===2?`<article class="card conversion-panel"><div><h2>Convert WETH to USDC</h2><p class="sub">Ethereum wallet holds ${money(sources[1].balance)} WETH and ${money(state.ethUSDC)} USDC.</p></div>${sources[1].balance>0?btn('convert','Review conversion'):'<span class="tag neutral">No WETH to convert</span>'}</article>`:''}
  <div class="workspace-detail delivery-layout">
   <article class="card">
    <div class="row"><div class="identity">${asset('USDC','large')}<div><h2>${bridgeLabel(route)}</h2><small>${route.from} → ${route.to}</small></div></div><span class="tag neutral">USDC</span></div>
    <form class="workflow-form" id="bridge-form">
     <label>${route.to} <input name="recipient" value="${recipient}" ${bridgeRoute?'readonly':''} pattern="0x[0-9a-fA-F]{40}" spellcheck="false" autocomplete="off" required></label>
     <div class="form-pair">
      <label>Amount in USDC <input name="amount" type="number" min=".000001" max="${balance}" step=".000001" inputmode="decimal" value="${availableAmount||''}" required></label>
      <label>Maximum Circle fee (%) <input name="limit" type="number" min=".01" max="100" step=".01" inputmode="decimal" value="2" required></label>
     </div>
     <p class="trace-note">${money(balance)} test USDC available in the ${route.from}.</p>
     <button class="btn primary" type="submit" ${active||balance<=0?'disabled':''}>Review delivery</button>
     ${active?'<p class="sub">Track the current delivery before starting another on this route.</p>':!balance&&bridgeRoute===0?btn('claim','Claim USDC from the vault'):''}
    </form>
   </article>
   <article class="card delivery-status">
    <div class="row"><h2>Transfer status</h2><span class="tag ${transfer?.stage===3?'':'neutral'}">${!transfer?'Ready':transfer.stage===3?'Delivered':'In transit'}</span></div>
    ${transfer?`<dl>${row('Sent',money(transfer.amount)+' USDC')}${row(transfer.stage===3?'Credited':'Expected credit',money(roundUSDC(transfer.amount-transfer.fee))+' USDC')}</dl>
    ${phases.map((phase,i)=>`<div class="stage ${i<=transfer.stage?'done':i===transfer.stage+1?'active':''}"><span class="stage-mark">${i<=transfer.stage?'✓':i+1}</span><span>${phase}</span></div>`).join('')}
    ${transfer.stage<3?`<button class="btn" data-transfer-next="${transfer.id}">${transfer.stage===1?'Simulate attestation':'Simulate destination credit'}</button>`:''}`:'<p class="note">A submitted transfer will appear here with its receipts.</p>'}
   </article>
  </div>
  <div class="heading"><h2>Delivery receipts</h2></div>
  <div class="sheet transfer-list">${transfers.filter(item=>item.route===bridgeRoute).map(item=>`<button class="transfer-row" data-transfer-inspect="${item.id}"><span><strong>Delivery #${item.id}</strong><small>${phases[item.stage]}</small></span><span>${money(item.amount)} USDC ↗</span></button>`).join('')||'<p class="empty">No transfers on this route yet.</p>'}</div>
  ${bridgeRoute===0?`<details class="card workflow-detail"><summary>Automatic delivery permission</summary><dl>${row('Status',grantStatus())}${row('Remaining cap',money(Math.max(0,policy.cap-state.spent))+' USDC')}${row('Expiry',grantExpiry())}</dl><div class="actionline">${btn('grant','Manage permission')}${link('pricing','Payout rules')}</div></details>`:''}
  ${transfer?`<details class="card workflow-detail"><summary>Recover receipt</summary><p class="note">Reopen the last recorded transfer on this route.</p><button class="btn" data-transfer-inspect="${transfer.id}">Open delivery #${transfer.id}</button></details>`:''}`;
 $('#bridge-form').onsubmit=event=>{
  event.preventDefault();
  const form=event.currentTarget,amount=form.elements.amount.valueAsNumber;
  reviewBridge({route:bridgeRoute,amount,limit:form.elements.limit.valueAsNumber,recipient:form.elements.recipient.value});
 };
}
function inspectTransfer(id){
 const transfer=transfers.find(item=>item.id===id);
 if(!transfer)return;
 const route=bridgeRoutes[transfer.route];
 const sourceReceipt=events.find(item=>item[7]?.transfer===id&&item[1]==='Delivery submitted');
 show('Delivery #'+id,`<dl>${row('Route',bridgeLabel(route))}${row('Recipient',`<code class="addr">${transfer.recipient}</code>`)}${row('Status',phases[transfer.stage])}${row('Source receipt',`Demo burn · ${money(transfer.amount)} USDC${sourceReceipt?' · '+sourceReceipt[4]+' UTC':''}`)}${row('Destination receipt',transfer.stage===3?'Confirmed · '+money(roundUSDC(transfer.amount-transfer.fee))+' USDC':'Pending')}</dl>`,`<button class="btn primary" data-open-route="${transfer.route}" data-open-transfer="${id}">Open route</button>`);
}
function reviewBridge({route,amount,limit=2,recipient,worker=false}){
 const config=bridgeRoutes[route],fee=roundUSDC(amount*feeRatio);
 const invalid=!Number.isFinite(amount)||amount<=0||amount>bridgeFunds(config)||fee>=amount||!addressPattern.test(recipient);
 const pending=latestTransfer(route)?.stage<3;
 const withinLimit=fee<=amount*limit/100;
 bridgeQuote=invalid||pending||!withinLimit?null:{route,amount,fee,recipient,worker};
 show('Review USDC delivery',`<dl>${row('Route',bridgeLabel(config))}${row('Recipient',`<code class="addr">${addressPattern.test(recipient)?recipient:'Enter a valid address'}</code>`)}${row('Send',money(amount)+' USDC')}${row('Circle fee',money(fee)+' USDC')}${row('Source gas estimate',money(bridgeGas)+' USDC equivalent')}${row('Expected credit',money(roundUSDC(amount-fee))+' USDC')}</dl>${invalid||pending||!withinLimit?`<p class="note">${pending?'Finish tracking the current delivery first.':invalid?'Check the amount, available balance, and recipient.':'The estimated Circle fee exceeds this route limit.'}</p>`:''}`,bridgeQuote?btn('approve-delivery','Approve '+money(amount)+' USDC','primary'):'');
}
function approveDemoDelivery(){
 if(!bridgeQuote)return;
 bridgeQuote.approved=true;
 const {route,amount,fee}=bridgeQuote;
 show('Confirm demo delivery',`<dl>${row('Route',bridgeLabel(bridgeRoutes[route]))}${row('Approved amount',money(amount)+' USDC')}${row('Expected credit',money(roundUSDC(amount-fee))+' USDC')}</dl>`,btn('confirm-delivery','Submit demo transfer','primary'));
}
function submitDemoDelivery(){
 const quote=bridgeQuote;
 if(!quote?.approved||quote.worker&&deliveryDecision()!=='Ready for authorized delivery')return;
 const route=bridgeRoutes[quote.route];
 if(latestTransfer(quote.route)?.stage<3||bridgeFunds(route)<quote.amount)return;
 bridgeQuote=null;
 updateBridgeFunds(route,quote.amount);
 if(quote.worker)state.spent=roundUSDC(state.spent+quote.amount);
 const transfer={...quote,id:transfers.length+1,stage:1};
 transfers.unshift(transfer);
 if(transfer.route===0)state.stage=1;
 bridgeRoute=transfer.route;inspectedTransfer=transfer.id;
 bridgeReceipt(transfer,'Delivery submitted','Awaiting attestation');
 closeAndRender();location.hash='delivery';
}
function reviewConversion(){
 show('Convert Ethereum WETH',`<form class="workflow-form" id="conversion-form">
  <label>Amount in WETH <input name="amount" type="number" inputmode="decimal" min=".000001" max="${sources[1].balance}" step=".000001" value="${money(sources[1].balance).replaceAll(',','')}" required></label>
  <label>Maximum estimated cost (%) <input name="limit" type="number" inputmode="decimal" min=".01" max="100" step=".01" value="2" required></label>
  <button class="btn primary" ${sources[1].balance<=0?'disabled':''}>Get demo quote</button></form>`);
 $('#conversion-form').onsubmit=event=>{
  event.preventDefault();
  const input=event.currentTarget.elements,amount=input.amount.valueAsNumber;
  const net=roundUSDC(amount*sources[1].usd*.997),cost=.3+bridgeGas/net*100;
  show('Ethereum conversion quote',`<dl>${row('Pay',money(amount)+' WETH')}${row('Receive',money(net)+' USDC')}${row('Estimated conversion cost',money(cost)+'%')}</dl>${cost>input.limit.valueAsNumber?'<p class="note">The quote exceeds your cost limit.</p>':''}`,cost<=input.limit.valueAsNumber?`<button class="btn primary" data-convert-approve="${amount}">Approve demo WETH</button>`:'');
 };
}
function grantExpiry(){return new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(state.grantUntil)}
function grantStatus(){
 if(state.grant==='Revoked')return 'Revoked';
 if(state.grantRecipient!==policy.recipient)return 'Recipient changed';
 if(state.grantUntil<=Date.now())return 'Expired';
 return state.grant;
}
function grantActive(){return grantStatus()==='Active'}

document.addEventListener('click',event=>{
 const button=event.target.closest('button,a[data-go]');
 if(!button)return;
 const data=button.dataset;
 if('go'in data){
  if(button.hash==='#jars'&&demoSwapReceipt)queueReceiptReplay(describeReceipt(demoSwapReceipt));
  $('dialog').close();return;
 }
 if('demoNetwork'in data){demoTraderNetwork=Number(data.demoNetwork);renderSwap();$('[data-demo-network="'+demoTraderNetwork+'"]').focus()}
 if('bridgeRoute'in data){bridgeRoute=Number(data.bridgeRoute);inspectedTransfer=latestTransfer()?.id;renderDelivery();$('[data-bridge-route="'+bridgeRoute+'"]').focus()}
 if('transferInspect'in data)inspectTransfer(Number(data.transferInspect));
 if('transferNext'in data){advanceDemoDelivery(Number(data.transferNext));renderWorkspace();$('.delivery-status h2').tabIndex=-1;$('.delivery-status h2').focus()}
 if('openRoute'in data){
  bridgeRoute=Number(data.openRoute);inspectedTransfer=Number(data.openTransfer)||latestTransfer()?.id;
  if($('dialog').open)$('dialog').close();
  renderDelivery();location.hash='delivery';
 }
 if('convertApprove'in data){
  show('Conversion allowance approved','<p class="note">Confirm the swap to make USDC available for delivery from Ethereum.</p>',`<button class="btn primary" data-convert-confirm="${data.convertApprove}">Convert demo WETH</button>`);
 }
 if('convertConfirm'in data){
  const amount=Number(data.convertConfirm);
  if(amount<=0||amount>sources[1].balance)return;
  const net=roundUSDC(amount*sources[1].usd*.997);
  sources[1].balance=roundUSDC(sources[1].balance-amount);state.ethUSDC=roundUSDC(state.ethUSDC+net);
  record('conversion','WETH converted to USDC',jars[1].name,money(net)+' USDC','Confirmed','Ethereum wallet');
  closeAndRender();
 }
});
