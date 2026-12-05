// Forge It: a small smithing game over the world's crafting and market.
//
// One piece at a time: choose it in the side panel, it flies onto the anvil, you get STRIKES hammer blows.
// Centre of the bar = 100, the yellow zone around it = 50. Reach NEED points and the piece is forged on chain;
// fall short and the iron and wood are really burned (sent to a dead address) so the loss is real.
//
// Chain calls (the only ones):
//   read.openOffers(IRON | WOOD | SWORD)   cheapest first
//   buy(offerId, n)                        ONE tx per offer, never one per click
//   craft(item, 1)                         only AFTER a passed attempt
//   transfer(DEAD, IRON | WOOD, n)         only AFTER a failed attempt (the wasted resources)
//   createOffer(item, amount, price)       list the result
//   read.inventory()
// The contract cannot see the minigame: it only ever sees "craft" or "transfer". Nothing is spent before the last strike.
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

// the minigame
const STRIKES = 7;        // hammer blows per attempt
const NEED = 350;         // points to pass (of 700)
const CORE = 0.06;        // half width of the centre zone, as a fraction of the bar
const YELLOW = 0.17;      // half width of the yellow zone
const PTS_CORE = 100, PTS_YELLOW = 50;
const DEAD = "0x000000000000000000000000000000000000dEaD" as const; // wasted resources are sent here

let inv: Inventory = { gold: 0, iron: 0, wood: 0, sword: 0, pickaxe: 0 };
// A wallet that has never sent a transaction is not "joined" yet: its first tx (any buy) grants the starter gold
// BEFORE the payment moves, so a brand new player can already afford a purchase. Count that gold in the plan.
let joined = true, starterLeft = 0;
const starterGrant = () => (joined ? 0 : Math.min(RULES.STARTER_GOLD, starterLeft));
const spendable = () => inv.gold + starterGrant();
let ironOffers: Offer[] = [], woodOffers: Offer[] = [], swordOffers: Offer[] = [];
let kind: Kind = "sword";
let busy = false;     // a chain action is in flight
let working = false;  // the forge tx is in flight: the smith keeps hammering for show

type Phase = "pick" | "strike" | "chain" | "result";
let phase: Phase = "pick";
let armed = false;                 // the piece has landed on the anvil
let results: ("c" | "y" | "m")[] = [];
let score = 0;
let lockUntil = 0;                 // short pause after each blow
let ending = false;                // the last blow is resolving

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
/** What it takes to smith ONE piece of `k`. */
function makePlan(k: Kind) {
  const r = RECIPE[k];
  const missIron = Math.max(0, r.iron - inv.iron), missWood = Math.max(0, r.wood - inv.wood);
  const iron = take(ironOffers, missIron), wood = take(woodOffers, missWood);
  const cost = iron.cost + wood.cost;
  return {
    missIron, missWood,
    buys: [...iron.buys, ...wood.buys],
    cost,
    ready: missIron === 0 && missWood === 0,
    supply: iron.left === 0 && wood.left === 0,
    affordable: cost <= spendable(),
  };
}

/* ───────────────────────── UI ───────────────────────── */

const lastText = new Map<string, string>();
function setText(id: string, v: string) { if (lastText.get(id) !== v) { lastText.set(id, v); $(id).textContent = v; } }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const nameOf = (k: Kind) => ITEM_NAMES[ITEM_ID[k]].toLowerCase();
const costText = (k: Kind) => `${RECIPE[k].iron} iron + ${RECIPE[k].wood} wood`;
const lossText = (k: Kind) => `${RECIPE[k].iron} iron and ${RECIPE[k].wood} wood`;

type Tab = "forge" | "market" | "sell";
let tab: Tab = "forge";
function showTab(t: Tab) {
  tab = t;
  ($("vForge") as HTMLElement).hidden = t !== "forge";
  ($("vMarket") as HTMLElement).hidden = t !== "market";
  ($("vSell") as HTMLElement).hidden = t !== "sell";
  $("tabForge").classList.toggle("sel", t === "forge");
  $("tabMarket").classList.toggle("sel", t === "market");
  $("tabSell").classList.toggle("sel", t === "sell");
}

