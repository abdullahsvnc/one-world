// Shared game state and constants. Used by the simulation (td.ts) and the 3D renderer (td3d.ts).
import { RULES } from "../../sdk/world";

export type BossView = { hp: number; maxHp: number; epoch: number };

/* ───────────────────────── tiny helpers ───────────────────────── */

export type V = { x: number; y: number };
export const W = 960, H = 540;
export const TAU = Math.PI * 2;
export const rnd = (a: number, b: number) => a + Math.random() * (b - a);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);


/* ───────────────────────── world layout ───────────────────────── */

// Enemies walk from the dragon's lair (right) to the forge (left).
export const PATH: V[] = [
  { x: 990, y: 175 }, { x: 700, y: 175 }, { x: 700, y: 360 }, { x: 480, y: 360 },
  { x: 480, y: 150 }, { x: 250, y: 150 }, { x: 250, y: 380 }, { x: 78, y: 380 },
];
export const CUM: number[] = [0];
for (let i = 1; i < PATH.length; i++) CUM.push(CUM[i - 1] + Math.hypot(PATH[i].x - PATH[i - 1].x, PATH[i].y - PATH[i - 1].y));
export const PATH_LEN = CUM[CUM.length - 1];
export function posAt(d: number): V {
  d = clamp(d, 0, PATH_LEN);
  let i = 1;
  while (i < CUM.length - 1 && CUM[i] < d) i++;
  const t = (d - CUM[i - 1]) / (CUM[i] - CUM[i - 1] || 1);
  return { x: lerp(PATH[i - 1].x, PATH[i].x, t), y: lerp(PATH[i - 1].y, PATH[i].y, t) };
}

// Good spots: used by auto-place (in priority order) and kept clear of scenery. Players can post a knight anywhere valid.
export const SPOTS: V[] = [
  { x: 380, y: 260 }, { x: 620, y: 260 }, { x: 160, y: 275 }, { x: 330, y: 335 }, { x: 590, y: 445 },
  { x: 800, y: 255 }, { x: 180, y: 100 }, { x: 380, y: 70 }, { x: 770, y: 445 }, { x: 160, y: 465 },
];
export const RANGE = 150;
/** Tree positions (filled by the renderer) so knights are not posted inside a tree. */
export const obstacles: V[] = [];
/** Where a knight may stand: on grass, off the lane, clear of the forge, the dragon, trees, the HUD and other knights. */
export function validSpot(x: number, y: number): boolean {
  if (x < 40 || x > 920 || y < 60 || y > 470) return false;
  if (x > 860 && y > 400) return false; // hourglass button
  if (distToPath(x, y) < 42) return false;
  if (Math.hypot(x - FORGE.x, y - FORGE.y) < 85) return false;
  if (Math.hypot(x - DRAGON.x, y - DRAGON.y) < 120) return false;
  if (obstacles.some((o) => Math.hypot(o.x - x, o.y - y) < 40)) return false;
  return !g.knights.some((k) => Math.hypot(k.x - x, k.y - y) < 46);
}
export const DRAGON: V = { x: 850, y: 100 }; // hovers above the cave mouth
export const FORGE: V = { x: 46, y: 384 };

/* ───────────────────────── game data ───────────────────────── */

export type Kind = "grunt" | "runner" | "brute" | "boss";
export const KIND: Record<Kind, { hp: number; speed: number; r: number; score: number }> = {
  grunt: { hp: 40, speed: 58, r: 11, score: 10 },
  runner: { hp: 22, speed: 105, r: 9, score: 15 },
  brute: { hp: 230, speed: 34, r: 17, score: 40 },
  boss: { hp: 1, speed: 24, r: 34, score: 500 }, // hp is set per run, see bossHp()
};
export const WAVES: { k: Kind; count: number; gap: number }[][] = [
  [{ k: "grunt", count: 8, gap: 0.9 }],
  [{ k: "grunt", count: 8, gap: 0.8 }, { k: "runner", count: 6, gap: 0.5 }],
  [{ k: "grunt", count: 10, gap: 0.7 }, { k: "brute", count: 3, gap: 2 }],
  [{ k: "runner", count: 12, gap: 0.4 }, { k: "brute", count: 5, gap: 1.6 }],
  [{ k: "grunt", count: 14, gap: 0.5 }, { k: "runner", count: 8, gap: 0.4 }, { k: "brute", count: 7, gap: 1.3 }],
];
export const START_LIVES = 10;
/** The dragon walks the lane after the last wave. At 0 HP it is staggered (not dead): your swords then strike it. */
export const bossHp = (n: number) => 1650 + 200 * n;
// Knights: planted at a post, slash at goblins inside RANGE.
export const KNIGHT_DMG = 18;
export const SWING_GAP = 0.7;
export const SWING_TIME = 0.32;
export const HIT_AT = 0.14; // seconds into a swing when the blade lands

export type Enemy = { k: Kind; d: number; hp: number; max: number; flash: number; age: number; x: number; y: number; dead?: boolean };
export type Knight = { id: number; x: number; y: number; ang: number; idle: number; cd: number; born: number; target: Enemy | null; swing: number; hitIn: number; moving: boolean; walk: number };
export type Strike = { sx: number; sy: number; cx: number; cy: number; t: number; dur: number; spin: number; done?: boolean };
export type Part = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; drag: number; ring?: boolean; grow?: number; add: boolean; grav?: number; h?: number; vh?: number };
export type FloatText = { x: number; y: number; text: string; life: number; max: number; color: string; size: number; h?: number };

export type Phase = "lobby" | "build" | "wave" | "boss" | "strike" | "result";
export const g = {
  phase: "lobby" as Phase,
  real: false,
  n: 3,
  knights: [] as Knight[],
  enemies: [] as Enemy[],
  bossE: null as Enemy | null,
  dragonMode: "off" as "off" | "walk" | "down" | "hover",
  dragonAt: { x: 0, y: 0 },
  dragonT: 0,
  strikes: [] as Strike[],
  parts: [] as Part[],
  texts: [] as FloatText[],
  queue: [] as { t: number; k: Kind }[],
  clock: 0,
  wave: 0,
  lives: START_LIVES,
  kills: 0,
  score: 0,
  speed: 1,
  time: 0,
  shake: 0,
  forgeHit: 0,
  redFlash: 0,
  spawnPulse: 0,
  dragonFlash: 0,
  banner: { text: "", sub: "", t: 0 },
  hover: null as null | { x: number; y: number; ok: boolean; knight: Knight | null },
  // boss bar shown on screen
  shownHp: RULES.BOSS_BASE_HP as number,
  strikeHp: 0, strikeHits: 0, strikeTotal: 0, strikeEnd: 0, strikeDefeated: false, strikeStart: 0,
  chain: null as null | { before: BossView; after: BossView | null; damage: number; reward: number; defeated: boolean; hash: string },
  won: false,
};


export function mulberry(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function distToPath(x: number, y: number) {
  let best = 1e9;
  for (let i = 1; i < PATH.length; i++) {
    const a = PATH[i - 1], b = PATH[i];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / l2, 0, 1);
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t)));
  }
  return best;
}
