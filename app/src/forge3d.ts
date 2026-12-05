// Forge It 3D scene (three.js): a small smithy at night. It only draws; the chain decides what exists.
// Look matches Forge Defense: toon shading with a 3-step gradient map, inverted-hull ink outlines, chunky primitives.
// (The toon helpers are copied from td3d.ts on purpose: the two games do not import each other.)
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const INK = 0x2f2312;
const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/* ───────────────────────── toon look ───────────────────────── */

const gradient = (() => {
  const t = new THREE.DataTexture(new Uint8Array([90, 172, 255]), 3, 1, THREE.RedFormat); // 3 light steps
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
const ownToon = (color: number) => toon(color).clone();
const mapToon = (map: THREE.Texture) => new THREE.MeshToonMaterial({ map, gradientMap: gradient });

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

type Mat = number | THREE.Material;
function shape(geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, color: Mat, ol = 0.05) {
  const m = new THREE.Mesh(geo, typeof color === "number" ? toon(color) : color);
  m.scale.set(sx, sy, sz);
  m.castShadow = true; m.receiveShadow = true;
  if (ol > 0) m.add(new THREE.Mesh(hull(geo), outlineMat(ol / Math.max(sx, sy, sz))));
  return m;
}
const sph = (r: number, c: Mat, ol = 0.05) => shape(SPH, r, r, r, c, ol);
const at = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number) => { o.position.set(x, y, z); return o; };

/** Sword lying along +x, pivot at the grip (same model as Forge Defense). */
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

/** Pickaxe hanging from its grip: handle down, double-pointed head. */
function makePickaxe() {
  const g = new THREE.Group();
  const h = shape(CYL, 0.06, 1.0, 0.06, 0x8a4b1f, 0.03);
  g.add(at(h, 0, -0.5, 0));
  g.add(at(shape(BOX, 0.7, 0.12, 0.16, 0xb8c2cf, 0.03), 0, -0.02, 0));
  for (const s of [-1, 1]) {
    const c = shape(CONE, 0.09, 0.28, 0.09, 0xb8c2cf, 0.025); c.rotation.z = s * -Math.PI / 2;
    g.add(at(c, s * 0.46, -0.06, 0));
  }
  return g;
}

/* ───────────────────────── procedural textures ───────────────────────── */

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
function rand(seed: number) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

const stoneTex = () => canvasTex(512, 256, (c) => {
  const R = rand(7);
  c.fillStyle = "#4b4658"; c.fillRect(0, 0, 512, 256);
  const bh = 32, bw = 64;
  for (let y = 0; y < 256; y += bh) {
    const off = (y / bh) % 2 ? bw / 2 : 0;
    for (let x = -bw; x < 512 + bw; x += bw) {
      const tone = 70 + R() * 26;
      c.fillStyle = `rgb(${tone + 8},${tone},${tone + 22})`;
      c.fillRect(x + off + 2, y + 2, bw - 4, bh - 4);
    }
  }
}, [2, 1.4]);
const plankTex = () => canvasTex(512, 512, (c) => {
  const R = rand(21);
  c.fillStyle = "#4a2f1a"; c.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 64) {
    const tone = 52 + R() * 22;
    c.fillStyle = `rgb(${tone + 22},${tone},${tone - 18})`; c.fillRect(0, y + 3, 512, 58);
    c.strokeStyle = "rgba(20,10,4,.35)"; c.lineWidth = 2;
    for (let k = 0; k < 4; k++) { c.beginPath(); const yy = y + 12 + R() * 40; c.moveTo(0, yy); c.bezierCurveTo(170, yy + 6, 340, yy - 6, 512, yy + 2); c.stroke(); }
    c.fillStyle = "#2a190d"; c.fillRect(R() * 400 + 40, y, 3, 64);
  }
}, [4, 2.4]);
const skyTex = () => canvasTex(256, 256, (c) => {
  const R = rand(5);
  const g = c.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, "#0d1233"); g.addColorStop(1, "#27336b");
  c.fillStyle = g; c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(255,255,230,${0.4 + R() * 0.6})`; const r = R() < 0.2 ? 2.2 : 1.1; c.beginPath(); c.arc(R() * 256, R() * 200, r, 0, TAU); c.fill(); }
});

/* ───────────────────────── text sprites ───────────────────────── */

const texCache = new Map<string, THREE.CanvasTexture>();
function textTexture(text: string, color: string) {
  const key = text + "|" + color;
  let t = texCache.get(key);
  if (!t) {
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96;
    const c = cv.getContext("2d")!;
    c.font = "900 58px 'Trebuchet MS', system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
    c.lineJoin = "round"; c.lineWidth = 13; c.strokeStyle = "#2f2312"; c.strokeText(text, 256, 50);
    c.fillStyle = color; c.fillText(text, 256, 50);
    t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t);
  }
  return t;
}

/* ───────────────────────── scene ───────────────────────── */

export type Inv = { iron: number; wood: number; sword: number; pickaxe: number };
export type Where = "anvil" | "rack" | "swords";

type P = { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; c0: THREE.Color; c1: THREE.Color; grav: number; drag: number; grow: number };

export function createForgeScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x120d1c);
  const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 80);
  const camBase = new THREE.Vector3(0, 5.2, 10.6);
  const camLook = new THREE.Vector3(0, 2.5, 0);

  // night light: cold moon from the window, warm fire and lantern inside
  scene.add(new THREE.HemisphereLight(0x7f8fd4, 0x3a2418, 1.3));
  const moon = new THREE.DirectionalLight(0xa9bcff, 0.9);
  moon.position.set(4, 9, 6);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  Object.assign(moon.shadow.camera, { left: -9, right: 9, top: 7, bottom: -4, near: 1, far: 30 });
  moon.shadow.bias = -0.0008; moon.shadow.normalBias = 0.03;
  scene.add(moon);
  const fireLight = new THREE.PointLight(0xff7a2a, 10, 16, 1.3); fireLight.position.set(-3.1, 1.3, 0.2); scene.add(fireLight);
  const lantern = new THREE.PointLight(0xffc766, 3.2, 10, 1.5); lantern.position.set(0.2, 4.1, 1.2); scene.add(lantern);

  // room
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 12).rotateX(-Math.PI / 2), mapToon(plankTex()));
  floor.position.set(0, 0, 1); floor.receiveShadow = true; scene.add(floor);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(20, 9), mapToon(stoneTex()));
  wall.position.set(0, 4.5, -3); wall.receiveShadow = true; scene.add(wall);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.PlaneGeometry(10, 9), mapToon(stoneTex()));
    side.position.set(sx * 8.6, 4.5, 1); side.rotation.y = -sx * Math.PI / 2; scene.add(side);
  }
  // ceiling beams and posts
  for (const z of [-2.5, 1.5]) scene.add(at(shape(BOX, 20, 0.3, 0.34, 0x5a3a20, 0.05), 0, 6.1, z));
  for (const x of [-6.2, 6.2]) scene.add(at(shape(BOX, 0.4, 7, 0.4, 0x5a3a20, 0.05), x, 3.5, -2.7));
  // window with moon
  {
    const win = new THREE.Group();
    win.add(at(new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.5), new THREE.MeshBasicMaterial({ map: skyTex() })), 0, 0, 0));
    win.add(at(shape(BOX, 2.1, 0.14, 0.18, 0x6b4423, 0.04), 0, 0.82, 0.04));
    win.add(at(shape(BOX, 2.1, 0.14, 0.18, 0x6b4423, 0.04), 0, -0.82, 0.04));
    for (const s of [-1, 1]) win.add(at(shape(BOX, 0.14, 1.6, 0.18, 0x6b4423, 0.04), s * 1.0, 0, 0.04));
    win.add(at(shape(BOX, 0.07, 1.5, 0.1, 0x6b4423, 0.03), 0, 0, 0.04));
    win.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.26, 24), new THREE.MeshBasicMaterial({ color: 0xfff6cf })), -0.45, 0.28, 0.02));
    win.position.set(3.4, 3.7, -2.95); scene.add(win);
  }

  /* furnace with a live fire */
  const furnace = new THREE.Group();
  furnace.add(at(shape(BOX, 2.7, 1.9, 1.9, 0x6b6577, 0.06), 0, 0.95, 0));
  furnace.add(at(shape(BOX, 1.15, 5.4, 1.15, 0x625c70, 0.06), 0.3, 4.6, -0.35)); // chimney
  furnace.add(at(shape(BOX, 3.0, 0.22, 2.1, 0x7a748a, 0.05), 0, 1.98, 0)); // hood
  furnace.add(at(shape(BOX, 1.35, 1.0, 0.1, 0x120a08, 0.04), 0, 0.85, 0.97)); // mouth
  furnace.add(at(shape(BOX, 1.55, 0.14, 0.2, 0x4b4658, 0.04), 0, 1.4, 1.0)); // lintel
  const coal = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.2, 0.2), new THREE.MeshBasicMaterial({ color: 0xff6a1a })); coal.position.set(0, 0.45, 1.0); furnace.add(coal);
  const flameMats = [0xffd36b, 0xffa63a, 0xff6a1a].map((c) => new THREE.MeshBasicMaterial({ color: c }));
  const flames = [[-0.4, 0.46], [0, 0.62], [0.4, 0.42], [0.15, 0.34], [-0.2, 0.36]].map(([x, h], i) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.2, h * 1.2, 8), flameMats[i % 3]);
    f.position.set(x, 0.55 + h * 0.5, 1.0); furnace.add(f);
    return { f, h, ph: i * 1.7 };
  });
  furnace.position.set(-4.1, 0, -1.55); scene.add(furnace);
  furnace.updateMatrixWorld(true);
  const mouthWorld = new THREE.Vector3(-4.1, 0.9, -0.55);

  /* anvil on a stump */
  const anvil = new THREE.Group();
  anvil.add(at(shape(CYL, 0.62, 0.8, 0.62, 0x6b4423, 0.06), 0, 0.4, 0));
  anvil.add(at(shape(BOX, 1.2, 0.22, 0.78, 0x56606f, 0.05), 0, 0.9, 0));
  anvil.add(at(shape(BOX, 0.6, 0.5, 0.5, 0x56606f, 0.05), 0, 1.25, 0));
  anvil.add(at(shape(BOX, 1.6, 0.26, 0.66, 0x7d8898, 0.05), 0, 1.62, 0));
  const horn = shape(CONE, 0.3, 0.9, 0.3, 0x7d8898, 0.05); horn.rotation.z = -Math.PI / 2;
  anvil.add(at(horn, 1.2, 1.62, 0));
  anvil.add(at(shape(BOX, 0.3, 0.2, 0.5, 0x7d8898, 0.04), -0.9, 1.6, 0));
  scene.add(anvil);
  const TOP = 1.76; // anvil face height

  // workpiece: a sword blade or a pickaxe head, glowing with `heat`
  const heatMat = ownToon(0x8f98a6);
  const work = new THREE.Group();
  const swordWork = new THREE.Group();
  swordWork.add(at(shape(BOX, 1.15, 0.06, 0.22, heatMat, 0.03), 0, 0.03, 0));
  const wtip = shape(CONE, 0.12, 0.3, 0.12, heatMat, 0.025); wtip.rotation.z = -Math.PI / 2; swordWork.add(at(wtip, 0.72, 0.03, 0));
  swordWork.add(at(shape(BOX, 0.4, 0.07, 0.07, 0x6b4423, 0.025), -0.75, 0.03, 0));
  const pickWork = new THREE.Group();
  pickWork.add(at(shape(BOX, 1.0, 0.1, 0.2, heatMat, 0.03), 0, 0.05, 0));
  for (const s of [-1, 1]) { const c = shape(CONE, 0.11, 0.34, 0.11, heatMat, 0.025); c.rotation.z = s * -Math.PI / 2; pickWork.add(at(c, s * 0.66, 0.05, 0)); }
  work.add(swordWork, pickWork);
  work.position.set(0, TOP, 0); work.visible = false; scene.add(work);

  // hammer: pivot at the shoulder, handle hangs along -y; swings in the x-y plane (seen in profile)
  const hammer = new THREE.Group();
  hammer.add(at(shape(CYL, 0.06, 1.4, 0.06, 0x8a5a2b, 0.035), 0, -0.7, 0));
  hammer.add(at(shape(BOX, 0.34, 0.44, 0.62, 0x4a5262, 0.045), 0, -1.48, 0));
  hammer.add(at(shape(BOX, 0.36, 0.1, 0.5, 0x687386, 0.03), 0, -1.7, 0));
  const PIV = new THREE.Vector3(0.9, 3.0, 0.45);
  hammer.position.copy(PIV); scene.add(hammer);

  // quench bucket
  const bucket = new THREE.Group();
  bucket.add(at(shape(CYL, 0.55, 0.7, 0.55, 0x7a4f27, 0.05), 0, 0.35, 0));
  bucket.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.46, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3b78c4 })), 0, 0.62, 0));
  bucket.position.set(-1.9, 0, 1.4); scene.add(bucket);

  /* material rack (right): iron ingots and logs, filled from the real inventory */
  const rackGroup = new THREE.Group();
  rackGroup.add(at(shape(BOX, 2.6, 0.2, 1.1, 0x6b4423, 0.05), 0, 0.1, 0));
  rackGroup.add(at(shape(BOX, 2.6, 0.2, 1.1, 0x6b4423, 0.05), 0, 1.45, 0));
  for (const x of [-1.2, 1.2]) rackGroup.add(at(shape(BOX, 0.2, 2.6, 0.2, 0x5a3a20, 0.05), x, 1.3, -0.45));
  rackGroup.position.set(4.7, 0, -1.4); scene.add(rackGroup);
  const ingots: THREE.Group[] = [];
  const logs: THREE.Group[] = [];
  const ingotSlots: [number, number, number][] = [];
  [[5, 0.0], [4, 0.17], [3, 0.34], [2, 0.51], [1, 0.68]].forEach(([n, y]) => { for (let i = 0; i < n; i++) ingotSlots.push([(i - (n - 1) / 2) * 0.46, 0.2 + y, 0]); });
  const logSlots: [number, number, number][] = [];
  [[4, 0.0], [3, 0.32], [2, 0.64]].forEach(([n, y]) => { for (let i = 0; i < n; i++) logSlots.push([(i - (n - 1) / 2) * 0.46, 1.56 + y + 0.18, 0]); });
  ingotSlots.forEach((p, i) => {
    const m = new THREE.Group(); m.add(shape(BOX, 0.42, 0.15, 0.3, 0x93a8c7, 0.03)); m.position.set(...p); m.visible = false; m.userData.born = -1; rackGroup.add(m); ingots.push(m); void i;
  });
  logSlots.forEach((p) => {
    const g = new THREE.Group();
    const l = shape(CYL, 0.18, 0.95, 0.18, 0x9a6a38, 0.03); l.rotation.x = Math.PI / 2; g.add(l);
    g.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.14, 14), new THREE.MeshBasicMaterial({ color: 0xd6a766 })), 0, 0, 0.485));
    g.position.set(...p); g.visible = false; g.userData.born = -1; rackGroup.add(g); logs.push(g);
  });

  /* sword rack (back wall): one peg per sword, one hook per pickaxe */
  const swordRack = new THREE.Group();
  swordRack.add(at(shape(BOX, 5.2, 0.2, 0.22, 0x6b4423, 0.05), 0, 0, 0));
  swordRack.position.set(-0.2, 4.45, -2.85); scene.add(swordRack);
  const MAXS = 12;
  const swordObjs: THREE.Group[] = [];
  for (let i = 0; i < MAXS; i++) {
    const blade = makeSword(1); blade.rotation.z = -Math.PI / 2; // hangs blade-down
    const s = new THREE.Group(); s.add(blade); s.rotation.y = Math.PI / 2; // wide face to the camera
    s.position.set(-2.3 + i * 0.42, -0.12, 0.1); s.scale.setScalar(0.5); s.visible = false; s.userData.born = -1;
    swordRack.add(s); swordObjs.push(s);
  }
  const pickRack = new THREE.Group();
  pickRack.add(at(shape(BOX, 2.0, 0.2, 0.22, 0x6b4423, 0.05), 0, 0, 0));
  pickRack.position.set(-2.6, 3.6, -2.85); scene.add(pickRack);
  const pickObjs: THREE.Group[] = [];
  for (let i = 0; i < 4; i++) { const p = makePickaxe(); p.position.set(-0.7 + i * 0.46, -0.1, 0.1); p.scale.setScalar(0.8); p.visible = false; p.userData.born = -1; pickRack.add(p); pickObjs.push(p); }

  // hanging lantern body (the light itself is `lantern`)
  {
    const l = new THREE.Group();
    l.add(at(shape(CYL, 0.02, 1.6, 0.02, 0x2f2312, 0), 0, 0.8, 0));
    l.add(at(shape(BOX, 0.3, 0.34, 0.3, 0x3b2a18, 0.03), 0, 0, 0));
    l.add(at(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.22), new THREE.MeshBasicMaterial({ color: 0xffd98a })), 0, 0, 0));
    l.position.set(0.2, 4.1, 1.2); scene.add(l);
  }

  /* particles: sparks, embers and steam share one instanced mesh */
  const MAXP = 600;
  const partMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAXP);
  partMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  partMesh.frustumCulled = false;
  for (let i = 0; i < MAXP; i++) partMesh.setColorAt(i, new THREE.Color(1, 1, 1));
  scene.add(partMesh);
  const parts: P[] = [];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const C = (h: number) => new THREE.Color(h);
  const spawn = (p: Partial<P> & { x: number; y: number; z: number; c0: THREE.Color; c1: THREE.Color }) => {
    if (parts.length >= MAXP) return;
    parts.push({ vx: 0, vy: 0, vz: 0, life: 0.6, max: 0.6, size: 0.05, grav: 0, drag: 0, grow: 0, ...p });
  };
  const sparkBurst = (x: number, y: number, z: number, n: number, power: number) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = (1.2 + Math.random() * 3.2) * power;
      const life = 0.45 + Math.random() * 0.5;
      spawn({ x, y, z, vx: Math.cos(a) * sp * 1.2, vy: 1.5 + Math.random() * 4 * power, vz: Math.sin(a) * sp * 0.7, life, max: life, size: 0.03 + Math.random() * 0.04, grav: -9, drag: 0.4, c0: C(0xffe9a0), c1: C(0xff5a1a) });
    }
  };
  const steam = (x: number, y: number, z: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const life = 1.1 + Math.random() * 0.8;
      spawn({ x: x + (Math.random() - 0.5) * 0.4, y, z: z + (Math.random() - 0.5) * 0.4, vx: (Math.random() - 0.5) * 0.4, vy: 0.9 + Math.random() * 0.9, vz: (Math.random() - 0.5) * 0.4, life, max: life, size: 0.12, grow: 0.28, drag: 0.4, c0: C(0xe8eef7), c1: C(0x3d4a63) });
    }
  };

  /* floating texts */
  const spritePool: THREE.Sprite[] = [];
  const floats: { x: number; y: number; z: number; text: string; color: string; life: number; max: number; size: number }[] = [];
  const anchors: Record<Where, [number, number, number]> = { anvil: [0, 2.7, 0.3], rack: [4.7, 3.3, -0.6], swords: [-0.2, 3.2, -2.3] };

  /* ───────── state the game sets ───────── */
  let inv: Inv = { iron: 0, wood: 0, sword: 0, pickaxe: 0 };
  let shown: Inv = { iron: -1, wood: -1, sword: -1, pickaxe: -1 }; // -1 = first sync, no pop-in animation
  let heat = 0.2;
  let shakeV = 0, flashV = 0, squash = 0;
  const hm = { t: -1, power: 1, contacted: false, cb: undefined as undefined | ((p: number) => void) };
  // the workpiece flies in from the side panel and lands on the anvil
  const pl = { t: -1, cb: undefined as undefined | (() => void) };
  const PLACE_T = 0.85;

  const clock = { last: performance.now(), t: 0 };
  const tmp = new THREE.Vector3();

  function syncRacks(t: number) {
    const fill = <T extends THREE.Object3D>(list: T[], count: number, key: keyof Inv) => {
      const first = shown[key] < 0;
      list.forEach((o, i) => {
        const on = i < count;
        if (on && !o.visible) { o.visible = true; o.userData.born = first ? -9 : t; }
        if (!on) { o.visible = false; o.userData.born = -1; }
      });
      shown[key] = inv[key];
    };
    fill(ingots, Math.min(ingots.length, inv.iron), "iron");
    fill(logs, Math.min(logs.length, inv.wood), "wood");
    fill(swordObjs, Math.min(MAXS, inv.sword), "sword");
    fill(pickObjs, Math.min(pickObjs.length, inv.pickaxe), "pickaxe");
  }
  const pop = (o: THREE.Object3D, t: number, base: number) => {
    const k = clamp((t - (o.userData.born as number)) / 0.45, 0, 1);
    o.scale.setScalar(base * (k >= 1 ? 1 : easeOut(k) * (1 + Math.sin(k * Math.PI) * 0.35)));
  };

  function render() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - clock.last) / 1000); clock.last = now; clock.t += dt;
    const t = clock.t;

    // camera, with shake
    camera.position.copy(camBase);
    if (shakeV > 0.001) { camera.position.x += (Math.random() - 0.5) * shakeV * 0.18; camera.position.y += (Math.random() - 0.5) * shakeV * 0.18; shakeV = Math.max(0, shakeV - dt * 3.2); }
    camera.lookAt(camLook);

    // fire
    flashV = Math.max(0, flashV - dt * 2.2);
    fireLight.intensity = 10 + Math.sin(t * 13) * 1.3 + Math.sin(t * 7.3) * 0.9 + flashV * 14;
    lantern.intensity = 3.2 + Math.sin(t * 3.1) * 0.25 + flashV * 3;
    flames.forEach(({ f, h, ph }) => { const k = 1 + Math.sin(t * 11 + ph) * 0.18 + Math.sin(t * 17 + ph * 2) * 0.1; f.scale.set(1, k, 1); f.position.y = 0.55 + h * 0.6 * k; f.rotation.z = Math.sin(t * 6 + ph) * 0.08; });
    (coal.material as THREE.MeshBasicMaterial).color.setHex(Math.sin(t * 5) > 0 ? 0xff6a1a : 0xff7f2e);
    if (Math.random() < dt * 9) {
      const life = 1.4 + Math.random() * 1.2;
      spawn({ x: mouthWorld.x + (Math.random() - 0.5) * 0.8, y: mouthWorld.y + 0.1, z: mouthWorld.z, vx: (Math.random() - 0.3) * 0.5, vy: 0.7 + Math.random() * 1.0, vz: (Math.random() - 0.5) * 0.3, life, max: life, size: 0.035, grav: 0.4, c0: C(0xffb347), c1: C(0x5a1a08) });
    }

    // heat decays toward a warm base; it glows on the workpiece
    heat = Math.max(0.18, heat - dt * 0.05);
    heatMat.emissive.setRGB(heat * 1.0, heat * 0.42, heat * 0.04);
    heatMat.color.setRGB(lerp(0.56, 1.0, heat), lerp(0.6, 0.63, heat), lerp(0.65, 0.3, heat));

    // hammer swing: raise, fall fast, contact, recover
    const REST = 1.75, UP = 2.15, HIT = 0.7;
    let phi = REST + Math.sin(t * 1.6) * 0.03;
    if (hm.t >= 0) {
      hm.t += dt;
      const T1 = 0.09, T2 = 0.30;
      if (hm.t < T1) phi = lerp(UP, HIT, Math.pow(hm.t / T1, 2.2));
      else {
        if (!hm.contacted) {
          hm.contacted = true;
          const p = hm.power;
          sparkBurst(0.2 + (Math.random() - 0.5) * 0.3, TOP + 0.12, 0.1, Math.round(10 + 14 * p), p);
          heat = clamp(heat + 0.12 * p, 0, 1); squash = 0.6 * p; flashV = Math.max(flashV, 0.25 * p); shakeV = Math.max(shakeV, 0.35 * p);
          hm.cb?.(p);
        }
        phi = lerp(HIT, REST, easeOut(clamp((hm.t - T1) / (T2 - T1), 0, 1)));
        if (hm.t >= T2) hm.t = -1;
      }
    } else if (hm.t === -1) { /* idle */ }
    hammer.rotation.z = -phi;
    squash = Math.max(0, squash - dt * 5);
    let ps = 1;
    if (pl.t >= 0) {
      pl.t += dt;
      const k = clamp(pl.t / PLACE_T, 0, 1), e = easeOut(k);
      work.position.set(lerp(7.2, 0, e), lerp(5.2, TOP, e) + Math.sin(k * Math.PI) * 1.8, lerp(1.8, 0, e));
      work.rotation.z = (1 - e) * TAU * 1.25;
      ps = 0.55 + 0.45 * e;
      if (k >= 1) {
        pl.t = -1; work.position.set(0, TOP, 0); work.rotation.z = 0;
        sparkBurst(0, TOP + 0.1, 0.1, 22, 0.8); shakeV = Math.max(shakeV, 0.5); squash = 0.5;
        const cb = pl.cb; pl.cb = undefined; cb?.();
      }
    }
    work.scale.set((1 + squash * 0.1) * ps, (1 - squash * 0.35) * ps, ps);
    anvil.position.y = -squash * 0.02;

    // racks follow the real inventory
    syncRacks(t);
    ingots.forEach((o) => o.visible && pop(o, t, 1));
    logs.forEach((o) => o.visible && pop(o, t, 1));
    swordObjs.forEach((o) => o.visible && pop(o, t, 0.5));
    pickObjs.forEach((o) => o.visible && pop(o, t, 0.8));

    // particles
    let n = 0;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      p.vy += p.grav * dt; const d = Math.exp(-p.drag * dt); p.vx *= d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.grav < -1 && p.y < TOP - 0.1 && Math.abs(p.x) < 0.8) { p.y = TOP - 0.1; p.vy *= -0.3; }
      const k = 1 - p.life / p.max; // 0 -> 1 over the life
      col.copy(p.c0).lerp(p.c1, k);
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.setScalar((p.size + p.grow * k) * (p.grow > 0 ? 1 : 1 - k * 0.6));
      dummy.updateMatrix();
      partMesh.setMatrixAt(n, dummy.matrix); partMesh.setColorAt(n, col); n++;
    }
    partMesh.count = n;
    partMesh.instanceMatrix.needsUpdate = true;
    if (partMesh.instanceColor) partMesh.instanceColor.needsUpdate = true;

    // floating texts
    for (let i = floats.length - 1; i >= 0; i--) { floats[i].life -= dt; if (floats[i].life <= 0) floats.splice(i, 1); }
    spritePool.forEach((s) => (s.visible = false));
    floats.forEach((f, i) => {
      let s = spritePool[i];
      if (!s) { s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false })); s.renderOrder = 20; spritePool[i] = s; scene.add(s); }
      const a = clamp(f.life / f.max, 0, 1), k = 1 - a;
      s.visible = true;
      const mat = s.material as THREE.SpriteMaterial;
      mat.map = textTexture(f.text, f.color); mat.opacity = Math.min(1, a * 1.8); mat.needsUpdate = true;
      const sc = f.size * (1 + Math.max(0, 0.3 - k) * 1.6);
      s.scale.set(sc * 5.33, sc, 1);
      s.position.set(f.x, f.y + (1 - Math.pow(1 - k, 3)) * 1.1, f.z);
    });
    void tmp;

    renderer.render(scene, camera);
  }

  function resize() {
    const w = canvas.clientWidth || 960, h = canvas.clientHeight || 540;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // narrow screens: pull back so the anvil and both racks stay in view
    const wide = Math.max(1, 16 / 9 / camera.aspect);
    camBase.set(0, 5.2 + (wide - 1) * 2.2, 10.6 * (1 + (wide - 1) * 0.75));
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  return {
    render,
    setInv(v: Inv) { inv = v; },
    /** Show the workpiece on the anvil at once, or clear the anvil with `null`. */
    setItem(item: "sword" | "pickaxe" | null) {
      swordWork.visible = item === "sword"; pickWork.visible = item === "pickaxe"; work.visible = item !== null;
      pl.t = -1; work.position.set(0, TOP, 0); work.rotation.z = 0;
    },
    /** The chosen item flies in from the panel on the right and lands on the anvil; `cb` fires on the landing. */
    place(item: "sword" | "pickaxe", cb?: () => void) {
      swordWork.visible = item === "sword"; pickWork.visible = item === "pickaxe"; work.visible = true;
      heat = 0.2; pl.t = 0; pl.cb = cb;
      work.position.set(7.2, 5.2, 1.8);
    },
    /** The attempt failed: the piece shatters in smoke and sparks and the anvil is bare again. */
    crumble() {
      sparkBurst(0, TOP + 0.2, 0.1, 60, 1.5);
      steam(0, TOP + 0.2, 0.1, 20);
      shakeV = Math.max(shakeV, 1.1); heat = 0.18; work.visible = false; pl.t = -1;
    },
    /** Lift the workpiece's glow with the player's score (0..1). */
    warm(v: number) { heat = Math.max(heat, clamp(v, 0, 1)); },
    /** One hammer blow. `power` ~0.5 (miss) to 1.6 (perfect). `cb` fires at the moment of contact (for the clang). */
    strike(power: number, cb?: (p: number) => void) {
      if (hm.t >= 0 && hm.t < 0.12) return; // still falling
      hm.t = 0; hm.power = power; hm.contacted = false; hm.cb = cb;
    },
    heat: () => heat,
    shake(v: number) { shakeV = Math.max(shakeV, v); },
    /** The tx confirmed: quench, steam, flash, and a floating text. */
    finish() {
      steam(bucket.position.x, 0.75, bucket.position.z, 26);
      sparkBurst(0, TOP + 0.3, 0.1, 40, 1.6);
      flashV = 1; shakeV = Math.max(shakeV, 1.4); heat = 1;
    },
    floatAt(where: Where, text: string, color = "#ffe27a", size = 0.55) {
      const [x, y, z] = anchors[where];
      floats.push({ x, y, z, text, color, life: 1.5, max: 1.5, size });
    },
    info: renderer.info,
  };
}