function showPhase(p: Phase) {
  phase = p;
  ($("sPick") as HTMLElement).hidden = p !== "pick";
  ($("sStrike") as HTMLElement).hidden = p !== "strike" && p !== "chain";
  ($("sResult") as HTMLElement).hidden = p !== "result";
  $("wrap").classList.toggle("striking", p === "strike");
  renderStrike(); renderHint();
}
function renderHint() {
  setText("hint", phase === "pick" ? "Choose what to smith on the right." :
    phase === "strike" ? (armed ? "Strike when the marker is in the middle. Space, the anvil or the button." : "It is landing on the anvil…") :
    phase === "chain" ? "Waiting for the chain…" : "Choose what to smith next.");
}

function recipeCard(k: Kind, ids: { card: string; cost: string; have: string; btn: string }) {
  const p = makePlan(k), r = RECIPE[k];
  setText(ids.cost, costText(k));
  const okI = inv.iron >= r.iron, okW = inv.wood >= r.wood;
  const have = $(ids.have);
  const sig = `${inv.iron}/${inv.wood}/${p.ready}/${p.supply}/${p.affordable}/${p.cost}/${p.missIron}/${p.missWood}/${p.buys.length}`;
  if (have.dataset.sig !== sig) {
    have.dataset.sig = sig;
    have.textContent = "";
    const mk = (txt: string, bad: boolean) => { const b = document.createElement("b"); b.textContent = txt; if (bad) b.className = "bad"; return b; };
    have.append("You have ", mk(`${inv.iron} iron`, !okI), " and ", mk(`${inv.wood} wood`, !okW), ".");
    if (!p.ready) {
      const miss = [p.missIron > 0 ? `${p.missIron} iron` : "", p.missWood > 0 ? `${p.missWood} wood` : ""].filter(Boolean).join(" and ");
      const extra = !p.supply ? " Not enough for sale: ask a miner." : !p.affordable ? ` Buying costs ${p.cost} gold, you are ${p.cost - spendable()} gold short.` : ` Buy it for ${p.cost} gold (${plural(p.buys.length, "transaction")}).`;
      have.append(document.createElement("br"), `Missing ${miss}.${extra}`);
    }
  }
  const btn = $(ids.btn) as HTMLButtonElement;
  setText(ids.btn, busy ? "Working…" : p.ready ? `Smith a ${nameOf(k)}` : `Buy materials · ${p.cost} gold`);
  btn.disabled = busy || phase !== "pick" || (!p.ready && (!p.supply || !p.affordable));
  $(ids.card).classList.toggle("ready", p.ready);
}

function renderForge() {
  recipeCard("sword", { card: "rcSword", cost: "rcSwordCost", have: "rcSwordHave", btn: "pickSword" });
  recipeCard("pickaxe", { card: "rcPick", cost: "rcPickCost", have: "rcPickHave", btn: "pickPick" });
  setText("wMine", `You hold ${inv.iron} iron, ${inv.wood} wood and ${inv.gold + starterGrant()} gold. A sword needs ${costText("sword")}.`);
  renderMarket();
  renderSell();
  renderStrike();
}

let pipsBuilt = false;
function renderStrike() {
  const pips = $("pips");
  if (!pipsBuilt) { for (let i = 0; i < STRIKES; i++) { const d = document.createElement("div"); d.className = "pip"; pips.appendChild(d); } pipsBuilt = true; }
  Array.from(pips.children).forEach((el, i) => {
    const r = results[i];
    el.className = "pip" + (r ? " " + r : "") + (i === results.length && phase === "strike" ? " on" : "");
    el.textContent = r === "c" ? "★" : r === "y" ? "●" : r === "m" ? "✕" : String(i + 1);
  });
  const left = STRIKES - results.length;
  setText("stName", `Smithing a ${nameOf(kind)}`);
  setText("stScore", `Score ${score}. You need ${NEED} to pass${left > 0 ? `; at best ${score + left * PTS_CORE} with ${plural(left, "blow")} left` : ""}.`);
  setText("stStakes", `If it fails, ${lossText(kind)} are lost for good.`);
  const fill = $("meterFill") as HTMLElement;
  fill.style.width = `${Math.min(100, (score / (STRIKES * PTS_CORE)) * 100)}%`;
  fill.classList.toggle("pass", score >= NEED);
  ($("meterMark") as HTMLElement).style.left = `${(NEED / (STRIKES * PTS_CORE)) * 100}%`;
  setText("tLeft", `STRIKE ${Math.min(STRIKES, results.length + 1)} OF ${STRIKES}`);
  setText("tRight", `${score} / ${NEED}`);
  ($("strikeBtn") as HTMLButtonElement).disabled = phase !== "strike" || !armed || ending;
  ($("putBack") as HTMLButtonElement).disabled = phase !== "strike" || results.length > 0 || ending;
  setText("strikeBtn", phase === "chain" ? "Working…" : "🔨 Strike");
}

