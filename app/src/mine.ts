// Mine It: gameplay is the click and the feedback; the yield is decided on-chain by gatherBatch().
// Gas: Monad bills per transaction, so clicks on one region are collected and sent as ONE gatherBatch
// tx after a short pause (~48k gas for 5 clicks instead of ~243k for 5 single txs).
import { parseEventLogs } from "viem";
import { act, CONFIG, ensureGas, mountHud, playerMarket, playerWorld, toast } from "./common";
import { IRON_REGIONS, RULES, worldAbi } from "../../sdk/world";
import { createMineScene } from "./mine3d";

const world = playerWorld();
const refreshHud = mountHud(world, document.getElementById("hud")!);
ensureGas(world).catch((e) => toast(String(e), true));
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/* ───────── sound (WebAudio, no files) ───────── */

let ac: AudioContext | null = null;
let muted = localStorage.getItem("mine.muted") === "1";
function audio() {
  if (muted) return null;
  ac ??= new AudioContext();
  if (ac.state === "suspended") ac.resume();
  return ac;
}
function tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t); o.stop(t + dur);
}
function noise(dur: number, vol: number, freq: number, q: number) {
  const a = audio();
  if (!a) return;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = buf; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  s.connect(f).connect(g).connect(a.destination);
  s.start();
}
const sfx = {
  clink() { tone(1500 + Math.random() * 300, 0.14, "triangle", 0.13, 900); tone(2900, 0.06, "sine", 0.05); noise(0.05, 0.1, 3200, 1); },
  chop() { noise(0.13, 0.3, 520, 0.9); tone(170, 0.1, "sine", 0.2, 90); },
  coin() { tone(988, 0.08, "square", 0.05); tone(1319, 0.18, "square", 0.05, undefined, 0.07); },
  nope() { tone(200, 0.16, "sawtooth", 0.06, 120); },
  fanfare() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, "square", 0.05, undefined, i * 0.1)); },
};
const muteBtn = $("mute");
const showMute = () => (muteBtn.textContent = muted ? "🔇" : "🔊");
showMute();
muteBtn.onclick = () => { muted = !muted; localStorage.setItem("mine.muted", muted ? "1" : "0"); showMute(); };

/* ───────── scene ───────── */

const isWood = (r: number) => r >= IRON_REGIONS.length;
const scene = createMineScene($<HTMLCanvasElement>("c"), $("ov"), {
  region: (i) => click(i),
  impact: (_i, wood) => (wood ? sfx.chop() : sfx.clink()),
});
const labelParts = scene.labels.map((el, i) => {
  const nm = document.createElement("span"); nm.className = "nm";
  nm.textContent = isWood(i) ? `🌲 Grove ${i - IRON_REGIONS.length + 1}` : `⛰ Iron hill ${i + 1}`;
  const bar = document.createElement("div"); bar.className = "mbar";
  const fill = document.createElement("i"); bar.appendChild(fill);
  const pend = document.createElement("span"); pend.className = "pend";
  el.append(nm, bar, pend);
  return { el, fill, pend };
});

/* ───────── energy (predicted locally, corrected from chain) ───────── */

const FLUSH_AFTER_MS = 1500; // idle time before the clicks on a region are sent
const pending = new Map<number, number>(); // region -> clicks not sent yet
const inflight = new Map<number, number>(); // region -> clicks in the tx being mined
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let energyHint: number = RULES.ENERGY_CAP; // last on-chain energy, minus clicks queued since

function showStamina() {
  const e = Math.max(0, energyHint);
  $("stamTxt").textContent = `${e}/${RULES.ENERGY_CAP}`;
  $("stamFill").style.width = `${(e / RULES.ENERGY_CAP) * 100}%`;
  $("stam").classList.toggle("low", e <= 3);
}
async function readEnergy() {
  const e = await world.read.energy().catch(() => null);
  if (e !== null) energyHint = e - [...pending.values()].reduce((a, b) => a + b, 0);
  showStamina();
}
readEnergy();
setInterval(readEnergy, RULES.ENERGY_REGEN_SECONDS * 1000);

function showPending(region: number) {
  const n = (pending.get(region) ?? 0) + (inflight.get(region) ?? 0);
  labelParts[region].pend.textContent = n ? `×${n} sending…` : "";
}

/* ───────── gather: batch clicks per region into one tx ───────── */

let hinted = false;
function click(region: number) {
  if (!hinted) { hinted = true; $("hint").style.opacity = "0"; }
  if (energyHint <= 0) {
    scene.float(region, `⚡ 0 · +1 every ${RULES.ENERGY_REGEN_SECONDS}s`, "bad");
    sfx.nope();
    return;
  }
  energyHint--;
  showStamina();
  pending.set(region, (pending.get(region) ?? 0) + 1);
  showPending(region);
  scene.swing(region);
  if (energyHint <= 0) return flush(region); // nothing more to collect
  clearTimeout(timers.get(region));
  timers.set(region, setTimeout(() => flush(region), FLUSH_AFTER_MS));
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
    if (n < clicks) toast(`Out of energy: ${clicks - n} swing(s) not sent`, true);
    if (!n) return showPending(region);
    inflight.set(region, n);
    showPending(region);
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
    inflight.delete(region);
    showPending(region);
    if (ok) {
      scene.float(region, `+${amount} ${isWood(region) ? "🪵 wood" : "⛓ iron"}`, "good");
      sfx.coin();
    } else scene.float(region, "✖", "bad");
    await readEnergy();
    refreshWorld();
  });
}

