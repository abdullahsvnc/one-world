// Mine It: gameplay is the click and the feedback; the yield is decided on-chain by gatherBatch().
// Gas: Monad bills per transaction, so clicks on one region are collected and sent as ONE gatherBatch
// tx after a short pause (~48k gas for 5 clicks instead of ~243k for 5 single txs).
import { parseEventLogs } from "viem";
import { act, ensureGas, mountHud, playerWorld, toast } from "./common";
import { IRON_REGIONS, RULES, WOOD_REGIONS, worldAbi } from "../../sdk/world";

const world = playerWorld();
const refreshHud = mountHud(world, document.getElementById("hud")!);
ensureGas(world).catch((e) => toast(String(e), true));

const FLUSH_AFTER_MS = 1500; // idle time before the clicks on a region are sent
const pending = new Map<number, number>(); // region -> clicks not sent yet
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let energyHint = RULES.ENERGY_CAP; // last on-chain energy, minus clicks queued since
const rocks: HTMLElement[] = [];

async function readEnergy() {
  const e = await world.read.energy().catch(() => null);
  if (e !== null) energyHint = e - [...pending.values()].reduce((a, b) => a + b, 0);
}
readEnergy();
setInterval(readEnergy, RULES.ENERGY_REGEN_SECONDS * 1000);

function float(el: HTMLElement, text: string, ms = 900) {
  const f = document.createElement("span");
  f.className = "float";
  f.textContent = text;
  el.appendChild(f);
  setTimeout(() => f.remove(), ms);
}

function showPending(region: number) {
  const n = pending.get(region) ?? 0;
  const b = rocks[region].querySelector(".pending") as HTMLElement;
  b.textContent = n ? `×${n} sending…` : "";
}

// Flushes run one at a time, so each one sees the energy left by the previous one.
let chain: Promise<unknown> = Promise.resolve();
function flush(region: number) {
  clearTimeout(timers.get(region));
  timers.delete(region);
  chain = chain.then(async () => {
    const clicks = pending.get(region) ?? 0;
    if (!clicks) return;
    const energy = await world.read.energy().catch(() => clicks);
    const n = Math.min(clicks, energy);
    pending.delete(region);
    showPending(region);
    if (n < clicks) toast(`Out of energy: ${clicks - n} click(s) not sent`, true);
    if (!n) return;
    let amount = 0;
    const ok = await act(
      "Gather",
      async () => {
        const tx = await world.gather(region, n);
        return {
          hash: tx.hash,
          done: tx.done.then((r) => {
            const ev = parseEventLogs({ abi: worldAbi, logs: r.logs, eventName: "Gathered" });
            amount = ev.reduce((a, e) => a + Number(e.args.amount), 0);
          }),
        };
      },
      refreshHud,
    );
    const wood = region >= IRON_REGIONS.length;
    float(rocks[region], ok ? `+${amount} ${wood ? "🪵" : "⛓"}` : "✖", 1500);
    await readEnergy();
    refreshRegions();
  });
}

function rock(region: number, wood: boolean) {
  const el = document.createElement("div");
  el.className = `rock${wood ? " wood" : ""}`;
  el.innerHTML = `<b>Region ${region}</b><small class="pending" style="color:var(--accent);min-height:1em"></small><div class="bar"><i></i></div><small class="dim res"></small>`;
  el.onclick = () => {
    if (energyHint <= 0) {
      float(el, "⚡0");
      return;
    }
    energyHint--;
    pending.set(region, (pending.get(region) ?? 0) + 1);
    showPending(region);
    float(el, "⛏", 500);
    if (energyHint <= 0) return flush(region); // nothing more to collect
    clearTimeout(timers.get(region));
    timers.set(region, setTimeout(() => flush(region), FLUSH_AFTER_MS));
  };
  return el;
}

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
