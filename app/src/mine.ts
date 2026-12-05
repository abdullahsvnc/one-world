// Mine It: gameplay is the click and the feedback; the yield is decided on-chain by gather().
import { act, ensureGas, mountHud, playerWorld, toast } from "./common";
import { IRON_REGIONS, RULES, WOOD_REGIONS } from "../../sdk/world";

const world = playerWorld();
const refreshHud = mountHud(world, document.getElementById("hud")!);
ensureGas(world).catch((e) => toast(String(e), true));

function rock(region: number, wood: boolean) {
  const el = document.createElement("div");
  el.className = `rock${wood ? " wood" : ""}`;
  el.innerHTML = `<b>Region ${region}</b><div class="bar"><i></i></div><small class="dim res"></small>`;
  el.onclick = () => {
    const f = document.createElement("span");
    f.className = "float";
    f.textContent = "…";
    el.appendChild(f);
    act("Gather", () => world.gather(region), refreshHud).then((ok) => {
      f.textContent = ok ? (wood ? "+🪵" : "+⛓") : "✖";
      setTimeout(() => f.remove(), 900);
    });
  };
  return el;
}

const rocks: HTMLElement[] = [];
for (const r of IRON_REGIONS) document.getElementById("iron")!.appendChild((rocks[r] = rock(r, false)));
for (const r of WOOD_REGIONS) document.getElementById("wood")!.appendChild((rocks[r] = rock(r, true)));

async function refreshRegions() {
  const res = await world.read.regions().catch(() => null);
  if (!res) return;
  res.forEach((v, i) => {
    (rocks[i].querySelector(".bar > i") as HTMLElement).style.width = `${(v / RULES.REGION_MAX_RESERVE) * 100}%`;
    rocks[i].querySelector(".res")!.textContent = `${v} / ${RULES.REGION_MAX_RESERVE} left`;
  });
}
refreshRegions();
setInterval(refreshRegions, 2000);

document.getElementById("sell")!.onclick = () => {
  const amt = Number((document.getElementById("amt") as HTMLInputElement).value);
  const item = Number((document.getElementById("item") as HTMLSelectElement).value);
  const price = Number((document.getElementById("price") as HTMLInputElement).value);
  act("List", () => world.createOffer(item, amt, price), refreshHud).then((ok) => ok && toast("Listed on the world market"));
};
