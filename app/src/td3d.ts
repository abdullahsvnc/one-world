// Forge Defense 3D renderer (three.js). Reads the shared game state and draws it; it never changes it.
// Look: toon shading + inverted-hull outlines, all models built from primitives (no asset files).
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  g, W, H, TAU, PATH, PATH_LEN, SPOTS, obstacles, RANGE, DRAGON, FORGE, mulberry, distToPath, clamp, posAt,
  SWING_TIME, easeOut, lerp, type Enemy, type Kind, type Knight,
} from "./td-shared";

/** Logical game coordinates (960x540 px) to world units. */
const S = 40;
const X = (x: number) => (x - W / 2) / S;
const Z = (y: number) => (y - H / 2) / S;
const INK = 0x2f2312;
const CAVE = { x: 1030, y: 175 };

/* ───────────────────────── toon look ───────────────────────── */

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
const ownToon = (color: number) => toon(color).clone(); // private material, so it can flash on its own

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
const CYL = new THREE.CylinderGeometry(1, 1, 1, 14);
const CONE = new THREE.ConeGeometry(1, 1, 14);
const DODE = new THREE.DodecahedronGeometry(1, 0);
const TAPER = new THREE.CylinderGeometry(0.62, 0.78, 1, 10);

type Mat = number | THREE.Material;
/** One outlined primitive. `ol` is the outline thickness in world units. */
function shape(geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, color: Mat, ol = 0.05) {
  const m = new THREE.Mesh(geo, typeof color === "number" ? toon(color) : color);
  m.scale.set(sx, sy, sz);
  m.castShadow = true;
  if (ol > 0) m.add(new THREE.Mesh(hull(geo), outlineMat(ol / Math.max(sx, sy, sz))));
  return m;
}
const sph = (r: number, c: Mat, ol = 0.05) => shape(SPH, r, r, r, c, ol);
const at = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number) => { o.position.set(x, y, z); return o; };

/* ───────────────────────── model builders ───────────────────────── */

/** Sword lying along +x, pivot at the grip. */
function makeSword(len = 1): THREE.Group {
  const grp = new THREE.Group();
  grp.add(at(shape(BOX, 1.5, 0.07, 0.26, 0xeaf3fb, 0.035), 0.95, 0, 0));
  const tip = shape(CONE, 0.13, 0.32, 0.13, 0xeaf3fb, 0.03); tip.rotation.z = -Math.PI / 2;
  grp.add(at(tip, 1.86, 0, 0));
  grp.add(at(shape(BOX, 0.12, 0.1, 0.62, 0xf2c14e, 0.035), 0.18, 0, 0));
  const grip = shape(CYL, 0.065, 0.42, 0.065, 0x8a4b1f, 0.03); grip.rotation.z = Math.PI / 2;
  grp.add(at(grip, -0.08, 0, 0));
  grp.add(at(sph(0.1, 0xf2c14e, 0.03), -0.32, 0, 0));
  grp.scale.setScalar(len);
  return grp;
}

/** A knight: human built from primitives, faces +x. Sword arm swings about z. */
function makeKnight() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const steel = 0xc9d2dc, blue = 0x3f6fc4, skin = 0xf2c9a0, brown = 0x6b4423, gold = 0xf2c14e;
  const legs = [-1, 1].map((s) => {
    const pv = new THREE.Group(); pv.position.set(0, 0.45, s * 0.12);
    pv.add(at(shape(CYL, 0.085, 0.42, 0.085, brown, 0.03), 0, -0.2, 0));
    pv.add(at(shape(BOX, 0.24, 0.09, 0.15, 0x3a2a1a, 0.025), 0.05, -0.43, 0));
    body.add(pv);
    return pv;
  });
  body.add(at(shape(CYL, 0.23, 0.5, 0.21, blue, 0.04), 0, 0.7, 0));
  body.add(at(shape(BOX, 0.5, 0.07, 0.44, 0x8a4b1f, 0.03), 0, 0.5, 0)); // belt
  body.add(at(shape(BOX, 0.04, 0.22, 0.16, gold, 0.025), 0.22, 0.72, 0)); // tabard emblem
  for (const s of [-1, 1]) body.add(at(sph(0.11, steel, 0.03), 0, 0.96, s * 0.27)); // pauldrons
  body.add(at(sph(0.2, skin, 0.04), 0, 1.14, 0)); // head
  const helm = shape(new THREE.SphereGeometry(1, 16, 10, 0, TAU, 0, Math.PI * 0.55), 0.25, 0.25, 0.25, steel, 0.04);
  body.add(at(helm, 0, 1.17, 0));
  const plume = shape(CONE, 0.07, 0.3, 0.07, 0xd84a2a, 0.03); plume.rotation.z = 0.5;
  body.add(at(plume, -0.12, 1.5, 0));
  for (const s of [-1, 1]) body.add(at(sph(0.035, INK, 0), 0.18, 1.14, s * 0.07));
  // shield arm (static) and shield
  const shieldArm = new THREE.Group(); shieldArm.position.set(0, 0.92, -0.27); shieldArm.rotation.z = 0.25;
  shieldArm.add(at(shape(CYL, 0.055, 0.34, 0.055, blue, 0.025), 0, -0.17, 0));
  body.add(shieldArm);
  const shield = shape(CYL, 0.3, 0.06, 0.3, 0xd84a2a, 0.04); shield.rotation.x = Math.PI / 2;
  body.add(at(shield, 0.1, 0.66, -0.36));
  const boss = sph(0.08, gold, 0.025); body.add(at(boss, 0.1, 0.66, -0.41));
  // sword arm
  const armR = new THREE.Group(); armR.position.set(0, 0.92, 0.27);
  armR.add(at(shape(CYL, 0.055, 0.34, 0.055, blue, 0.025), 0, -0.17, 0));
  armR.add(at(sph(0.075, skin, 0.025), 0, -0.36, 0));
  const sword = makeSword(0.5); sword.rotation.z = -Math.PI / 2; sword.position.set(0, -0.36, 0);
  armR.add(sword);
  body.add(armR);
  return { root, body, legs, armR };
}

