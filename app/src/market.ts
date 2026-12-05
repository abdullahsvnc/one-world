// World Market: sell world items for MON. A registered game like any other: it earns 2.5% of the
// sales it brings, the same as any third-party game could.
import { formatEther } from "viem";
import { act, CONFIG, ensureGas, mountHud, playerMarket, playerWorld, short, toast } from "./common";
import { ITEM_NAMES, revertReason, type Inventory } from "../../sdk/world";
import { MARKET_ITEMS, NO_GAME, type MarketListing } from "../../sdk/market";

const ICON = ["🪙", "⛓", "🪵", "🗡", "⛏"];
const KEY: (keyof Inventory)[] = ["gold", "iron", "wood", "sword", "pickaxe"];
const GAS_BUFFER = 20_000_000_000_000_000n; // 0.02 MON kept for gas
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mon = (wei: bigint) => {
  const s = formatEther(wei);
  return s.includes(".") ? s.replace(/(\.\d*?[1-9])0+$/, "$1") : s;
};

const world = playerWorld();
const market = playerMarket(world);
const gameId = Number.isFinite(CONFIG.marketGameId) ? CONFIG.marketGameId : NO_GAME;
const refreshHud = mountHud(world, $("hud"));
ensureGas(world).catch((e) => toast(String(e), true));

let tab: number = MARKET_ITEMS[0];
let inv: Inventory | undefined;
let balance = 0n;

async function refreshMe() {
  [inv, balance] = await Promise.all([world.read.inventory(), world.read.nativeBalance()]);
  $("mon").textContent = `◆ ${mon(balance)} MON`;
  const it = Number($<HTMLSelectElement>("sItem").value);
  $("sHave").textContent = `you have ${inv[KEY[it]]}`;
}

/* ───────── tabs + listings ───────── */

for (const it of MARKET_ITEMS) {
  const b = document.createElement("button");
  b.textContent = `${ICON[it]} ${ITEM_NAMES[it]}`;
  b.onclick = () => { tab = it; lastSig = ""; renderTabs(); refreshListings(); };
  b.dataset.item = String(it);
  $("tabs").appendChild(b);
  const o = document.createElement("option");
  o.value = String(it);
  o.textContent = `${ICON[it]} ${ITEM_NAMES[it]}`;
  $("sItem").appendChild(o);
}
function renderTabs() {
  $("tabs").querySelectorAll("button").forEach((b) => b.classList.toggle("on", Number(b.dataset.item) === tab));
}
renderTabs();

