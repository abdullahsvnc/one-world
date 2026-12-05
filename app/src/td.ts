// Forge Defense: a defense game over the world boss. Knights guard the forge; your swords strike the dragon.
//
// The whole game runs in the browser. Only two things touch the chain:
//   1. buy swords from open offers  -> world.buy(offerId, n)
//   2. enter with n swords          -> world.attackBoss(n)  (burns them; damage = n x 25, fixed by the contract)
// How well you play changes the score on screen and nothing else. The result panel says so.
import { decodeEventLog, type TransactionReceipt } from "viem";
import { ensureGas, mountHud, playerWorld, short, toast, act } from "./common";
import { Item, RULES, revertReason, worldAbi } from "../../sdk/world";
import {
  g, TAU, rnd, clamp, lerp, PATH, PATH_LEN, posAt, SPOTS, validSpot, RANGE, DRAGON, FORGE, KIND, WAVES, START_LIVES, KNIGHT_DMG, bossHp, SWING_GAP, SWING_TIME, HIT_AT,
  type BossView, type V, type Kind, type Enemy, type Knight,
} from "./td-shared";
import { createRenderer } from "./td3d";

/* ───────────────────────── chain side ───────────────────────── */

const world = playerWorld();
const refreshHud = mountHud(world, document.getElementById("hud")!);
ensureGas(world).catch((e) => toast(String(e), true));

const $ = (id: string) => document.getElementById(id)!;
const MAX_SWORDS = 10; // one knight post per sword

let boss: BossView = { hp: RULES.BOSS_BASE_HP, maxHp: RULES.BOSS_BASE_HP, epoch: 1 };
let frozen: BossView | null = null; // while a paid run is playing, show the HP from before the strike

async function pollBoss() {
  const b = await world.read.boss().catch(() => null);
  if (b) boss = b;
}
pollBoss();
setInterval(pollBoss, 2000);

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
function noise(name: string, dur: number, vol: number, gapMs = 60) {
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
  s.connect(g).connect(a.destination);
  s.start();
}
const sfx = {
  place: () => { tone("place", 220, 0.12, "triangle", 0.07, 220); },
  shoot: () => tone("shoot", 880, 0.07, "square", 0.018, -500, 45),
  swing: () => { noise("swing", 0.12, 0.05, 80); tone("swing2", 320, 0.1, "triangle", 0.03, -140, 80); },
  hit: () => tone("hit", 180, 0.06, "sawtooth", 0.02, -80, 30),
  die: () => { tone("die", 320, 0.14, "triangle", 0.05, -240, 40); },
  leak: () => { tone("leak", 140, 0.35, "sawtooth", 0.09, -90, 100); noise("leakn", 0.25, 0.08); },
  wave: () => { tone("wave", 330, 0.18, "square", 0.05, 0, 100); setTimeout(() => tone("wave2", 495, 0.25, "square", 0.05, 0, 100), 140); },
  strike: () => { tone("strike", 520, 0.1, "square", 0.05, 300, 60); noise("striken", 0.18, 0.07, 60); },
  boom: () => { noise("boom", 0.8, 0.22, 200); tone("boom2", 90, 0.7, "sawtooth", 0.14, -50, 200); },
  win: () => [392, 494, 587, 784].forEach((f, i) => setTimeout(() => tone("win" + i, f, 0.3, "triangle", 0.07, 0, 50), i * 130)),
  lose: () => [330, 262, 196].forEach((f, i) => setTimeout(() => tone("lose" + i, f, 0.4, "sawtooth", 0.06, 0, 50), i * 200)),
};

/* ───────────────────────── effects ───────────────────────── */

