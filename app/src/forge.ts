// Forge It: a small smithing game over the world's crafting and market.
//
// Chain calls (the only ones), all of them batched because Monad bills per transaction:
//   read.openOffers(IRON | WOOD | SWORD)   cheapest first
//   buy(offerId, n)                        ONE tx per offer, never one per click
//   craft(item, times)                     ONE tx forges all N items
//   createOffer(item, amount, price)       list the result
//   read.inventory()
// The anvil, sparks and timing bar are cosmetic: they change the style score and nothing else.
import { decodeEventLog, type TransactionReceipt } from "viem";
import { ensureGas, mountHud, playerWorld, short, toast } from "./common";
import { Item, ITEM_NAMES, RULES, revertReason, worldAbi, type Inventory } from "../../sdk/world";
import { createForgeScene } from "./forge3d";

const $ = (id: string) => document.getElementById(id)!;
const world = playerWorld();
const refreshHud = mountHud(world, $("hud"));
ensureGas(world).catch((e) => toast(String(e), true));

/* ───────────────────────── sound (WebAudio, no files) ───────────────────────── */

let actx: AudioContext | null = null;
let muted = false;
let gesture = false;
const lastPlay: Record<string, number> = {};
function audio() {
  if (!gesture) return null;
  if (!actx) { try { actx = new AudioContext(); } catch { return null; } }
  if (actx.state === "suspended") actx.resume();
  return actx;
}
function tone(name: string, f: number, dur: number, type: OscillatorType, vol: number, slide = 0, gapMs = 35) {
  const now = performance.now();
  if (muted || now - (lastPlay[name] ?? 0) < gapMs) return;
  const a = audio();
  if (!a) return;
  lastPlay[name] = now;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, a.currentTime);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), a.currentTime + dur);
  g.gain.setValueAtTime(vol, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  o.connect(g).connect(a.destination);
  o.start();
  o.stop(a.currentTime + dur);
}
function noise(name: string, dur: number, vol: number, gapMs = 60, highpass = 0) {
  const now = performance.now();
  if (muted || now - (lastPlay[name] ?? 0) < gapMs) return;
  const a = audio();
  if (!a) return;
  lastPlay[name] = now;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = a.createBufferSource(), g = a.createGain();
  s.buffer = buf;
  g.gain.value = vol;
  if (highpass) { const f = a.createBiquadFilter(); f.type = "highpass"; f.frequency.value = highpass; s.connect(f).connect(g); } else s.connect(g);
  g.connect(a.destination);
  s.start();
}
const sfx = {
  clang: (p: number) => { tone("clang1", 1080, 0.32, "triangle", 0.07, -140, 30); tone("clang2", 1710 + p * 90, 0.22, "square", 0.025, -200, 30); noise("clangn", 0.05, 0.1, 30, 2500); if (p > 1.3) tone("ping", 2600, 0.5, "sine", 0.05, -400, 60); },
  thud: () => { tone("thud", 130, 0.14, "sine", 0.09, -60, 40); noise("thudn", 0.06, 0.05, 40); },
  hiss: () => { noise("hiss", 0.9, 0.1, 300, 3500); tone("hiss2", 500, 0.5, "sawtooth", 0.015, -380, 300); },
  coin: () => { tone("coin1", 988, 0.09, "square", 0.045, 0, 60); setTimeout(() => tone("coin2", 1319, 0.24, "square", 0.045, 0, 60), 80); },
  done: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone("done" + i, f, 0.25, "triangle", 0.07, 0, 50), i * 110)),
};

/* ───────────────────────── scene + state ───────────────────────── */

const canvas = $("c") as HTMLCanvasElement;
const scene = createForgeScene(canvas);

type Kind = "sword" | "pickaxe";
const ITEM_ID: Record<Kind, number> = { sword: Item.SWORD, pickaxe: Item.PICKAXE };
const RECIPE: Record<Kind, { iron: number; wood: number }> = {
  sword: { iron: RULES.SWORD_IRON, wood: RULES.SWORD_WOOD },
  pickaxe: { iron: RULES.PICKAXE_IRON, wood: RULES.PICKAXE_WOOD },
};
type Offer = { id: number; seller: string; item: number; amount: number; price: number };

