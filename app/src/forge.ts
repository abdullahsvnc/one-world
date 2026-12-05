// Forge It: buys inputs other games produced, burns them into tools via craft().
import { act, ensureGas, mountHud, playerWorld, short, toast } from "./common";
import { Item, ITEM_NAMES } from "../../sdk/world";

const world = playerWorld();
const refreshHud = mountHud(world, document.getElementById("hud")!);
ensureGas(world).catch((e) => toast(String(e), true));

let lastSig = "";
async function refreshOffers() {
  const all = await world.read.openOffers().catch(() => []);
  const raw = all.filter((o) => o.item === Item.IRON || o.item === Item.WOOD);
  const sig = JSON.stringify(raw.slice(0, 12));
  if (sig === lastSig) return; // re-render only on change, so buttons stay clickable
  lastSig = sig;
  const body = document.getElementById("offers")!;
  body.innerHTML = raw.length ? "" : `<tr><td colspan="5" class="dim">No iron or wood for sale yet. Ask a miner.</td></tr>`;
  for (const o of raw.slice(0, 12)) {
    const tr = document.createElement("tr");
    const buyN = Math.min(o.amount, 5);
    tr.innerHTML = `<td>${ITEM_NAMES[o.item]}</td><td class="dim">${short(o.seller)}</td><td>${o.amount}</td><td>${o.price} 🪙</td><td><button>Buy ${buyN}</button></td>`;
    tr.querySelector("button")!.onclick = () =>
      act("Buy", () => world.buy(o.id, buyN), () => { refreshHud(); refreshOffers(); });
    body.appendChild(tr);
  }
}
refreshOffers();
setInterval(refreshOffers, 3000);

const forge = (item: number) => () =>
  act("Forge", () => world.craft(item, 1), refreshHud).then((ok) => ok && toast(`${ITEM_NAMES[item]} forged`));
document.getElementById("sword")!.onclick = forge(Item.SWORD);
document.getElementById("pickaxe")!.onclick = forge(Item.PICKAXE);

document.getElementById("sell")!.onclick = () => {
  const amt = Number((document.getElementById("amt") as HTMLInputElement).value);
  const item = Number((document.getElementById("item") as HTMLSelectElement).value);
  const price = Number((document.getElementById("price") as HTMLInputElement).value);
  act("List", () => world.createOffer(item, amt, price), refreshHud).then((ok) => ok && toast("Listed"));
};