function burst(x: number, y: number, n: number, color: string, speed = 120, life = 0.5, size = 2.6, h = 0.5) {
  for (let i = 0; i < n; i++) {
    const a = rnd(0, TAU), sp = rnd(speed * 0.3, speed);
    g.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: life * rnd(0.6, 1.1), max: life, size: size * rnd(0.6, 1.3), color, drag: 2.2, add: false, h, vh: rnd(0.8, 3.4) });
  }
}
function ring(x: number, y: number, color: string, from = 4, grow = 60, life = 0.35, h = 0.1) {
  g.parts.push({ x, y, vx: 0, vy: 0, life, max: life, size: from, color, drag: 0, ring: true, grow, add: false, h });
}
function float(x: number, y: number, text: string, color: string, size = 13, life = 0.8, h = 1.2) {
  g.texts.push({ x: x + rnd(-6, 6), y, text, life, max: life, color, size, h });
}
function banner(text: string, sub = "") { g.banner = { text, sub, t: 2.2 }; }

/* ───────────────────────── simulation ───────────────────────── */

function scheduleWave(i: number) {
  const hs = 0.8 + 0.2 * g.n; // a bigger squad faces tougher goblins
  const q: { t: number; k: Kind }[] = [];
  let t = 0.6;
  for (const grp of WAVES[i]) {
    for (let j = 0; j < grp.count; j++) { q.push({ t, k: grp.k }); t += grp.gap; }
    t += 1.4;
  }
  g.queue = q;
  g.clock = 0;
  (g as any).hs = hs;
}

function spawn(k: Kind) {
  const K = KIND[k];
  const hp = Math.round(K.hp * ((g as any).hs ?? 1));
  const p = posAt(0);
  g.enemies.push({ k, d: 0, hp, max: hp, flash: 0, age: 0, x: p.x, y: p.y });
  g.spawnPulse = 1;
  burst(PATH[0].x - 20, PATH[0].y, 5, "#ff8a4d", 60, 0.35, 2, 1.0);
}

let nextId = 0;
function placeKnight(x: number, y: number) {
  if (g.knights.length >= g.n || !validSpot(x, y)) return false;
  // idle stance: look toward the nearest bit of lane
  let bd = 1e9, face = Math.PI;
  for (let d = 0; d <= PATH_LEN; d += 6) { const q = posAt(d), dd = Math.hypot(q.x - x, q.y - y); if (dd < bd) { bd = dd; face = Math.atan2(q.y - y, q.x - x); } }
  g.knights.push({ id: nextId++, x, y, ang: face, idle: face, cd: rnd(0, 0.3), born: g.time, target: null, swing: 0, hitIn: 0, moving: false, walk: 0 });
  ring(x, y, "#ffffff", 6, 50, 0.4);
  burst(x, y, 10, "#fff3b0", 90, 0.45, 2.6, 0.7);
  sfx.place();
  return true;
}
function removeKnight(k: Knight) {
  g.knights = g.knights.filter((t) => t !== k);
  burst(k.x, k.y, 6, "#d9d2c0", 60, 0.3);
}
function autoPlace() {
  let placed = 0;
  for (const p of SPOTS) { if (g.knights.length >= g.n) break; if (placeKnight(p.x, p.y)) placed++; }
  if (placed) toast(`Auto-placed ${placed} knight${placed > 1 ? "s" : ""}`);
}

function hurt(e: Enemy, dmg: number, crit: boolean) {
  e.hp -= dmg; e.flash = 0.08;
  float(e.x, e.y, String(Math.round(dmg)), crit ? "#ffe27a" : "#ffffff", crit ? 17 : 12, crit ? 0.8 : 0.55, 1.5);
  sfx.hit();
  if (e.hp <= 0 && !e.dead && e.k === "boss") {
    // armor broken: the dragon drops to its knees and your swords finish the job on chain
    e.dead = true; e.hp = 0;
    g.dragonMode = "down"; g.dragonAt = { x: e.x, y: e.y }; g.dragonT = g.time; g.score += KIND.boss.score;
    g.shake = 14; g.dragonFlash = 1;
    burst(e.x, e.y, 30, "#ffd36b", 240, 0.9, 3.4, 1.8); ring(e.x, e.y, "#fff1b8", 6, 110, 0.5, 0.3);
    banner("DRAGON STAGGERED", "Now your swords strike!");
    sfx.boom();
    return;
  }
  if (e.hp <= 0 && !e.dead) {
    e.dead = true;
    g.kills++; g.score += KIND[e.k].score;
    burst(e.x, e.y, e.k === "brute" ? 22 : 12, e.k === "grunt" ? "#6cc77f" : e.k === "runner" ? "#b48cff" : "#ff8a5c", 150, 0.6, 3);
    ring(e.x, e.y, "#fff1b8", 4, e.k === "brute" ? 50 : 30, 0.3);
    float(e.x, e.y, `+${KIND[e.k].score}`, "#f2c14e", 13, 0.9, 2.0);
    sfx.die();
    if (e.k === "brute") g.shake = Math.max(g.shake, 3);
  }
}

