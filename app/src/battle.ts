// The Great Forge: the sink. Swords made elsewhere are destroyed here against a shared boss.
import { act, ensureGas, mountHud, playerWorld, short, toast } from "./common";
import { Item } from "../../sdk/world";

const world = playerWorld();
const refreshHud = mountHud(world, document.getElementById("hud")!);
ensureGas(world).catch((e) => toast(String(e), true));
const $ = (id: string) => document.getElementById(id)!;

async function refreshBoss() {
  const b = await world.read.boss().catch(() => null);
  if (!b) return;
  $("title").textContent = `World boss · epoch ${b.epoch}`;
  $("hp").textContent = `${b.hp} / ${b.maxHp} HP`;
  ($("hpbar") as HTMLElement).style.width = `${(b.hp / b.maxHp) * 100}%`;
}
refreshBoss();
setInterval(refreshBoss, 1500);

const attack = (n: number) => () =>
  act("Attack", () => world.attackBoss(n), () => { refreshHud(); refreshBoss(); }).then((ok) => {
    if (!ok) return;
    $("boss").classList.add("hit");
    setTimeout(() => $("boss").classList.remove("hit"), 150);
  });
$("hit1").onclick = attack(1);
$("hit5").onclick = attack(5);

let lastSig = "";
async function refreshOffers() {
  const swords = await world.read.openOffers(Item.SWORD).catch(() => []);
  const sig = JSON.stringify(swords.slice(0, 12));
  if (sig === lastSig) return; // re-render only on change, so buttons stay clickable
  lastSig = sig;
  const body = $("offers");
  body.innerHTML = swords.length ? "" : `<tr><td class="dim">No swords for sale. The smiths need iron.</td></tr>`;
  for (const o of swords.slice(0, 8)) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>Sword</td><td class="dim">${short(o.seller)}</td><td>${o.amount} left</td><td>${o.price} 🪙</td><td><button>Buy 1</button></td>`;
    tr.querySelector("button")!.onclick = () => act("Buy", () => world.buy(o.id, 1), () => { refreshHud(); refreshOffers(); });
    body.appendChild(tr);
  }
}
refreshOffers();
setInterval(refreshOffers, 3000);

world.watchEvents((logs) => {
  for (const l of logs) {
    if (l.eventName === "BossAttacked") {
      const d = document.createElement("div");
      d.textContent = `${short(l.args.player)} hit for ${l.args.damage} (+${l.args.reward} gold) → ${l.args.hpLeft} HP`;
      $("hits").prepend(d);
    }
    if (l.eventName === "BossDefeated") {
      toast(`Boss defeated by ${short(l.args.finisher)}! Every region refilled.`);
    }
  }
});