let inv: Inventory = { gold: 0, iron: 0, wood: 0, sword: 0, pickaxe: 0 };
// A wallet that has never sent a transaction is not "joined" yet: its first tx (any buy) grants the starter gold
// BEFORE the payment moves, so a brand new player can already afford a purchase. Count that gold in the plan.
let joined = true, starterLeft = 0;
const starterGrant = () => (joined ? 0 : Math.min(RULES.STARTER_GOLD, starterLeft));
const spendable = () => inv.gold + starterGrant();
let ironOffers: Offer[] = [], woodOffers: Offer[] = [], swordOffers: Offer[] = [];
let kind: Kind = "sword";
let qty = 1;
let busy = false;
let working = false; // the forge tx is in flight: the smith keeps hammering for show

const FRIENDLY: Record<string, string> = {
  InsufficientBalance: "Not enough materials or gold.",
  OfferEmpty: "That offer just sold out.",
  BadAmount: "That amount is not available any more.",
  NotEnoughEnergy: "Not enough energy.",
};
/** Runs one chain action and returns its receipt (null after a toast on failure). */
async function tx(label: string, fn: () => Promise<{ hash: string; done: Promise<unknown> }>): Promise<TransactionReceipt | null> {
  try {
    const { done } = await fn();
    return (await done) as TransactionReceipt;
  } catch (e) {
    const r = revertReason(e);
    toast(`${label}: ${FRIENDLY[r] ?? r}`, true);
    return null;
  } finally {
    refreshHud();
  }
}

function crafted(rc: TransactionReceipt): number {
  for (const l of rc.logs) {
    if (l.address.toLowerCase() !== world.address.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: worldAbi, data: l.data, topics: l.topics });
      if (ev.eventName === "Crafted" && (ev.args as any).player?.toLowerCase() === world.player?.toLowerCase()) return Number((ev.args as any).times);
    } catch { /* not a world event */ }
  }
  return 0;
}

/* ───────────────────────── plan: what the player needs and what it costs ───────────────────────── */

type Buy = { offer: Offer; n: number };
function take(list: Offer[], need: number): { buys: Buy[]; left: number; cost: number } {
  const buys: Buy[] = [];
  let left = need, cost = 0;
  for (const o of list) {
    if (left <= 0) break;
    if (o.seller.toLowerCase() === world.player?.toLowerCase()) continue; // not from yourself
    const n = Math.min(o.amount, left);
    buys.push({ offer: o, n }); left -= n; cost += n * o.price;
  }
  return { buys, left, cost };
}
function makePlan() {
  const r = RECIPE[kind];
  const needIron = r.iron * qty, needWood = r.wood * qty;
  const missIron = Math.max(0, needIron - inv.iron), missWood = Math.max(0, needWood - inv.wood);
  const iron = take(ironOffers, missIron), wood = take(woodOffers, missWood);
  const cost = iron.cost + wood.cost;
  return {
    needIron, needWood, missIron, missWood,
    buys: [...iron.buys, ...wood.buys],
    cost, shortIron: iron.left, shortWood: wood.left,
    ready: missIron === 0 && missWood === 0,
    supply: iron.left === 0 && wood.left === 0,
    affordable: cost <= spendable(),
  };
}
const maxCraftable = () => { const r = RECIPE[kind]; return Math.floor(Math.min(inv.iron / r.iron, inv.wood / r.wood)); };

/* ───────────────────────── UI ───────────────────────── */

const lastText = new Map<string, string>();
function setText(id: string, v: string) { if (lastText.get(id) !== v) { lastText.set(id, v); $(id).textContent = v; } }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const name = () => ITEM_NAMES[ITEM_ID[kind]].toLowerCase();