function update(dt: number) {
  g.time += dt;
  g.spawnPulse = Math.max(0, g.spawnPulse - dt * 2.5);
  g.shake = Math.max(0, g.shake - dt * 22);
  g.forgeHit = Math.max(0, g.forgeHit - dt * 2);
  g.redFlash = Math.max(0, g.redFlash - dt * 1.4);
  g.dragonFlash = Math.max(0, g.dragonFlash - dt * 4);
  g.banner.t = Math.max(0, g.banner.t - dt);

  // boss bar eases to its target (frozen run, strike progress or the live chain value)
  const target = g.phase === "strike" ? g.strikeHp : (frozen ?? boss).hp;
  g.shownHp = lerp(g.shownHp, target, 1 - Math.exp(-dt * 7));
  if (Math.abs(g.shownHp - target) < 0.4) g.shownHp = target;

  if (g.phase === "wave") {
    g.clock += dt;
    while (g.queue.length && g.queue[0].t <= g.clock) spawn(g.queue.shift()!.k);
    if (!g.queue.length && !g.enemies.length) waveCleared();
  }

  for (const e of g.enemies) {
    e.age += dt; e.flash = Math.max(0, e.flash - dt);
    e.d += KIND[e.k].speed * dt;
    const p = posAt(e.d); e.x = p.x; e.y = p.y;
    if (e.d >= PATH_LEN && !e.dead) {
      e.dead = true;
      g.lives = e.k === "boss" ? 0 : Math.max(0, g.lives - (e.k === "brute" ? 2 : 1));
      g.forgeHit = 1; g.redFlash = 1; g.shake = 7;
      burst(FORGE.x + 20, FORGE.y, 16, "#ff5c5c", 170, 0.6, 3, 1.0);
      float(FORGE.x + 30, FORGE.y, e.k === "boss" ? "FORGE FALLS" : e.k === "brute" ? "-2" : "-1", "#ff5c7a", 20, 1, 3.0);
      sfx.leak();
    }
  }
  g.enemies = g.enemies.filter((e) => !e.dead);

  // knights: planted at their post; slash at the goblin furthest along the lane inside the patrol radius
  for (const k of g.knights) {
    k.cd = Math.max(0, k.cd - dt); k.swing = Math.max(0, k.swing - dt);
    if (k.target && (k.target.dead || k.target.hp <= 0 || Math.hypot(k.target.x - k.x, k.target.y - k.y) > RANGE + 20)) k.target = null;
    if (!k.target) {
      let best: Enemy | null = null;
      for (const e of g.enemies) {
        if (e.dead || e.age < 0.3) continue;
        if (Math.hypot(e.x - k.x, e.y - k.y) <= RANGE && (!best || e.d > best.d)) best = e;
      }
      k.target = best;
    }
    k.moving = false;
    const want = k.target ? Math.atan2(k.target.y - k.y, k.target.x - k.x) : k.idle;
    let da = want - k.ang; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
    k.ang += da * Math.min(1, dt * 12);
    if (k.target && k.cd <= 0 && k.swing <= 0) {
      k.cd = SWING_GAP * rnd(0.92, 1.08); k.swing = SWING_TIME; k.hitIn = HIT_AT;
      sfx.swing();
    }
    if (k.hitIn > 0) {
      k.hitIn -= dt;
      if (k.hitIn <= 0 && k.target && !k.target.dead) {
        const crit = Math.random() < 0.15, t = k.target;
        hurt(t, KNIGHT_DMG * (crit ? 2 : 1), crit);
        // slash streak from the knight toward the goblin
        const dx = t.x - k.x, dy = t.y - k.y, dd = Math.hypot(dx, dy) || 1;
        for (let j = 1; j <= 4; j++) burst(k.x + (dx / dd) * (28 + j * (dd - 28) / 5), k.y + (dy / dd) * (28 + j * (dd - 28) / 5), 1, crit ? "#ffe27a" : "#ffffff", 20, 0.18, 2.2, 0.9);
        burst(t.x, t.y, crit ? 10 : 5, crit ? "#ffe27a" : "#ffffff", 130, 0.3, 2, 0.9);
        ring(t.x, t.y, crit ? "#ffe27a" : "#ffffff", 3, 26, 0.18, 0.9);
      }
    }
  }

  // finale
  if (g.phase === "strike") updateStrike(dt);

  for (const p of g.parts) {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt + (p.grav ?? 0) * dt;
    const d = Math.exp(-p.drag * dt); p.vx *= d; p.vy *= d;
    if (p.vh !== undefined) { p.vh -= 9 * dt; p.h = Math.max(0.06, (p.h ?? 0.5) + p.vh * dt); }
    if (p.ring) p.size += (p.grow ?? 40) * dt / p.max;
  }
  g.parts = g.parts.filter((p) => p.life > 0);
  for (const f of g.texts) f.life -= dt;
  g.texts = g.texts.filter((f) => f.life > 0);

  if ((g.phase === "wave" || g.phase === "boss") && g.lives <= 0) finishRun(false);
  else if (g.phase === "boss" && g.dragonMode === "down" && g.time - g.dragonT > 2.2) finishRun(true);
}