let matSig = "";
function renderMarket() {
  const sig = JSON.stringify([ironOffers.slice(0, 5), woodOffers.slice(0, 5), spendable(), busy]);
  if (sig === matSig) return; // re-render only on change, so buttons stay clickable
  matSig = sig;
  fillOffers($("ironOffers"), ironOffers);
  fillOffers($("woodOffers"), woodOffers);
}
function fillOffers(body: HTMLElement, offers: Offer[]) {
  body.textContent = "";
  const shown = offers.slice(0, 5);
  if (!shown.length) {
    const tr = document.createElement("tr"), td = document.createElement("td");
    td.className = "dim"; td.textContent = "Nothing for sale yet. Ask a miner."; tr.appendChild(td); body.appendChild(tr); return;
  }
  for (const o of shown) {
    const tr = document.createElement("tr");
    [short(o.seller), `${o.amount} left`, `${o.price} gold`].forEach((t, i) => { const td = document.createElement("td"); td.textContent = t; if (i === 0) td.className = "dim"; tr.appendChild(td); });
    const td = document.createElement("td");
    for (const want of [1, 5]) {
      const n = Math.min(want, o.amount, Math.floor(spendable() / o.price));
      if (want === 5 && (o.amount < 5 || n < 5)) continue;
      const b = document.createElement("button");
      b.textContent = `Buy ${want}`; b.disabled = busy || n <= 0 || n < want;
      b.onclick = () => buyOne(o, want);
      td.appendChild(b);
    }
    tr.appendChild(td); body.appendChild(tr);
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
    line = `Making one costs about ${c} gold at today's cheapest offers. At ${price} gold you ${price >= c ? `earn ${price - c}` : `lose ${c - price}`} each.`;
  }
  if (sel === Item.SWORD) line += ` A fighter earns ${RULES.BOSS_REWARD_PER_SWORD} gold from the boss per sword burned, so a price near that still pays them.`;
  setText("profit", line.trim());
  const other = swordOffers.filter((o) => o.seller.toLowerCase() !== world.player?.toLowerCase());
  setText("swordMarket", other.length ? `Other swords for sale right now: ${other.reduce((s, o) => s + o.amount, 0)}, cheapest ${other[0].price} gold.` : "No other swords for sale right now.");
}