function renderForge() {
  const p = makePlan();
  setText("cnt", String(qty));
  setText("recipe", `${plural(qty, name())} = ${p.needIron} iron + ${p.needWood} wood. You have ${inv.iron} iron and ${inv.wood} wood.`);
  const plan = $("plan");
  let msg: string, cls = "need";
  if (p.ready) { msg = `You have everything. One transaction forges ${plural(qty, name())}.`; cls += " ok"; }
  else if (!p.supply) {
    const parts = [p.shortIron > 0 ? `${p.shortIron} iron` : "", p.shortWood > 0 ? `${p.shortWood} wood` : ""].filter(Boolean).join(" and ");
    msg = `Not enough for sale: still ${parts} short. Ask a miner, or forge fewer.`; cls += " bad";
  } else if (!p.affordable) { msg = `Buying the missing materials costs ${p.cost} 🪙. You are ${p.cost - spendable()} 🪙 short.`; cls += " bad"; }
  else {
    const txs = p.buys.length + 1;
    msg = `Buy ${p.missIron} iron + ${p.missWood} wood for ${p.cost} 🪙, then forge: ${plural(txs, "transaction")} in total.${starterGrant() ? ` Your first transaction also grants ${starterGrant()} starter 🪙.` : ""}`; cls += " ok";
  }
  if (lastText.get("plan") !== msg || plan.className !== cls) { plan.className = cls; setText("plan", msg); }
  ($("forgeBtn") as HTMLButtonElement).disabled = busy || !p.ready;
  ($("buyBtn") as HTMLButtonElement).disabled = busy || p.ready || !p.supply || !p.affordable;
  setText("forgeBtn", busy ? "Working…" : `Forge ${plural(qty, name())}`);
  setText("buyBtn", `Buy materials for ${plural(qty, name())}`);
  ($("buyBtn") as HTMLElement).style.display = p.ready ? "none" : "";
  ($("tabSword") as HTMLElement).classList.toggle("sel", kind === "sword");
  ($("tabPick") as HTMLElement).classList.toggle("sel", kind === "pickaxe");
  renderMaterials(p);
  renderSell();
}

let matSig = "";
function renderMaterials(p: ReturnType<typeof makePlan>) {
  const sig = JSON.stringify([ironOffers.slice(0, 4), woodOffers.slice(0, 4), p.missIron, p.missWood, spendable(), busy]);
  if (sig === matSig) return; // re-render only on change, so buttons stay clickable
  matSig = sig;
  fillOffers($("ironOffers"), ironOffers, p.missIron);
  fillOffers($("woodOffers"), woodOffers, p.missWood);
}
function fillOffers(body: HTMLElement, offers: Offer[], missing: number) {
  body.textContent = "";
  const shown = offers.slice(0, 4);
  if (!shown.length) {
    const tr = document.createElement("tr"), td = document.createElement("td");
    td.className = "dim"; td.textContent = "Nothing for sale yet. Ask a miner."; tr.appendChild(td); body.appendChild(tr); return;
  }
  for (const o of shown) {
    const tr = document.createElement("tr");
    [short(o.seller), `${o.amount} left`, `${o.price} 🪙`].forEach((t, i) => { const td = document.createElement("td"); td.textContent = t; if (i === 0) td.className = "dim"; tr.appendChild(td); });
    const td = document.createElement("td"), b = document.createElement("button");
    const n = Math.min(o.amount, missing, Math.floor(spendable() / o.price)); // what the plan is missing, as ONE buy
    b.textContent = missing <= 0 ? "Enough" : n <= 0 ? "No gold" : `Buy ${n}`;
    b.disabled = busy || n <= 0;
    b.onclick = () => buyOne(o, n);
    td.appendChild(b); tr.appendChild(td); body.appendChild(tr);
  }
}

function renderSell() {
  const sel = Number(($("item") as HTMLSelectElement).value);
  const have = sel === Item.SWORD ? inv.sword : inv.pickaxe;
  const amt = Number(($("amt") as HTMLInputElement).value) || 0;
  const price = Number(($("price") as HTMLInputElement).value) || 0;
  ($("sell") as HTMLButtonElement).disabled = busy || amt < 1 || price < 1 || amt > have;
  setText("sell", amt > have ? `You only have ${have}` : "List for sale");
  const iron = ironOffers.find((o) => o.seller.toLowerCase() !== world.player?.toLowerCase());
  const wood = woodOffers.find((o) => o.seller.toLowerCase() !== world.player?.toLowerCase());
  const r = sel === Item.SWORD ? RECIPE.sword : RECIPE.pickaxe;
  let line = "";
  if (iron && wood) {
    const c = r.iron * iron.price + r.wood * wood.price;
    line = `Making one costs about ${c} 🪙 at today's cheapest offers. At ${price} 🪙 you ${price >= c ? `earn ${price - c}` : `lose ${c - price}`} each.`;
  }
  if (sel === Item.SWORD) line += ` A fighter earns ${RULES.BOSS_REWARD_PER_SWORD} 🪙 from the boss per sword burned, so a price near that still pays them.`;
  setText("profit", line.trim());
  const other = swordOffers.filter((o) => o.seller.toLowerCase() !== world.player?.toLowerCase());
  setText("swordMarket", other.length ? `Other swords for sale right now: ${other.reduce((s, o) => s + o.amount, 0)}, cheapest ${other[0].price} 🪙.` : "No other swords for sale right now.");
}