/* ───────────────────────── run flow ───────────────────────── */

function waveCleared() {
  g.wave++;
  if (g.wave >= WAVES.length) { startBoss(); return; }
  g.phase = "build";
  banner("WAVE CLEARED", `Next: wave ${g.wave + 1}. Move your knights if you like.`);
  sfx.wave();
  syncStrip();
}

function startBoss() {
  g.phase = "boss";
  const hp = bossHp(g.n), p = posAt(0);
  const e: Enemy = { k: "boss", d: 0, hp, max: hp, flash: 0, age: 0, x: p.x, y: p.y };
  g.enemies.push(e); g.bossE = e;
  g.dragonMode = "walk"; g.dragonT = g.time;
  g.spawnPulse = 1; g.shake = 10;
  banner("THE DRAGON AWAKENS", "Break its armor before it reaches the forge!");
  sfx.boom();
  syncStrip();
}

function startWave() {
  if (g.phase !== "build") return;
  if (g.knights.length < g.n) autoPlace();
  scheduleWave(g.wave);
  g.phase = "wave";
  banner(`WAVE ${g.wave + 1}`, g.wave === WAVES.length - 1 ? "The last one. The dragon follows." : "");
  sfx.wave();
  syncStrip();
}

function beginRun(n: number, real: boolean) {
  g.n = n; g.real = real;
  g.knights = [];
  g.enemies = []; g.strikes = []; g.parts = []; g.texts = [];
  g.bossE = null; g.dragonMode = "off";
  g.wave = 0; g.lives = START_LIVES; g.kills = 0; g.score = 0; g.won = false;
  g.phase = "build";
  $("lobby").classList.remove("on"); $("result").classList.remove("on");
  banner("BUILD", `Post ${n} knight${n > 1 ? "s" : ""}`);
  syncStrip();
}

function finishRun(won: boolean) {
  g.won = won;
  g.enemies = [];
  if (g.real && g.chain) {
    // where the swords land: on the dragon wherever the fight ended, or hovering at its cave if it never came
    if (g.bossE) { if (g.dragonMode !== "down") g.dragonAt = { x: g.bossE.x, y: g.bossE.y }; }
    else { g.dragonMode = "hover"; g.dragonAt = { x: DRAGON.x - 70, y: DRAGON.y }; g.dragonT = g.time; }
    g.phase = "strike";
    const before = g.chain.before;
    g.strikeHp = before.hp; g.strikeHits = 0; g.strikeTotal = g.knights.length; g.strikeDefeated = false; g.strikeStart = g.time;
    g.shownHp = before.hp;
    g.strikes = g.knights.map((tw, i) => ({
      sx: tw.x, sy: tw.y, cx: (tw.x + g.dragonAt.x) / 2 + rnd(-60, 60), cy: Math.min(tw.y, g.dragonAt.y) - rnd(120, 220),
      t: -0.7 - i * 0.2, dur: 0.9, spin: rnd(-1, 1),
    }));
    banner(won ? "THE FORGE HOLDS" : "THE FORGE FELL", "Your swords fly at the dragon…");
    (won ? sfx.win : sfx.lose)();
  } else {
    g.phase = "result";
    showResult();
    (won ? sfx.win : sfx.lose)();
  }
  syncStrip();
}

