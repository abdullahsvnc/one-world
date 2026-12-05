// Mine It 3D view (three.js). Draws the island and plays the miner's animations; it holds no game state.
// Look matches Forge Defense: toon shading + inverted-hull ink outlines, models built from primitives.
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const TAU = Math.PI * 2;
const INK = 0x2f2312;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
function mulberry(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ───────── toon look (copied from td3d.ts so both games share one style) ───────── */

const gradient = (() => {
  const t = new THREE.DataTexture(new Uint8Array([100, 158, 212, 255]), 4, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
})();
const toonCache = new Map<number, THREE.MeshToonMaterial>();
const toon = (color: number) => {
  let m = toonCache.get(color);
  if (!m) { m = new THREE.MeshToonMaterial({ color, gradientMap: gradient }); toonCache.set(color, m); }
  return m;
};
const hullCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function hull(geo: THREE.BufferGeometry) {
  let h = hullCache.get(geo);
  if (!h) {
    const c = geo.clone();
    c.deleteAttribute("uv"); c.deleteAttribute("normal");
    h = mergeVertices(c, 1e-4); h.computeVertexNormals();
    hullCache.set(geo, h);
  }
  return h;
}
const outlineMats = new Map<number, THREE.MeshBasicMaterial>();
function outlineMat(w: number) {
  const key = Math.round(w * 2000);
  let m = outlineMats.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uW = { value: w };
      sh.vertexShader = "uniform float uW;\n" + sh.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = position + normalize(normal) * uW;");
    };
    m.customProgramCacheKey = () => "outline";
    outlineMats.set(key, m);
  }
  return m;
}
const SPH = new THREE.SphereGeometry(1, 18, 12);
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 18);
const CONE = new THREE.ConeGeometry(1, 1, 12);
const DODE = new THREE.DodecahedronGeometry(1, 0);
const DISC = new THREE.CylinderGeometry(1, 1, 1, 64); // smooth discs for the island and pads

type Mat = number | THREE.Material;
function shape(geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, color: Mat, ol = 0.05) {
  const m = new THREE.Mesh(geo, typeof color === "number" ? toon(color) : color);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  m.receiveShadow = true;
  if (ol > 0) m.add(new THREE.Mesh(hull(geo), outlineMat(ol / Math.max(sx, sy, sz))));
  return m;
}
const sph = (r: number, c: Mat, ol = 0.05) => shape(SPH, r, r, r, c, ol);
const at = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number) => { o.position.set(x, y, z); return o; };

/* ───────── layout ───────── */

/** Region centres on the island (x, z). 0-3 iron hills on the left, 4-7 pine groves on the right. */
export const REGION_POS: readonly (readonly [number, number])[] = [
  [-7.4, -2.2], [-3.6, -2.9], [-7.0, 2.0], [-3.3, 1.5],
  [3.6, -2.9], [7.4, -2.2], [3.3, 1.5], [7.0, 2.0],
];
const WOOD_FROM = 4;
const SLOTS = 6; // rocks or trees per region; how many stand shows the reserve
const HOME = new THREE.Vector3(0, 0, 3.0);
const PICK_RADIUS = 1.9;

/* ───────── model builders ───────── */

function makeBoulder(R: () => number) {
  const g = new THREE.Group();
  const s = 0.48 + R() * 0.26;
  const b = shape(DODE, s, s * 0.82, s, R() < 0.5 ? 0x7f8ba0 : 0x6c7890, 0.05);
  b.rotation.set(R() * 3, R() * 3, R() * 3);
  g.add(at(b, 0, s * 0.6, 0));
  for (let k = 0; k < 3; k++) {
    const a = R() * TAU;
    const n = shape(DODE, 0.13, 0.11, 0.13, k ? 0xc9672e : 0xe08a45, 0.03);
    n.rotation.set(R() * 3, R() * 3, 0);
    g.add(at(n, Math.cos(a) * s * 0.72, s * (0.55 + R() * 0.5), Math.sin(a) * s * 0.72));
  }
  return g;
}

