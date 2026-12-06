"use strict";

const $ = selector => document.querySelector(selector);
const content = $("#content");
const panel = $("#panel");
const detail = $("#panel-content");
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 8 });
const time = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const money = (amount, symbol = "USDC") => number.format(amount) + " " + symbol;
const paths = {
  vault: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="12" cy="12" r="3"/><path d="M12 9v6m-3-3h6"/>',
  activity: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6"/>',
  basket: '<path d="m3 10 2 10h14l2-10H3Zm4 0 5-7 5 7m-7 4v3m4-3v3"/>',
  wallet: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M16 12h2"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  settings: '<path d="M4 7h7m4 0h5M4 17h4m4 0h8"/><circle cx="13" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  play: '<path d="m8 5 12 7-12 7z"/>',
};
const icon = name => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + paths[name] + '</svg>';
const artwork = { base: "network-base.svg", ethereum: "network-ethereum.svg", arc: "network-arc.svg", WETH: "weth.png", USDC: "usdc.svg", ETH: "eth.svg", EURC: "eurc.svg" };
const mark = (key, size = 22) => '<img class="mark" src="../public/tokens/' + artwork[key] + '" width="' + size + '" height="' + size + '" alt="">';
const safe = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const demoAddress = "0x0000000000000000000000000000000000002001";
const jarAddress = "0x0000000000000000000000000000000000001001";
const vaultAddress = "0x0000000000000000000000000000000000001002";
const sources = {
  base: { label: "Base", testnet: "Base Sepolia", holder: "Fee jar", action: "View basket", assets: ["WETH", "USDC"], fee: "WETH" },
  ethereum: { label: "Ethereum", testnet: "Ethereum Sepolia", holder: "Connected wallet", action: "Convert & deliver", assets: ["WETH", "USDC"], fee: "WETH" },
  arc: { label: "Arc", testnet: "Arc Testnet", holder: "Connected wallet", action: "Deliver USDC", assets: ["USDC"], fee: "USDC" },
};
const routes = {
  base: { from: "Base", to: "Ethereum", destination: demoAddress },
  ethereum: { from: "Ethereum", to: "Base", destination: vaultAddress },
  arc: { from: "Arc", to: "Base", destination: vaultAddress },
};
const seed = {
  connected: true, baseWallet: 0, claimable: 24.75, price: 25, rule: { minimum: 30, maximum: 50, cost: 2, paused: false },
  balances: { base: { WETH: 0.0000022, USDC: 0 }, ethereum: { WETH: 0.0032, USDC: 0 }, arc: { USDC: 42.80 } },
  events: [
    { id: 1, label: "USDC delivery", kind: "delivery", source: "arc", network: "arc", amount: 12.5, symbol: "USDC", pending: true },
    { id: 2, label: "Vault claim", kind: "claim", network: "base", amount: 15, symbol: "USDC" },
    { id: 3, label: "Swap fee", kind: "fee", network: "base", amount: 0.0000022, symbol: "WETH" },
    { id: 4, label: "Swap fee", kind: "fee", network: "ethereum", amount: 0.00013, symbol: "WETH" },
    { id: 5, label: "Swap fee", kind: "fee", network: "arc", amount: .84, symbol: "USDC" },
    { id: 6, label: "Basket payment", kind: "basket", network: "base", amount: 24.75, symbol: "USDC" },
  ],
};
const historyFees = {
  base: [0, .0000004, 0, .0000005, .0000005, 0, .0000022],
  ethereum: [.00022, .00032, .00012, .00017, .00030, .00010, .00013],
  arc: [.26, .93, .43, .65, 1.21, .38, .84],
};
let state;
let activePage = "";
let activePanel = "";
let openedFrom = null;
let work = {};
let chart, spark, toastTimer, replayTimer;
let period = 7;
let filter = "all";
let conversation = [];
let checked = {};
let trace = "base";

function reset(scenario = "sample") {
  state = structuredClone(seed);
  state.events.forEach((event, index) => { event.time = Date.now() - (index + 1) * 43 * 60_000; });
  if (scenario === "zero") state.claimable = 0;
  if (scenario === "empty") {
    state.claimable = 0;
    state.events = [];
    Object.values(state.balances).forEach(assets => Object.keys(assets).forEach(symbol => { assets[symbol] = 0; }));
  }
  state.scenario = scenario;
  state.saved = [];
  work = {};
  conversation = [];
  checked = {};
  filter = "all";
}

const action = (label, name, primary = false) => '<button type="button" class="btn' + (primary ? ' primary' : '') + '" data-action="' + name + '">' + label + '</button>';
const link = (label, hash, css = "link") => '<a class="' + css + '" href="#' + hash + '">' + label + '</a>';
const arrow = (label, hash) => link(label + " " + icon("arrow"), hash, "action-link");
const facts = rows => '<dl class="facts">' + rows.map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join("") + '</dl>';
const status = (label, type) => '<span class="status" data-state="' + type + '"><i class="dot"></i>' + label + '</span>';
const heading = (title, extra = "") => '<div class="page-heading"><h1 tabindex="-1">' + title + '</h1>' + extra + '</div>';
const loading = label => '<div class="loading" role="status">' + label + '…</div>';
const input = (label, name, value, attrs = "") => '<label>' + label + '<input name="' + name + '" autocomplete="off" value="' + safe(value) + '" required ' + attrs + '></label>';
const decimal = (label, name, value, maximum = "") => input(label, name, value, 'type="number" min="0.000001" step="0.000001" inputmode="decimal"' + (maximum ? ' max="' + maximum + '"' : ""));
const amountForm = (form, label, maximum, button) => '<form class="input-form" data-form="' + form + '">' + decimal(label, "amount", "", maximum) + '<button class="btn primary">' + button + '</button></form>';