function updateStrike(dt: number) {
  const c = g.chain!;
  for (const s of g.strikes) {
    if (s.done) continue;
    s.t += dt;
    if (s.t >= s.dur) {
      s.done = true;
      g.strikeHits++;
      g.strikeHp = Math.max(0, g.strikeHp - RULES.SWORD_DAMAGE);
      g.dragonFlash = 1; g.shake = Math.max(g.shake, 5);
      const hx = g.dragonAt.x, hy = g.dragonAt.y, dh = g.dragonMode === "hover" ? 2.6 : 1.5;
      burst(hx, hy, 18, "#ffd9a8", 200, 0.6, 3, dh); ring(hx, hy, "#ffe2c0", 6, 70, 0.4, dh);
      float(hx + rnd(-20, 20), hy, `-${RULES.SWORD_DAMAGE}`, "#ffe27a", 20, 1, dh + 0.8);
      sfx.strike();
    }
  }
  if (g.strikeHits >= g.strikeTotal && !g.strikeEnd) {
    g.strikeEnd = g.time + 1.2;
    if (c.defeated) {
      g.strikeDefeated = true;
      banner("BOSS DEFEATED", "Every mine region refills");
      sfx.boom(); g.shake = 14;
      for (let i = 0; i < 6; i++) setTimeout(() => burst(g.dragonAt.x + rnd(-60, 60), g.dragonAt.y + rnd(-40, 40), 26, i % 2 ? "#ffd36b" : "#ff5c7a", 260, 0.9, 3.4, 2.2), i * 140);
    } else if (c.after) {
      g.strikeHp = c.after.hp; // match the chain (other players may have hit too)
    }
  }
  if (g.strikeEnd && g.time >= g.strikeEnd) {
    g.strikeEnd = 0;
    frozen = null;
    if (c.after) boss = c.after;
    g.phase = "result";
    showResult();
  }
}

/* ───────────────────────── UI: strip, lobby, result ───────────────────────── */

const speeds = [1, 2, 3];
const lastText = new Map<string, string>();
function setText(id: string, v: string) { if (lastText.get(id) !== v) { lastText.set(id, v); $(id).textContent = v; } }
const TITLES: Record<string, string> = { lobby: "FORGE DEFENSE", build: "CONSTRUCTION SITE", wave: "DEFEND THE FORGE", boss: "THE DRAGON", strike: "SWORD STRIKE", result: "BATTLE OVER" };
function syncStrip() {
  setText("hTitle", TITLES[g.phase]);
  setText("hScore", String(g.score));
  setText("hWave", `${g.phase === "lobby" ? 0 : Math.min(g.wave + (g.phase === "wave" ? 1 : 0), WAVES.length)} OF ${WAVES.length}`);
  setText("hLives", String(g.lives));
  const hg = $("hourglass") as HTMLButtonElement;
  hg.disabled = g.phase !== "build";
  hg.classList.toggle("ready", g.phase === "build");
  hg.classList.toggle("busy", g.phase === "wave" || g.phase === "boss");
  setText("hgLabel", g.phase === "build" ? `START WAVE ${g.wave + 1}` : g.phase === "wave" ? `WAVE ${g.wave + 1}` : g.phase === "boss" ? "DRAGON" : "");
  const left = g.n - g.knights.length;
  setText("hint",
    g.phase === "build" ? (left > 0 ? `Tap the grass to post a knight (${left} left). Tap a knight to take them back. The hourglass starts the wave and posts the rest.` : "All knights posted. Tap one to move them, or start the wave with the hourglass.")
    : g.phase === "wave" ? (left > 0 ? `You can still post ${left} knight${left > 1 ? "s" : ""}.` : g.wave === WAVES.length - 1 ? "Last wave. Then the dragon comes." : "Hold the line!")
    : g.phase === "boss" ? "Break the dragon's armor before it reaches the forge!"
    : g.phase === "strike" ? "Your swords are striking the world boss."
    : g.phase === "result" ? "Run finished." : "Pick your swords to begin.");
}
setInterval(syncStrip, 250);

