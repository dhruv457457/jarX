'use strict';
// Illustrative fee assets for reviewing the design. Only the workspace fee assets use demo balances.
const mapAssets=[
 ['WETH','CHOKE','PAP','DEGEN'],
 ['WETH','LINK','UNI','DAI','PEPE'],
 ['USDC','EURC']
];
const tokenNames={WETH:'Wrapped Ether',USDC:'USD Coin',EURC:'Euro Coin',LINK:'Chainlink',UNI:'Uniswap',DAI:'Dai',DEGEN:'Degen',PEPE:'Pepe',CHOKE:'CHOKE',PAP:'PAP'};
const flowSelection={tokens:['WETH','WETH','USDC']};
const samples=new Set(['CHOKE','PAP']);
const unpricedInventory=mapAssets.map(()=>new Map());
const demoFeeUnits={WETH:0.00002,USDC:0.00002,CHOKE:18,PAP:7.5,DEGEN:0.8,LINK:0.012,UNI:0.015,DAI:0.25,PEPE:2400,EURC:0.11};
function unpricedRows(network){
 return Array.from(unpricedInventory[network],([symbol,balance])=>row(feeIcon(symbol)+' '+symbol,money(balance)+' · unpriced')).join('');
}
function feeIcon(symbol){
 if(samples.has(symbol))return `<span class="fee-sample-icon ${symbol.toLowerCase()}" aria-hidden="true">${symbol[0]}</span>`;
 return `<img class="fee-asset-icon" src="assets/${symbol.toLowerCase()}.${symbol==='WETH'?'png':'svg'}" alt="">`;
}
function routeDetails(network,token){
 if(token!==sources[network].fee)return {name:'Needs review',detail:`${token} is a sample asset held on ${flowNetworks[network]}. It stays with the current holder until there is a supported quote.`};
 if(network===0)return {name:'Basket sale',detail:state.released?`The sample buyer paid ${money(rexDesk.sale.price)} USDC to the Base vault.`:'A buyer pays USDC for supported assets from the Base fee jar. The sale credits the Base payout vault.'};
 if(network===1)return {name:'Convert & deliver',detail:'Convert WETH from the Ethereum wallet to USDC, then deliver USDC to the Base payout vault.'};
 return {name:'Deliver USDC',detail:'Send USDC from the Arc wallet directly to the Base payout vault.'};
}
const flowNetworks=['Base','Ethereum','Arc'];
const reducedFlow=matchMedia('(prefers-reduced-motion: reduce)');
const flowStream={playing:!reducedFlow.matches,feeIndex:0,visible:false,timer:null,last:null,queue:[],frame:0,autoReceipts:[],workbenchDirty:false};
function feeMapHTML(){
 const i=state.selected,chosen=flowSelection.tokens[i];
 const routes=['Basket sale','Convert + bridge','USDC bridge'];
 const rows=mapAssets.map((tokens,k)=>`<div class="network-lane" style="--lane:${k+1}" data-inlet="${k}">
  <button class="network-name" data-flow-network="${k}" aria-pressed="${i===k}"><span class="network-seal seal-${k}" aria-hidden="true">${jars[k].symbol}</span>${flowNetworks[k]}</button>
  <div class="coin-rack">${tokens.map(token=>`<button class="coin-switch" data-flow-asset="${token}" data-flow-chain="${k}" aria-label="Trace ${token} on ${flowNetworks[k]}" aria-pressed="${i===k&&token===chosen}">${feeIcon(token)}<span>${token}</span></button>`).join('')}</div><i class="route-pin feed-start"></i>
 </div>
 <button class="jar-station" style="--lane:${k+1}" data-flow-inspect="${k}" aria-label="Inspect ${flowNetworks[k]} holdings"><span class="jar-medallion">${icon(k===0?'jar':'vault')}</span><span>${k===0?'Fee jar':feeDestinations(k).length>1?'Wallet / jar':'Wallet'}</span></button>
 <button class="processing-station" data-lane="${k}" style="--lane:${k+1}" ${k===0?'data-action="open-basket"':`data-open-route="${k===1?2:1}"`}><span class="process-orb">${icon(k===0?'basket':'route')}</span><span>${routes[k]}</span></button>`).join('');
 const info=routeDetails(i,chosen);
 return `<section class="fee-map stream-map" aria-label="Interactive fee routes">
  <header class="stream-header"><h2>Fee flow</h2><div class="stream-controls"><button data-stream="toggle" class="btn">${flowStream.playing?'Ⅱ Pause':'▷ Play'}</button><button data-stream="step" class="btn" aria-label="Generate next demo fee">Next fee</button></div></header>
  <div class="route-surface"><svg class="route-wires" aria-hidden="true"></svg>${rows}
   <button class="vault-station" data-stream="treasury"><span class="vault-orb">${feeIcon('USDC')}</span><b>Base payout vault</b><small>USDC claimable</small></button>
   <span class="flying-coin" hidden aria-hidden="true"></span>
  </div>
  <div class="stream-strip"><div class="stream-status"><span class="pulse-led"></span><small id="tx-mode">Demo stream</small></div><button data-stream="receipt" id="stream-receipt"></button><time class="receipt-time" id="receipt-time"></time></div>
  <div class="flow-readout"><div class="trace-title">${feeIcon(chosen)}<strong>${chosen} on ${flowNetworks[i]}</strong><span>${info.name}</span></div><p>${info.detail}</p>
   <div class="map-foot"><small class="route-legend">Action needed before funds move</small><button class="quiet-btn" data-action="route-details">Network & protocol details ↗</button></div>
  </div>
 </section>`;
}
let flowObserver,flowVisibility;
function queueReceiptReplay(tx){
 flowStream.replay=tx;
 scheduleStream();
}
function watchFlowMap(){
 flowObserver?.disconnect();flowVisibility?.disconnect();
 const surface=$('.route-surface'),svg=surface.querySelector('.route-wires');
 function draw(){
  const bounds=surface.getBoundingClientRect();if(!bounds.width||!bounds.height)return;
  const mobile=matchMedia('(max-width:700px)').matches;
  function anchor(selector,side){
   const b=surface.querySelector(selector).getBoundingClientRect();
   return {x:b.left-bounds.left+b.width*({left:0,right:1}[side]??.5),y:b.top-bounds.top+b.height*({top:0,bottom:1}[side]??.5)};
  }
  const horizontal=(a,b)=>`M${a.x} ${a.y} C${(a.x+b.x)/2} ${a.y},${(a.x+b.x)/2} ${b.y},${b.x} ${b.y}`;
  const add=(id,d,kind)=>`<path id="${id}" d="${d}" class="${kind}"/>`;
  const vault='.vault-orb',paths=[];
  mapAssets.forEach((_,k)=>{
   const holder=`[data-flow-inspect="${k}"] .jar-medallion`;
   const process=`[data-lane="${k}"] .process-orb`;
   const source=`[data-inlet="${k}"] .feed-start`;
   paths.push(add(`collect-${k}`,horizontal(anchor(source,'right'),anchor(holder,'left')),'fee-wire'));
   paths.push(add(`process-${k}`,horizontal(anchor(holder,'right'),anchor(process,'left')),'planned-wire'));
   const start=anchor(process,'right'),end=anchor(vault,mobile?'top':'left'),edge=bounds.width-6-k*5;
   const d=mobile?`M${start.x} ${start.y} Q${edge} ${start.y} ${edge} ${start.y+11} V${end.y-17} Q${edge} ${end.y-9} ${edge-10} ${end.y-9} H${end.x+10} Q${end.x} ${end.y-9} ${end.x} ${end.y}`:horizontal(start,end);
   paths.push(add(`credit-${k}`,d,'planned-wire'));
  });
  svg.setAttribute('viewBox',`0 0 ${bounds.width} ${bounds.height}`);svg.innerHTML=paths.join('');
 }
 flowObserver=new ResizeObserver(draw);flowObserver.observe(surface);draw();
 flowVisibility=new IntersectionObserver(entries=>{flowStream.visible=entries[0].isIntersecting;scheduleStream();},{threshold:.05});flowVisibility.observe(surface);
 updateStreamText();
}
function describeReceipt(receipt){
 const [type,title,network,amount,,status,to,meta]=receipt;
 const chain=Math.max(0,jars.findIndex(j=>j.name===network));
 const inbound=meta?.route===1||meta?.route===2;
 const source=meta?.route===1?2:1,sale=/basket/i.test(title),fee=type==='jar';
 const path=fee?`collect-${chain}`:sale?'credit-0':inbound?`${title==='Destination credit'?'credit':'process'}-${source}`:null;
 return {receipt,symbol:amount.split(' ').at(-1),path,startFraction:0,endFraction:1,
  label:fee?`${amount} → ${to}`:sale?`${amount} → Base payout vault`:`${title} · ${amount}`,
  detail:`${title} · ${network} · ${status} · ${to}`};
}
function updateStreamText(){
 const node=$('#stream-receipt');if(!node)return;
 const tx=flowStream.last||describeReceipt(events.find(e=>e[0]==='jar')||events[0]);
 node.textContent=tx.label+'  ↗';node.title=tx.detail;
 $('#receipt-time').textContent=tx.receipt[4]+' UTC';
 $('#tx-mode').textContent=flowStream.playing?'Demo stream':'Paused';
 $('.stream-map').classList.toggle('playing',flowStream.playing);
 const toggle=$('[data-stream="toggle"]');toggle.textContent=flowStream.playing?'Ⅱ Pause':'▷ Play';
}
function flowInView(){return flowStream.visible&&!document.hidden&&location.hash==='#jars'&&!$('dialog').open}
function notifyFlowReceipt(receipt){
 const tx=describeReceipt(receipt);
 if(flowInView()&&flowStream.playing)startFlight(tx);else{flowStream.queue.push(tx);if(flowStream.queue.length>12)flowStream.queue.shift()}
}
function stopFlight(){
 cancelAnimationFrame(flowStream.frame);
 document.querySelectorAll('.carrying-fee').forEach(node=>node.classList.remove('carrying-fee'));
 const coin=$('.flying-coin');if(coin)coin.hidden=true;
}
function startFlight(tx){
 stopFlight();flowStream.last=tx;updateStreamText();
 const surface=$('.route-surface'),path=tx.path&&surface?.querySelector('#'+tx.path);
 if(!path||reducedFlow.matches||!path.getTotalLength())return;
 const started=performance.now(),duration=1900;
 path.classList.add('carrying-fee');
 if(tx.path.startsWith('collect-')){
  const chain=tx.path.split('-')[1];
  surface.querySelector(`[data-flow-chain="${chain}"][data-flow-asset="${tx.symbol}"]`)?.classList.add('carrying-fee');
 }
 const paint=now=>{
  const coin=$('.flying-coin'),wire=$('.route-wires #'+tx.path);
  if(!flowInView()||!coin||!wire){stopFlight();return}
  if(now-started>=duration){
   const jar=tx.path.startsWith('collect-') ? `[data-flow-inspect="${tx.path.split('-')[1]}"] .jar-medallion` : null;
   const target=jar||(tx.path.startsWith('credit-')?'.vault-orb':`[data-lane="${tx.path.split('-')[1]}"] .process-orb`);
   if(target)surface.querySelector(target)?.animate([{boxShadow:'0 0 0 1px #c8a9f4'},{boxShadow:'0 0 0 9px transparent'}],{duration:560});
   stopFlight();return;
  }
  const t=Math.max(0,(now-started)/duration),pos=wire.getPointAtLength(wire.getTotalLength()*(tx.startFraction+(tx.endFraction-tx.startFraction)*t));
  if(coin.hidden||coin.dataset.symbol!==tx.symbol){coin.innerHTML=feeIcon(tx.symbol);coin.dataset.symbol=tx.symbol;coin.hidden=false}
  coin.style.transform=`translate(${pos.x}px,${pos.y}px) translate(-50%,-50%)`;coin.style.opacity=String(Math.min(1,t*12,(1-t)*12));
  flowStream.frame=requestAnimationFrame(paint);
 };
 paint(started);
}
function nextDemoFee(){
 const index=flowStream.feeIndex++,network=index%mapAssets.length;
 const tokens=mapAssets[network],symbol=tokens[Math.floor(index/mapAssets.length)%tokens.length];
 const receipt=collectDemoFee(network,symbol,demoFeeUnits[symbol]);
 flowStream.autoReceipts.push(receipt);
 if(flowStream.autoReceipts.length>120){
  const oldest=flowStream.autoReceipts.shift();
  events.splice(events.indexOf(oldest),1);
 }
 if(!flowStream.playing){const tx=flowStream.queue.pop()||describeReceipt(receipt);startFlight(tx)}
 // Keep the diagram and focused controls mounted while balances and receipts update.
 renderSummary();renderEvents();refreshWorkbenchAmounts();
}
function scheduleStream(){
 clearTimeout(flowStream.timer);
 if(flowStream.replay&&flowInView()){
  const tx=flowStream.replay;
  flowStream.replay=null;
  flowStream.queue=flowStream.queue.filter(item=>item.receipt!==tx.receipt);
  startFlight(tx);
 }
 if(!flowStream.playing||!flowInView()){if(!flowInView())stopFlight();return}
 flowStream.timer=setTimeout(()=>{
  if(flowStream.playing&&flowInView()){
   if(flowStream.queue.length)startFlight(flowStream.queue.shift());
   else nextDemoFee();
  }
  scheduleStream();
 },flowStream.last?3900:900);
}
function refreshWorkbenchAmounts(){
 const root=$('#flow-workbench');if(!root)return;
 // Rebuild the workbench between interactions. A focused workbench gets its refresh on blur.
 flowStream.workbenchDirty=root.contains(document.activeElement);
 if(!flowStream.workbenchDirty)renderJars(true);
}
function inspectReceipt(tx){
 show('Demo transaction',`<dl>${row('Event',tx.receipt[1])}${row('Network',tx.receipt[2])}${row('Asset amount',tx.receipt[3])}${row('Destination',tx.receipt[6])}${row('Status',tx.receipt[5])}${row('Time',tx.receipt[4]+' UTC')}</dl>`,'<button class="btn" data-stream="replay">Replay on map</button>');
 flowStream.inspected=tx;
}
function redrawFeeSelection(focus){
 renderJars();document.querySelector(focus)?.focus({preventScroll:true});
}
document.addEventListener('click',e=>{
 const chip=e.target.closest('[data-flow-asset]'),network=e.target.closest('[data-flow-network]'),jar=e.target.closest('[data-flow-inspect]');
 if(chip){const k=+chip.dataset.flowChain;state.selected=k;flowSelection.tokens[k]=chip.dataset.flowAsset;redrawFeeSelection(`[data-flow-chain="${k}"][data-flow-asset="${chip.dataset.flowAsset}"]`);return}
 if(network){state.selected=+network.dataset.flowNetwork;redrawFeeSelection(`[data-flow-network="${state.selected}"]`);return}
 if(jar){
  const k=Number(jar.dataset.flowInspect),source=sources[k];
  show(flowNetworks[k]+' holdings',`<dl>${row('Default holder',receiveKinds[k])}${row('Fees',formatAsset(source.balance,source.fee))}${k===0?row('USDC in jar',money(source.baseUSDC)):k===1?row('Converted USDC',money(state.ethUSDC)):''}${watchedJarBalances[k]?row('Saved jar',formatAsset(watchedJarBalances[k],source.fee)):''}${unpricedRows(k)}${row('Network',jars[k].name)}</dl>`);return;
 }
 const action=e.target.closest('[data-stream]')?.dataset.stream;
 if(action==='toggle'){flowStream.playing=!flowStream.playing;if(!flowStream.playing)stopFlight();updateStreamText();scheduleStream()}
 if(action==='step'){nextDemoFee();scheduleStream()}
 if(action==='receipt')inspectReceipt(flowStream.last||describeReceipt(events.find(v=>v[0]==='jar')||events[0]));
 if(action==='treasury')show('Base payout vault',`<dl>${row('Available to claim',usd(state.claimable)+' USDC')}${row('Claimed to Base wallet',usd(state.walletBalance)+' USDC')}</dl><p class="note">Basket proceeds and confirmed inbound USDC deliveries credit this vault.</p>`,'<a class="btn" data-go href="#delivery">Delivery tracker</a>');
 if(action==='replay'&&flowStream.inspected){
  const tx=flowStream.inspected;
  $('dialog').close();
  if(location.hash!=='#jars')location.hash='jars';
  queueReceiptReplay(tx);
 }
});
document.addEventListener('focusout',e=>{
 if(flowStream.workbenchDirty&&e.target.closest('#flow-workbench')&&!e.relatedTarget?.closest('#flow-workbench'))queueMicrotask(refreshWorkbenchAmounts);
});
window.addEventListener('hashchange',scheduleStream);
document.addEventListener('visibilitychange',scheduleStream);
document.querySelector('dialog').addEventListener('close',scheduleStream);
reducedFlow.addEventListener('change',()=>{if(reducedFlow.matches){flowStream.playing=false;stopFlight();updateStreamText();scheduleStream()}});