function renderAccount() {
  $("#account-label").className = "btn";
  $("#account-label").innerHTML = icon("wallet") + (state.connected ? "0x0000…2001" : "Connect wallet") + icon("chevron");
  $("#account-menu").innerHTML = link(icon("settings") + " Wallet & setup", activePage + "/setup", "") +
    link("Help & demo tools", activePage + "/help", "") +
    '<hr>' + action(state.connected ? "Disconnect wallet" : "Connect sample wallet", "wallet");
}
function treasury() {
  if (!state.connected) return heading("Treasury") + '<div class="table-shell empty"><h2>Connect a wallet</h2><p>Open the sample treasury to see its balances and fee sources.</p><div class="block">' + action("Connect sample wallet", "wallet", true) + '</div></div>';
  const pending = state.events.find(event => event.pending);
  return heading("Treasury") +
    '<section class="balance" aria-label="Payout vault"><div><div class="balance-label">' + mark("USDC", 19) + 'Claimable USDC</div>' +
    '<p class="balance-value">' + number.format(state.claimable) + ' <span>USDC</span></p><div class="balance-meta">' +
    (state.claimable > 0 ? link("Claim USDC", "treasury/claim", "btn primary") : '<p>Awaiting the next vault credit</p>') +
    '<small>Base payout vault</small></div></div><figure><figcaption class="muted">Vault credits · 7 days</figcaption><div class="spark"><canvas id="vault-chart" role="img" aria-label="Sample USDC credits to the Base vault over seven days"></canvas></div></figure></section>' +
    '<section class="block" aria-labelledby="fee-sources-title"><div class="block-head"><h2 id="fee-sources-title">Fee sources</h2>' +
    link(icon("route") + " View fee flow", "treasury/flow") + '</div><div class="table-shell"><table><thead><tr><th scope="col">Network</th><th class="wide" scope="col">Held in</th><th scope="col">Assets</th><th class="last" scope="col">Next action</th></tr></thead><tbody>' +
    Object.entries(sources).map(([key, source]) => '<tr><th scope="row"><a class="identity" href="#treasury/' + key + '">' + mark(key, 30) + '<span>' + source.label + '<small class="mobile-meta">' + source.holder + '</small></span></a></th><td class="wide muted">' + source.holder + '</td><td><div class="stack">' +
      source.assets.filter((symbol, index) => index === 0 || state.balances[key][symbol] > 0).map(symbol => '<span class="asset">' + mark(symbol, 16) + money(state.balances[key][symbol], symbol) + '</span>').join("") +
      '</div></td><td class="last">' + arrow(source.action, "treasury/" + key + "/" + (key === "base" ? "basket" : "deliver")) + '</td></tr>').join("") +
    '</tbody></table></div>' + (pending ? '<div class="pending">' + status("Delivery in progress", "progress") + '<span class="wide">' + routes[pending.source].from + ' → ' + routes[pending.source].to + '</span>' +
      arrow("Track delivery", "activity/receipt/" + pending.id) + '</div>' : "") + '</section>';
}
function buyerDecision() {
  const inventory = state.balances.base;
  const resale = inventory.WETH * 2990 + inventory.USDC;
  const net = resale - state.price - .022;
  if (!resale) return { label: "Waiting for fees", reason: "The Base jar has no WETH or USDC to sell.", resale, net };
  if (net < .05) return { label: "Waiting on price", reason: "Resale value is below the price, network cost, or minimum margin.", resale, net };
  return { label: "Ready for review", reason: "The basket meets the buyer’s minimum margin.", resale, net };
}
function treasuryDecision() {
  if (state.rule.paused) return { label: "Paused", reason: "Payout monitoring is paused." };
  if (state.claimable < state.rule.minimum) return { label: "Waiting on balance", reason: "The vault holds less than your " + money(state.rule.minimum) + " minimum." };
  return { label: "Ready for review", reason: "The vault meets the payout rule." };
}
function agentsPage() {
  if (!state.connected) return heading("Agents") + '<div class="table-shell empty"><p>Connect the sample wallet to review agent decisions.</p></div>';
  return heading("Agents", link("Ask Rex", "agents/rex", "btn")) + '<div class="table-shell" aria-label="Agent decisions">' +
    [["buyer", "Basket buyer", "basket", buyerDecision()], ["payout", "Treasury agent", "activity", treasuryDecision()]].map(([id, name, pictogram, verdict]) =>
      '<a class="agent-row" href="#agents/' + id + '"><div class="identity"><span class="agent-icon">' + icon(pictogram) + '</span><span><strong>' + name + '</strong><small>' + (checked[id] || "Checked 4 min ago") + '</small></span></div>' +
      '<div class="agent-verdict"><strong>' + verdict.label + '</strong><p>' + verdict.reason + '</p></div><span aria-hidden="true">' + icon("arrow") + '</span></a>').join("") + '</div>';
}
function activityPage() {
  const events = state.connected ? state.events.filter(event => filter === "all" || filter === event.network)
    .toSorted((a, b) => Number(Boolean(b.pending)) - Number(Boolean(a.pending)) || b.time - a.time) : [];
  const options = '<option value="all">All networks</option>' + Object.entries(sources).map(([key, item]) =>
    '<option value="' + key + '"' + (filter === key ? ' selected' : '') + '>' + item.label + '</option>').join("");
  return heading("Activity", '<select id="activity-network" aria-label="Filter by network">' + options + '</select>') +
    '<div class="table-shell">' + (events.length ? '<table><thead><tr><th scope="col">Transaction</th><th scope="col" class="wide">Network</th><th scope="col" class="amount">Amount</th><th scope="col" class="last">Status</th></tr></thead><tbody>' +
      events.map(event => '<tr><th scope="row"><a class="identity" href="#activity/receipt/' + event.id + '">' + mark(event.symbol, 29) + '<span>' + event.label + '<small>' + time.format(event.time) + ' UTC<span class="mobile-meta receipt-network"> · ' + sources[event.network].label + '</span></small></span></a></th>' +
        '<td class="wide"><span class="asset">' + mark(event.network, 18) + sources[event.network].label + '</span></td><td class="amount">' + money(event.amount, event.symbol) + '</td><td class="last">' +
        link(status(event.pending ? "In progress" : "Confirmed", event.pending ? "progress" : "complete"), "activity/receipt/" + event.id, "action-link") + '</td></tr>').join("") +
      '</tbody></table>' : '<p class="empty">' + (state.connected ? 'No sample receipts for this view.' : 'Connect the sample wallet to see receipts.') + '</p>') + '</div>';
}
function inventory(key) {
  return facts(sources[key].assets.map(symbol => ['<span class="asset">' + mark(symbol, 21) + symbol + '</span>', money(state.balances[key][symbol], symbol)]));
}
function sourceDetail(key) {
  const source = sources[key];
  const receipts = state.events.filter(event => event.kind === "fee" && event.network === key).slice(0, 3);
  return inventory(key) + '<div class="block-head"><h3>Fees collected</h3><div class="button-row period" aria-label="Chart period">' +
    [7, 30].map(days => '<button class="btn" type="button" data-period="' + days + '" aria-pressed="' + (period === days) + '">' + days + 'D</button>').join("") +
    '</div></div><div class="chart"><canvas id="fee-chart" role="img" aria-label="' + source.label + ' daily sample fees" tabindex="0"></canvas></div><output id="chart-point" aria-live="polite"></output>' +
    link(source.action, "treasury/" + key + "/" + (key === "base" ? "basket" : "deliver"), "btn primary") +
    '<details><summary>Source receipts</summary>' + (receipts.length ? receipts.map(event => '<p>' + link(money(event.amount, event.symbol) + " · " + day.format(event.time), "activity/receipt/" + event.id) + '</p>').join("") : '<p>No fees recorded.</p>') + '</details>' +
    (key === "base" ? '<details><summary>Assets to review</summary><p>Example tokens in a review jar awaiting a supported settlement route.</p>' +
      facts([["CHOKE", "3,200"], ["PAP", "1,450"]]) + '</details>' : "");
}