/** Per-frame HUD bits: boss bar, banner, hit flash. */
const bossBar = document.querySelector(".bossbar") as HTMLElement;
function syncFx() {
  const view = frozen ?? boss;
  // the bar belongs to the dragon only once it shows up: its on-screen armor first, then the real chain HP
  bossBar.style.display = g.phase === "build" || g.phase === "wave" ? "none" : "";
  if (g.phase === "boss" && g.bossE) {
    setText("bossName", "THE DRAGON · ARMOR");
    setText("bossHp", `${Math.max(0, Math.round(g.bossE.hp))} / ${g.bossE.max}`);
    $("bossFill").style.width = `${clamp(g.bossE.hp / g.bossE.max, 0, 1) * 100}%`;
  } else {
    setText("bossName", `WORLD BOSS · EPOCH ${view.epoch}`);
    setText("bossHp", `${Math.max(0, Math.round(g.shownHp))} / ${view.maxHp} HP`);
    $("bossFill").style.width = `${clamp(g.shownHp / view.maxHp, 0, 1) * 100}%`;
  }
  const b = g.banner, el = $("banner");
  if (b.t > 0) {
    const a = clamp(Math.min(b.t, 2.2 - b.t) * 3, 0, 1);
    setText("bannerText", b.text); setText("bannerSub", b.sub);
    el.style.opacity = String(a); el.style.transform = `translate(-50%,-50%) scale(${0.85 + 0.15 * a})`;
  } else el.style.opacity = "0";
  $("flash").style.opacity = String(clamp(g.redFlash, 0, 1) * 0.75);
}

let swords = 0;
let rewardLeft = -1; // today's remaining boss-reward gold; -1 until the first read
let want = 3;
let busy = false;

function renderLobby() {
  $("cnt").textContent = String(want);
  $("own").textContent = `you own ${swords}`;
  $("wOwn").textContent = swords > 0 ? `You hold ${swords} sword${swords > 1 ? "s" : ""}: ${swords} knight${swords > 1 ? "s" : ""} ready to march.` : "You hold no swords yet. Forge them in Forge It or buy them in the lobby.";
  $("dmgPer").textContent = String(RULES.SWORD_DAMAGE);
  $("plan").textContent = `${want} sword${want > 1 ? "s" : ""} → ${want} knight${want > 1 ? "s" : ""}, ${want * RULES.SWORD_DAMAGE} damage to the boss, up to ${want * RULES.BOSS_REWARD_PER_SWORD} gold.`;
  const enter = $("enter") as HTMLButtonElement;
  enter.disabled = busy || want > swords;
  enter.textContent = busy ? "Waiting for the chain…" : want > swords ? `Need ${want - swords} more sword${want - swords > 1 ? "s" : ""}` : "Burn swords & defend";
  ($("practice") as HTMLButtonElement).disabled = busy;
  ($("goldWarn") as HTMLElement).hidden = rewardLeft !== 0; // 0 = the daily reward budget is spent
}
async function refreshInv() {
  try {
    const [inv, gold] = await Promise.all([world.read.inventory(), world.read.goldLeftToday()]);
    swords = inv.sword; rewardLeft = gold.reward;
    if (want > MAX_SWORDS) want = MAX_SWORDS;
    renderLobby();
    refreshOffers(); // Buy amounts depend on how many swords are missing (re-renders only when that changes)
  } catch { /* RPC hiccup: keep last value */ }
}
refreshInv(); setInterval(refreshInv, 2500);