function makeEnemy(k: Kind) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const flashMats: THREE.MeshToonMaterial[] = [];
  const own = (c: number) => { const m = ownToon(c); flashMats.push(m); return m; };
  const eyes = (x: number, y: number, dz: number, r: number) => {
    for (const s of [-1, 1]) {
      body.add(at(sph(r, 0xffffff, 0.02), x, y, s * dz));
      body.add(at(sph(r * 0.5, INK, 0), x + r * 0.72, y - r * 0.05, s * dz));
    }
  };
  let r = 0.42;
  if (k === "grunt") {
    const m = own(0x7acb55);
    body.add(at(shape(SPH, 0.42, 0.4, 0.42, m, 0.05), 0, 0, 0));
    for (const s of [-1, 1]) {
      const ear = shape(CONE, 0.14, 0.45, 0.1, m, 0.04); ear.rotation.x = s * 1.25; ear.rotation.z = 0.2;
      body.add(at(ear, -0.1, 0.1, s * 0.5));
    }
    eyes(0.3, 0.1, 0.15, 0.1);
  } else if (k === "runner") {
    const m = own(0xb58cf4);
    r = 0.36;
    body.add(at(shape(SPH, 0.5, 0.3, 0.34, m, 0.045), 0, 0, 0));
    const tail = shape(CONE, 0.12, 0.5, 0.12, m, 0.035); tail.rotation.z = Math.PI / 2;
    body.add(at(tail, -0.62, 0.02, 0));
    for (const s of [-1, 1]) { const ear = shape(CONE, 0.09, 0.3, 0.07, m, 0.03); ear.rotation.z = -0.3; body.add(at(ear, 0.05, 0.3, s * 0.18)); }
    eyes(0.34, 0.08, 0.13, 0.09);
  } else {
    const m = own(0xe0793f);
    r = 0.66;
    body.add(at(shape(SPH, 0.66, 0.62, 0.66, m, 0.06), 0, 0, 0));
    body.add(at(shape(SPH, 0.5, 0.4, 0.55, 0xa8532a, 0.04), 0.1, -0.2, 0));
    for (const s of [-1, 1]) {
      const horn = shape(CONE, 0.14, 0.5, 0.14, 0xf4d9a8, 0.04); horn.rotation.x = s * 0.6; horn.rotation.z = 0.2;
      body.add(at(horn, 0.0, 0.62, s * 0.38));
      const tusk = shape(CONE, 0.06, 0.2, 0.06, 0xffffff, 0.025); tusk.rotation.z = Math.PI; body.add(at(tusk, 0.5, -0.2, s * 0.2));
    }
    eyes(0.5, 0.14, 0.2, 0.13);
    for (const s of [-1, 1]) { const brow = shape(BOX, 0.22, 0.06, 0.18, INK, 0); brow.rotation.x = s * -0.4; body.add(at(brow, 0.58, 0.32, s * 0.2)); }
  }
  // hp bar (billboarded each frame)
  const bar = new THREE.Group();
  const back = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.17), new THREE.MeshBasicMaterial({ color: INK, depthTest: false, transparent: true }));
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.09), new THREE.MeshBasicMaterial({ color: 0x52d273, depthTest: false, transparent: true }));
  back.renderOrder = 10; fill.renderOrder = 11; fill.position.z = 0.001;
  bar.add(back, fill); bar.visible = false;
  root.add(bar);
  return { root, body, flashMats, r, bar, fill, heading: 0 };
}

/* ───────────────────────── ground texture ───────────────────────── */

