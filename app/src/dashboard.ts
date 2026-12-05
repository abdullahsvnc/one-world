// World Dashboard: no backend. Everything is rebuilt from WorldCore events and views.
// The "app" column is inferred from the action type, since the contract does not know which UI sent a tx.
import { privateKeyToAccount } from "viem/accounts";
import { burnerKey, CONFIG, readOnlyWorld, short } from "./common";
import { ITEM_NAMES, RULES } from "../../sdk/world";

const world = readOnlyWorld();
// Regions and boss are per player now: show the world of this browser's player.
const me = privateKeyToAccount(burnerKey()).address;
const $ = (id: string) => document.getElementById(id)!;
$("contract").textContent = `WorldCore ${short(CONFIG.address)} · ${world.chain.name}`;

const s = { tx: 0, iron: 0, wood: 0, forged: 0, burned: 0, volume: 0 };
const players = new Set<string>();

function line(app: string, text: string) {
  const d = document.createElement("div");
  d.innerHTML = `<span class="app">${app}</span>${text}`;
  const feed = $("feed");
  feed.prepend(d);
  while (feed.childElementCount > 200) feed.lastElementChild!.remove();
}

function render() {
  $("s-tx").textContent = String(s.tx);
  $("s-players").textContent = String(players.size);
  $("s-iron").textContent = String(s.iron);
  $("s-wood").textContent = String(s.wood);
  $("s-forged").textContent = String(s.forged);
  $("s-burned").textContent = String(s.burned);
  $("s-volume").textContent = String(s.volume);
}

const offerItem = new Map<string, number>();

// Backfill at most the last ~3000 blocks (public RPC limits), then follow new blocks.
(async () => {
  const latest = await world.publicClient.getBlockNumber();
  const from = latest - CONFIG.deployBlock > 3000n ? latest - 3000n : CONFIG.deployBlock;
  world.watchEvents((logs) => {
    for (const l of logs as any[]) {
      const a = l.args;
      switch (l.eventName) {
        case "Joined":
          players.add(a.player);
          line("World", `${short(a.player)} joined (+${a.starterGold} gold)`);
          break;
        case "Gathered": {
          s.tx++;
          const iron = Number(a.item) === 1;
          if (iron) s.iron += Number(a.amount); else s.wood += Number(a.amount);
          line(iron ? "Mining" : "Lumber", `${short(a.player)} +${a.amount} ${ITEM_NAMES[Number(a.item)]} from region ${a.region}${a.usedPickaxe ? " ⛏" : ""}`);
          break;
        }
        case "Crafted":
          s.tx++;
          if (Number(a.item) === 3) s.forged += Number(a.times);
          line("Forge", `${short(a.player)} forged ${a.times} ${ITEM_NAMES[Number(a.item)]}`);
          break;
        case "OfferCreated":
          s.tx++;
          offerItem.set(String(a.id), Number(a.item));
          line("Market", `${short(a.seller)} listed ${a.amount} ${ITEM_NAMES[Number(a.item)]} @ ${a.pricePerUnit}`);
          break;
        case "OfferFilled":
          s.tx++;
          s.volume += Number(a.cost);
          line("Market", `${short(a.buyer)} bought ${a.amount} ${ITEM_NAMES[offerItem.get(String(a.id)) ?? 0] ?? ""} for ${a.cost} gold`);
          break;
        case "BossAttacked":
          s.tx++;
          line("Battle", `${short(a.player)} hit the boss for ${a.damage}`);
          break;
        case "TransferSingle":
          // swords are only ever burned by attackBoss
          if (Number(a.id) === 3 && /^0x0{40}$/i.test(a.to)) s.burned += Number(a.value);
          break;
        case "GameRegistered":
          line("Registry", `New game "${esc(a.name)}" by ${short(a.developer)}`);
          refreshGames();
          break;
        case "BossDefeated":
          line("World", `🐉 Boss of epoch ${a.epoch} defeated by ${short(a.finisher)}. All regions refilled.`);
          break;
      }
    }
    render();
  }, from);
})();

async function refreshGames() {
  const games = await world.read.games().catch(() => null);
  if (!games) return;
  $("games").innerHTML = games.length
    ? games
        .map((g) => `<div class="row" style="margin:4px 0"><b>#${g.id} ${esc(g.name)}</b>&nbsp;<span class="dim">by ${short(g.developer)}</span>${g.url ? `&nbsp;<span class="dim">${esc(g.url)}</span>` : ""}</div>`)
        .join("")
    : "No games yet.";
}
// names and urls are written by strangers: never inject them as HTML
function esc(t: string) {
  return t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
refreshGames();

async function refreshState() {
  const [regions, boss, gold] = await Promise.all([world.read.regions(me), world.read.boss(me), world.read.goldLeftToday()]).catch(
    () => [null, null, null] as const,
  );
  if (!regions || !boss) return;
  $("regions").innerHTML = regions
    .map((v, i) => `<div class="row" style="margin:4px 0"><span style="width:110px">${i < 4 ? "⛓ Iron" : "🪵 Wood"} #${i}</span><div class="bar" style="flex:1"><i style="width:${(v / RULES.REGION_MAX_RESERVE) * 100}%"></i></div><span class="dim" style="width:60px;text-align:right">${v}</span></div>`)
    .join("");
  $("boss-title").textContent = `Your boss · epoch ${boss.epoch}`;
  ($("hpbar") as HTMLElement).style.width = `${(boss.hp / boss.maxHp) * 100}%`;
  $("hp").textContent = `${boss.hp} / ${boss.maxHp} HP`;
  if (gold) $("s-gold").textContent = `${gold.reward} reward · ${gold.starter} starter`;
}
refreshState();
setInterval(refreshState, 1500);