function basketTerms() {
  const resale = buyerDecision().resale;
  return inventory("base") + facts([["Estimated resale", money(resale)], ["Buyer pays", money(state.price)], ["Vault receives", money(state.price)]]);
}
function basketPanel() {
  return basketTerms() + '<div class="button-row">' + link("Open buyer page ↗", "buyer", "btn primary") + ' ' +
    link("Fee history", "treasury/base") + '</div>' +
    '<details><summary>Edit sale price</summary><form class="input-form" data-form="price">' + decimal("Sale price in USDC", "price", state.price) + '<button class="btn">Save price</button></form></details>';
}
function buyerPage() {
  const net = buyerDecision();
  return heading("Buy fee basket", arrow("Back to treasury", "treasury/base/basket")) + '<div class="buyer-sheet"><div class="identity">' +
    mark("base", 28) + '<div><h2>Base fee basket</h2><small>Sample seller · 0x0000…2001</small></div></div>' + basketTerms() +
    (net.resale ? '<p>The buyer receives the WETH and USDC shown above.</p>' +
      (state.connected ? link("Review purchase", "buyer/purchase", "btn primary") : action("Connect sample wallet", "wallet", true)) : '<p>This basket is empty.</p>') + '</div>';
}
function claimPanel() {
  if (!state.claimable) return '<p>The payout vault has no claimable balance.</p>';
  if (work.kind === "claim") return facts([["You receive", money(work.amount)], ["Destination", "Connected Base wallet"]]) + action("Confirm demo claim", "confirm-claim", true);
  return facts([["Available", money(state.claimable)], ["Destination", "Connected Base wallet"]]) + amountForm("claim", "Amount in USDC", state.claimable, "Review claim");
}
function deliveryPanel(key) {
  const source = sources[key];
  const route = routes[key];
  const balances = state.balances[key];
  const current = work.key === key ? work : {};
  const converting = key === "ethereum" && !balances.USDC;
  const balance = key === "base" ? state.baseWallet : balances[converting ? "WETH" : "USDC"];
  const preview = current.quote;
  const steps = '<ol class="workflow-steps" aria-label="Transfer steps">' +
    (key === "ethereum" ? '<li' + (converting ? ' aria-current="step"' : '') + '>Convert WETH</li>' : '') +
    '<li' + (converting ? '' : ' aria-current="step"') + '>Review delivery</li><li>Track receipt</li></ol>';
  if (current.loading) return steps + loading(converting ? "Quoting conversion" : "Checking delivery cost");
  const form = !balance ? '<p>There is no ' + (converting ? 'WETH' : 'USDC') + ' available on this route.</p>'
    : preview ? facts([[converting ? "Pay" : "Send", money(preview.amount, converting ? "WETH" : "USDC")],
      ["Est. fee", money(preview.fee)], ["Estimated receive", money(preview.receive)]]) +
      '<div class="button-row">' + action(converting ? "Confirm demo conversion" : "Confirm demo delivery", "confirm-delivery", true) +
      action("Edit amount", "edit-delivery") + '</div>'
    : amountForm("delivery", converting ? "WETH to convert" : "USDC to send", balance, converting ? "Get conversion quote" : "Review delivery");
  return steps + facts([[converting ? "From" : "Route", converting ? source.testnet : route.from + " → " + route.to],
    ["Available", money(balance, converting ? "WETH" : "USDC")],
    ["Destination", converting ? "Ethereum wallet" : route.to === "Base" ? "Base payout vault" : "Ethereum recipient"]]) +
    form + '<details><summary>Route details</summary><p class="hash">' + route.destination + '</p><p>' +
      (converting ? "Sample WETH / USDC conversion quote." : "USDC delivery via Circle CCTP in the demo.") + '</p></details>';
}