$("minus").onclick = () => { want = Math.max(1, want - 1); renderLobby(); refreshOffers(); };
$("plus").onclick = () => { want = Math.min(MAX_SWORDS, want + 1); renderLobby(); refreshOffers(); };

let lastSig = "";
async function refreshOffers() {
  const offers = (await world.read.openOffers(Item.SWORD).catch(() => [])).slice(0, 4);
  const missing = Math.max(0, want - swords);
  const sig = JSON.stringify([offers, missing]);
  if (sig === lastSig) return; // re-render only on change so buttons stay clickable
  lastSig = sig;
  const body = $("offers");
  body.textContent = "";
  if (!offers.length) {
    const tr = document.createElement("tr"), td = document.createElement("td");
    td.className = "dim"; td.textContent = "No swords for sale yet. Forge one in Forge It, or wait for a smith.";
    tr.appendChild(td); body.appendChild(tr); return;
  }
  for (const o of offers) {
    const tr = document.createElement("tr");
    const cells = [`Sword`, short(o.seller), `${o.amount} left`, `${o.price} 🪙`];
    cells.forEach((t, i) => { const td = document.createElement("td"); td.textContent = t; if (i === 1) td.className = "dim"; tr.appendChild(td); });
    const td = document.createElement("td"), b = document.createElement("button");
    // ONE tx buys everything still missing (or the whole offer, if it is smaller): Monad bills per transaction
    const n = Math.min(o.amount, missing);
    b.textContent = n > 0 ? `Buy ${n}` : "Enough";
    b.disabled = n <= 0;
    b.onclick = () => act("Buy", () => world.buy(o.id, n), () => { refreshHud(); refreshInv(); });
    td.appendChild(b); tr.appendChild(td); body.appendChild(tr);
  }
}
refreshOffers(); setInterval(refreshOffers, 3000);

function parseHit(rc: TransactionReceipt) {
  let damage = 0, reward = 0, defeated = false;
  for (const l of rc.logs) {
    if (l.address.toLowerCase() !== world.address.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: worldAbi, data: l.data, topics: l.topics });
      if (ev.eventName === "BossAttacked" && (ev.args as any).player?.toLowerCase() === world.player?.toLowerCase()) {
        damage = Number((ev.args as any).damage); reward = Number((ev.args as any).reward);
      }
      if (ev.eventName === "BossDefeated") defeated = true;
    } catch { /* not a world event */ }
  }
  return { damage, reward, defeated };
}

async function enterReal() {
  if (busy || want > swords) return;
  gesture = true; audio();
  busy = true; renderLobby();
  try {
    const before = (await world.read.boss().catch(() => null)) ?? boss;
    const { hash, done } = await world.attackBoss(want);
    const rc = (await done) as TransactionReceipt;
    const hit = parseHit(rc);
    const after = await world.read.boss().catch(() => null);
    g.chain = { before, after, damage: hit.damage || want * RULES.SWORD_DAMAGE, reward: hit.reward, defeated: hit.defeated, hash };
    frozen = before; // keep the bar at the pre-strike value until the swords land
    g.shownHp = before.hp;
    beginRun(want, true);
  } catch (e) {
    toast(`Attack: ${revertReason(e)}`, true);
  } finally {
    busy = false; refreshHud(); refreshInv(); renderLobby();
  }
}

function startPractice() {
  gesture = true; audio();
  g.chain = null; frozen = null;
  beginRun(want, false);
}