/* ───────── world state: reserves, inventory, pickaxe ───────── */

let inv = { iron: 0, wood: 0 };
async function refreshWorld() {
  const [res, me, wear] = await Promise.all([
    world.read.regions().catch(() => null),
    world.read.inventory().catch(() => null),
    world.read.pickaxeWear().catch(() => null),
  ]);
  res?.forEach((v, i) => {
    const frac = v / RULES.REGION_MAX_RESERVE;
    scene.setReserve(i, frac);
    labelParts[i].fill.style.width = `${frac * 100}%`;
    labelParts[i].el.title = `${v} / ${RULES.REGION_MAX_RESERVE} left`;
  });
  if (me) {
    inv = { iron: me.iron, wood: me.wood };
    $("sIron").textContent = String(me.iron);
    $("sWood").textContent = String(me.wood);
    $("sGold").textContent = String(me.gold);
    $("sPick").textContent = me.pickaxe && wear !== null ? `${RULES.PICKAXE_DURABILITY - wear}` : "none";
    showHave();
  }
}
refreshWorld();
setInterval(refreshWorld, 2000);

/* ───────── your world's events (regions and boss belong to this player only) ───────── */

const me = world.player!.toLowerCase();
let bannerTimer: ReturnType<typeof setTimeout> | undefined;
world.watchEvents((logs) => {
  for (const l of logs) {
    if (l.eventName === "BossDefeated" && String(l.args.finisher).toLowerCase() === me) {
      scene.refill();
      sfx.fanfare();
      $("banner").classList.add("on");
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => $("banner").classList.remove("on"), 3500);
      toast("You beat your boss: all your regions refilled");
      refreshWorld();
    } else if (l.eventName === "ToolBroken" && String(l.args.player).toLowerCase() === me) {
      toast("Your pickaxe broke. Smiths make new ones in Forge It.", true);
    }
  }
});

/* ───────── sell panel ───────── */

let item = 1; // 1 = iron, 2 = wood (WorldCore item ids)
function showHave() {
  $("have").textContent = `You have ${item === 1 ? `⛓ ${inv.iron}` : `🪵 ${inv.wood}`}`;
}
function pickItem(i: number) {
  item = i;
  $("selIron").classList.toggle("on", i === 1);
  $("selWood").classList.toggle("on", i === 2);
  showHave();
}
$("selIron").onclick = () => pickItem(1);
$("selWood").onclick = () => pickItem(2);
$("all").onclick = () => { $<HTMLInputElement>("amt").value = String(item === 1 ? inv.iron : inv.wood); };
// Paid in MON (World Market, MonMarket contract) or gold (WorldCore's own exchange).
const market = CONFIG.market ? playerMarket(world) : undefined;
let inMon = !!market;
const priceText = { mon: "0.001", gold: "1" };
function pickCurrency(mon: boolean) {
  const p = $<HTMLInputElement>("price");
  priceText[inMon ? "mon" : "gold"] = p.value;
  inMon = mon && !!market;
  p.value = priceText[inMon ? "mon" : "gold"];
  $("unit").textContent = inMon ? "MON each" : "🪙 each";
  $("sell").textContent = inMon ? "List on the World Market" : "List for gold";
  $("monNote").hidden = !inMon;
  $("curMon").classList.toggle("on", inMon);
  $("curGold").classList.toggle("on", !inMon);
}
$("curMon").onclick = () => pickCurrency(true);
$("curGold").onclick = () => pickCurrency(false);
pickCurrency(inMon);
if (!market) $("curMon").hidden = true;

$("sell").onclick = () => {
  const amt = Number($<HTMLInputElement>("amt").value);
  const priceStr = $<HTMLInputElement>("price").value;
  if (!(amt > 0) || !Number.isInteger(amt)) return toast("Enter an amount above 0", true);
  let call: () => Promise<{ hash: string; done: Promise<unknown> }>;
  if (inMon && market) {
    let tx;
    try { tx = market.list(item, amt, priceStr); } catch (e) { return toast(e instanceof Error ? e.message : String(e), true); }
    call = () => tx;
  } else {
    const price = Number(priceStr);
    if (!(price > 0) || !Number.isInteger(price)) return toast("Enter a whole gold price above 0", true);
    call = () => world.createOffer(item, amt, price);
  }
  act("List", call, refreshHud).then((ok) => {
    if (!ok) return;
    toast(inMon ? "Listed for MON on the World Market" : "Listed on the world market");
    sfx.coin();
    refreshWorld();
  });
};

/* ───────── rules card: every number comes from RULES ───────── */

const rules = [
  `Each swing costs 1 ⚡. Stamina refills +1 every ${RULES.ENERGY_REGEN_SECONDS}s, up to ${RULES.ENERGY_CAP}.`,
  `A swing gives ${RULES.BASE_YIELD}. A pickaxe makes it ${RULES.PICKAXE_YIELD} on iron hills, for ${RULES.PICKAXE_DURABILITY} swings.`,
  `This island is yours alone. Each region holds ${RULES.REGION_MAX_RESERVE} and regrows 1 every ${RULES.REGION_REGEN_SECONDS}s.`,
  `Quick swings on one region go out as one transaction.`,
  `Your iron and wood are yours in every game: craft them in Forge It, fight with the swords in Forge Defense.`,
  `Beat your boss in Forge Defense and every region here refills.`,
];
for (const r of rules) {
  const li = document.createElement("li");
  li.textContent = r;
  $("rules").appendChild(li);
}