function receiptHash(event) {
  return "0x" + event.id.toString(16).padStart(64, "0");
}
function receiptPanel(event) {
  if (!event) return "<p>This receipt is unavailable in the current demo scenario.</p>";
  const route = event.source && routes[event.source];
  const stages = [["Source confirmed", true], ["Circle attestation", !event.pending], ["Destination credited", !event.pending]];
  return facts([["Amount", money(event.amount, event.symbol)], ["Network", sources[event.network].testnet],
    ["Status", event.pending ? "Waiting for attestation" : "Confirmed"], ["Recorded", time.format(event.time) + " UTC"]]) +
    (route ? '<h3>' + route.from + ' → ' + route.to + '</h3><ol class="movement">' + stages.map(([name, done]) =>
      '<li>' + (done ? icon("check") : '<i class="dot"></i>') + name + '</li>').join("") + '</ol>' : "") +
    '<details><summary>Receipt details & recovery</summary><p class="hash"><code>' + receiptHash(event) + '</code></p>' +
    action("Copy sample hash", "copy-receipt") + '<form class="input-form" data-form="recover">' +
    input("Sample receipt hash", "hash", "", 'spellcheck="false" pattern="0x[0-9a-fA-F]{64}" placeholder="0x…"') +
    '<button class="btn">Find receipt</button><p role="status" id="recover-result"></p></form></details>' +
    (event.pending ? action("Simulate destination credit", "complete-delivery", true) : "") +
    (event.kind === "claim" && state.baseWallet > 0 ? link("Send USDC to Ethereum", "treasury/base/deliver", "btn") : "");
}
const wirePaths = {
  base: ["M100 45 H225", "M225 45 C315 45 285 128 370 128"],
  ethereum: ["M100 128 H225", "M225 128 H370"],
  arc: ["M100 211 H225", "M225 211 C315 211 285 128 370 128"],
};
function flowPanel() {
  return '<div class="button-row" aria-label="Trace a fee source">' + Object.keys(sources).map(key =>
    '<button type="button" class="btn" data-trace="' + key + '" aria-pressed="' + (trace === key) + '">' + mark(key, 16) + sources[key].label + '</button>').join("") + '</div>' +
    '<figure class="trace"><svg viewBox="0 0 455 252" role="img" aria-label="Base, Ethereum and Arc fee routes into the Base USDC payout vault">' +
    Object.entries(wirePaths).map(([key, [deposit, payout]], index) => {
      const y = 45 + index * 83;
      const selected = key === trace ? "selected" : "";
      const holder = key === "base" ? "Fee jar" : "Wallet";
      return '<text x="12" y="' + (y + 4) + '">' + sources[key].label + '</text><path class="' + selected + '" d="' + deposit +
        '"></path><path class="needs-step ' + selected + '" d="' + payout + '"></path><circle cx="225" cy="' + y + '" r="5" fill="#baa7dc"/><text x="225" text-anchor="middle" y="' + (y + 23) + '">' + holder + '</text>';
    }).join("") + '<circle cx="371" cy="128" r="13" fill="#332842"/><text x="390" y="124">Base vault</text><text x="390" y="143">USDC</text>' +
    '<g id="flight" class="flight"><circle r="10" fill="#17131e" stroke="#c9adff"/><image href="../public/tokens/' + artwork[sources[trace].fee] + '" x="-8" y="-8" width="16" height="16" /><animateMotion id="flight-motion" begin="indefinite" dur="1.2s" path="' + wirePaths[trace][0] + '"></animateMotion></g></svg></figure>' +
    '<p class="flow-key">Solid lines show fee collection. Dashed lines show routes that require a sale, conversion, or delivery.</p>' +
    '<div class="button-row">' + action(icon("play") + " Replay sample fee", "replay") +
    link("Open " + sources[trace].label + " holdings", "treasury/" + trace) + '</div><p id="flow-status" role="status"></p>';
}
function agentPanel(id) {
  const buyer = id === "buyer";
  const decision = buyer ? buyerDecision() : treasuryDecision();
  return '<h3>' + decision.label + '</h3><p>' + decision.reason + '</p>' +
    (buyer ? facts([["Resale estimate", money(decision.resale)], ["Basket price", money(state.price)], ["Network costs", "0.022 USDC"],
      ["Minimum buyer margin", "0.05 USDC"], ["Estimated margin", money(decision.net)]])
      : facts([["Vault balance", money(state.claimable)], ["Minimum balance", money(state.rule.minimum)],
        ["Maximum per payout", money(state.rule.maximum)], ["Maximum cost", number.format(state.rule.cost) + "%"]])) +
    '<div class="button-row">' + action("Run check", "check-agent") + link("Ask Rex", "agents/rex/" + id, "btn") +
    (buyer ? link("Edit basket price", "treasury/base/basket") : "") + '</div>' +
    '<p id="check-status" role="status">' + (checked[id] || '') + '</p>' +
    (buyer ? "" : '<details><summary>Edit payout rule</summary><form class="input-form" data-form="rule">' +
      decimal("Minimum balance in USDC", "minimum", state.rule.minimum) + decimal("Maximum payout in USDC", "maximum", state.rule.maximum) +
      decimal("Maximum network cost (%)", "cost", state.rule.cost, 100) + '<button class="btn">Save rule</button><p id="rule-error" role="alert"></p></form>' +
      action(state.rule.paused ? "Resume monitoring" : "Pause monitoring", "pause-agent") + '</details>');
}
function rexPanel(id) {
  const prompts = id === "buyer" ? ["Why is the buyer waiting?", "What is the sale price?"]
    : id === "payout" ? ["Why is the payout waiting?", "What can I claim?"]
      : ["What can I claim?", "Why is the buyer waiting?", "Where is my delivery?"];
  return '<div class="rex-art" role="img" aria-label="Rex in the JarX basin"></div><p>' +
    (id ? "Reviewing the " + (id === "buyer" ? "basket buyer" : "treasury agent") + " decision." : "Ask about your sample treasury.") +
    '</p><div class="rex-log" id="rex-log" role="log" aria-label="Conversation">' + conversation.map(([question, answer]) =>
      '<p class="question">' + safe(question) + '</p><p>' + safe(answer) + '</p>').join("") + '</div><div class="button-row">' +
    prompts.map(prompt => '<button class="btn" type="button" data-prompt="' + prompt + '">' + prompt + '</button>').join("") +
    '</div><form class="input-form" data-form="rex">' + input("Ask about your treasury", "question", "", 'maxlength="240" placeholder="Ask about a fee, claim, or delivery…"') +
    '<button class="btn primary">Send</button></form>';
}
function setupPanel() {
  return facts([["Owner", demoAddress], ["Network", "Base Sepolia"], ["Settlement", "USDC"]]) +
    '<h3>Fee routing</h3><p class="hash"><code>' + jarAddress + '</code></p>' + action("Copy fee jar address", "copy-jar") +
    '<details><summary>Watch a public address</summary><form class="input-form" data-form="watch">' +
    '<label>Network<select name="network">' + Object.entries(sources).map(([key, source]) => '<option value="' + key + '">' + source.testnet + '</option>').join("") +
    '</select></label>' + input("Public address", "address", "", 'spellcheck="false" pattern="0x[0-9a-fA-F]{40}" placeholder="0x…"') +
    '<button class="btn">Save address</button></form></details>' +
    (state.saved.length ? facts(state.saved.map(item => [sources[item.network].label, safe(item.address)])) : "") +
    '<details><summary>Route diagnostics</summary><p>Base settles baskets in USDC. Ethereum requires WETH conversion. Arc delivers USDC directly.</p>' +
    facts([["Payout vault", vaultAddress], ["Settlement asset", "USDC"]]) + '</details>';
}
function helpPanel() {
  return '<p>Try a testnet swap, then find its fee in Treasury and its receipt in Activity.</p>' +
    link("Try a swap", activePage + "/swap", "btn primary") +
    '<details><summary>Preview other states</summary><div class="button-row">' + action("Sample balances", "scenario-sample") +
    action("Zero claimable", "scenario-zero") + action("Empty workspace", "scenario-empty") + '</div></details>';
}
function swapPanel() {
  const key = work.key || "base";
  const output = key === "arc" ? "EURC" : "USDC";
  const pay = key === "arc" ? "USDC" : "ETH";
  if (work.loading) return loading("Preparing sample quote");
  if (work.kind === "swap") return facts([["Pay", money(work.amount, pay)], ["Estimated receive", money(work.receive, output)],
    ["App fee", money(work.fee, sources[key].fee)], ["Fee destination", sources[key].holder]]) +
    '<div class="button-row">' + action("Confirm demo swap", "confirm-swap", true) + action("Edit quote", "edit-swap") + '</div>';
  return '<form class="input-form" data-form="swap"><label>Network<select name="network" id="swap-network">' +
    Object.entries(sources).map(([id, source]) => '<option value="' + id + '"' + (id === key ? ' selected' : '') + '>' + source.testnet + '</option>').join("") +
    '</select></label>' + decimal("Pay in " + pay, "amount", key === "arc" ? 10 : .001) +
    '<p>' + pay + ' → ' + output + ' · Fee goes to the ' + sources[key].holder.toLowerCase() + '.</p><button class="btn primary">Get quote</button></form>';
}
function panelView(page, [section, id]) {
  if (section === "help") return ["Workspace", "Help & demo tools", helpPanel()];
  if (section === "setup") return ["Workspace", "Wallet & setup", setupPanel()];
  if (!state.connected) return ["Workspace", "Connect wallet", action("Connect sample wallet", "wallet", true)];
  if (section === "swap") return ["Demo tools", "Swap demo", swapPanel()];
  if (page === "treasury") {
    if (section === "claim") return ["Base payout vault", "Claim USDC", claimPanel()];
    if (section === "flow") return ["Fee sources", "Fee flow", flowPanel()];
    if (section === "base" && id === "basket") return ["Base Sepolia", "Basket sale", basketPanel()];
    if (Object.hasOwn(sources, section)) {
      if (id === "deliver") return [sources[section].testnet, section === "ethereum" && !state.balances.ethereum.USDC ? "Convert & deliver" : "Deliver USDC", deliveryPanel(section)];
      return ["Fee sources", sources[section].label + " holdings", sourceDetail(section) +
        (section === "base" ? '<p>' + link("Send claimed USDC to Ethereum", "treasury/base/deliver") + '</p>' : "")];
    }
  }
  if (page === "agents") {
    if (section === "rex") return ["Agents", "Ask Rex", rexPanel(id)];
    if (section === "buyer" || section === "payout") return ["Agent decision", section === "buyer" ? "Basket buyer" : "Treasury agent", agentPanel(section)];
  }
  if (page === "activity" && section === "receipt") {
    const event = state.events.find(item => item.id === Number(id));
    return ["Activity", event?.label || "Receipt", receiptPanel(event)];
  }
  if (page === "buyer" && section === "purchase") return ["Base fee basket", "Review purchase", basketTerms() +
    (buyerDecision().resale ? action("Confirm demo purchase", "confirm-purchase", true) : "<p>This basket is empty.</p>")];
  return null;
}

