'use strict';
// The account and treasury below are local fixtures. Prices in marketSnapshot have separate provenance.
const state={connected:false,setupStatus:'Ready to review',found:false,selected:0,stage:1,claimable:50,walletBalance:0,destination:1248,grant:'Active',grantUntil:Date.now()+86400000,grantRecipient:policy.recipient,ethUSDC:0,spent:0,checked:0,released:false};
const owner='0x420D8d28098EC5581E2297e7333795E9FF575891';
const sources=[
 {pair:['ETH','USDC'],fee:'WETH',balance:.01705,baseUSDC:8,usd:2000,units:.01,output:19.96},
 {pair:['ETH','USDC'],fee:'WETH',balance:.01425,baseUSDC:0,usd:2000,units:.01,output:19.96},
 {pair:['USDC','EURC'],fee:'USDC',balance:14,baseUSDC:0,usd:1,units:.01,output:.009}
];
const asset=(sym,size='')=>`<img class="asset ${size}" src="assets/${sym.toLowerCase()}.${sym==='WETH'?'png':'svg'}" alt="${sym}">`;
const pair=i=>`<span class="asset-pair">${sources[i].pair.map(s=>asset(s)).join('')}</span>`;
const btn=(action,label,extra='')=>`<button class="btn ${extra}" data-action="${action}">${label}</button>`;
const link=(id,label)=>`<a class="quiet-link" href="#${id}">${label} →</a>`;
const usd=n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const fees=[[.00016,.00022,.0001,.00034,.00024,.00018,.00002],[.00024,.00012,.00018,.00032,.0002,.00006,.00002],[.00018,.00026,.00012,.0004,.00024,.00016,.00002]];
let marketChart,marketAsset='vault',range=30;
const fixtureHistory=[784,803,815,807,842,869,854,888,907,887,914,923,948,937,959,975,971,1001,987,1015,1009,1037,1021,1024,1068,1051,1115,1162,1146,1248];
function buildOverview(){
 $('#content-overview').innerHTML=`<div class="overview-grid"><article class="card market"><div class="row"><div class="identity"><span id="chart-logo"></span><select class="asset-select" id="instrument" aria-label="Chart series"><option value="ETH">Ether / USD</option><option value="USDC">USDC / USD</option><option value="EURC">EURC / USD</option><option value="vault" selected>Delivered treasury balance</option></select></div><div class="pills"><button data-period="7">7D</button><button data-period="30">30D</button></div></div><div class="big" id="price"></div><p class="move" id="movement"></p><div class="chart-box"><canvas id="prices" tabindex="0" role="img" aria-label="Daily closes. Use the left and right arrows to inspect a day."></canvas></div><div class="chart-caption"><span id="attribution"></span><output id="quote-day"></output></div></article><article class="card holdings" id="funds"></article></div><div class="heading"><h2>Fee sources</h2>${link('jars','View routes')}</div><div id="overview-sources"></div><div class="heading"><h2>Latest movements</h2>${link('activity','All activity')}</div><div class="sheet" id="latest"></div>`;
 $('#instrument').onchange=e=>{marketAsset=e.target.value;drawMarket()};
 document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{range=+b.dataset.period;drawMarket()});
}
function chartPoints(){
 if(marketAsset!=='vault')return marketSnapshot[marketAsset].points.slice(-range);
 return fixtureHistory.map((v,i)=>[new Date(Date.UTC(2026,10,6+i)).toISOString().slice(0,10),i===29?state.destination:v]).slice(-range);
}
function drawMarket(){
 const vault=marketAsset==='vault', token=vault?'USDC':marketAsset,points=chartPoints();
 const priceFormat=n=>vault?usd(n)+' USDC':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:token==='ETH'?2:4,maximumFractionDigits:token==='ETH'?2:5}).format(n);
 const latest=points.at(-1)[1],pct=(latest/points[0][1]-1)*100;
 $('#chart-logo').innerHTML=asset(token,'large');$('#price').textContent=priceFormat(latest);
 $('#movement').textContent=`${pct>=0?'+':''}${pct.toFixed(2)}% over ${range} days`;
 $('#attribution').textContent=vault?'Sample treasury · daily balance':marketSnapshot[token].source+' · archived USD closes';
 document.querySelectorAll('[data-period]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.period===range)));
 const labels=points.map(([day])=>new Date(day+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}));
 let pointer=points.length-1;
 function quote(i){pointer=i;$('#quote-day').textContent=labels[i]+' · '+priceFormat(points[i][1])}
 quote(pointer);
 if(marketChart)marketChart.destroy();
 const canvas=$('#prices'),ctx=canvas.getContext('2d'),gradient=ctx.createLinearGradient(0,0,0,195);gradient.addColorStop(0,'rgba(177,149,255,.37)');gradient.addColorStop(1,'rgba(172,143,255,.015)');
 marketChart=new Chart(canvas,{type:'line',data:{labels,datasets:[{label:vault?'Test USDC':token+' / USD',data:points.map(p=>p[1]),borderColor:'#bc9eff',backgroundColor:gradient,fill:true,borderWidth:2,pointRadius:c=>c.dataIndex===points.length-1?3:0,pointBackgroundColor:'#d6c7ff',pointHoverRadius:5,tension:.12}]},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},onHover:(_,items)=>{if(items[0])quote(items[0].index)},plugins:{legend:{display:false},tooltip:{displayColors:false,callbacks:{label:c=>priceFormat(c.parsed.y)}}},scales:{x:{ticks:{color:'#a29ca8',maxTicksLimit:5,maxRotation:0},grid:{display:false},border:{display:false}},y:{position:'right',ticks:{color:'#aaa3b3',maxTicksLimit:4},grid:{color:'#313034'},border:{display:false}}}}});
 canvas.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();quote(e.key==='Home'?0:e.key==='End'?points.length-1:Math.min(points.length-1,Math.max(0,pointer+(e.key==='ArrowRight'?1:-1))));marketChart.setActiveElements([{datasetIndex:0,index:pointer}]);marketChart.update('none')};
}
function record(symbol,title,network,amount,status,to,meta){
 const receipt=[symbol,title,network,amount,new Date().toISOString().slice(11,19),status,to,meta];
 events.unshift(receipt);notifyFlowReceipt(receipt);return receipt;
}
function sourceCards(){
 return `<div class="source-bar">${jars.map((_,i)=>`<button class="source-choice" data-source="${i}"><span class="row"><span class="identity"><span class="network-seal seal-${i}" aria-hidden="true">${jars[i].symbol}</span><strong>${flowNetworks[i]}</strong></span><span aria-hidden="true">↗</span></span><span>${formatAsset(sources[i].balance,sources[i].fee)}</span><small>${receiveKinds[i]}</small></button>`).join('')}</div>`;
}
function renderSummary(){
 const pending=pendingTransfers(),inTransit=pending.reduce((sum,item)=>sum+item.amount,0);
 $('#funds').innerHTML=`<div class="row"><span class="kicker">Available to claim · Base vault</span>${asset('USDC')}</div>
  <div class="balance-num">${usd(state.claimable)} <span class="currency">USDC</span></div>
  <dl>${row('Claimed to Base wallet',usd(state.walletBalance)+' USDC')}${row('Delivered treasury balance',usd(state.destination)+' USDC')}${row('In transit · '+pending.length,usd(inTransit)+' USDC')}</dl>
  <div class="actionline">${btn('claim','Claim USDC','primary')}${link('delivery','Track transfers')}</div>`;
 $('#overview-sources').innerHTML=sourceCards();
 $('#latest').innerHTML=events.slice(0,3).map(eventRow).join('');
}
function pendingRows(){
 const pending=pendingTransfers();
 return pending.length?pending.map(item=>`<button class="transfer-row" data-transfer-inspect="${item.id}"><span><strong>${bridgeLabel(bridgeRoutes[item.route])}</strong><small>${phases[item.stage]}</small></span><span>${money(item.amount)} USDC ↗</span></button>`).join(''):'<p class="empty">No transfers in progress.</p>';
}
function renderEvents(){
 if(!$('#ledger')){
  $('#content-activity').innerHTML=`<section class="card movement-card"><div class="row"><h2>Pending deliveries</h2>${link('delivery','Delivery tracker')}</div><div id="pending-movements"></div></section>
   <div class="heading"><h2>Receipts</h2><select class="filter" id="network" aria-label="Filter activity by network"><option>All networks</option>${jars.map(j=>`<option>${j.name}</option>`).join('')}</select></div><div class="sheet" id="ledger"></div>
   <details class="card workflow-detail"><summary>Daily fee recap</summary><dl id="daily-recap"></dl></details>`;
  $('#network').onchange=renderEvents;
 }
 $('#pending-movements').innerHTML=pendingRows();
 const network=$('#network').value,filtered=events.filter(e=>network==='All networks'||network===e[2]);
 $('#ledger').innerHTML=filtered.map(eventRow).join('')||'<p class="empty">No receipts for this network.</p>';
 $('#daily-recap').innerHTML=flowNetworks.map((name,i)=>row(name,money(fees[i][6])+' '+sources[i].fee)).join('');
}
let feeRange=7;
const earlierFees=fees.map((week,network)=>Array.from({length:23},(_,day)=>week[(day*3+network)%6]));
function dateLabel(index){
 return new Intl.DateTimeFormat('en',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2026,10,6+index)));
}
function renderFeeHistory(network){
 const values=[...earlierFees[network],...fees[network]].slice(-feeRange),peak=Math.max(...values);
 const symbol=sources[network].fee;
 return `<div class="row"><strong>${money(values.reduce((sum,n)=>sum+n,0))} ${symbol}</strong><div class="pills" aria-label="Fee history period">${[7,30].map(days=>`<button data-fee-range="${days}" aria-pressed="${feeRange===days}">${days}D</button>`).join('')}</div></div>
  <div class="bars">${values.map((v,k)=>`<button class="bar-day" data-feeday="${30-feeRange+k}" style="height:${v/peak*100}%" aria-label="${dateLabel(30-feeRange+k)} · ${money(v)} ${symbol}"></button>`).join('')}</div>
  <div class="axis"><small>${dateLabel(30-feeRange)}</small><output class="sub" id="fee-point" aria-live="polite">${dateLabel(29)} · ${money(values.at(-1))} ${symbol}</output></div>`;
}
function renderJars(keepMap=false){
 const network=state.selected,source=sources[network],j=jars[network],base=network===0;
 if(!keepMap||!$('#flow-workbench')){
  $('#content-jars').innerHTML=feeMapHTML()+'<div id="flow-workbench"></div>';
  watchFlowMap();
 }
 const action=base?'<a class="btn" href="#basket">Open buyer view ↗</a>':`<button class="btn" data-open-route="${network===1?2:1}">${network===1?'Convert & deliver':'Review delivery'} →</button>`;
 const receipts=events.filter(e=>e[0]==='jar'&&e[2]===j.name).slice(0,4);
 $('#flow-workbench').innerHTML=`
  <div class="heading"><h2>${flowNetworks[network]} holdings</h2>${action}</div>
  <div class="workspace-detail">
   <article class="card"><div class="row"><h2>Balances</h2><span class="tag neutral">${receiveKinds[network]}</span></div>
    <dl>${row(source.fee,formatAsset(source.balance,source.fee))}${base?row('USDC in jar',formatAsset(source.baseUSDC,'USDC')):network===1?row('Converted USDC',formatAsset(state.ethUSDC,'USDC')):''}${watchedJarBalances[network]?row('Saved jar',formatAsset(watchedJarBalances[network],source.fee)):''}</dl>
    <details class="mapping workflow-detail"><summary>Assets to review</summary><p class="trace-note">These sample assets have no settlement quote. Balances stay at their current holder.</p><dl>${unpricedRows(network)||row('Tracked exceptions','None in the sample yet')}</dl></details>
   </article>
   <article class="card"><h2>Fees collected</h2>${renderFeeHistory(network)}</article>
  </div>
  <div class="heading"><h2>Source receipts</h2><small>${flowNetworks[network]}</small></div>
  <div class="sheet">${receipts.length?receipts.map(eventRow).join(''):'<p class="empty">No fees recorded on this network yet.</p>'}</div>`;
}
const routeAmount=25,bridgeFee=.25,gas=.15;
const phases=['Quote & approval','Source burn confirmed','Circle attestation available','Destination credit confirmed'];
const addressBook={Owner:owner,'Collector vault':'0x0000000000000000000000000000000000001001','Fee jar':'0x0000000000000000000000000000000000001002',Releaser:'0x0000000000000000000000000000000000001003'};
function renderSetup(){
 $('#wallet-status').textContent=state.connected?'Demo wallet · 5891':'Connect wallet';
 $('#content-setup').innerHTML=`
  <div class="setup-cards">
   <article class="card"><h2>Create a treasury</h2><p class="note">Set up a Base fee jar and USDC payout vault.</p><span class="tag neutral">${state.setupStatus}</span><div class="actionline">${btn('review-setup',state.setupStatus==='Deployment pending'?'Check demo deployment':'Review setup','primary')}</div></article>
   <article class="card"><h2>Find my fee jar</h2><p class="note">Recover the treasury linked to the sample wallet.</p>${btn('find','Find my jar')}${state.found?'<p class="notice" role="status">Sample Base fee jar found.</p>':''}</article>
   <article class="card"><h2>Watch an address</h2><p class="note">Save a public treasury or fee jar for read-only review.</p>${btn('watch','Add address')}</article>
  </div>
  <div class="workspace-detail setup-details">
   <article class="card"><h2>Fee routing address</h2><p class="note">Use this Base fee jar as your app’s fee recipient.</p><code class="addr address-block">${addressBook['Fee jar']}</code><div class="actionline">${copyButton(addressBook['Fee jar'],'Copy fee jar address')}</div><details class="mapping workflow-detail"><summary>Contract addresses</summary><dl>${Object.entries(addressBook).map(([k,v])=>row(k,`<code class="addr">${v}</code>`)).join('')}</dl></details></article>
   <article class="card"><h2>Saved addresses</h2>${savedAddresses.length?savedAddresses.map((item,index)=>`<button class="transfer-row watched-row" data-inspect-address="${index}"><span><strong>${item.kind==='jar'?'Fee jar':'Treasury'} · ${flowNetworks[item.network]}</strong><small>${item.address.slice(0,8)}…${item.address.slice(-4)}</small></span><span>Inspect ↗</span></button>`).join(''):'<p class="note">Watched addresses will appear here.</p>'}</article>
  </div>`;
}
function watchAddress(){
 show('Watch an address',`<form class="workflow-form" id="watch-form">
  <label>Address type <select name="kind"><option value="jar">Fee jar</option><option value="treasury">Treasury</option></select></label>
  <label>Network <select name="network">${selectOptions(flowNetworks.map((label,i)=>[i,label]))}</select></label>
  <label>Public address <input name="address" pattern="0x[0-9a-fA-F]{40}" autocomplete="off" spellcheck="false" required></label>
  <button type="button" class="quiet-link" id="fill-address">Use sample address</button>
  <button class="btn primary">Save watched address</button>
  </form>`);
 const form=$('#watch-form');
 $('#fill-address').onclick=()=>{form.elements.address.value=sampleAddresses[Number(form.elements.network.value)][form.elements.kind.value]};
 form.onsubmit=event=>{
  event.preventDefault();
  const {kind,network,address}=form.elements;
  const item={kind:kind.value,network:Number(network.value),address:address.value};
  if(!addressPattern.test(item.address))return;
  if(!savedAddresses.some(a=>a.kind===item.kind&&a.network===item.network&&a.address.toLowerCase()===item.address.toLowerCase()))savedAddresses.push(item);
  closeAndRender();
 };
}
function renderMap(){
 const topics=[
  ['jars','Where are my fees?','Base collects into a fee jar. Ethereum and Arc can collect into a wallet or a saved jar.'],
  ['basket','How does a basket sale work?','A buyer pays in USDC. The Base payout vault receives the proceeds.'],
  ['delivery','How does delivery work?','Bring USDC into Base or send claimed USDC to Ethereum. Confirmed credit is recorded in Activity.']
 ];
 $('#content-map').innerHTML=`<div class="resource-index">${topics.map(([id,title,copy])=>`<a href="#${id}"><strong>${title} ↗</strong><small>${copy}</small></a>`).join('')}</div>
 <details class="card workflow-detail"><summary>Prototype credits</summary><p class="note">Market charts use archived closes and Chart.js. Token artwork is from web3icons and Trust Wallet Assets.</p><a class="map-link" href="assets/chart-LICENSE.md">Chart.js license</a> · <a class="map-link" href="assets/web3icons-LICENCE">web3icons license</a></details>`;
}
function renderWorkspace(){
 renderSummary();renderSetup();renderDelivery();renderJars();renderSwap();renderBasket();renderAgents();renderEvents();
 if(marketAsset==='vault')drawMarket();
}
function show(title,body,buttons=''){if($('dialog').open)$('dialog').close();openDetails(title,body+(buttons?`<div class="actionline">${buttons}</div>`:''))}
function closeAndRender(){if($('dialog').open)$('dialog').close();renderWorkspace()}
let resume=null;
function connectThen(action){
 if(state.connected){action();return}
 resume=action;show('Connect sample wallet','<p class="note">Use the test 1Shot account to preview signatures and treasury actions on this device.</p><dl>'+row('Account','0x420D…5891')+row('Mode','Offline rehearsal')+'</dl>',btn('sign-in','Confirm demo sign-in','primary'));
}
function deliveryDecision(){
 if(!agents[1].on||policy.payout!=='delivery')return 'Delivery monitoring paused';
 if(state.walletBalance<Math.max(routeAmount,policy.minimum))return 'Wait for claimed USDC';
 if(!grantActive())return 'Await worker permission';
 if(policy.cap-state.spent<routeAmount)return 'Renew spending grant';
 if(policy.maximum<routeAmount)return 'Reduce payout size';
 if((bridgeFee+gas)/routeAmount*100>policy.cost)return 'Wait for lower costs';
 return 'Ready for authorized delivery';
}
function deliveryQuote(){
 reviewBridge({route:0,amount:routeAmount,recipient:policy.recipient,limit:policy.cost,worker:true});
}
function handle(action){
 const i=state.selected,s=sources[i],j=jars[i];
 switch(action){
 case 'route-details':show('Route details','<dl>'+row('Test network',j.name)+row('Exchange',j.venue)+row('Trading pair',s.pair.join(' / '))+row('Fee asset',s.fee)+'</dl>');break;
 case 'wallet':
  if(state.connected)show('Sample wallet',`<p class="addr">${owner}</p><dl>${row('Network','Base Sepolia')}${row('Wallet balance',usd(state.walletBalance)+' USDC')}</dl>`,btn('disconnect','Disconnect')+btn('open-setup','Open setup'));
  else connectThen(()=>{location.hash='setup'});break;
 case 'open-basket':location.hash='basket';break;
 case 'connect':connectThen(()=>{location.hash='setup'});break;
 case 'sign-in':{const pending=resume;resume=null;state.connected=true;closeAndRender();if(pending)pending();break}
 case 'disconnect':state.connected=false;resume=null;closeAndRender();break;
 case 'open-setup':$('dialog').close();location.hash='setup';break;
 case 'review-setup':connectThen(()=>{
  if(state.setupStatus==='Deployment pending'){
   state.setupStatus='Deployment confirmed';renderSetup();
   show('Demo deployment confirmed',`<dl>${row('Fee jar',addressBook['Fee jar'])}${row('USDC payout vault',addressBook['Collector vault'])}</dl>`);return;
  }
  show('Review treasury setup',`<dl>${row('Owner','Sample 1Shot wallet')}${row('Creates','Fee jar, payout vault, and releaser')}${row('Settlement','Test USDC')}${row('Basket proceeds',money(policy.price)+' USDC per sale')}</dl><p class="note">Review the network fee in the wallet before signing.</p>`,btn('create','Submit demo deployment','primary')+btn('save-setup','Save draft'));
 });break;
 case 'create':state.setupStatus='Deployment pending';closeAndRender();break;
 case 'save-setup':state.setupStatus='Draft saved';closeAndRender();break;
 case 'find':connectThen(()=>{state.found=true;renderSetup();show('Sample treasury found',`<dl>${row('Network','Base Sepolia')}${row('Fee jar',addressBook['Fee jar'])}</dl>`,copyButton(addressBook['Fee jar'],'Copy address'))});break;
 case 'watch':watchAddress();break;
 case 'confirm-demo-swap':confirmDemoSwap();break;
 case 'approve-demo-basket':buyerApproval=basketBuyerTotal(basketEconomics());renderBasket();$('#content-basket [data-action="buy-demo-basket"]')?.focus();break;
 case 'buy-demo-basket':reviewDemoBasket();break;
 case 'confirm-demo-basket':if(buyerApproval===basketBuyerTotal(basketEconomics()))settleDemoBasket(false);break;
 case 'approve-delivery':approveDemoDelivery();break;
 case 'confirm-delivery':submitDemoDelivery();break;
 case 'convert':reviewConversion();break;
 case 'check':runAgentCheck();break;
 case 'claim':case 'agent-claim':connectThen(()=>{show('Claim vault proceeds',`<form id="claim-form"><p class="note">${usd(state.claimable)} test USDC available to the sample owner.</p><label class="field">Amount in USDC<input name="amount" type="number" step=".000001" min=".000001" max="${state.claimable}" value="${Math.min(action==='agent-claim'?policy.maximum:25,state.claimable)}" required></label><button class="btn primary" ${state.claimable<=0?'disabled':''}>Confirm mock claim</button></form>`);$('#claim-form').onsubmit=e=>{e.preventDefault();const n=e.target.elements.amount.valueAsNumber;if(!Number.isFinite(n)||n<=0||n>state.claimable)return;state.claimable=roundUSDC(state.claimable-n);state.walletBalance=roundUSDC(state.walletBalance+n);record('vault','Vault claim','Base Sepolia',money(n)+' USDC','Confirmed','Owner wallet');closeAndRender()}});break;
 case 'worker':if(deliveryDecision()==='Ready for authorized delivery')deliveryQuote();break;
 case 'grant':connectThen(()=>{
  const active=grantActive();
  show('Automatic delivery permission',`<dl>${row('Recipient',policy.recipient)}${row('Remaining cap',money(Math.max(0,policy.cap-state.spent))+' USDC')}${row('Expiry',grantExpiry())}</dl>${active?'':grantStatus()==='Awaiting allowance'?'<p class="note">Confirm the capped token allowance to activate the grant.</p>':`<form id="permission-form" class="workflow-form"><label>Permission expires after <select name="hours"><option value="1">1 hour</option><option value="24" selected>24 hours</option><option value="168">7 days</option></select></label><button class="btn primary" ${policy.payout==='claim'?'disabled':''}>Authorize demo grant</button></form>`}`,active?btn('revoke','Revoke permission')+(deliveryDecision()==='Ready for authorized delivery'?btn('worker','Review worker delivery'):''):grantStatus()==='Awaiting allowance'?btn('allow','Approve capped allowance','primary'):'');
  const form=$('#permission-form');
  if(form)form.onsubmit=e=>{e.preventDefault();state.grantUntil=Date.now()+Number(form.elements.hours.value)*3600000;state.grantRecipient=policy.recipient;state.grant='Awaiting allowance';state.spent=0;handle('grant')};
 });break;
 case 'revoke':state.grant='Revoked';closeAndRender();break;
 case 'allow':state.grant='Active';closeAndRender();break;

 }
}
document.addEventListener('click',e=>{
 const source=e.target.closest('[data-source]');if(source){state.selected=+source.dataset.source;renderJars();location.hash='jars';return}
 const day=e.target.closest('[data-feeday]');
 if(day){$('#fee-point').textContent=day.getAttribute('aria-label');return}
 const period=e.target.closest('[data-fee-range]');
 if(period){feeRange=Number(period.dataset.feeRange);renderJars(true);$('[data-fee-range="'+feeRange+'"]').focus();return}
 const inspect=e.target.closest('[data-inspect-address]');
 if(inspect){
  const item=savedAddresses[Number(inspect.dataset.inspectAddress)];
  const sample=sampleAddresses[item.network][item.kind]===item.address;
  show('Watched address',`<dl>${row('Network',flowNetworks[item.network])}${row('Public address',`<code class="addr">${item.address}</code>`)}${row('Access','Read only')}${sample?row(item.kind==='jar'?'Sample releaser':'Sample available balance',item.kind==='jar'?`<code class="addr">${addressBook.Releaser}</code>`:usd(item.network===0?state.claimable:item.network===1?state.ethUSDC:sources[2].balance)+' USDC'):row('Public balance','Available with an on-chain read in the real app')}</dl>`,copyButton(item.address,'Copy address'));return;
 }
 const copy=e.target.closest('[data-copy]');
 if(copy){
  const value=copy.dataset.copy;
  const copied=()=>{copy.textContent='Copied'};
  const manual=()=>show('Copy this value',`<input class="filter copy-value" aria-label="Value to copy" readonly>`);
  if(navigator.clipboard)navigator.clipboard.writeText(value).then(copied,()=>{manual();$('.copy-value').value=value;$('.copy-value').select()});
  else{manual();$('.copy-value').value=value;$('.copy-value').select()}
  return;
 }
 const button=e.target.closest('[data-action]');if(button)handle(button.dataset.action);
});
buildOverview();renderMap();renderEditor();renderWorkspace();renderRoute(false);drawMarket();
window.addEventListener('hashchange',()=>renderRoute(true));