function makePine(R: () => number, big = 1) {
  const g = new THREE.Group();
  const h = (0.85 + R() * 0.35) * big;
  const c1 = R() < 0.5 ? 0x2f7d3b : 0x3a8c42;
  g.add(at(shape(CYL, 0.12 * h, 0.6 * h, 0.12 * h, 0x7a4a22, 0.04), 0, 0.3 * h, 0));
  g.add(at(shape(CONE, 0.72 * h, 0.95 * h, 0.72 * h, c1, 0.06), 0, 0.9 * h, 0));
  g.add(at(shape(CONE, 0.56 * h, 0.8 * h, 0.56 * h, 0x4ea24e, 0.05), 0, 1.35 * h, 0));
  g.add(at(shape(CONE, 0.38 * h, 0.62 * h, 0.38 * h, c1, 0.05), 0, 1.75 * h, 0));
  return g;
}

/** The miner: faces +x, the tool arm swings about z. */
function makeMiner() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const shirt = 0xd8553a, overall = 0x3f6fc4, skin = 0xf2c9a0, boot = 0x3a2a1a, helmet = 0xf2c14e;
  const legs = [-1, 1].map((s) => {
    const pv = new THREE.Group(); pv.position.set(0, 0.45, s * 0.12);
    pv.add(at(shape(CYL, 0.09, 0.42, 0.09, overall, 0.03), 0, -0.2, 0));
    pv.add(at(shape(BOX, 0.25, 0.1, 0.16, boot, 0.025), 0.05, -0.43, 0));
    body.add(pv);
    return pv;
  });
  body.add(at(shape(CYL, 0.24, 0.5, 0.22, shirt, 0.04), 0, 0.72, 0));
  body.add(at(shape(BOX, 0.06, 0.34, 0.36, overall, 0.025), 0.2, 0.62, 0)); // bib
  for (const s of [-1, 1]) body.add(at(shape(BOX, 0.05, 0.3, 0.06, overall, 0.02), 0.19, 0.86, s * 0.13)); // straps
  body.add(at(sph(0.21, skin, 0.04), 0, 1.16, 0)); // head
  body.add(at(sph(0.06, 0xe8a882, 0.02), 0.21, 1.13, 0)); // nose
  body.add(at(shape(SPH, 0.1, 0.07, 0.17, 0x6b4423, 0.025), 0.15, 1.03, 0)); // beard
  for (const s of [-1, 1]) body.add(at(sph(0.032, INK, 0), 0.19, 1.2, s * 0.07));
  const hat = shape(new THREE.SphereGeometry(1, 16, 10, 0, TAU, 0, Math.PI * 0.5), 0.24, 0.22, 0.24, helmet, 0.04);
  body.add(at(hat, 0, 1.2, 0));
  body.add(at(shape(CYL, 0.3, 0.03, 0.3, helmet, 0.03), 0, 1.2, 0)); // brim
  body.add(at(sph(0.06, 0xfff6c8, 0.025), 0.2, 1.33, 0)); // lamp
  const armL = new THREE.Group(); armL.position.set(0, 0.94, -0.28); armL.rotation.z = 0.3;
  armL.add(at(shape(CYL, 0.06, 0.34, 0.06, shirt, 0.025), 0, -0.17, 0));
  armL.add(at(sph(0.075, skin, 0.025), 0, -0.36, 0));
  body.add(armL);
  const armR = new THREE.Group(); armR.position.set(0, 0.94, 0.28);
  armR.add(at(shape(CYL, 0.06, 0.34, 0.06, shirt, 0.025), 0, -0.17, 0));
  armR.add(at(sph(0.075, skin, 0.025), 0, -0.36, 0));
  // pickaxe: handle along -y from the hand, curved head across the end
  const pick = new THREE.Group();
  pick.add(at(shape(CYL, 0.04, 0.8, 0.04, 0x8a5a2b, 0.025), 0, -0.6, 0));
  pick.add(at(shape(BOX, 0.62, 0.08, 0.08, 0xb8c2cc, 0.03), 0.05, -1.0, 0));
  const tip = shape(CONE, 0.06, 0.2, 0.06, 0xdfe6ee, 0.025); tip.rotation.z = -Math.PI / 2;
  pick.add(at(tip, 0.45, -1.0, 0));
  // axe: same handle, flat blade forward
  const axe = new THREE.Group();
  axe.add(at(shape(CYL, 0.04, 0.8, 0.04, 0x8a5a2b, 0.025), 0, -0.6, 0));
  axe.add(at(shape(BOX, 0.32, 0.26, 0.06, 0xb8c2cc, 0.03), 0.14, -0.94, 0));
  axe.add(at(shape(BOX, 0.05, 0.3, 0.07, 0xeef3f7, 0.02), 0.31, -0.94, 0));
  armR.add(pick, axe);
  body.add(armR);
  root.scale.setScalar(1.15);
  return { root, body, legs, armR, pick, axe };
}