const GX0 = -320, GX1 = 1280, GY0 = -220, GY1 = 760;
function makeGroundTexture() {
  const gw = GX1 - GX0, gh = GY1 - GY0;
  const cv = document.createElement("canvas");
  cv.width = 2048; cv.height = Math.round(2048 * gh / gw);
  const c = cv.getContext("2d")!;
  const k = cv.width / gw;
  c.setTransform(k, 0, 0, k, -GX0 * k, -GY0 * k);
  const R = mulberry(11);
  const gr = c.createLinearGradient(0, GY0, 0, GY1);
  gr.addColorStop(0, "#8cbf40"); gr.addColorStop(1, "#6c9c2d");
  c.fillStyle = gr; c.fillRect(GX0, GY0, gw, gh);
  for (let i = 0; i < 260; i++) {
    c.fillStyle = R() < 0.5 ? "rgba(255,255,200,.06)" : "rgba(40,90,10,.11)";
    c.beginPath(); c.ellipse(GX0 + R() * gw, GY0 + R() * gh, 14 + R() * 46, 8 + R() * 24, R() * 3, 0, TAU); c.fill();
  }
  c.strokeStyle = "rgba(50,100,15,.5)"; c.lineWidth = 2; c.lineCap = "round";
  for (let i = 0; i < 420; i++) {
    const x = GX0 + R() * gw, y = GY0 + R() * gh;
    if (distToPath(x, y) < 40) continue;
    c.beginPath(); c.moveTo(x - 3, y); c.lineTo(x - 4, y - 6); c.moveTo(x, y); c.lineTo(x, y - 8); c.moveTo(x + 3, y); c.lineTo(x + 4, y - 6); c.stroke();
  }
  c.lineJoin = "round"; c.lineCap = "round";
  const lane = (col: string, w: number) => { c.beginPath(); c.moveTo(PATH[0].x, PATH[0].y); for (let i = 1; i < PATH.length; i++) c.lineTo(PATH[i].x, PATH[i].y); c.strokeStyle = col; c.lineWidth = w; c.stroke(); };
  lane("#456f1d", 70); lane("#a9803f", 62); lane("#e2c077", 55); lane("#ecd08c", 42);
  for (let i = 0; i < 160; i++) {
    const p = posAt(R() * 1e4 % 2100);
    c.fillStyle = R() < 0.5 ? "rgba(150,110,50,.45)" : "rgba(255,245,200,.5)";
    c.beginPath(); c.ellipse(p.x + (R() - 0.5) * 36, p.y + (R() - 0.5) * 36, 1.5 + R() * 3, 1 + R() * 2, 0, 0, TAU); c.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* ───────────────────────── text sprites ───────────────────────── */

const texCache = new Map<string, THREE.CanvasTexture>();
function textTexture(text: string, color: string) {
  const key = text + "|" + color;
  let t = texCache.get(key);
  if (!t) {
    const cv = document.createElement("canvas"); cv.width = 192; cv.height = 96;
    const c = cv.getContext("2d")!;
    c.font = "900 56px 'Trebuchet MS', system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
    c.lineJoin = "round"; c.lineWidth = 12; c.strokeStyle = "#2f2312"; c.strokeText(text, 96, 50);
    c.fillStyle = color; c.fillText(text, 96, 50);
    t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t);
  }
  return t;
}

const colorCache = new Map<string, THREE.Color>();
const colorOf = (s: string) => { let c = colorCache.get(s); if (!c) { c = new THREE.Color(s); colorCache.set(s, c); } return c; };

/* ───────────────────────── renderer ───────────────────────── */

export function createRenderer(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x5f8f34);
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 120);
  const camTarget = new THREE.Vector3(0, 0, -0.1);
  const camBase = new THREE.Vector3();

  scene.add(new THREE.HemisphereLight(0xfff4d6, 0x5f8a3a, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(-7, 14, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 13, bottom: -13, near: 1, far: 45 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  scene.add(sun);

  // ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry((GX1 - GX0) / S, (GY1 - GY0) / S).rotateX(-Math.PI / 2), new THREE.MeshToonMaterial({ map: makeGroundTexture(), gradientMap: gradient }));
  ground.position.set(X((GX0 + GX1) / 2), 0, Z((GY0 + GY1) / 2));
  ground.receiveShadow = true;
  scene.add(ground);

  // scenery, kept off the lane, pads and forge
  const R = mulberry(23);
  const placed: { x: number; y: number; tree: boolean }[] = [];
  const free = (x: number, y: number, pad: number, tree: boolean) => {
    if (distToPath(x, y) < pad) return false;
    if (SPOTS.some((p) => Math.hypot(p.x - x, p.y - y) < 54)) return false;
    if (Math.hypot(FORGE.x - x, FORGE.y - y) < 110) return false;
    if (Math.hypot(CAVE.x - x, CAVE.y - y) < 130) return false;
    return !placed.some((d) => Math.hypot(d.x - x, d.y - y) < (tree || d.tree ? 46 : 24));
  };
  const scatter = (n: number, pad: number, tree: boolean, make: (s: number, v: number) => THREE.Object3D, smin: number, smax: number) => {
    for (let tries = 0; tries < 1500 && n > 0; tries++) {
      const x = -140 + R() * 1250, y = -90 + R() * 730;
      if (!free(x, y, pad, tree)) continue;
      placed.push({ x, y, tree });
      if (tree) obstacles.push({ x, y });
      const o = make(smin + R() * (smax - smin), R() < 0.5 ? 1 : 0);
      o.position.set(X(x), 0, Z(y)); o.rotation.y = R() * TAU;
      scene.add(o); n--;
    }
  };
  scatter(34, 66, true, (s, v) => {
    const t = new THREE.Group();
    t.add(at(shape(CYL, 0.17, 1.1, 0.17, 0x8a5a2b, 0.05), 0, 0.55, 0));
    const g1 = v ? 0x4f8a25 : 0x5f9c2c, g2 = v ? 0x6fae33 : 0x7db93a;
    t.add(at(sph(0.8, g1, 0.06), 0, 1.55, 0));
    t.add(at(sph(0.58, g2, 0.05), -0.5, 1.3, 0.2));
    t.add(at(sph(0.62, g2, 0.05), 0.5, 1.35, -0.15));
    t.add(at(sph(0.52, g2, 0.05), 0.05, 2.1, 0.05));
    t.scale.setScalar(s); return t;
  }, 0.85, 1.25);
  scatter(36, 48, false, (s) => {
    const b = new THREE.Group();
    b.add(at(sph(0.34, 0x5a9a2a, 0.045), -0.28, 0.26, 0), at(sph(0.42, 0x6cae32, 0.045), 0.05, 0.32, 0.05), at(sph(0.3, 0x5a9a2a, 0.045), 0.38, 0.22, -0.05));
    b.scale.setScalar(s); return b;
  }, 0.8, 1.2);
  scatter(18, 42, false, (s) => { const r = shape(DODE, 0.36, 0.26, 0.32, 0xa3a9a8, 0.04); r.position.y = 0.2; const g2 = new THREE.Group(); g2.add(r); g2.scale.setScalar(s); return g2; }, 0.7, 1.15);

  // the dragon's cave, where goblins come out
  {
    const cave = new THREE.Group();
    const dome = shape(new THREE.SphereGeometry(1, 18, 10, 0, TAU, 0, Math.PI / 2), 1.5, 1.3, 1.7, 0x8c8478, 0.07);
    cave.add(dome);
    const mouth = new THREE.Mesh(new THREE.CircleGeometry(1, 20), new THREE.MeshBasicMaterial({ color: 0x1b0f08 }));
    mouth.scale.set(0.95, 0.95, 1); mouth.rotation.y = -Math.PI / 2; mouth.position.set(-1.42, 0.62, 0);
    cave.add(mouth);
    for (let i = 0; i < 6; i++) cave.add(at(shape(DODE, 0.42, 0.3, 0.4, i % 2 ? 0x9a9288 : 0x7e776c, 0.05), -1.1 + (i % 3) * 0.1, 0.2, (i - 2.5) * 0.52));
    cave.position.set(X(CAVE.x), 0, Z(CAVE.y));
    scene.add(cave);
  }

  // forge
  const forge = new THREE.Group();
  const forgeWallMat = ownToon(0xb9bcc2);
  forge.add(at(shape(BOX, 1.9, 1.6, 1.7, forgeWallMat, 0.06), 0, 0.8, 0));
  const roof = shape(new THREE.ConeGeometry(1, 1, 4), 1.75, 1.0, 1.75, 0xc0552f, 0.06); roof.rotation.y = Math.PI / 4;
  forge.add(at(roof, 0, 2.05, 0));
  forge.add(at(shape(BOX, 0.3, 0.7, 0.3, 0x8d9097, 0.04), 0.5, 2.3, -0.4));
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.7), new THREE.MeshBasicMaterial({ color: 0xffb347 }));
  door.position.set(0.97, 0.5, 0);
  forge.add(door);
  const fireLight = new THREE.PointLight(0xff8a3a, 4, 7, 1.6); fireLight.position.set(1.6, 0.9, 0); forge.add(fireLight);
  const smoke: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }));
    smoke.push(m); forge.add(m);
  }
  forge.position.set(X(FORGE.x - 4), 0, Z(FORGE.y - 6));
  scene.add(forge);

  // dragon (faces -x, hovers over the cave)
  const dragon = new THREE.Group();
  const dMats: THREE.MeshToonMaterial[] = [];
  const dm = (c: number) => { const m = ownToon(c); dMats.push(m); return m; };
  const red = dm(0xd63552), redDark = dm(0xa8203f), belly = dm(0xf0b36a), horn = dm(0xf4d9a8);
  const dBody = new THREE.Group();
  dragon.add(dBody);
  dBody.add(at(shape(SPH, 1.25, 0.95, 0.95, red, 0.07), 0, 0, 0));
  dBody.add(at(shape(SPH, 1.0, 0.6, 0.78, belly, 0.04), 0.1, -0.35, 0));
  const neck = [[0.95, 0.4, 0.44], [1.32, 0.82, 0.4], [1.58, 1.22, 0.36]];
  for (const [nx, ny, nr] of neck) dBody.add(at(sph(nr, red, 0.06), nx, ny, 0));
  dBody.add(at(shape(SPH, 0.6, 0.42, 0.46, red, 0.06), 1.92, 1.32, 0));
  dBody.add(at(shape(BOX, 0.7, 0.3, 0.42, red, 0.05), 2.38, 1.2, 0));
  for (const s of [-1, 1]) {
    const h = shape(CONE, 0.12, 0.6, 0.12, horn, 0.04); h.rotation.z = 0.8;
    dBody.add(at(h, 1.7, 1.85, s * 0.22));
    dBody.add(at(sph(0.13, 0xffffff, 0.03), 2.1, 1.52, s * 0.28));
    dBody.add(at(sph(0.07, 0xffd34d, 0), 2.19, 1.52, s * 0.3));
  }
  for (let i = 0; i < 6; i++) { const sp = shape(CONE, 0.09, 0.3, 0.09, 0xff8aa0, 0.03); dBody.add(at(sp, 0.7 - i * 0.28, 0.92 - Math.abs(i - 2) * 0.05, 0)); }
  const tail: THREE.Mesh[] = [];
  for (let i = 0; i < 7; i++) { const t = sph(0.42 - i * 0.05, redDark, 0.05); tail.push(t); dBody.add(t); }
  const mouthGlow = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd070, transparent: true, opacity: 0.8 }));
  mouthGlow.position.set(2.7, 1.2, 0); dBody.add(mouthGlow);
  const mouthLight = new THREE.PointLight(0xff9a3a, 0, 9, 1.5); mouthLight.position.set(2.6, 1.2, 0); dBody.add(mouthLight);
  const wingShape = (sign: number) => {
    const pts: [number, number][] = [[0.4, 0], [1.0, 1.2], [0.5, 2.4], [-0.2, 1.9], [-0.7, 2.2], [-0.9, 1.0], [-0.6, 0]];
    const s = new THREE.Shape();
    pts.forEach(([px, pz], i) => (i ? s.lineTo(px, pz * sign) : s.moveTo(px, pz * sign)));
    return new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false }).rotateX(Math.PI / 2);
  };
  const wings = [1, -1].map((sign) => {
    const pivot = new THREE.Group();
    pivot.position.set(0.1, 0.75, sign * 0.5);
    const w = shape(wingShape(sign), 1, 1, 1, dm(0xb3243f), 0.05);
    w.castShadow = false;
    pivot.add(w);
    dBody.add(pivot);
    return { pivot, sign };
  });
  dragon.visible = false;
  scene.add(dragon);
  let dHead = Math.PI, dragonH = 2.6, dPrevT = 0; // heading in logical coords (the model faces +x); height of its body for sword strikes

  const rangeRing = new THREE.Mesh(new THREE.RingGeometry(RANGE / S - 0.07, RANGE / S, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
  const rangeDisc = new THREE.Mesh(new THREE.CircleGeometry(RANGE / S, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, depthWrite: false }));
  rangeRing.position.y = 0.05; rangeDisc.position.y = 0.045; rangeRing.visible = rangeDisc.visible = false;
  scene.add(rangeRing, rangeDisc);

  // placement ghost: a see-through knight where the next one would stand
  const ghost = makeKnight();
  const ghostMats: THREE.MeshToonMaterial[] = [];
  ghost.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if ((m.material as THREE.Material).side === THREE.BackSide) { m.visible = false; return; }
    const c = (m.material as THREE.MeshToonMaterial).clone();
    c.transparent = true; c.opacity = 0.55; c.depthWrite = false;
    m.material = c; m.castShadow = false; ghostMats.push(c);
  });
  ghost.root.visible = false; ghost.root.renderOrder = 5;
  ghost.armR.rotation.z = 2.1;
  scene.add(ghost.root);
  let ghostOk: boolean | null = null, ghostKey = "";

  // dynamic objects
  const knightObjs = new Map<Knight, ReturnType<typeof makeKnight>>();
  const enemyObjs = new Map<Enemy, ReturnType<typeof makeEnemy>>();
  const strikePool: THREE.Group[] = [];
  const ringPool: THREE.Mesh[] = [];
  const spritePool: THREE.Sprite[] = [];

  const MAXP = 800;
  const partMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAXP);
  partMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  partMesh.frustumCulled = false;
  for (let i = 0; i < MAXP; i++) partMesh.setColorAt(i, new THREE.Color(1, 1, 1));
  scene.add(partMesh);
  const dummy = new THREE.Object3D();

  /* camera framing */
  const CAM_L = 23;
  function resize() {
    const w = canvas.clientWidth || 960, h = canvas.clientHeight || 540;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const wide = Math.max(1, 16 / 9 / camera.aspect);
    camBase.copy(camTarget).add(new THREE.Vector3(0, 0.8, 0.6).normalize().multiplyScalar(CAM_L * wide));
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  /* picking: screen point -> logical ground point */
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  function pickGround(e: { clientX: number; clientY: number }): { x: number; y: number } | null {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    return { x: hit.x * S + W / 2, y: hit.z * S + H / 2 };
  }

  const getSprite = (i: number) => {
    let s = spritePool[i];
    if (!s) { s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false })); s.renderOrder = 20; spritePool[i] = s; scene.add(s); }
    return s;
  };
  const getRing = (i: number) => {
    let m = ringPool[i];
    if (!m) { m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 32), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })); ringPool[i] = m; scene.add(m); }
    return m;
  };
  const getStrike = (i: number) => {
    let s = strikePool[i];
    if (!s) { s = makeSword(1.1); strikePool[i] = s; scene.add(s); }
    return s;
  };

  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3(), xAxis = new THREE.Vector3(1, 0, 0);

  function render() {
    const t = g.time;

    // camera with shake
    camera.position.copy(camBase);
    if (g.shake > 0) camera.position.add(tmpA.set((Math.random() - 0.5) * g.shake * 0.03, (Math.random() - 0.5) * g.shake * 0.03, 0));
    camera.lookAt(camTarget);

    // forge
    fireLight.intensity = 3.4 + Math.sin(t * 9) * 0.7 + g.forgeHit * 4;
    forge.position.x = X(FORGE.x - 4) + (g.forgeHit > 0 ? (Math.random() - 0.5) * g.forgeHit * 0.12 : 0);
    forgeWallMat.color.setHex(g.forgeHit > 0 ? 0xe39a90 : 0xb9bcc2);
    smoke.forEach((m, i) => {
      const k = (t * 0.45 + i / smoke.length) % 1;
      m.position.set(0.5 + Math.sin(k * 6 + i) * 0.15, 2.7 + k * 1.6, -0.4);
      m.scale.setScalar(0.6 + k * 1.1);
      (m.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.8;
    });

    // dragon: hidden until it awakens, then walks the lane, kneels when staggered, hovers if it never came
    const dmode = g.dragonMode;
    dragon.visible = dmode !== "off";
    if (dmode !== "off") {
      let px = X(DRAGON.x), pz = Z(DRAGON.y), py = 2.5, fold = 0, flapSpd = 3.2, sc = 0.95;
      if (dmode === "walk" && g.bossE) {
        const e = g.bossE;
        px = X(e.x); pz = Z(e.y); py = 1.4 + Math.sin(t * 1.8) * 0.1; flapSpd = 2.2; sc = 0.95;
        if (e.d < PATH_LEN - 2) {
          // look along the lane: chord from just behind to well ahead, so it leans into corners instead of facing sideways
          const a = posAt(e.d - 50), b = posAt(e.d + 90), want = Math.atan2(b.y - a.y, b.x - a.x);
          let da = want - dHead; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
          dHead += da * (1 - Math.exp(-Math.min(0.1, t - dPrevT) * 9));
        }
      } else if (dmode === "down") {
        const k = easeOut(clamp((g.time - g.dragonT) / 0.8, 0, 1));
        px = X(g.dragonAt.x); pz = Z(g.dragonAt.y); py = lerp(1.4, 0.9, k); fold = k; flapSpd = 0.5; sc = 0.95;
      } else { // hover over the cave (the dragon never made it to the lane)
        const k = easeOut(clamp((g.time - g.dragonT) / 1.0, 0, 1));
        px = X(DRAGON.x) + (1 - k) * 8; py = 2.5 + Math.sin(t * 1.8) * 0.18; dHead = Math.PI;
      }
      dragon.position.set(px, py, pz);
      dragon.rotation.y = -dHead;
      dragon.scale.setScalar(sc);
      dragonH = dmode === "hover" ? 2.6 : py + 0.2;
      const flap = Math.sin(t * flapSpd);
      for (const { pivot, sign } of wings) pivot.rotation.x = -sign * ((0.45 + flap * 0.5) * (1 - fold) + 0.05 * fold);
      dBody.rotation.z = -fold * 0.22;
      tail.forEach((m, i) => m.position.set(-1.2 - i * 0.46, -0.15 - i * 0.02 + Math.sin(t * 2 + i * 0.6) * 0.05 * i, Math.sin(t * 1.6 + i * 0.7) * 0.09 * i));
      const flash = Math.max(g.dragonFlash, dmode === "walk" && g.bossE && g.bossE.flash > 0 ? 0.6 : 0);
      for (const m of dMats) { m.emissive.setRGB(flash * 0.9, flash * 0.55, flash * 0.5); }
      dBody.position.x = flash > 0 ? (Math.random() - 0.5) * flash * 0.15 : 0;
      mouthGlow.scale.setScalar(0.7 + g.spawnPulse * 1.2 + Math.sin(t * 4) * 0.1);
      mouthLight.intensity = g.spawnPulse * 6 + 0.6;
    }
    dPrevT = t;

    // placement preview: patrol radius, green where a knight can stand
    const hv = g.hover;
    const showRange = !!hv && (g.phase === "build" || g.phase === "wave" || g.phase === "boss") && (!!hv.knight || g.knights.length < g.n);
    rangeRing.visible = rangeDisc.visible = showRange;
    if (showRange && hv) {
      const cx = hv.knight ? hv.knight.x : hv.x, cy = hv.knight ? hv.knight.y : hv.y;
      rangeRing.position.x = rangeDisc.position.x = X(cx); rangeRing.position.z = rangeDisc.position.z = Z(cy);
      const col = hv.knight || hv.ok ? 0xffffff : 0xff5a5a;
      (rangeRing.material as THREE.MeshBasicMaterial).color.setHex(col);
      (rangeDisc.material as THREE.MeshBasicMaterial).color.setHex(col);
    }

    const showGhost = showRange && !!hv && !hv.knight;
    ghost.root.visible = showGhost;
    if (showGhost && hv) {
      if (ghostOk !== hv.ok) { ghostOk = hv.ok; for (const m of ghostMats) m.emissive.setHex(hv.ok ? 0x000000 : 0xaa2222); }
      ghost.root.position.set(X(hv.x), Math.sin(t * 4) * 0.04 + 0.03, Z(hv.y));
      ghost.root.scale.setScalar(1.6);
      const key = Math.round(hv.x / 6) + "," + Math.round(hv.y / 6);
      if (key !== ghostKey) { // face the nearest bit of lane, like the real knight will
        ghostKey = key;
        let bd = 1e9, face = Math.PI;
        for (let d = 0; d <= PATH_LEN; d += 8) { const q = posAt(d), dd = Math.hypot(q.x - hv.x, q.y - hv.y); if (dd < bd) { bd = dd; face = Math.atan2(q.y - hv.y, q.x - hv.x); } }
        ghost.root.rotation.y = -face;
      }
    }

    // knights
    const liveK = new Set<Knight>(g.knights);
    for (const [k, o] of knightObjs) if (!liveK.has(k)) { scene.remove(o.root); knightObjs.delete(k); }
    for (const k of g.knights) {
      let o = knightObjs.get(k);
      if (!o) { o = makeKnight(); scene.add(o.root); knightObjs.set(k, o); }
      const born = clamp((t - k.born) / 0.35, 0, 1);
      o.root.position.set(X(k.x), 0, Z(k.y));
      o.root.scale.setScalar(1.6 * (born < 1 ? 0.6 + born * 0.4 + Math.sin(born * Math.PI) * 0.3 : 1));
      o.root.rotation.y = -k.ang;
      const stride = k.moving ? Math.sin(k.walk) : 0;
      o.legs[0].rotation.z = stride * 0.7; o.legs[1].rotation.z = -stride * 0.7;
      o.body.position.y = k.moving ? Math.abs(Math.sin(k.walk)) * 0.07 : Math.sin(t * 2 + k.id) * 0.015;
      let th = 2.1 + Math.sin(t * 2 + k.id) * 0.05; // guard stance: sword up and forward
      if (k.swing > 0) {
        const p = 1 - k.swing / SWING_TIME;
        th = p < 0.45 ? lerp(2.7, 0.15, easeOut(p / 0.45)) : lerp(0.15, 2.1, (p - 0.45) / 0.55);
      } else if (k.moving) th = 1.3;
      o.armR.rotation.z = th;
    }

    // enemies
    const liveE = new Set<Enemy>(g.enemies);
    for (const [e, o] of enemyObjs) if (!liveE.has(e)) { scene.remove(o.root); enemyObjs.delete(e); }
    for (const e of g.enemies) {
      if (e.k === "boss") continue; // drawn as the dragon
      let o = enemyObjs.get(e);
      if (!o) { o = makeEnemy(e.k); scene.add(o.root); enemyObjs.set(e, o); }
      const grow = 0.4 + 0.6 * clamp(e.age / 0.4, 0, 1);
      const a = posAt(e.d), b = posAt(e.d + 6);
      const want = Math.atan2(b.y - a.y, b.x - a.x);
      let da = want - o.heading; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      o.heading += da * 0.2;
      const step = Math.abs(Math.sin(e.age * (e.k === "runner" ? 14 : 8)));
      o.root.position.set(X(e.x), o.r * grow + step * 0.1, Z(e.y));
      o.root.rotation.y = -o.heading;
      o.root.scale.setScalar(grow);
      o.body.scale.set(1 + step * 0.06, 1 - step * 0.08, 1);
      const f = e.flash > 0 ? 1 : 0;
      for (const m of o.flashMats) m.emissive.setRGB(f, f, f);
      const frac = clamp(e.hp / e.max, 0, 1);
      o.bar.visible = frac < 1;
      if (o.bar.visible) {
        const inv = 1 / o.root.scale.x;
        o.bar.scale.setScalar(inv);
        o.bar.position.set(0, (o.r + 0.55) * inv * 0.9, 0);
        o.bar.quaternion.copy(camera.quaternion).premultiply(tmpQ.copy(o.root.quaternion).invert());
        o.fill.scale.x = Math.max(0.02, frac);
        o.fill.position.x = -(1 - frac) * 0.5;
        (o.fill.material as THREE.MeshBasicMaterial).color.setHex(frac > 0.4 ? 0x52d273 : 0xff5a4a);
      }
    }

    // finale swords
    strikePool.forEach((s) => (s.visible = false));
    g.strikes.forEach((s, i) => {
      if (s.done) return;
      const sw = getStrike(i);
      sw.visible = true;
      const k = clamp(s.t / s.dur, 0, 1), u = 1 - k;
      tmpA.set(X(s.sx), 1.7, Z(s.sy));
      tmpB.set(X(g.dragonAt.x), dragonH, Z(g.dragonAt.y));
      tmpC.copy(tmpA).add(tmpB).multiplyScalar(0.5); tmpC.y = 7.5;
      sw.position.set(u * u * tmpA.x + 2 * u * k * tmpC.x + k * k * tmpB.x, u * u * tmpA.y + 2 * u * k * tmpC.y + k * k * tmpB.y, u * u * tmpA.z + 2 * u * k * tmpC.z + k * k * tmpB.z);
      if (s.t < 0) { sw.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * 3); sw.position.y = 1.7 + Math.sin(t * 6 + i) * 0.1; }
      else {
        tmpA.set(2 * u * (tmpC.x - X(s.sx)) + 2 * k * (tmpB.x - tmpC.x), 2 * u * (tmpC.y - 1.7) + 2 * k * (tmpB.y - tmpC.y), 2 * u * (tmpC.z - Z(s.sy)) + 2 * k * (tmpB.z - tmpC.z)).normalize();
        sw.quaternion.setFromUnitVectors(xAxis, tmpA);
      }
    });

    // particles + rings
    let n = 0, rn = 0;
    ringPool.forEach((m) => (m.visible = false));
    for (const p of g.parts) {
      const a = clamp(p.life / p.max, 0, 1);
      const h = p.h ?? 0.5;
      if (p.ring) {
        const m = getRing(rn++);
        m.visible = true;
        m.position.set(X(p.x), h < 1 ? 0.1 : h, Z(p.y));
        if (h < 1) m.rotation.set(-Math.PI / 2, 0, 0); else m.quaternion.copy(camera.quaternion);
        m.scale.setScalar(Math.max(0.05, p.size / S));
        const mat = m.material as THREE.MeshBasicMaterial; mat.color.copy(colorOf(p.color)); mat.opacity = a * 0.9;
      } else if (n < MAXP) {
        dummy.position.set(X(p.x), h, Z(p.y));
        dummy.scale.setScalar(Math.max(0.01, p.size * 0.045 * (0.4 + 0.6 * a)));
        dummy.updateMatrix();
        partMesh.setMatrixAt(n, dummy.matrix); partMesh.setColorAt(n, colorOf(p.color)); n++;
      }
    }
    partMesh.count = n;
    partMesh.instanceMatrix.needsUpdate = true;
    if (partMesh.instanceColor) partMesh.instanceColor.needsUpdate = true;

    // floating text
    spritePool.forEach((s) => (s.visible = false));
    g.texts.forEach((f, i) => {
      const s = getSprite(i);
      const a = clamp(f.life / f.max, 0, 1), k = 1 - a;
      s.visible = true;
      const mat = s.material as THREE.SpriteMaterial;
      mat.map = textTexture(f.text, f.color); mat.opacity = Math.min(1, a * 1.6); mat.needsUpdate = true;
      const sc = (f.size / 13) * 0.62 * (1 + Math.max(0, 0.3 - k) * 1.4);
      s.scale.set(sc * 2, sc, 1);
      const hh = (f.h ?? 0.9) + (1 - Math.pow(1 - k, 3)) * 0.9;
      s.position.set(X(f.x), hh, Z(f.y));
    });

    renderer.render(scene, camera);
  }
  const tmpQ = new THREE.Quaternion();

  return { render, resize, pickGround, info: renderer.info, gl: renderer.getContext() };
}