function hudCounts() {
  setText("hIron", String(inv.iron)); setText("hWood", String(inv.wood)); setText("hSword", String(inv.sword));
  setText("hPick", String(inv.pickaxe)); setText("hGold", String(inv.gold));
}

/* ───────────────────────── polling ───────────────────────── */

async function refreshInv() {
  try {
    const [i, isJoined, left] = await Promise.all([
      world.read.inventory(),
      world.publicClient.readContract({ address: world.address, abi: worldAbi, functionName: "joined", args: [world.player!] }),
      world.read.goldLeftToday(),
    ]);
    inv = i; joined = isJoined as boolean; starterLeft = left.starter;
  } catch { return; /* RPC hiccup: keep the last value */ }
  scene.setInv({ iron: inv.iron, wood: inv.wood, sword: inv.sword, pickaxe: inv.pickaxe });
  hudCounts();
  renderForge();
}
async function refreshOffers() {
  const [i, w, s] = await Promise.all([
    world.read.openOffers(Item.IRON).catch(() => ironOffers),
    world.read.openOffers(Item.WOOD).catch(() => woodOffers),
    world.read.openOffers(Item.SWORD).catch(() => swordOffers),
  ]);
  ironOffers = i; woodOffers = w; swordOffers = s;
  renderForge();
}
refreshInv(); refreshOffers();
setInterval(refreshInv, 2000);
setInterval(refreshOffers, 3000);

/* ───────────────────────── banner + effects ───────────────────────── */

let banner = { text: "", sub: "", t: 0 };
function say(text: string, sub = "") { banner = { text, sub, t: 2.0 }; }
function syncBanner(dt: number) {
  const el = $("banner");
  banner.t = Math.max(0, banner.t - dt);
  if (banner.t > 0) {
    const a = Math.min(1, Math.min(banner.t, 2.0 - banner.t) * 3);
    setText("bannerText", banner.text); setText("bannerSub", banner.sub);
    el.style.opacity = String(a); el.style.transform = `translate(-50%,-50%) scale(${0.85 + 0.15 * a})`;
  } else el.style.opacity = "0";
}
let flashV = 0;

/* ───────────────────────── chain actions ───────────────────────── */

async function buyOne(o: Offer, n: number) {
  if (busy || n <= 0) return;
  gesture = true; audio();
  busy = true; renderForge();
  try {
    const rc = await tx("Buy", () => world.buy(o.id, n));
    if (rc) { sfx.coin(); scene.floatAt("rack", `+${n} ${ITEM_NAMES[o.item]}`, "#9fd0ff"); }
  } finally { busy = false; await refreshInv(); refreshOffers(); }
}

async function forgeNow(buyFirst: boolean) {
  if (busy) return;
  gesture = true; audio();
  busy = true; renderForge();
  try {
    const item = ITEM_ID[kind], times = qty;
    if (buyFirst) {
      const p = makePlan();
      say("BUYING", `${plural(p.buys.length, "purchase")}, then ONE forge transaction`);
      for (const b of p.buys) { // one tx per offer, never one per unit
        const rc = await tx("Buy", () => world.buy(b.offer.id, b.n));
        if (!rc) return; // stop on the first failure: nothing is forged
        sfx.coin(); scene.floatAt("rack", `+${b.n} ${ITEM_NAMES[b.offer.item]}`, "#9fd0ff");
        await refreshInv();
      }
    }
    say("FORGING", "Waiting for the chain…");
    working = true;
    const rc = await tx("Forge", () => world.craft(item, times));
    working = false;
    if (!rc) return;
    const made = crafted(rc) || times; // from the confirmed Crafted event
    celebrate(made, kind);
  } finally { working = false; busy = false; await refreshInv(); refreshOffers(); }
}

/** The tx is confirmed: three blows, then quench, flash and the floating text. */
function celebrate(n: number, k: Kind) {
  [0, 190, 380].forEach((ms, i) => setTimeout(() => strike(1.1 + i * 0.25, false), ms));
  setTimeout(() => {
    scene.finish(); sfx.hiss(); sfx.done(); flashV = 1;
    scene.floatAt("anvil", `+${n} ${ITEM_NAMES[ITEM_ID[k]]}${n > 1 ? "s" : ""}`, "#ffe27a", 0.7);
    say(k === "sword" ? "SWORDS FORGED" : "PICKAXES FORGED", `${plural(n, ITEM_NAMES[ITEM_ID[k]].toLowerCase())} confirmed on chain`);
  }, 620);
}