function hudCounts() {
  const set = (id: string, v: number) => {
    const el = $(id), slot = el.parentElement!;
    if (lastText.get(id) !== String(v)) {
      if (lastText.has(id)) { slot.classList.remove("bump"); void slot.offsetWidth; slot.classList.add("bump"); }
      setText(id, String(v));
    }
    slot.classList.toggle("zero", v === 0);
  };
  set("hGold", inv.gold); set("hIron", inv.iron); set("hWood", inv.wood); set("hSword", inv.sword); set("hPick", inv.pickaxe);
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

/** Buys what one piece of `k` is missing (one transaction per offer), then puts the piece on the anvil. */
async function buyMissing(k: Kind) {
  if (busy) return;
  gesture = true; audio();
  const p = makePlan(k);
  busy = true; renderForge();
  let ok = true;
  try {
    for (const b of p.buys) {
      const rc = await tx("Buy", () => world.buy(b.offer.id, b.n));
      if (!rc) { ok = false; break; }
      sfx.coin(); scene.floatAt("rack", `+${b.n} ${ITEM_NAMES[b.offer.item]}`, "#9fd0ff");
      await refreshInv();
    }
  } finally { busy = false; await refreshInv(); refreshOffers(); }
  if (ok && makePlan(k).ready) choose(k);
}

/** The player picked a piece: it flies onto the anvil and the strikes begin. Nothing is spent yet. */
function choose(k: Kind) {
  if (busy || phase !== "pick" || !makePlan(k).ready) return;
  gesture = true; audio();
  kind = k; results = []; score = 0; armed = false; ending = false; lockUntil = 0; frozenPos = null;
  showPhase("strike");
  sfx.thud();
  scene.place(k, () => { armed = true; markT = Math.random() * 2; sfx.clang(1); renderStrike(); renderHint(); });
}

function putBack() {
  if (phase !== "strike" || results.length > 0 || ending) return;
  scene.setItem(null); armed = false;
  showPhase("pick"); renderForge();
}

/** All blows are used. Passed: forge it on chain. Failed: the piece is lost and so are the materials. */
async function finishAttempt() {
  const k = kind, passed = score >= NEED, total = score;
  if (passed) {
    showPhase("chain");
    say("FORGING", "Waiting for the chain…");
    busy = true; working = true; renderForge();
    let rc: TransactionReceipt | null = null;
    try { rc = await tx("Forge", () => world.craft(ITEM_ID[k], 1)); }
    finally { working = false; busy = false; }
    if (!rc) { // the chain refused: nothing was spent, the player may try again
      scene.setItem(null);
      showResult("bad", "NOT FORGED", "The chain refused, so nothing was spent.", "No transaction was confirmed.", "Back to the anvil");
      await refreshInv(); return;
    }
    const made = crafted(rc) || 1;
    celebrate(made, k, total);
    showResult("good", total >= 600 ? "MASTERWORK!" : "FORGED!", `${total} of ${STRIKES * PTS_CORE} points. A ${nameOf(k)} is yours.`,
      `Confirmed on chain: +${made} ${ITEM_NAMES[ITEM_ID[k]]}. The contract did the crafting; your strikes only decided that you got to ask.`, "Smith another");
  } else {
    scene.crumble(); sfx.hiss(); sfx.thud(); flashV = 1;
    say("FAILED", `${total} points, ${NEED} needed`);
    showResult("bad", "FAILED", `${total} of ${NEED} points. The ${nameOf(k)} cracked.`, "Burning the lost materials on chain…", "Try again", true);
    busy = true; renderForge();
    const lost = await burnMaterials(k);
    busy = false;
    const msg = lost.iron + lost.wood === 0 ? "Burning failed, so nothing was lost." : `Lost on chain: ${lost.iron} iron and ${lost.wood} wood, sent to a dead address.`;
    setText("rcChain", msg);
    ($("again") as HTMLButtonElement).disabled = false;
    await refreshInv(); refreshOffers();
  }
}

/** The real cost of failing: the recipe's iron and wood leave the wallet for good (two transactions). */
async function burnMaterials(k: Kind) {
  const r = RECIPE[k], lost = { iron: 0, wood: 0 };
  if (await tx("Burn", () => world.transfer(DEAD, Item.IRON, r.iron))) {
    lost.iron = r.iron;
    if (await tx("Burn", () => world.transfer(DEAD, Item.WOOD, r.wood))) lost.wood = r.wood;
  }
  return lost;
}

function showResult(tone: "good" | "bad", title: string, sub: string, chain: string, again: string, hold = false) {
  const big = $("rcTitle");
  big.className = "big " + tone;
  setText("rcTitle", title); setText("rcSub", sub); setText("rcChain", chain); setText("again", again);
  ($("again") as HTMLButtonElement).disabled = hold;
  showPhase("result");
}

/** The tx is confirmed: quench, flash and the floating text; the piece leaves the anvil for the rack. */
function celebrate(n: number, k: Kind, pts: number) {
  scene.finish(); sfx.hiss(); sfx.done(); flashV = 1;
  scene.floatAt("anvil", `+${n} ${ITEM_NAMES[ITEM_ID[k]]}`, "#ffe27a", 0.7);
  say(pts >= 600 ? "MASTERWORK" : k === "sword" ? "SWORD FORGED" : "PICKAXE FORGED", `${pts} points · confirmed on chain`);
  setTimeout(() => { if (phase !== "strike") scene.setItem(null); }, 1400);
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
    if (rc) { sfx.coin(); toast(`Listed ${amt} ${ITEM_NAMES[item].toLowerCase()} at ${price} gold`); scene.floatAt("swords", `${amt} for sale`, "#9fd0ff", 0.45); }
  } finally { busy = false; await refreshInv(); refreshOffers(); }
}

/* ───────────────────────── the hammer game ───────────────────────── */

// the zones are fixed in the middle of the bar; the marker sweeps across and gets faster every blow
$("sweet").style.left = `${(0.5 - YELLOW) * 100}%`; $("sweet").style.width = `${YELLOW * 200}%`;
$("core").style.left = `${(0.5 - CORE) * 100}%`; $("core").style.width = `${CORE * 200}%`;
$("wStrikes").textContent = String(STRIKES);

