const featured = ["USDT", "WETH", "USDC", "UNI", "SHIB"];
const tokenList = document.getElementById("tokens");
const extraList = document.getElementById("others");
const more = document.getElementById("more");
const buttons = new Map();

function showToken(token) {
  for (const [address, button] of buttons) {
    button.setAttribute("aria-pressed", String(address === token.address));
  }
  const title = token.symbol + (token.selected ? " · Included in release" : " · Omitted from release");
  const deposits = token.count + (token.count === 1 ? " sampled deposit" : " sampled deposits");
  let detail = deposits + ". The release names this token contract in its asset list.";
  if (!token.selected) {
    detail = deposits + ". This release did not request this token from the jar.";
  } else if (token.symbol === "USDT") {
    detail = deposits + ". Log 291 shows the jar transferring 2,943.300174 USDT to the searcher.";
  } else if (token.symbol === "USDG") {
    detail = deposits + ". USDG appears in the released basket and also serves as payment. Log 289 identifies the transfer to the app’s recipient.";
  }
  document.getElementById("token-title").textContent = title;
  document.getElementById("token-info").textContent = detail;
  document.getElementById("token-link").href = "https://etherscan.io/token/" + token.address;
  document.dispatchEvent(new CustomEvent("jarx:asset", {detail: {symbol: token.symbol}}));
}
function addToken(token, list) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = token.symbol;
  button.addEventListener("click", () => showToken(token));
  buttons.set(token.address, button);
  list.append(button);
}
for (const symbol of featured) {
  addToken(sampleTokens.find(token => token.symbol === symbol), tokenList);
}
for (const token of sampleTokens) {
  if (!featured.includes(token.symbol)) addToken(token, extraList);
}
function labelMore() {
  more.querySelector("summary").textContent = (more.open ? "Hide " : "Show ") + extraList.childElementCount + " other tokens";
}
more.addEventListener("toggle", labelMore);
labelMore();
showToken(sampleTokens.find(token => token.symbol === featured[0]));

const deposits = document.getElementById("deposit-map");
const tooltip = document.getElementById("map-hover");
let selectedDeposit = 0;
function selectDeposit(index) {
  const previous = deposits.children[selectedDeposit];
  if (previous) {previous.tabIndex = -1; previous.setAttribute("aria-pressed", "false");}
  selectedDeposit = index;
  const item = sampleDeposits[index];
  const button = deposits.children[index];
  button.tabIndex = 0;
  button.setAttribute("aria-pressed", "true");
  document.getElementById("map-sum").textContent = item.amount + " " + item.symbol;
  document.getElementById("map-result").textContent = (item.included ? "Token included" : "Token omitted") + " · Deposit log " + item.log;
  document.getElementById("map-source").href = "https://etherscan.io/tx/" + item.tx + "#eventlog";
}
sampleDeposits.forEach((item,index) => {
  const button = document.createElement("button");
  const label = item.symbol + " · " + (item.included ? "Included" : "Omitted");
  button.type = "button";
  button.className = item.included ? "included" : "omitted";
  button.setAttribute("aria-label", "Deposit " + (index+1) + ", " + item.amount + " " + label);
  button.setAttribute("aria-pressed", "false");
  button.tabIndex = -1;
  button.addEventListener("click", () => selectDeposit(index));
  button.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse") return;
    const rect = deposits.getBoundingClientRect();
    tooltip.textContent = label;
    tooltip.hidden = false;
    const margin = Math.min(tooltip.offsetWidth / 2, rect.width / 2);
    tooltip.style.left = Math.min(Math.max(event.clientX-rect.left,margin),rect.width-margin) + "px";
    tooltip.style.top = (event.clientY-rect.top-8) + "px";
  });
  deposits.append(button);
});
deposits.addEventListener("pointerleave", () => {tooltip.hidden = true;});
selectDeposit(0);
deposits.addEventListener("keydown", event => {
  const offsets = {ArrowLeft:-1,ArrowRight:1,ArrowDown:10,ArrowUp:-10,Home:-Infinity,End:Infinity};
  if (!Object.hasOwn(offsets, event.key)) return;
  event.preventDefault();
  const target = Math.max(0,Math.min(sampleDeposits.length-1,selectedDeposit + offsets[event.key]));
  selectDeposit(target);
  deposits.children[target].focus();
});

const caseTabs = Array.from(document.querySelectorAll(".case-nav button"));
function activateCase(active) {
  for (const tab of caseTabs) {
    const selected = tab === active;
    tab.tabIndex = selected ? 0 : -1;
    tab.setAttribute("aria-selected", String(selected));
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  document.dispatchEvent(new CustomEvent("jarx:step", {detail: active.id.slice(4)}));
}
for (const [i,tab] of caseTabs.entries()) {
  tab.addEventListener("click", () => activateCase(tab));
  tab.addEventListener("keydown", event => {
    const directions = {ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1};
    let target;
    if (Object.hasOwn(directions,event.key)) target = (i+directions[event.key]+caseTabs.length)%caseTabs.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = caseTabs.length-1;
    else return;
    event.preventDefault();
    activateCase(caseTabs[target]);
    caseTabs[target].focus();
  });
}
const compactTabs = matchMedia("(max-width:760px)");
function orientTabs() {
  caseTabs[0].parentElement.setAttribute("aria-orientation", compactTabs.matches ? "horizontal" : "vertical");
}
orientTabs();
compactTabs.addEventListener("change",orientTabs);