/* ───────── scene ───────── */

type Slot = { g: THREE.Group; wob: number; base: THREE.Vector3 };
type Region = { wood: boolean; x: number; z: number; slots: Slot[]; shown: number; target: number; pad: THREE.Mesh; padMat: THREE.MeshToonMaterial; ring: THREE.Mesh; flash: number };
type Part = { m: THREE.Mesh; v: THREE.Vector3; s: THREE.Vector3; life: number; max: number };

export interface MineScene {
  /** One overlay label per region; the game fills its text. */
  labels: HTMLElement[];
  /** Sets how full a region is (0..1); the view grows or shrinks toward it. */
  setReserve(region: number, frac: number): void;
  /** Queues one swing: the miner walks to the region and strikes. */
  swing(region: number): void;
  /** Text that rises from a region (cls: "good" | "bad" | "other"). */
  float(region: number, text: string, cls?: string): void;
  /** Chips without the miner, for another player's gather. */
  burst(region: number): void;
  /** Sparkles on every region (boss defeated, regions refilled). */
  refill(): void;
}

export function createMineScene(
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  on: { region(i: number): void; impact(i: number, wood: boolean): void },
): MineScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fd3f0);
  const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 150);
  const camTarget = new THREE.Vector3(0, 0, 0.4);
  const camBase = new THREE.Vector3();

  scene.add(new THREE.HemisphereLight(0xfff4d6, 0x6a8f4a, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(-7, 14, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 11, bottom: -11, near: 1, far: 45 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  scene.add(sun);

  // sea, foam and island
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(120, 120).rotateX(-Math.PI / 2), toon(0x3f9fd2));
  sea.position.y = -0.62;
  scene.add(sea);
  const foam = shape(DISC, 12.3, 0.06, 7.6, 0xe6f6fc, 0);
  at(foam, 0, -0.58, 0);
  scene.add(foam);
  scene.add(at(shape(DISC, 11.6, 0.9, 6.9, 0xe2c27a, 0.08), 0, -0.45, 0)); // sand cliff
  const top = shape(DISC, 11.0, 0.1, 6.35, 0x7db93a, 0.04);
  scene.add(at(top, 0, 0, 0));
  scene.add(at(shape(DISC, 4.9, 0.12, 4.6, 0xa3a9b3, 0.04), -5.4, 0.02, -0.3)); // rocky ground (iron)
  scene.add(at(shape(DISC, 4.9, 0.11, 4.6, 0x5f9c34, 0.04), 5.4, 0.02, -0.3)); // forest floor (wood)
  scene.add(at(shape(DISC, 1.5, 0.12, 1.1, 0xe2c077, 0.03), 0, 0.02, 3.0)); // camp patch

  const R = mulberry(7);
  // backdrop: grey mountains with ore veins (left), tall pines (right)
  for (const [x, z, s] of [[-8.6, -4.9, 2.1], [-6.0, -5.5, 1.7], [-3.6, -5.7, 1.2], [-9.8, -2.0, 1.2]] as const) {
    const m = shape(DODE, s, s * 1.15, s, 0x8794a8, 0.08);
    m.rotation.set(0.3, R() * 3, 0.1);
    scene.add(at(m, x, s * 0.55, z));
    const cap = shape(DODE, s * 0.45, s * 0.35, s * 0.45, 0xf4f7fb, 0.05);
    scene.add(at(cap, x, s * 1.45, z));
    for (let k = 0; k < 3; k++) scene.add(at(shape(DODE, 0.18, 0.14, 0.18, 0xc9672e, 0.03), x + (R() - 0.5) * s, 0.5 + R() * s, z + s * 0.75));
  }
  for (let k = 0; k < 9; k++) {
    const p = makePine(R, 1.35 + R() * 0.4);
    scene.add(at(p, 2.6 + k * 0.9 + R() * 0.3, 0, -5.0 - R() * 0.9 + (k % 2) * 0.4));
  }
  // camp: mine cart with ore, by the miner's home
  const cart = new THREE.Group();
  cart.add(at(shape(BOX, 1.0, 0.45, 0.65, 0x8a5a2b, 0.04), 0, 0.42, 0));
  for (const [x, z] of [[-0.32, 0.36], [0.32, 0.36], [-0.32, -0.36], [0.32, -0.36]]) {
    const w = shape(CYL, 0.15, 0.06, 0.15, 0x4a4f5a, 0.03); w.rotation.x = Math.PI / 2;
    cart.add(at(w, x, 0.16, z));
  }
  for (let k = 0; k < 5; k++) cart.add(at(shape(DODE, 0.17, 0.14, 0.17, k % 2 ? 0xc9672e : 0x7f8ba0, 0.03), (R() - 0.5) * 0.6, 0.7, (R() - 0.5) * 0.35));
  cart.rotation.y = 0.3;
  scene.add(at(cart, 1.3, 0, 3.4));
  const logs = new THREE.Group();
  for (let k = 0; k < 3; k++) {
    const l = shape(CYL, 0.14, 0.9, 0.14, 0x9a6232, 0.03); l.rotation.z = Math.PI / 2;
    logs.add(at(l, 0, 0.14 + (k === 2 ? 0.24 : 0), (k === 2 ? 0 : k - 0.5) * 0.28));
  }
  scene.add(at(logs, -1.4, 0, 3.4));
  // grass tufts and pebbles on open ground
  for (let k = 0; k < 40; k++) {
    const x = (R() - 0.5) * 20, z = (R() - 0.5) * 11;
    if ((x / 10.5) ** 2 + (z / 6) ** 2 > 0.85) continue;
    if (REGION_POS.some(([rx, rz]) => Math.hypot(rx - x, rz - z) < 1.9) || Math.hypot(x, z - 3) < 2) continue;
    scene.add(at(x < 0 ? shape(DODE, 0.14, 0.1, 0.14, 0x8d96a6, 0.025) : sph(0.13, 0x5a9a30, 0.025), x, 0.08, z));
  }

  // regions
  const regions: Region[] = REGION_POS.map(([x, z], i) => {
    const wood = i >= WOOD_FROM;
    const padMat = toon(wood ? 0x6aa33c : 0x9198a4).clone();
    const pad = shape(DISC, 1.55, 0.08, 1.55, padMat, 0.035);
    scene.add(at(pad, x, 0.07, z));
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.62, 1.85, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0, depthWrite: false }));
    scene.add(at(ring, x, 0.14, z));
    const slots: Slot[] = [];
    for (let k = 0; k < SLOTS; k++) {
      const a = (k / (SLOTS - 1)) * TAU + i;
      const r = k === 0 ? 0 : 0.95;
      const base = new THREE.Vector3(x + Math.cos(a) * r + (R() - 0.5) * 0.15, 0.1, z + Math.sin(a) * r * 0.85 + (R() - 0.5) * 0.15);
      if (wood) scene.add(at(shape(CYL, 0.15, 0.16, 0.15, 0xb07c45, 0.03), base.x, 0.15, base.z)); // stump
      else scene.add(at(shape(DODE, 0.16, 0.08, 0.16, 0x6c7486, 0.025), base.x + 0.1, 0.12, base.z)); // rubble
      const g = wood ? makePine(R) : makeBoulder(R);
      g.position.copy(base);
      g.rotation.y = R() * TAU;
      scene.add(g);
      slots.push({ g, wob: 0, base });
    }
    return { wood, x, z, slots, shown: 1, target: 1, pad, padMat, ring, flash: 0 };
  });

  // overlay labels (game sets the text)
  const labels = regions.map(() => {
    const el = document.createElement("div");
    el.className = "lab";
    overlay.appendChild(el);
    return el;
  });

  // miner
  const miner = makeMiner();
  miner.root.position.copy(HOME);
  miner.root.rotation.y = Math.PI / 2;
  scene.add(miner.root);
  const queue: number[] = [];
  let swingT = -1; // 0..1 while swinging
  let swingRegion = -1;
  let walkPhase = 0;

  // particles
  const parts: Part[] = [];
  function spawn(x: number, y: number, z: number, color: number, speed: number, size: number, life: number) {
    let p = parts.find((q) => q.life <= 0);
    if (!p) {
      if (parts.length >= 160) return;
      const m = new THREE.Mesh(BOX, toon(color));
      m.castShadow = true;
      scene.add(m);
      p = { m, v: new THREE.Vector3(), s: new THREE.Vector3(), life: 0, max: 1 };
      parts.push(p);
    }
    p.m.material = toon(color);
    p.m.visible = true;
    p.m.position.set(x, y, z);
    p.m.scale.setScalar(size);
    p.m.rotation.set(R() * 3, R() * 3, R() * 3);
    const a = R() * TAU;
    p.v.set(Math.cos(a) * speed * (0.4 + R()), 3 + R() * 3.5, Math.sin(a) * speed * (0.4 + R()));
    p.s.set((R() - 0.5) * 14, (R() - 0.5) * 14, (R() - 0.5) * 14);
    p.life = p.max = life;
  }
  function chips(i: number, n = 9) {
    const r = regions[i];
    const k = topSlot(r);
    const src = k >= 0 ? r.slots[k].base : new THREE.Vector3(r.x, 0.1, r.z);
    const cols = r.wood ? [0xb07c45, 0xe0b070, 0x4ea24e] : [0x7f8ba0, 0xc9672e, 0xb8c2cc];
    for (let q = 0; q < n; q++) spawn(src.x, 0.6, src.z, cols[q % cols.length], 2.4, 0.08 + R() * 0.08, 0.7 + R() * 0.3);
    if (k >= 0) r.slots[k].wob = 1;
  }
  function topSlot(r: Region) {
    for (let k = SLOTS - 1; k >= 0; k--) if (r.slots[k].g.visible) return k;
    return -1;
  }

  /* camera framing and picking */
  let shake = 0;
  let vw = 960, vh = 540;
  function resize() {
    vw = canvas.clientWidth || 960; vh = canvas.clientHeight || 540;
    renderer.setSize(vw, vh, false);
    camera.aspect = vw / vh;
    const wide = Math.max(1, 16 / 9 / camera.aspect);
    camBase.copy(camTarget).add(new THREE.Vector3(0, 0.75, 0.66).normalize().multiplyScalar(23 * wide));
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4);
  const hit = new THREE.Vector3();
  function pick(e: { clientX: number; clientY: number }) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    if (!ray.ray.intersectPlane(plane, hit)) return -1;
    let best = -1, bd = PICK_RADIUS;
    regions.forEach((g, i) => { const d = Math.hypot(g.x - hit.x, g.z - hit.z); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  let hover = -1;
  canvas.addEventListener("pointermove", (e) => { hover = pick(e); canvas.style.cursor = hover >= 0 ? "pointer" : "default"; });
  canvas.addEventListener("pointerleave", () => { hover = -1; });
  canvas.addEventListener("pointerdown", (e) => {
    const i = pick(e);
    if (i < 0) return;
    regions[i].flash = 1;
    on.region(i);
  });

  const proj = new THREE.Vector3();
  function toScreen(x: number, y: number, z: number) {
    proj.set(x, y, z).project(camera);
    return [((proj.x + 1) / 2) * vw, ((1 - proj.y) / 2) * vh] as const;
  }

  /* frame loop */
  const grey = new THREE.Color(0x8a8a80);
  const padBase = regions.map((r) => r.padMat.color.clone());
  const tmp = new THREE.Vector3();
  let last = performance.now();
  let time = 0;
  function frame(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; time += dt;

    // regions: grow / shrink toward the chain reserve
    regions.forEach((r, i) => {
      r.shown += (r.target - r.shown) * Math.min(1, dt * 2.5);
      const fill = r.shown * SLOTS;
      r.slots.forEach((s, k) => {
        const f = easeOut(clamp(fill - k, 0, 1));
        s.g.visible = f > 0.02;
        s.wob *= Math.exp(-dt * 6);
        const w = s.wob;
        s.g.scale.set(f * (1 + w * 0.12), f * (1 - w * 0.1), f * (1 + w * 0.12));
        s.g.rotation.z = Math.sin(time * 38) * 0.1 * w;
      });
      r.padMat.color.copy(padBase[i]).lerp(grey, r.shown < 0.01 ? 0.7 : 0);
      r.flash *= Math.exp(-dt * 7);
      const m = r.ring.material as THREE.MeshBasicMaterial;
      m.opacity = Math.max(hover === i ? 0.55 + Math.sin(time * 6) * 0.15 : 0, r.flash);
      const [sx, sy] = toScreen(r.x, 2.35, r.z);
      labels[i].style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
      labels[i].classList.toggle("empty", r.target <= 0);
    });

    // miner: walk to the next queued region, then swing
    const mr = miner.root;
    if (swingT < 0 && queue.length) {
      const r = regions[queue[0]];
      const dx = r.x - mr.position.x, dz = r.z - mr.position.z;
      const d = Math.hypot(dx, dz);
      const stand = 1.45;
      if (d > stand + 0.05) {
        const step = Math.min(d - stand, dt * 9);
        mr.position.x += (dx / d) * step; mr.position.z += (dz / d) * step;
        walkPhase += dt * 16;
      } else {
        swingRegion = queue.shift()!;
        swingT = 0;
      }
      mr.rotation.y = Math.atan2(-dz, dx);
      miner.pick.visible = !r.wood; miner.axe.visible = r.wood;
    }
    const walking = swingT < 0 && queue.length > 0;
    miner.legs[0].rotation.z = walking ? Math.sin(walkPhase) * 0.6 : 0;
    miner.legs[1].rotation.z = walking ? -Math.sin(walkPhase) * 0.6 : 0;
    miner.body.position.y = walking ? Math.abs(Math.sin(walkPhase)) * 0.08 : Math.sin(time * 2) * 0.015;
    if (swingT >= 0) {
      const before = swingT;
      swingT += dt / 0.26;
      // wind up behind the head, then strike forward and down
      const t = swingT;
      miner.armR.rotation.z = t < 0.45 ? -0.4 - (t / 0.45) * 2.3 : t < 0.6 ? -2.7 + ((t - 0.45) / 0.15) * 3.8 : 1.1 - ((t - 0.6) / 0.4) * 0.8;
      miner.body.rotation.z = t < 0.45 ? 0.12 * (t / 0.45) : t < 0.6 ? 0.12 - 0.35 * ((t - 0.45) / 0.15) : -0.23 * (1 - (t - 0.6) / 0.4);
      if (before < 0.6 && swingT >= 0.6) {
        chips(swingRegion);
        shake = Math.min(0.25, shake + 0.12);
        on.impact(swingRegion, regions[swingRegion].wood);
      }
      if (swingT >= 1) { swingT = -1; miner.armR.rotation.z = 0.3; miner.body.rotation.z = 0; }
    } else if (!queue.length) {
      miner.armR.rotation.z = 0.3;
    }

    // particles
    for (const p of parts) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.v.y -= 18 * dt;
      p.m.position.addScaledVector(p.v, dt);
      if (p.m.position.y < 0.12) { p.m.position.y = 0.12; p.v.y *= -0.35; p.v.x *= 0.6; p.v.z *= 0.6; }
      p.m.rotation.x += p.s.x * dt; p.m.rotation.y += p.s.y * dt;
      if (p.life < 0.25) p.m.scale.multiplyScalar(0.9);
      if (p.life <= 0) p.m.visible = false;
    }

    foam.scale.set(12.3 + Math.sin(time * 1.3) * 0.12, 0.06, 7.6 + Math.sin(time * 1.3) * 0.1);
    shake *= Math.exp(-dt * 9);
    camera.position.copy(camBase).add(tmp.set((R() - 0.5) * shake, (R() - 0.5) * shake, 0));
    camera.lookAt(camTarget);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    labels,
    setReserve(i, frac) { regions[i].target = clamp(frac, 0, 1); },
    swing(i) { if (queue.length < 4) queue.push(i); },
    float(i, text, cls = "good") {
      const r = regions[i];
      const [sx, sy] = toScreen(r.x, 2.0, r.z);
      const el = document.createElement("div");
      el.className = `fl ${cls}`;
      el.textContent = text;
      el.style.left = `${sx}px`; el.style.top = `${sy}px`;
      overlay.appendChild(el);
      setTimeout(() => el.remove(), 1500);
    },
    burst(i) { chips(i, 6); },
    refill() {
      regions.forEach((r) => {
        for (let q = 0; q < 10; q++) spawn(r.x + (R() - 0.5) * 2, 0.3, r.z + (R() - 0.5) * 2, q % 2 ? 0xffe27a : 0xffffff, 1.5, 0.07, 1.1);
      });
      shake = 0.3;
    },
  };
}