let markT = 0;
let forced: number | null = null; // dev hook only
const tri = (x: number) => { const m = ((x % 2) + 2) % 2; return m < 1 ? m : 2 - m; };
const sweepSpeed = () => 1.0 + 0.09 * results.length; // bar lengths per second
let frozenPos: number | null = null; // after a blow the marker stays where you hit until the pause ends
let shownPos = 0;                    // the position the player actually sees; a blow is judged on THIS
const markPos = () => forced ?? frozenPos ?? tri(markT);

function hammer() {
  gesture = true; audio();
  const now = performance.now();
  if (phase !== "strike" || !armed || ending || now < lockUntil) return;
  lockUntil = now + 480;
  const hitAt = forced ?? shownPos;
  frozenPos = hitAt;
  const d = Math.abs(hitAt - 0.5);
  const r: "c" | "y" | "m" = d <= CORE ? "c" : d <= YELLOW ? "y" : "m";
  const pts = r === "c" ? PTS_CORE : r === "y" ? PTS_YELLOW : 0;
  results.push(r); score += pts;
  scene.strike(r === "c" ? 1.6 : r === "y" ? 1.0 : 0.55, (p) => { p > 1.15 ? sfx.clang(p) : p < 0.75 ? sfx.thud() : sfx.clang(p); });
  scene.warm(0.25 + 0.75 * Math.min(1, score / (STRIKES * PTS_CORE)));
  scene.floatAt("anvil", r === "c" ? `PERFECT +${pts}` : r === "y" ? `good +${pts}` : "miss", r === "c" ? "#ffe27a" : r === "y" ? "#fff3d0" : "#b0b8c8", r === "c" ? 0.55 : 0.42);
  setText("stRate", r === "c" ? "PERFECT!" : r === "y" ? "Good" : "Miss");
  $("stRate").className = "big " + (r === "m" ? "bad" : "good");
  if (results.length >= STRIKES) { ending = true; setTimeout(finishAttempt, 900); }
  renderStrike(); renderHint();
}
$("hammerBtn").onclick = hammer;
$("strikeBtn").onclick = hammer;
canvas.addEventListener("pointerdown", hammer);
window.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || (e.target as HTMLElement).closest("input,select,textarea,button")) return;
  if (phase === "strike") e.preventDefault();
  hammer();
});

/* ───────────────────────── controls ───────────────────────── */

$("pickSword").onclick = () => (makePlan("sword").ready ? choose("sword") : buyMissing("sword"));
$("pickPick").onclick = () => (makePlan("pickaxe").ready ? choose("pickaxe") : buyMissing("pickaxe"));
$("putBack").onclick = putBack;
$("again").onclick = () => { scene.setItem(null); results = []; score = 0; showPhase("pick"); setText("stRate", " "); renderForge(); };
$("tabForge").onclick = () => showTab("forge");
$("tabMarket").onclick = () => showTab("market");
$("tabSell").onclick = () => showTab("sell");
$("wEnter").onclick = () => { gesture = true; audio(); sfx.thud(); $("welcome").classList.remove("on"); };
$("sell").onclick = sell;
for (const id of ["amt", "price", "item"]) $(id).addEventListener("input", renderSell);
$("mute").onclick = () => { muted = !muted; $("mute").textContent = muted ? "🔇" : "🔊"; gesture = true; };

/* ───────────────────────── main loop ───────────────────────── */

let last = performance.now(), autoT = 0;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (frozenPos !== null && now >= lockUntil && !ending) { frozenPos = null; markT = Math.random() * 2; } // fresh rhythm each blow
  if (phase === "strike" && armed && !ending && frozenPos === null) markT += dt * sweepSpeed();
  shownPos = markPos();
  $("mk").style.left = `${shownPos * 100}%`;
  $("heatFill").style.width = `${Math.round(scene.heat() * 100)}%`;
  if (working) { autoT -= dt; if (autoT <= 0) { autoT = 0.5; scene.strike(0.9, (p) => sfx.clang(p)); } } else autoT = 0;
  flashV = Math.max(0, flashV - dt * 2);
  $("flash").style.opacity = String(flashV * 0.6);
  syncBanner(dt);
  scene.render();
  requestAnimationFrame(frame);
}
scene.setItem(null);
showPhase("pick");
renderForge();
requestAnimationFrame(frame);

if (import.meta.env.DEV) (window as any).__forge = { scene, get inv() { return inv; }, get phase() { return phase; }, get score() { return score; }, makePlan, choose, hammer, finishAttempt, force: (v: number | null) => { forced = v; }, NEED, STRIKES };