const pageViews = { treasury, agents: agentsPage, activity: activityPage, buyer: buyerPage };
function parseLocation() {
  const [page, ...parts] = location.hash.slice(1).split("/");
  return Object.hasOwn(pageViews, page) ? { page, parts } : { page: "treasury", parts: [] };
}
function renderPage(page) {
  if (spark) { spark.destroy(); spark = null; }
  content.innerHTML = pageViews[page]();
  document.title = content.querySelector("h1").textContent + " · JarX prototype";
  for (const item of $("#navigation").querySelectorAll("a")) {
    if (item.hash === "#" + page) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  if ($("#vault-chart")) drawVault();
}
function renderLocation() {
  const wasInitialized = Boolean(activePage);
  if (location.hash === "#content") return;
  const { page, parts } = parseLocation();
  const nextKey = parts.join("/");
  const pageChanged = page !== activePage;
  const panelChanged = pageChanged || nextKey !== activePanel;
  if (panelChanged) {
    if (!panel.open) openedFrom = document.activeElement;
    work = {};
  }
  activePage = page;
  activePanel = nextKey;
  if (pageChanged) {
    renderPage(page);
    window.scrollTo(0, 0);
  }
  renderAccount();
  $("#account").open = false;
  const wasOpen = panel.open;
  renderPanel(page, parts, panelChanged);
  if (!panel.open && (pageChanged || wasOpen)) {
    if (!pageChanged && openedFrom?.isConnected) openedFrom.focus({ preventScroll: true });
    else if (wasInitialized) content.querySelector("h1")?.focus({ preventScroll: true });
    openedFrom = null;
  }
}
function renderPanel(page, parts, focus = false) {
  const view = parts.length ? panelView(page, parts) : null;
  if (chart) { chart.destroy(); chart = null; }
  clearTimeout(replayTimer);
  if (!view) {
    if (panel.open) panel.close();
    return;
  }
  const [context, title, body] = view;
  $("#panel-context").textContent = context;
  $("#panel-title").textContent = title;
  detail.innerHTML = body;
  if (!panel.open) panel.showModal();
  if (focus) {
    panel.scrollTop = 0;
    $("#panel-title").focus({ preventScroll: true });
  }
  if ($("#fee-chart")) drawFees(parts[0]);
}
function rerender(focus = true) {
  const { page, parts } = parseLocation();
  renderPage(page);
  renderAccount();
  renderPanel(page, parts, focus);
}
function navigate(hash) {
  if (location.hash !== "#" + hash) location.hash = hash;
  else renderLocation();
}
function closeDetails() {
  window.history.replaceState(null, "", "#" + activePage);
  renderLocation();
}
function notify(message) {
  $("#toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("#toast").textContent = ""; }, 3200);
}
function addEvent(event) {
  const id = Math.max(0, ...state.events.map(item => item.id)) + 1;
  state.events.unshift({ ...event, id, time: Date.now() });
  return id;
}
function recordAndOpen(event) {
  const id = addEvent(event);
  filter = "all";
  if (activePage === "activity") renderPage("activity");
  navigate("activity/receipt/" + id);
}
function round(amount) { return Number(amount.toFixed(8)); }
function addBalance(key, symbol, qty) {
  state.balances[key][symbol] = round(state.balances[key][symbol] + qty);
}

function drawVault() {
  const values = state.scenario === "empty" ? Array(7).fill(0) : [2, 5.3, 2.4, 7.6, 5.2, 11.5, 24.75];
  spark = new Chart($("#vault-chart"), {
    type: "line",
    data: { labels: labels(7), datasets: [{ data: values, fill: true, borderColor: "#c3a5fb", backgroundColor: "#b198e42c", tension: .22, pointRadius: 0 }] },
    options: { animation: false, responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { display: false }, y: { display: false, beginAtZero: true } } },
  });
}
function labels(count) {
  return Array.from({ length: count }, (_, position) => day.format(Date.now() - (count - 1 - position) * 86_400_000));
}
function drawFees(key) {
  const canvas = $("#fee-chart");
  const dates = labels(period);
  const amounts = dates.map((_, index) => state.scenario === "empty" ? 0 : historyFees[key][(index + 7 - period % 7) % 7] * (index < period - 7 ? .65 : 1));
  let selected = amounts.length - 1;
  const updatePoint = index => {
    selected = index;
    $("#chart-point").textContent = dates[index] + " · " + money(amounts[index], sources[key].fee);
  };
  chart = new Chart(canvas, {
    type: "bar",
    data: { labels: dates, datasets: [{ data: amounts, backgroundColor: "#b39ae8", hoverBackgroundColor: "#dac7ff", borderRadius: 3 }] },
    options: { animation: false, responsive: true, maintainAspectRatio: false,
      onHover: (_, items) => { if (items.length) updatePoint(items[0].index); },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: item => money(item.raw, sources[key].fee) } } },
      scales: { x: { grid: { display: false }, ticks: { color: "#aaa8b2", maxTicksLimit: 6 } },
        y: { beginAtZero: true, grid: { color: "#303037" }, ticks: { color: "#aaa8b2", maxTicksLimit: 4, callback: value => number.format(value) } } } },
  });
  updatePoint(selected);
  canvas.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    updatePoint(Math.max(0, Math.min(amounts.length - 1, selected + (event.key === "ArrowLeft" ? -1 : 1))));
    chart.setActiveElements([{ datasetIndex: 0, index: selected }]);
    chart.update();
  });
}