function showResult() {
  const won = g.won;
  $("rTitle").textContent = won ? "Victory: the forge held" : "Defeat: the forge fell";
  $("rTitle").style.color = won ? "#3ddc97" : "#ff5c7a";
  $("rSub").textContent = g.real
    ? "The chain already settled your swords when you entered. Winning or losing here does not change it."
    : "Practice run: nothing went on chain and no swords were spent.";
  $("rGame").textContent = `Waves held: ${won ? WAVES.length : g.wave}/${WAVES.length} · Kills: ${g.kills} · Forge: ${g.lives}/${START_LIVES} · Score: ${g.score}`;
  const box = $("rChain");
  box.textContent = "";
  const line = (html: (el: HTMLElement) => void) => { const d = document.createElement("div"); html(d); box.appendChild(d); };
  if (g.real && g.chain) {
    const c = g.chain;
    line((d) => { d.textContent = `Swords burned: ${g.n} · Damage dealt: ${c.damage}`; });
    line((d) => { d.textContent = c.defeated ? "The world boss was defeated by this strike. Every region refilled." : `World boss HP now: ${(c.after ?? boss).hp} / ${(c.after ?? boss).maxHp}`; });
    line((d) => { d.textContent = `Gold reward: +${c.reward} (paid by the contract from the capped daily budget)`; });
    line((d) => { d.className = "note"; d.textContent = `tx ${short(c.hash)}`; });
  } else {
    box.textContent = "Nothing on chain for a practice run. Bring real swords to hit the world boss.";
  }
  $("result").classList.add("on");
  refreshHud(); refreshInv(); pollBoss();
  syncStrip();
}

$("again").onclick = () => { g.phase = "lobby"; frozen = null; g.chain = null; g.knights = []; g.bossE = null; g.dragonMode = "off"; g.n = want; $("result").classList.remove("on"); $("lobby").classList.add("on"); syncStrip(); refreshInv(); refreshOffers(); };
$("enter").onclick = enterReal;
$("wEnter").onclick = () => { gesture = true; audio(); $("welcome").classList.remove("on"); $("lobby").classList.add("on"); };
$("practice").onclick = startPractice;
$("hourglass").onclick = () => { gesture = true; audio(); startWave(); };
$("mute").onclick = () => { muted = !muted; $("mute").textContent = muted ? "🔇" : "🔊"; gesture = true; };
$("speed").onclick = () => { g.speed = speeds[(speeds.indexOf(g.speed) + 1) % speeds.length]; $("speed").textContent = `${g.speed}×`; };

/* ───────────────────────── input ───────────────────────── */

const canvas = $("c") as HTMLCanvasElement;
const r3d = createRenderer(canvas);
const live = () => g.phase === "build" || g.phase === "wave" || g.phase === "boss";
function knightAt(p: V): Knight | null {
  let best: Knight | null = null, bd = 34;
  for (const k of g.knights) { const d = Math.hypot(k.x - p.x, k.y - p.y); if (d < bd) { bd = d; best = k; } }
  return best;
}
function aim(e: PointerEvent) {
  const p = r3d.pickGround(e);
  if (!p) { g.hover = null; return; }
  const kn = knightAt(p);
  g.hover = { x: p.x, y: p.y, knight: kn, ok: !kn && g.knights.length < g.n && validSpot(p.x, p.y) };
}
canvas.addEventListener("pointermove", (e) => {
  aim(e);
  const h = g.hover;
  canvas.style.cursor = !h || !live() ? "default" : h.ok || (h.knight && g.phase === "build") ? "pointer" : g.knights.length < g.n ? "not-allowed" : "default";
});
canvas.addEventListener("pointerleave", () => { g.hover = null; });
canvas.addEventListener("pointerdown", (e) => {
  gesture = true;
  if (!live()) return;
  aim(e);
  const h = g.hover;
  if (!h) return;
  if (h.knight) { if (g.phase === "build") { removeKnight(h.knight); sfx.place(); } }
  else if (h.ok) placeKnight(h.x, h.y);
  else if (g.knights.length < g.n) toast("Can't post a knight there");
  syncStrip();
});

/* ───────────────────────── main loop ───────────────────────── */

let last = performance.now();
function frame(now: number) {
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (document.hidden) dt = 0;
  // fixed sub-steps keep fast-forward stable
  const total = dt * g.speed, steps = Math.max(1, Math.ceil(total / (1 / 60)));
  for (let i = 0; i < steps; i++) update(total / steps);
  syncFx();
  r3d.render();
  requestAnimationFrame(frame);
}

renderLobby();
syncStrip();
requestAnimationFrame(frame);

if (import.meta.env.DEV) (window as any).__td = { g, boss: () => boss, setSwords: (n: number) => { swords = n; renderLobby(); }, beginRun, startWave, autoPlace, update, render: () => { syncFx(); r3d.render(); }, r3d };
