// Home: the games, plus the live state of the one world they share. No backend.
// Numbers come from contract views (always exact). Events only feed the recent-activity list,
// because the public RPC lets us backfill just the last ~3000 blocks.
import { privateKeyToAccount } from "viem/accounts";
import { burnerKey, CONFIG, readOnlyWorld, short } from "./common";
import { ITEM_NAMES, Item, RULES } from "../../sdk/world";

const world = readOnlyWorld();
// Regions and boss are per player now: show the world of this browser's player.
const me = privateKeyToAccount(burnerKey()).address;
const $ = (id: string) => document.getElementById(id)!;
$("contract").textContent = `WorldCore ${short(CONFIG.address)} · ${world.chain.name}`;

/* ── views: boss, gold budgets, regions, swords for sale ── */
function regionRow(i: number, v: number) {
  const row = document.createElement("div"), name = document.createElement("span"), bar = document.createElement("div"), fill = document.createElement("i"), n = document.createElement("span");
  row.className = v === 0 ? "reg dry" : "reg";
  name.textContent = `${i < 4 ? "Iron" : "Wood"} ${(i % 4) + 1}`;
  bar.className = "bar"; fill.style.width = `${(v / RULES.REGION_MAX_RESERVE) * 100}%`;
  n.className = "dim"; n.textContent = String(v);
  bar.appendChild(fill); row.append(name, bar, n);
  return row;
}

async function refreshState() {
  const [regions, boss, gold] = await Promise.all([world.read.regions(me), world.read.boss(me), world.read.goldLeftToday()]).catch(
    () => [null, null, null] as const,
  );
  if (!regions || !boss) return;
  $("boss-title").textContent = `Your boss · epoch ${boss.epoch}`;
  $("hpbar").style.width = `${(boss.hp / boss.maxHp) * 100}%`;
  $("hp").textContent = `${boss.hp} / ${boss.maxHp} HP`;
  $("g-td").textContent = `Boss: ${boss.hp} / ${boss.maxHp} HP`;

  const iron = $("reg-iron"), wood = $("reg-wood");
  iron.textContent = ""; wood.textContent = "";
  regions.forEach((v, i) => (i < 4 ? iron : wood).appendChild(regionRow(i, v)));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  $("g-mine").textContent = `${sum(regions.slice(0, 4))} iron · ${sum(regions.slice(4))} wood left to gather`;

  if (gold) { $("w-reward").textContent = String(gold.reward); $("w-starter").textContent = String(gold.starter); }
}
refreshState();
setInterval(refreshState, 2000);

async function refreshSwords() {
  const offers = await world.read.openOffers(Item.SWORD).catch(() => null);
  if (!offers) return;
  const n = offers.reduce((a, o) => a + o.amount, 0);
  $("g-forge").textContent = n ? `${n} sword${n > 1 ? "s" : ""} for sale · cheapest ${offers[0].price} gold` : "No swords for sale right now";
}
refreshSwords();
setInterval(refreshSwords, 4000);

/* ── recent activity ── */
const offerItem = new Map<string, number>();
function feed(tag: string, text: string) {
  const d = document.createElement("div"), t = document.createElement("span");
  t.className = "app"; t.textContent = tag;
  d.append(t, document.createTextNode(text));
  const f = $("feed");
  f.querySelector(".empty")?.remove();
  f.prepend(d);
  while (f.childElementCount > 40) f.lastElementChild!.remove();
}

(async () => {
  const latest = await world.publicClient.getBlockNumber();
  const from = latest - CONFIG.deployBlock > 3000n ? latest - 3000n : CONFIG.deployBlock;
  world.watchEvents((logs) => {
    for (const l of logs as any[]) {
      const a = l.args;
      switch (l.eventName) {
        case "Gathered":
          feed("Mine It", `${short(a.player)} +${a.amount} ${ITEM_NAMES[Number(a.item)]}`);
          break;
        case "Crafted":
          feed("Forge It", `${short(a.player)} forged ${a.times} ${ITEM_NAMES[Number(a.item)]}`);
          break;
        case "OfferCreated":
          offerItem.set(String(a.id), Number(a.item));
          break;
        case "OfferFilled":
          feed("Market", `${short(a.buyer)} bought ${a.amount} ${ITEM_NAMES[offerItem.get(String(a.id)) ?? -1] ?? "items"} for ${a.cost} gold`);
          break;
        case "BossAttacked":
          feed("Forge Defense", `${short(a.player)} hit the boss for ${a.damage}`);
          break;
        case "BossDefeated":
          feed("World", `Boss of epoch ${a.epoch} defeated by ${short(a.finisher)}. Every region refilled.`);
          break;
        case "GameRegistered":
          refreshOthers();
          break;
      }
    }
  }, from);
})();

/* ── games registered by others (strangers' text: textContent only, no links) ── */
const OURS = /\/(mine|forge|td|battle)\.html$/;
async function refreshOthers() {
  const games = await world.read.games().catch(() => null);
  if (!games) return;
  const others = games.filter((g) => !OURS.test(g.url));
  const box = $("others");
  box.textContent = "";
  $("others-wrap").hidden = !others.length;
  for (const g of others) {
    const d = document.createElement("div"), b = document.createElement("b"), dev = document.createElement("span");
    b.textContent = g.name; dev.className = "dim"; dev.textContent = ` by ${short(g.developer)}`;
    d.append(b, dev); box.appendChild(d);
  }
}
refreshOthers();