let lastSig = "";
async function refreshListings() {
  const list = await market.read.listings(tab).catch(() => [] as MarketListing[]);
  const sig = JSON.stringify(list.map((l) => [l.id, l.remaining]));
  if (sig === lastSig) return; // re-render only on change, so inputs keep their values
  lastSig = sig;
  const body = $("listings");
  body.innerHTML = list.length
    ? ""
    : `<tr><td colspan="6" class="dim">No ${ITEM_NAMES[tab].toLowerCase()} for sale yet. Make some and list it.</td></tr>`;
  for (const l of list.slice(0, 30)) {
    const own = l.seller.toLowerCase() === world.player?.toLowerCase();
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${ICON[l.item]} ${ITEM_NAMES[l.item]}</td><td class="dim">${own ? "you" : short(l.seller)}</td>
      <td>${l.remaining}</td><td class="mon">${mon(l.price)} MON</td>
      <td><input type="number" min="1" max="${l.remaining}" value="${Math.min(l.remaining, 5)}" /></td><td><button>Buy</button></td>`;
    const input = tr.querySelector("input")!;
    tr.querySelector("button")!.onclick = () => buy(l, Number(input.value));
    body.appendChild(tr);
  }
}

async function buy(l: MarketListing, n: number) {
  if (!(n >= 1 && n <= l.remaining && Number.isInteger(n))) return toast(`Enter an amount from 1 to ${l.remaining}`, true);
  const cost = BigInt(n) * l.price;
  balance = await world.read.nativeBalance();
  if (cost + GAS_BUFFER > balance) {
    return toast(CONFIG.chain === "monad" ? "Not enough MON. Get some from the faucet." : "Not enough MON.", true);
  }
  const ok = await act("Buy", () => market.buy(l.id, n, l.price, gameId), refreshAll);
  if (ok) toast(`Bought ${n} ${ITEM_NAMES[l.item].toLowerCase()} for ${mon(cost)} MON`);
  else { lastSig = ""; refreshListings(); }
}

/* ───────── sell ───────── */

$("sItem").onchange = () => refreshMe();
$("sAll").onclick = () => {
  const it = Number($<HTMLSelectElement>("sItem").value);
  if (inv) $<HTMLInputElement>("sAmt").value = String(inv[KEY[it]]);
};
$("sList").onclick = async () => {
  const it = Number($<HTMLSelectElement>("sItem").value);
  const amt = Number($<HTMLInputElement>("sAmt").value);
  const price = $<HTMLInputElement>("sPrice").value;
  if (!(amt >= 1 && Number.isInteger(amt))) return toast("Enter an amount above 0", true);
  if (inv && amt > inv[KEY[it]]) return toast(`You have only ${inv[KEY[it]]}`, true);
  let call;
  try { call = market.list(it, amt, price); } catch (e) { return toast(revertReason(e), true); }
  const ok = await act("List", () => call, refreshAll);
  if (ok) { toast(`Listed ${amt} ${ITEM_NAMES[it].toLowerCase()} at ${price} MON each`); tab = it; renderTabs(); }
};

/* ───────── my listings + payout ───────── */

async function refreshMine() {
  const [mine, owed] = await Promise.all([market.read.myListings(), market.read.owed()]);
  const body = $("mine");
  body.innerHTML = mine.length ? "" : `<tr><td class="dim">Nothing listed.</td></tr>`;
  for (const l of mine) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>#${l.id}</td><td>${ICON[l.item]} ${l.remaining} left</td><td class="mon">${mon(l.price)} MON</td><td><button>Cancel</button></td>`;
    tr.querySelector("button")!.onclick = () =>
      act("Cancel", () => market.cancel(l.id), refreshAll).then((ok) => ok && toast("Items returned to you"));
    body.appendChild(tr);
  }
  $("payout").hidden = owed === 0n;
  $("owed").textContent = `${mon(owed)} MON`;
}
$("withdraw").onclick = () => act("Withdraw", () => market.withdraw(), refreshAll).then((ok) => ok && toast("MON sent to your wallet"));

/* ───────── developer earnings (public) ───────── */

async function refreshDevs() {
  const rows = await market.read.devEarnings(CONFIG.marketBlock).catch(() => []);
  $("devs").innerHTML = rows.length
    ? rows.map((r) => `<tr><td>${esc(r.name)}${r.gameId === gameId ? ' <span class="dim">(this page)</span>' : ""}</td>
        <td class="dim" title="${r.developer}">${short(r.developer)}</td><td>${r.sales}</td><td class="mon">${mon(r.earned)} MON</td></tr>`).join("")
    : `<tr><td colspan="4" class="dim">No games registered yet.</td></tr>`;
}

/* ───────── live feed ───────── */

const games = new Map<number, string>();
world.read.games().then((gs) => gs.forEach((g) => games.set(g.id, g.name))).catch(() => {});
market.watch((logs) => {
  const feed = $("feed");
  feed.querySelector(".empty")?.remove();
  for (const l of logs) {
    let text = "";
    if (l.eventName === "Bought") {
      const via = games.get(Number(l.args.gameId));
      text = `${short(l.args.buyer)} bought ${l.args.amount} for ${mon(l.args.cost)} MON${via ? ` · via ${esc(via)}` : ""}`;
    } else if (l.eventName === "Listed") {
      text = `${short(l.args.seller)} listed ${l.args.amount} ${ITEM_NAMES[Number(l.args.item)].toLowerCase()} at ${mon(l.args.pricePerUnit)} MON`;
    } else continue;
    const d = document.createElement("div");
    d.innerHTML = text;
    feed.prepend(d);
  }
  lastSig = "";
  refreshAll();
}, CONFIG.marketBlock);

function refreshAll() {
  refreshHud();
  refreshMe().catch(() => {});
  refreshListings();
  refreshMine().catch(() => {});
  refreshDevs();
}
refreshAll();
setInterval(() => { refreshMe().catch(() => {}); refreshListings(); refreshMine().catch(() => {}); }, 3000);
setInterval(refreshDevs, 10000);