function reply(question) {
  const query = question.toLowerCase();
  const { parts } = parseLocation();
  let answer;
  if (/claim|vault balance/.test(query)) answer = "Your Base vault has " + money(state.claimable) + " available to claim.";
  else if (/delivery|transfer|bridge/.test(query)) {
    const event = state.events.find(item => item.pending);
    answer = event ? money(event.amount) + " is waiting for Circle’s attestation on the " + routes[event.source].from + " to " + routes[event.source].to + " route." : "There are no pending deliveries.";
  } else if (/payout|minimum/.test(query) || parts[1] === "payout") answer = treasuryDecision().reason;
  else if (/price|buyer|basket|waiting/.test(query) || parts[1] === "buyer") answer = buyerDecision().reason + " The current asking price is " + money(state.price) + ".";
  else answer = "Ask me about the Base vault balance, the buyer’s decision, or a pending delivery.";
  conversation.push([question, answer]);
  const log = $("#rex-log");
  for (const [value, className] of [[question, "question"], [answer, ""]]) {
    const message = document.createElement("p");
    message.className = className;
    message.textContent = value;
    log.append(message);
  }
  log.scrollTop = log.scrollHeight;
}

const commands = {
  close: closeDetails,
  wallet() {
    state.connected = !state.connected;
    $("#account").open = false;
    if (!state.connected && panel.open) closeDetails();
    rerender(false);
    $("#account-label").focus({ preventScroll: true });
    notify(state.connected ? "Sample wallet connected." : "Sample wallet disconnected.");
  },
  "confirm-claim"() {
    const amount = work.amount;
    if (!amount || amount > state.claimable) return;
    state.claimable = round(state.claimable - amount);
    state.baseWallet = round(state.baseWallet + amount);
    recordAndOpen({ label: "Vault claim", kind: "claim", network: "base", amount, symbol: "USDC" });
  },
  "confirm-purchase"() {
    if (!buyerDecision().resale) return;
    state.balances.base = { WETH: 0, USDC: 0 };
    state.claimable = round(state.claimable + state.price);
    recordAndOpen({ label: "Basket payment", kind: "basket", network: "base", amount: state.price, symbol: "USDC" });
  },
  "edit-delivery"() { work = {}; rerender(); },
  "edit-swap"() { work = { key: work.key }; rerender(); },
  "confirm-delivery"() {
    const { key, quote } = work;
    if (!quote) return;
    if (quote.converting) {
      addBalance(key, "WETH", -quote.amount);
      addBalance(key, "USDC", quote.receive);
      addEvent({ label: "Fee conversion", kind: "conversion", network: key, amount: quote.receive, symbol: "USDC" });
      work = {};
      rerender();
      return;
    }
    if (key === "base") state.baseWallet = round(state.baseWallet - quote.amount);
    else addBalance(key, "USDC", -quote.amount);
    recordAndOpen({ label: "USDC delivery", kind: "delivery", source: key, network: key,
      amount: quote.amount, receive: quote.receive, symbol: "USDC", pending: true });
  },
  "complete-delivery"() {
    const event = selectedReceipt();
    if (!event?.pending) return;
    event.pending = false;
    if (routes[event.source].to === "Base") state.claimable = round(state.claimable + (event.receive ?? event.amount - .04));
    rerender();
  },
  "confirm-swap"() {
    if (work.kind !== "swap") return;
    const { key, fee } = work;
    addBalance(key, sources[key].fee, fee);
    recordAndOpen({ label: "Swap fee", kind: "fee", network: key, amount: fee, symbol: sources[key].fee });
  },
  "check-agent"() { checked[parseLocation().parts[0]] = "Checked just now"; rerender(); },
  "pause-agent"() { state.rule.paused = !state.rule.paused; rerender(); },
  "copy-jar"() { void copy(jarAddress); },
  "copy-receipt"() { const event = selectedReceipt(); if (event) void copy(receiptHash(event)); },
  replay() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      $("#flow-status").textContent = "Reduced motion is on. The highlighted line shows the selected fee route.";
      return;
    }
    clearTimeout(replayTimer);
    const token = $("#flight");
    token.classList.add("running");
    $("#flight-motion").beginElement();
    replayTimer = setTimeout(() => token.classList.remove("running"), 1200);
  },
};
function selectedReceipt() { return state.events.find(event => event.id === Number(parseLocation().parts[1])); }
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    const status = document.createElement("p");
    status.role = "status";
    status.textContent = "Copied to clipboard.";
    detail.querySelector(".copy-feedback")?.remove();
    status.className = "copy-feedback";
    detail.append(status);
  } catch { notify("Select the displayed address or hash to copy it."); }
}
function startQuote(quote) {
  const hash = location.hash;
  const request = { key: quote.key, loading: true };
  work = request;
  rerender();
  setTimeout(() => {
    if (location.hash !== hash || work !== request) return;
    work = quote;
    rerender();
  }, 470);
}
const forms = {
  claim(values) {
    work = { kind: "claim", amount: Number(values.get("amount")) };
    rerender();
  },
  delivery(values) {
    const key = parseLocation().parts[0];
    const amount = Number(values.get("amount"));
    const converting = key === "ethereum" && !state.balances.ethereum.USDC;
    const fee = converting ? .018 : Math.min(amount * .02, .045);
    const receive = round((converting ? amount * 2990 : amount) - fee);
    if (receive <= 0) {
      let hint = $("#quote-error");
      if (!hint) {
        hint = document.createElement("p");
        hint.role = "alert";
        hint.id = "quote-error";
        detail.querySelector("form").append(hint);
      }
      hint.textContent = "Increase the amount to cover the estimated fee.";
      return;
    }
    startQuote({ key, quote: { amount, fee, receive, converting } });
  },
  swap(values) {
    const key = values.get("network");
    const amount = Number(values.get("amount"));
    startQuote({ key, amount, kind: "swap", receive: round(amount * (key === "arc" ? .996 : 2980)), fee: round(amount * .002) });
  },
  price(values) {
    state.price = Number(values.get("price"));
    rerender();
    const message = document.createElement("p");
    message.role = "status";
    message.textContent = "Sample sale price saved.";
    detail.append(message);
  },
  rule(values) {
    const minimum = Number(values.get("minimum"));
    const maximum = Number(values.get("maximum"));
    if (maximum < minimum) {
      $("#rule-error").textContent = "Set the maximum equal to or above the minimum.";
      return;
    }
    state.rule = { minimum, maximum, cost: Number(values.get("cost")), paused: state.rule.paused };
    checked.payout = "Payout rule saved.";
    rerender();
  },
  rex(values, form) {
    const question = String(values.get("question")).trim();
    if (question) reply(question);
    form.reset();
  },
  recover(values) {
    const match = state.events.find(event => receiptHash(event) === String(values.get("hash")).toLowerCase());
    if (match && match === selectedReceipt()) $("#recover-result").textContent = "Sample receipt found.";
    else if (match) navigate("activity/receipt/" + match.id);
    else $("#recover-result").textContent = "No matching receipt. Try the sample hash above.";
  },
  watch(values) {
    const network = values.get("network");
    const address = values.get("address").toLowerCase();
    if (!state.saved.some(item => item.network === network && item.address === address)) state.saved.push({ network, address });
    rerender();
  },
};
document.addEventListener("click", event => {
  const control = event.target.closest("button");
  if (!control) {
    if (!event.target.closest("#account")) $("#account").open = false;
    return;
  }
  const { action: name, prompt, period: days, trace: source } = control.dataset;
  if (name?.startsWith("scenario-")) {
    reset(name.slice(9));
    closeDetails();
    rerender(false);
    notify("Demo scenario loaded.");
  } else if (Object.hasOwn(commands, name)) commands[name]();
  else if (prompt) reply(prompt);
  else if (days) {
    period = Number(days);
    const { page, parts } = parseLocation();
    renderPanel(page, parts);
    detail.querySelector('[data-period="' + days + '"]').focus();
  } else if (source) {
    trace = source;
    renderPanel("treasury", ["flow"]);
    detail.querySelector('[data-trace="' + source + '"]').focus();
  }
});
document.addEventListener("submit", event => {
  const form = event.target;
  const handler = forms[form.dataset.form];
  if (!handler) return;
  event.preventDefault();
  handler(new FormData(form), form);
});
document.addEventListener("change", event => {
  if (event.target.id === "activity-network") {
    filter = event.target.value;
    renderPage("activity");
    $("#activity-network").focus();
  }
  if (event.target.id === "swap-network") {
    work = { key: event.target.value };
    renderPanel(activePage, ["swap"]);
    $("#swap-network").focus();
  }
});
panel.addEventListener("cancel", event => { event.preventDefault(); closeDetails(); });
$("#account").addEventListener("keydown", event => {
  if (event.key === "Escape") { $("#account").open = false; $("#account-label").focus(); }
});
$(".skip").addEventListener("click", event => {
  event.preventDefault();
  content.focus();
});
window.addEventListener("hashchange", renderLocation);
for (const element of document.querySelectorAll("[data-icon]")) element.insertAdjacentHTML("afterbegin", icon(element.dataset.icon));
reset();
renderLocation();