async function sell() {
  if (busy) return;
  gesture = true; audio();
  const item = Number(($("item") as HTMLSelectElement).value);
  const amt = Number(($("amt") as HTMLInputElement).value);
  const price = Number(($("price") as HTMLInputElement).value);
  busy = true; renderForge();
  try {
    const rc = await tx("List", () => world.createOffer(item, amt, price));
    if (rc) { sfx.coin(); toast(`Listed ${amt} ${ITEM_NAMES[item].toLowerCase()} at ${price} 🪙`); scene.floatAt("swords", `${amt} for sale`, "#9fd0ff", 0.45); }
  } finally { busy = false; await refreshInv(); refreshOffers(); }
}

/* ───────────────────────── hammer timing (cosmetic) ───────────────────────── */

let style = 0, combo = 0, sweet = 0.5;
const track = { t: 0 };
function moveSweet() { sweet = 0.28 + Math.random() * 0.44; $("sweet").style.left = `${(sweet - 0.08) * 100}%`; }
moveSweet();

let lastHit = 0;
function strike(power: number, scored: boolean) {
  scene.strike(power, (p) => { p > 1.15 ? sfx.clang(p) : p < 0.75 ? sfx.thud() : sfx.clang(p); });
  void scored;
}
function hammer() {
  gesture = true; audio();
  const now = performance.now();
  if (now - lastHit < 220) return;
  lastHit = now;
  const m = 0.5 + 0.5 * Math.sin(track.t * 2.6);
  const off = Math.abs(m - sweet);
  const rating = off < 0.045 ? "PERFECT" : off < 0.12 ? "GOOD" : "MISS";
  if (rating === "MISS") combo = 0; else combo++;
  const pts = rating === "PERFECT" ? 100 : rating === "GOOD" ? 40 : 0;
  style += Math.round(pts * (1 + combo * 0.1));
  strike(rating === "PERFECT" ? 1.6 : rating === "GOOD" ? 1.0 : 0.55, true);
  scene.floatAt("anvil", rating === "MISS" ? "miss" : rating === "PERFECT" ? "PERFECT!" : "good", rating === "PERFECT" ? "#ffe27a" : rating === "GOOD" ? "#fff3d0" : "#b0b8c8", rating === "PERFECT" ? 0.55 : 0.4);
  setText("combo", combo > 1 ? `STYLE ${style} · x${combo}` : `STYLE ${style}`);
  moveSweet();
}
$("hammerBtn").onclick = hammer;
canvas.addEventListener("pointerdown", hammer);
window.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || (e.target as HTMLElement).closest("input,select,textarea,button")) return;
  e.preventDefault(); hammer();
});

/* ───────────────────────── controls ───────────────────────── */

const setKind = (k: Kind) => { kind = k; scene.setItem(k); renderForge(); };
$("tabSword").onclick = () => setKind("sword");
$("tabPick").onclick = () => setKind("pickaxe");
$("minus").onclick = () => { qty = Math.max(1, qty - 1); renderForge(); };
$("plus").onclick = () => { qty = Math.min(50, qty + 1); renderForge(); };
$("max").onclick = () => { qty = Math.max(1, Math.min(50, maxCraftable())); renderForge(); };
$("forgeBtn").onclick = () => forgeNow(false);
$("buyBtn").onclick = () => forgeNow(true);
$("sell").onclick = sell;
for (const id of ["amt", "price", "item"]) $(id).addEventListener("input", renderSell);
$("mute").onclick = () => { muted = !muted; $("mute").textContent = muted ? "🔇" : "🔊"; gesture = true; };

/* ───────────────────────── main loop ───────────────────────── */

let last = performance.now(), autoT = 0;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  track.t += dt;
  $("mk").style.left = `${(0.5 + 0.5 * Math.sin(track.t * 2.6)) * 100}%`;
  $("heatFill").style.width = `${Math.round(scene.heat() * 100)}%`;
  if (working) { autoT -= dt; if (autoT <= 0) { autoT = 0.5; strike(0.9, false); } } else autoT = 0;
  flashV = Math.max(0, flashV - dt * 2);
  $("flash").style.opacity = String(flashV * 0.6);
  syncBanner(dt);
  scene.render();
  requestAnimationFrame(frame);
}
scene.setItem("sword");
renderForge();
requestAnimationFrame(frame);

if (import.meta.env.DEV) (window as any).__forge = { scene, get inv() { return inv; }, makePlan, hammer, celebrate, forgeNow };
