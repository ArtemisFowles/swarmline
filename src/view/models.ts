import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingType, Res } from '../sim/data';
import { crystalMaterial, crystals } from './land';
import { Kit, glossy, barrel, block, box, cyl, dome, hoop, inkOf, pipe, rim, rimEdge, tube, vault, type Light, type Paint } from './kit';

// Every building, belt piece, item and drone. Models are centred on their footprint and stand on y = 0.
// The camera looks from +z, so that is the front. Turret heads aim along -z.

/** How far a turret rises to let a belt pass underneath. */
export const LIFT = 0.66;
export const C = { ground: '#8a5d80', dark: '#5d3c5c', blue: '#3aa6ff', red: '#ff3f55', rock: '#6b4a72', trim: '#ffc93c', bug: '#c2f04a', plate: '#dfe9f2', ammo: '#ffb020', screw: '#9fb2c4', flux: '#ff5ac0', sprocket: '#c9a16a', coil: '#d58cff', shell: '#ff6b4a', chem: '#4fd67a', cell: '#5ff0d8', green: '#14d873', alloy: '#9fe0c4', circuit: '#f2ee7a', frame: '#e08a4a', processor: '#a9a0ff', warhead: '#b03a34', module: '#c8f4ff', shield: '#7fe9ff', bad: '#ff3f55' };
export const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true, ...extra });
export const M = {
  blue: mat(C.blue, { roughness: 0.3, emissive: '#0a4f9e', emissiveIntensity: 0.6 }),
  red: mat(C.red, { roughness: 0.3, emissive: '#8a0d22', emissiveIntensity: 0.6 }),
  plate: mat(C.plate, { roughness: 0.35, metalness: 0.35 }),
  ammo: mat(C.ammo, { roughness: 0.35, emissive: '#7a4300', emissiveIntensity: 0.5 }),
  screw: mat(C.screw, { roughness: 0.35, metalness: 0.4 }),
  flux: mat(C.flux, { roughness: 0.3, emissive: '#8a1060', emissiveIntensity: 0.8 }),
  sprocket: mat(C.sprocket, { roughness: 0.4, metalness: 0.4 }),
  coil: mat(C.coil, { roughness: 0.4, emissive: '#5a1f8a', emissiveIntensity: 0.6 }),
  shell: mat(C.shell, { roughness: 0.4, emissive: '#7a1e08', emissiveIntensity: 0.4 }),
  chem: mat(C.chem, { roughness: 0.3, emissive: '#0c5a26', emissiveIntensity: 0.6 }),
  cell: mat(C.cell, { roughness: 0.3, emissive: '#0c6a60', emissiveIntensity: 0.8 }),
  green: mat(C.green, { roughness: 0.3, emissive: '#04592e', emissiveIntensity: 0.7 }),
  alloy: mat(C.alloy, { roughness: 0.25, metalness: 0.5, emissive: '#0d4a34', emissiveIntensity: 0.3 }),
  circuit: mat(C.circuit, { roughness: 0.4, emissive: '#5a5608', emissiveIntensity: 0.5 }),
  frame: mat(C.frame, { roughness: 0.35, metalness: 0.4 }),
  processor: mat(C.processor, { roughness: 0.3, emissive: '#3a2fa8', emissiveIntensity: 0.7 }),
  warhead: mat(C.warhead, { roughness: 0.35, metalness: 0.2, emissive: '#5a0d08', emissiveIntensity: 0.6 }),
  module: mat(C.module, { roughness: 0.2, emissive: '#2aa0c8', emissiveIntensity: 0.8 }),
  portal: new THREE.MeshBasicMaterial({ color: '#8fefff', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }),
  glow: new THREE.MeshBasicMaterial({ color: '#ffa640' }),
  study: new THREE.MeshBasicMaterial({ color: '#c99aff' }),
  bug: glossy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }), true),
  spark: new THREE.MeshBasicMaterial(),
  rock: mat(C.rock, { roughness: 1 }),
  ghostOk: new THREE.MeshBasicMaterial({ color: C.blue, transparent: true, opacity: 0.45, depthWrite: false }),
  ghostBad: new THREE.MeshBasicMaterial({ color: C.bad, transparent: true, opacity: 0.5, depthWrite: false }),
  depth: new THREE.MeshBasicMaterial({ colorWrite: false }),
  site: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false }),
};

const { PI } = Math;
const SIDES = [0, 1, 2, 3].map((k) => (k * PI) / 2);
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

/** The paved ground a building stands on, with amber marks at the corners. */
function pad(k: Kit, w: number, h: number) {
  k.add(block(w - 0.08, 0.1, h - 0.08, 0.12, 0.03), 'pad');
  for (const [x, z] of CORNERS) {
    k.add(box(0.26, 0.015, 0.06), 'amber', x * (w / 2 - 0.27), 0.105, z * (h / 2 - 0.13), [0, 0, 0], false);
    k.add(box(0.06, 0.015, 0.26), 'amber', x * (w / 2 - 0.13), 0.105, z * (h / 2 - 0.27), [0, 0, 0], false);
    k.add(tube(0.03, 0.03, 0.02, 6), 'steel', x * (w / 2 - 0.23), 0.1, z * (h / 2 - 0.23), [0, 0, 0], false);
  }
}
/** A doorway in a wall facing +z: slate frame, amber lintel and a strip of light. */
function gate(k: Kit, w: number, h: number) {
  k.add(block(w, h, 0.22, 0.07, 0.07, 0.05), 'slate');
  k.add(box(w * 0.62, h * 0.66, 0.05), 'dark', 0, h * 0.33, 0.1, [0, 0, 0], false);
  k.add(box(w * 0.74, 0.07, 0.1), 'amber', 0, h * 0.82, 0.09);
  k.light(box(w * 0.5, 0.06, 0.04), 'cyan', 0, h * 0.64, 0.12);
  for (const t of [0.12, 0.26, 0.4]) k.add(box(w * 0.58, 0.02, 0.02), 'steel', 0, h * t, 0.13, [0, 0, 0], false);
  for (const s of [-1, 1]) k.add(box(0.05, h * 0.5, 0.04), 'amber', s * w * 0.37, h * 0.28, 0.11, [0, 0, 0], false);
}
/** Chimney with a lit band. */
function stack(k: Kit, x: number, y: number, z: number, h: number, r = 0.17) {
  k.add(tube(r * 1.25, r * 1.4, h * 0.22), 'white', x, y, z).add(tube(r * 1.32, r * 1.32, 0.06), 'amber', x, y + h * 0.22, z);
  k.add(tube(r, r * 1.1, h * 0.6), 'white', x, y + h * 0.26, z).add(tube(r * 1.12, r * 1.12, h * 0.17), 'slate', x, y + h * 0.83, z);
  k.light(tube(r * 1.15, r * 1.15, h * 0.06), 'cyan', x, y + h * 0.77, z);
  k.add(tube(r * 0.75, r * 0.75, 0.02), 'dark', x, y + h, z, [0, 0, 0], false);
}
function silo(k: Kit, x: number, y: number, z: number, h: number, r: number, band: Paint = 'blue') {
  k.add(tube(r * 1.08, r * 1.12, 0.1), 'slate', x, y, z).add(tube(r, r, h * 0.8), 'white', x, y + 0.08, z).add(tube(r * 0.4, r, h * 0.2), 'white', x, y + 0.08 + h * 0.8, z);
  for (const t of [0.22, 0.66]) k.add(tube(r * 1.05, r * 1.05, 0.07), band, x, y + h * t, z, [0, 0, 0], false);
  k.add(tube(r * 0.35, r * 0.4, 0.08), 'slate', x, y + h + 0.06, z);
  for (const s of [-1, 1]) k.add(box(0.015, h * 0.75, 0.015), 'slate', x + s * 0.045, y + h * 0.48, z + r * 1.05, [0, 0, 0], false);
  for (let i = 0; i < 6; i++) k.add(box(0.09, 0.015, 0.015), 'slate', x, y + h * (0.16 + i * 0.13), z + r * 1.05, [0, 0, 0], false);
}
function antenna(k: Kit, x: number, y: number, z: number, h: number, light: Light = 'red') {
  k.add(block(0.12, 0.1, 0.12, 0.02, 0.02), 'slate', x, y, z).add(tube(0.018, 0.028, h, 6), 'dark', x, y + 0.08, z);
  k.light(new THREE.IcosahedronGeometry(0.055, 1), light, x, y + h + 0.1, z);
}
// Small things that make a building look used. Those with a height sit on whatever is there.
const flat3: [number, number, number] = [0, 0, 0];
const thin = (k: Kit, x: number, y: number, z: number, w: number, d: number, paint: Paint = 'steel') => k.add(box(w, 0.012, d), paint, x, y, z, flat3, false);
/** A grille in the roof. */
function vent(k: Kit, x: number, y: number, z: number, w: number, d: number) {
  k.add(block(w, 0.07, d, 0.03, 0.02), 'slate', x, y, z);
  const n = Math.max(2, Math.round(d / 0.09));
  for (let i = 0; i < n; i++) thin(k, x, y + 0.075, z + ((i + 0.5) / n - 0.5) * (d - 0.06), w - 0.08, 0.03, 'dark');
}
/** A roof fan in a round housing. */
function fan(k: Kit, x: number, y: number, z: number, r: number) {
  k.add(tube(r, r * 1.1, 0.09, 14), 'slate', x, y, z).add(tube(r * 0.82, r * 0.82, 0.01, 14), 'dark', x, y + 0.088, z, flat3, false);
  k.move({ how: 'spin', rate: 11 }, x, y + 0.105, z, (f) => {
    for (let i = 0; i < 3; i++) f.add(box(r * 1.5, 0.012, r * 0.26), 'steel', 0, 0, 0, [0, (i * PI) / 3 + 0.3, 0], false);
    f.add(tube(r * 0.24, r * 0.24, 0.03, 8), 'amber', 0, 0, 0, flat3, false);
  });
}
/** Amber railing along x. */
function rails(k: Kit, x: number, y: number, z: number, len: number, turn = 0) {
  k.put(x, y, z, turn, () => {
    const n = Math.max(2, Math.round(len / 0.24));
    for (let i = 0; i <= n; i++) k.add(box(0.022, 0.15, 0.022), 'amber', (i / n - 0.5) * len, 0.075, 0, flat3, false);
    for (const h of [0.08, 0.15]) k.add(box(len, 0.02, 0.022), 'amber', 0, h, 0, flat3, false);
  });
}
/** A strapped crate. */
function crate(k: Kit, x: number, y: number, z: number, s: number, paint: Paint = 'amber', turn = 0) {
  k.put(x, y, z, turn, () => { k.add(block(s, s * 0.8, s, s * 0.14, s * 0.08), paint).add(box(s * 1.03, s * 0.12, s * 1.03), 'slate', 0, s * 0.38, 0, flat3, false).add(box(s * 0.2, s * 0.82, s * 1.03), 'slate', 0, s * 0.42, 0, flat3, false); });
}
/** A low post with a lit top. */
function lamp(k: Kit, x: number, z: number, light: Light = 'cyan') {
  k.add(tube(0.05, 0.065, 0.12, 8), 'slate', x, 0.1, z).light(tube(0.042, 0.042, 0.09, 8), light, x, 0.22, z).add(tube(0.05, 0.05, 0.025, 8), 'slate', x, 0.31, z, flat3, false);
}
/** A row of framed windows on a wall facing +z. */
function windows(k: Kit, x: number, y: number, z: number, n: number, w = 0.2, h = 0.15, turn = 0) {
  k.put(x, y, z, turn, () => {
    k.add(box(n * w + 0.05, h + 0.05, 0.03), 'slate', 0, 0, 0, flat3, false);
    for (let i = 0; i < n; i++) k.add(box(w - 0.04, h, 0.03), 'glass', (i - (n - 1) / 2) * w, 0, 0.012, flat3, false);
  });
}
/** A dish that listens to the sky. */
function dish(k: Kit, x: number, y: number, z: number, r: number, turn: number) {
  k.add(tube(0.03, 0.05, 0.14, 6), 'slate', x, y, z);
  k.move({ how: 'sweep', rate: 0.9, far: 1.1 }, x, y + 0.17, z, (d) => d.add(new THREE.SphereGeometry(r, 12, 4, 0, PI * 2, 0, PI * 0.32).scale(1, 0.8, 1).rotateX(PI * 0.75).translate(0, r * 0.35, -r * 0.5), 'white').light(new THREE.IcosahedronGeometry(0.03, 0), 'red', 0, r * 0.75, r * 0.45), turn);
}
/** Black and amber stripes on the floor, along x. */
function stripes(k: Kit, x: number, y: number, z: number, w: number, d: number, turn = 0) {
  k.put(x, y, z, turn, () => { thin(k, 0, 0, 0, w, d, 'amber'); const n = Math.round(w / 0.13); for (let i = 0; i < n; i++) k.add(box(0.05, 0.012, d * 1.02), 'dark', ((i + 0.5) / n - 0.5) * w, 0.003, 0, flat3, false); });
}

/** A hatch that opens to show what was just made. Belts may leave on any side, so nothing comes out of it. */
const hatch = (k: Kit, x: number, z: number) => k.put(x, 0.1, z, 0, () => {
  k.add(block(0.46, 0.26, 0.36, 0.05, 0.02), 'slate').add(box(0.36, 0.02, 0.27), 'dark', 0, 0.26, 0, [0, 0, 0], false);
  k.move({ how: 'lift', rate: 1, far: 0.24 }, 0, 0.02, 0, (p) => p.name('sign', block(0.24, 0.2, 0.2, 0.05, 0.04), M.ammo));
  for (const s of [-1, 1]) k.move({ how: 'flap', rate: 1, far: s * 1.9 }, s * 0.21, 0.28, 0, (p) => p.add(block(0.2, 0.04, 0.33, 0.02, 0.01), 'amber', -s * 0.1, 0, 0));
});

/** Glass roof held by pale ribs, along x. */
const skylight = (k: Kit, x: number, y: number, z: number, r: number, len: number) => {
  k.add(block(len + 0.14, 0.09, r * 2 + 0.14, 0.06, 0.02), 'slate', x, y, z).add(vault(r, len, 0.8), 'glass', x, y + 0.07, z);
  for (const t of [-0.5, -0.17, 0.17, 0.5]) k.add(vault(r * 1.05, 0.05, 0.82), 'shade', x + t * len, y + 0.07, z, [0, 0, 0], false);
};

/** The foot of every turret: a pale base with a dark ring of lights that the head turns on. */
function foot(k: Kit, w: number, light: Light) {
  const r = w * 0.36;
  k.add(block(w * 0.94, 0.12, w * 0.94, w * 0.2, 0.03), 'slate').add(block(w * 0.84, 0.16, w * 0.84, w * 0.22, 0.06, w * 0.05), 'white', 0, 0.1, 0);
  for (const a of SIDES) k.put(0, 0, 0, a, () => {
    k.add(box(w * 0.26, 0.1, 0.05), 'amber', 0, 0.17, w * 0.4, [0, 0, 0], false);
  });
  k.add(tube(r, r * 1.12, 0.12), 'slate', 0, 0.24, 0);
  for (let i = 0; i < 8; i++) { const a = (i / 8 + 1 / 16) * PI * 2; k.light(box(r * 0.45, 0.05, 0.05), light, Math.sin(a) * r * 1.02, 0.315, Math.cos(a) * r * 1.02, [0, a, 0]); }
  k.add(tube(r * 0.62, r * 0.75, 0.12), 'dark', 0, 0.34, 0);
  for (const [x, z] of CORNERS) k.add(tube(0.035 * w, 0.04 * w, 0.03, 6), 'steel', x * w * 0.31, 0.255, z * w * 0.31, [0, 0, 0], false);
  for (const a of SIDES) k.put(0, 0, 0, a, () => { for (const s of [-1, 1]) k.add(box(0.03 * w, 0.105, 0.055), 'dark', s * w * 0.06, 0.17, w * 0.4, [0, 0, 0], false); });
}
/** Puts a head that can turn on top of a base. `y` is the height shots leave from. */
function turret(w: number, light: Light, y: number, build: (k: Kit) => void) {
  const base = new Kit(), k = new Kit();
  foot(base, w, light);
  build(k);
  const g = base.done(), head = k.done();
  head.name = 'head';
  head.position.y = y;
  return g.add(head);
}
/** The rounded shell of a turret head, with a coloured plate on top and a lamp on each side. */
function shell(k: Kit, s: number, plate: Paint, light: Light) {
  k.add(new THREE.SphereGeometry(0.31 * s, 14, 9).scale(0.95, 0.82, 1.1), 'white', 0, 0.04 * s, 0.06 * s);
  k.add(block(0.3 * s, 0.1 * s, 0.44 * s, 0.06 * s, 0.04 * s), plate, 0, 0.22 * s, 0.05 * s).light(box(0.15 * s, 0.03, 0.13 * s), light, 0, 0.32 * s, -0.02 * s);
  for (const q of [-1, 1]) {
    k.add(cyl(0.13 * s, 0.13 * s, 0.1 * s, 12).rotateZ(PI / 2), 'slate', q * 0.3 * s, 0.02 * s, 0.1 * s);
    k.light(cyl(0.075 * s, 0.075 * s, 0.03, 12).rotateZ(PI / 2), light, q * (0.35 * s + 0.006), 0.02 * s, 0.1 * s);
  }
}
/** A stepped barrel with a glowing mouth. */
function gun(k: Kit, x: number, y: number, z: number, r: number, len: number, light: Light) {
  k.add(barrel(r * 1.35, r * 1.5, len * 0.35), 'slate', x, y, z).add(barrel(r, r * 1.1, len * 0.5), 'steel', x, y, z - len * 0.33);
  k.add(barrel(r * 1.4, r * 1.4, len * 0.2), 'slate', x, y, z - len * 0.8).light(barrel(r * 1.45, r * 1.45, len * 0.05), light, x, y, z - len * 0.86);
  k.light(cyl(r * 0.8, r * 0.8, 0.01, 12).rotateX(PI / 2), light, x, y, z - len - 0.004);
}

const BUILD: Record<BuildingType, () => THREE.Group> = {
  core() {
    const k = new Kit();
    pad(k, 3, 3);
    k.add(block(2.5, 0.55, 2.5, 0.6, 0.08, 0.06), 'white', 0, 0.08).add(block(2.52, 0.1, 2.52, 0.6, 0.02), 'slate', 0, 0.09);
    for (const [x, z] of CORNERS) {
      k.add(block(0.62, 0.85, 0.62, 0.16, 0.08, 0.06), 'white', x * 1.02, 0.08, z * 1.02).add(block(0.5, 0.08, 0.5, 0.13, 0.02), 'amber', x * 1.02, 0.9, z * 1.02);
      k.add(block(0.34, 0.1, 0.34, 0.08, 0.03), 'slate', x * 1.02, 0.97, z * 1.02).light(box(0.17, 0.03, 0.17), 'cyan', x * 1.02, 1.07, z * 1.02);
    }
    for (const a of SIDES) k.put(0, 0, 0, a, () => {
      k.put(0, 0.08, 1.24, 0, () => gate(k, 0.95, 0.62));
    });
    k.add(tube(0.92, 1.05, 0.22, 20), 'slate', 0, 0.62).add(tube(0.86, 0.9, 0.2, 20), 'white', 0, 0.82).add(hoop(0.88, 0.05), 'amber', 0, 1.02);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * PI * 2; k.light(box(0.2, 0.07, 0.04), 'cyan', Math.sin(a) * 1.0, 0.74, Math.cos(a) * 1.0, [0, a, 0]); }
    k.add(dome(0.76, 0.75, 20), 'glass', 0, 1.02).add(tube(0.26, 0.32, 0.1), 'white', 0, 1.53).add(tube(0.17, 0.17, 0.02), 'dark', 0, 1.63, 0, [0, 0, 0], false);
    for (const a of [0, PI / 2]) k.add(new THREE.TorusGeometry(0.77, 0.03, 6, 16, PI).scale(1, 0.76, 1), 'shade', 0, 1.02, 0, [0, a + PI / 4, 0], false);
    antenna(k, 1.02, 1.03, -1.02, 0.7);
    dish(k, -1.02, 1.03, -1.02, 0.22, -0.5);
    for (const a of SIDES) k.put(0, 0, 0, a, () => {
      vent(k, 0.5, 0.63, 1.02, 0.24, 0.2);
      vent(k, -0.5, 0.63, 1.02, 0.24, 0.2);
      windows(k, 1.02, 0.6, 1.3, 2, 0.13, 0.14);
      k.add(box(0.36, 0.05, 0.03), 'amber', 1.02, 0.32, 1.31, [0, 0, 0], false);
      stripes(k, 0, 0.1, 1.42, 0.8, 0.08);
      k.add(block(0.1, 0.2, 0.18, 0.02, 0.03), 'white', 0.46, 0.7, 0.8, [0, 0.5, 0]).add(block(0.1, 0.2, 0.18, 0.02, 0.03), 'white', -0.46, 0.7, 0.8, [0, -0.5, 0]);
    });
    k.move({ how: 'pump', rate: 0.7, far: 0.16 }, 0, 1.74, 0, (c) => c.move({ how: 'spin', rate: 3 }, 0, 0, 0, (o) => o.add(new THREE.OctahedronGeometry(0.1).scale(0.8, 1.4, 0.8), 'ice')));
    k.move({ how: 'spin', rate: 1.6 }, 0, 1.08, 0, (o) => { for (const a of SIDES) o.add(block(0.16, 0.1, 0.12, 0.03, 0.03), 'slate', Math.sin(a) * 0.86, 0, Math.cos(a) * 0.86, [0, a, 0]).light(box(0.08, 0.03, 0.06), 'amber', Math.sin(a) * 0.86, 0.105, Math.cos(a) * 0.86, [0, a, 0]); });
    return k.done();
  },
  depot() {
    const k = new Kit();
    pad(k, 2, 2);
    for (const a of SIDES) k.put(0, 0, 0, a, () => {
      k.add(block(1.35, 0.72, 0.18, 0.03, 0.05), 'white', 0, 0.08, 0.8).add(box(1.3, 0.1, 0.06), 'slate', 0, 0.2, 0.89);
      k.light(box(0.3, 0.05, 0.03), 'cyan', -0.42, 0.2, 0.925).light(box(0.3, 0.05, 0.03), 'cyan', 0.42, 0.2, 0.925);
      k.name('sign', block(0.62, 0.24, 0.26, 0.05, 0.04), M.blue, 0, 0.68, 0.8);
    });
    for (const [x, z] of CORNERS) {
      k.add(block(0.36, 0.8, 0.36, 0.1, 0.06), 'slate', x * 0.76, 0.08, z * 0.76).add(block(0.38, 0.14, 0.38, 0.1, 0.05), 'amber', x * 0.76, 0.84, z * 0.76);
    }
    for (const a of SIDES) k.put(0, 0, 0, a, () => {
      for (const x of [-0.5, 0.5]) k.add(block(0.09, 0.62, 0.1, 0.02, 0.04), 'slate', x, 0.1, 0.9).add(tube(0.025, 0.025, 0.02, 6), 'steel', x, 0.6, 0.955, [PI / 2, 0, 0], false);
      k.add(box(0.56, 0.2, 0.03), 'shade', 0, 0.44, 0.9, [0, 0, 0], false);
      k.add(box(0.1, 0.03, 0.1), 'dark', 0.76, 0.985, 0.76, [0, PI / 4, 0], false);
    });
    k.add(box(1.45, 0.03, 1.45), 'dark', 0, 0.12, 0, [0, 0, 0], false);
    const g = k.done(), lumps = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => new THREE.DodecahedronGeometry(0.27).rotateY(x * 2 + z).rotateX(z + x * 0.7).scale(1, 0.6, 1).translate(x * 0.45, 0.27 + ((x + z + 2) % 2) * 0.07, z * 0.45)));
    const heap = new THREE.Mesh(mergeGeometries([box(1.42, 0.6, 1.42).toNonIndexed(), ...lumps])!, M.blue);
    heap.name = 'fill';
    heap.position.y = 0.2;
    heap.castShadow = heap.receiveShadow = true;
    return g.add(heap);
  },
  bay() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.8, 0.24, 1.8, 0.25, 0.06), 'white', 0, 0.08);
    for (const a of SIDES) k.put(0, 0, 0, a, () => { k.add(box(0.5, 0.1, 0.05), 'amber', 0, 0.19, 0.9).light(box(0.26, 0.05, 0.04), 'cyan', 0.45, 0.19, 0.895).light(box(0.26, 0.05, 0.04), 'cyan', -0.45, 0.19, 0.895); });
    for (const [x, z] of CORNERS) {
      k.add(tube(0.36, 0.38, 0.06, 20), 'slate', x * 0.44, 0.31, z * 0.44).add(hoop(0.29, 0.03).scale(1, 0.4, 1), 'amber', x * 0.44, 0.375, z * 0.44, [0, 0, 0], false);
      k.light(tube(0.11, 0.11, 0.015), 'cyan', x * 0.44, 0.37, z * 0.44);
    }
    k.add(block(0.26, 0.62, 0.26, 0.07, 0.04, 0.03), 'slate', 0, 0.3).add(block(0.46, 0.2, 0.46, 0.12, 0.05), 'white', 0, 0.9).add(box(0.47, 0.07, 0.3), 'glass', 0, 1.0, 0, [0, 0, 0], false).add(box(0.3, 0.07, 0.47), 'glass', 0, 1.0, 0, [0, 0, 0], false);
    antenna(k, 0, 1.1, 0, 0.4);
    for (const [x, z] of CORNERS) {
      for (let i = 0; i < 4; i++) { const a = (i * PI) / 2 + PI / 4; k.add(box(0.1, 0.012, 0.035), 'white', x * 0.44 + Math.sin(a) * 0.2, 0.375, z * 0.44 + Math.cos(a) * 0.2, [0, a, 0], false); }
      lamp(k, x * 0.86, z * 0.86);
    }
    for (const a of SIDES) k.put(0, 0, 0, a, () => { vent(k, 0, 0.32, 0.72, 0.18, 0.18); k.add(pipe(0.03, [0, 0.36, 0.13], [0, 0.36, 0.4], [0, 0.34, 0.62]), 'steel', 0, 0, 0, [0, 0, 0], false); });
    return k.done();
  },
  turret: () => turret(1, 'cyan', 0.62, (k) => {
    shell(k, 0.92, 'blue', 'cyan');
    gun(k, 0, 0.02, -0.2, 0.075, 0.6, 'cyan');
    antenna(k, -0.17, 0.2, 0.24, 0.3, 'cyan');
    // Ammunition box on the back, and the seams of the shell.
    k.add(block(0.24, 0.2, 0.16, 0.04, 0.03), 'slate', 0.03, -0.12, 0.36).add(box(0.16, 0.05, 0.17), 'amber', 0.03, 0.02, 0.36, [0, 0, 0], false);
    for (const s of [-1, 1]) k.add(box(0.05, 0.07, 0.12), 'glass', s * 0.2, 0.13, -0.14, [0, s * 0.5, s * -0.6], false);
  }),
  heavy: () => turret(2, 'red', 0.92, (k) => {
    k.add(block(1, 0.62, 1.15, 0.2, 0.14, 0.05), 'white', 0, -0.32, 0.1).add(block(0.6, 0.14, 0.8, 0.12, 0.05), 'red', 0, 0.27, 0.12).light(box(0.32, 0.03, 0.2), 'red', 0, 0.41, -0.04);
    for (const s of [-1, 1]) {
      k.add(block(0.2, 0.46, 0.72, 0.06, 0.05), 'slate', s * 0.54, -0.24, 0.12).light(box(0.03, 0.12, 0.34), 'red', s * 0.65, 0, 0.12).add(box(0.22, 0.08, 0.2), 'amber', s * 0.54, 0.2, 0.36);
      gun(k, s * 0.25, 0.02, -0.42, 0.11, 1.05, 'red');
    }
    k.add(block(0.86, 0.34, 0.16, 0.05, 0.04), 'slate', 0, -0.14, -0.48);
    antenna(k, 0.3, 0.28, 0.5, 0.42);
    // Ammunition drum at the back, with cooling fins and hatches.
    k.add(cyl(0.22, 0.22, 0.52, 14).rotateZ(PI / 2), 'slate', 0, -0.05, 0.74);
    for (const x of [-0.16, 0, 0.16]) k.add(cyl(0.232, 0.232, 0.05, 14).rotateZ(PI / 2), 'amber', x, -0.05, 0.74, [0, 0, 0], false);
    for (const s of [-1, 1]) {
      for (const z of [-0.12, -0.02, 0.08]) k.add(box(0.09, 0.03, 0.05), 'dark', s * 0.38, 0.295, z, [0, 0, 0], false);
      k.add(box(0.12, 0.05, 0.02), 'dark', s * 0.25, 0.1, -0.49, [0, 0, 0], false);
      k.add(tube(0.03, 0.03, 0.02, 6), 'steel', s * 0.4, 0.29, 0.42, [0, 0, 0], false);
    }
  }),
  mortar: () => turret(2, 'amber', 0.78, (k) => {
    const tilt = -0.6, along = (d: number): [number, number, number] => [0, -0.12 + Math.cos(tilt) * d, Math.sin(tilt) * d];
    for (const [r1, r2, h, at, p] of [[0.44, 0.48, 0.34, -0.2, 'slate'], [0.35, 0.4, 0.75, 0.12, 'white'], [0.42, 0.42, 0.12, 0.5, 'amber'], [0.45, 0.42, 0.26, 0.84, 'slate']] as const) k.add(tube(r1, r2, h, 18), p, ...along(at), [tilt, 0, 0]);
    k.add(tube(0.3, 0.3, 0.02, 18), 'dark', ...along(1.1), [tilt, 0, 0], false).name('ring-light', hoop(0.34, 0.035), M.shell, ...along(1.11), [tilt, 0, 0]);
    for (const s of [-1, 1]) k.add(block(0.2, 0.72, 0.8, 0.08, 0.08, 0.02), 'white', s * 0.56, -0.38, 0).add(cyl(0.17, 0.17, 0.08, 14).rotateZ(PI / 2), 'slate', s * 0.68, 0.02, 0).light(cyl(0.09, 0.09, 0.03, 12).rotateZ(PI / 2), 'amber', s * 0.73, 0.02, 0);
    for (const s of [-1, 1]) k.add(pipe(0.035, [s * 0.4, 0.1, 0.36], [s * 0.48, 0.4, 0.2], [s * 0.34, 0.5, -0.1]), 'steel').add(box(0.21, 0.07, 0.3), 'amber', s * 0.56, 0.24, 0.1, [0, 0, 0], false).add(box(0.03, 0.3, 0.05), 'dark', s * 0.665, -0.2, -0.24, [0, 0, 0], false).add(box(0.03, 0.3, 0.05), 'dark', s * 0.665, -0.2, 0.26, [0, 0, 0], false);
    k.add(block(1, 0.1, 0.34, 0.06, 0.03), 'slate', 0, -0.42, 0.56);
    for (const x of [-0.3, 0, 0.3]) k.add(tube(0.1, 0.1, 0.24, 10), 'red', x, -0.36, 0.56).add(tube(0, 0.1, 0.14, 10), 'red', x, -0.12, 0.56);
  }),
  flame: () => turret(1, 'fire', 0.56, (k) => {
    k.add(block(0.4, 0.36, 0.42, 0.1, 0.07), 'white', 0, -0.17, -0.02).add(block(0.24, 0.07, 0.28, 0.05, 0.03), 'orange', 0, 0.18, -0.04);
    for (const s of [-1, 1]) k.add(tube(0.12, 0.12, 0.34, 12), 'green', s * 0.17, -0.12, 0.28).add(dome(0.12, 0.7, 12), 'green', s * 0.17, 0.22, 0.28).add(tube(0.13, 0.13, 0.06, 12), 'slate', s * 0.17, 0, 0.28, [0, 0, 0], false);
    k.add(barrel(0.09, 0.11, 0.26), 'slate', 0, 0, -0.2).add(barrel(0.17, 0.09, 0.2), 'amber', 0, 0, -0.44).light(cyl(0.12, 0.12, 0.01, 12).rotateX(PI / 2), 'fire', 0, 0, -0.65);
    k.light(new THREE.OctahedronGeometry(0.07), 'fire', 0, 0.14, -0.6);
  }),
  venom: () => turret(1, 'green', 0.6, (k) => {
    k.add(new THREE.SphereGeometry(0.29, 14, 10), 'green', 0, 0.08, 0.1).add(tube(0.33, 0.33, 0.1), 'white', 0, -0.02, 0.1).add(tube(0.16, 0.2, 0.08), 'slate', 0, 0.32, 0.1);
    k.add(block(0.3, 0.2, 0.3, 0.06, 0.04), 'white', 0, -0.12, -0.2);
    gun(k, 0, 0, -0.3, 0.07, 0.42, 'green');
    for (const s of [-1, 1]) k.add(pipe(0.03, [s * 0.18, 0.28, 0.1], [s * 0.3, 0.16, -0.05], [s * 0.13, 0, -0.28]), 'slate');
  }),
  frost() {
    const k = new Kit();
    foot(k, 1, 'ice');
    k.add(tube(0.2, 0.28, 0.22), 'white', 0, 0.44).add(hoop(0.24, 0.04), 'slate', 0, 0.66);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * PI * 2; k.add(new THREE.OctahedronGeometry(0.15).scale(0.7, 2, 0.7), 'ice', Math.cos(a) * 0.24, 0.8, Math.sin(a) * 0.24, [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5]); }
    k.add(new THREE.OctahedronGeometry(0.2).scale(0.7, 2.2, 0.7), 'ice', 0, 1.02);
    return k.done();
  },
  arc() {
    const k = new Kit();
    foot(k, 1, 'violet');
    k.add(tube(0.1, 0.17, 0.72), 'slate', 0, 0.44);
    for (const [y, r] of [[0.56, 0.27], [0.76, 0.23], [0.96, 0.19]]) k.add(hoop(r, 0.06), 'violet', 0, y);
    k.add(new THREE.SphereGeometry(0.21, 14, 10), 'white', 0, 1.25).light(tube(0.215, 0.215, 0.05, 14), 'violet', 0, 1.225);
    return k.done();
  },
  laser: () => turret(2, 'teal', 0.95, (k) => {
    k.add(block(0.72, 0.56, 1.15, 0.16, 0.13, 0.04), 'white', 0, -0.3, 0.2).add(block(0.4, 0.1, 0.8, 0.1, 0.04), 'teal', 0, 0.24, 0.25).light(box(0.18, 0.03, 0.5), 'teal', 0, 0.34, 0.2);
    for (const s of [-1, 1]) k.add(block(0.16, 0.7, 0.6, 0.05, 0.05), 'slate', s * 0.45, -0.42, 0.1).light(box(0.03, 0.08, 0.36), 'teal', s * 0.54, 0.02, 0.1).add(box(0.17, 0.08, 0.3), 'amber', s * 0.45, 0.26, 0.1);
    k.light(barrel(0.1, 0.1, 0.95), 'teal', 0, 0, -0.35);
    for (const z of [-0.36, -0.62, -0.88]) k.add(barrel(0.23, 0.23, 0.12), 'slate', 0, 0, z);
    vent(k, 0, 0.02, 0.86, 0.4, 0.18);
    for (const s of [-1, 1]) k.add(pipe(0.03, [s * 0.3, 0.12, -0.2], [s * 0.34, 0.16, -0.5], [s * 0.2, 0.08, -0.86]), 'steel').add(tube(0.09, 0.09, 0.4, 10), 'teal', s * 0.24, -0.24, 0.84).add(tube(0.1, 0.1, 0.05, 10), 'slate', s * 0.24, 0.16, 0.84);
    k.add(barrel(0.17, 0.25, 0.22), 'white', 0, 0, -1.08).light(cyl(0.12, 0.12, 0.01, 14).rotateX(PI / 2), 'teal', 0, 0, -1.305);
  }),
  /** Two long rails with coils round them, and the slug's glow in between. */
  rail: () => turret(2, 'green', 0.95, (k) => {
    k.add(block(0.9, 0.6, 0.95, 0.18, 0.13, 0.04), 'white', 0, -0.32, 0.4).add(block(0.5, 0.1, 0.6, 0.1, 0.04), 'green', 0, 0.26, 0.42).light(box(0.2, 0.03, 0.34), 'green', 0, 0.36, 0.42);
    for (const s of [-1, 1]) {
      k.add(block(0.13, 0.24, 2.0, 0.04, 0.04), 'slate', s * 0.17, -0.12, -0.72).add(box(0.03, 0.05, 1.9), 'steel', s * 0.09, 0, -0.72, [0, 0, 0], false).light(box(0.02, 0.05, 1.5), 'green', s * 0.245, 0, -0.75);
      k.add(block(0.2, 0.62, 0.62, 0.06, 0.05), 'slate', s * 0.52, -0.38, 0.35).add(box(0.21, 0.08, 0.3), 'amber', s * 0.52, 0.22, 0.35, [0, 0, 0], false);
      k.add(tube(0.1, 0.1, 0.34, 10), 'green', s * 0.28, -0.2, 0.98).add(tube(0.11, 0.11, 0.05, 10), 'slate', s * 0.28, 0.14, 0.98);
      k.add(pipe(0.03, [s * 0.3, 0.2, 0.1], [s * 0.36, 0.26, -0.2], [s * 0.24, 0.14, -0.4]), 'steel');
    }
    for (const z of [-0.35, -0.8, -1.25]) k.add(block(0.58, 0.36, 0.14, 0.1, 0.04), 'white', 0, -0.18, z).add(box(0.59, 0.06, 0.15), 'amber', 0, 0, z, [0, 0, 0], false);
    k.light(box(0.08, 0.06, 1.7), 'green', 0, 0, -0.7);
  }),
  cannon: () => turret(3, 'fire', 1.15, (k) => {
    const tilt = -0.85, along = (d: number): [number, number, number] => [0, -0.1 + Math.cos(tilt) * d, 0.35 + Math.sin(tilt) * d];
    for (const [r1, r2, h, at, p] of [[0.6, 0.66, 0.5, -0.35, 'slate'], [0.44, 0.52, 0.8, 0.1, 'white'], [0.54, 0.54, 0.14, 0.62, 'amber'], [0.33, 0.4, 1.5, 0.85, 'white'], [0.42, 0.42, 0.12, 1.45, 'slate'], [0.45, 0.4, 0.34, 2.1, 'slate']] as const) k.add(tube(r1, r2, h, 18), p, ...along(at), [tilt, 0, 0]);
    k.add(tube(0.3, 0.3, 0.02, 18), 'dark', ...along(2.45), [tilt, 0, 0], false).name('ring-light', hoop(0.34, 0.045), M.warhead, ...along(2.46), [tilt, 0, 0]);
    for (const s of [-1, 1]) {
      k.add(block(0.3, 1.15, 1.3, 0.1, 0.1, 0.03), 'white', s * 0.78, -0.62, 0.3).add(cyl(0.26, 0.26, 0.1, 16).rotateZ(PI / 2), 'slate', s * 0.96, 0.05, 0.3).light(cyl(0.13, 0.13, 0.03, 12).rotateZ(PI / 2), 'fire', s * 1.02, 0.05, 0.3);
      k.add(box(0.32, 0.08, 0.6), 'amber', s * 0.78, 0.36, 0.42, [0, 0, 0], false).add(pipe(0.06, [s * 0.6, -0.3, 0.9], [s * 0.66, 0.3, 0.5], [s * 0.4, 0.55, 0]), 'steel');
      k.add(tube(0.055, 0.055, 0.95, 8), 'steel', s * 0.44, -0.3, -0.35, [-0.35, 0, 0]);
    }
    k.add(block(1.5, 0.16, 0.6, 0.08, 0.04), 'slate', 0, -0.62, 1.05);
    for (const x of [-0.45, 0, 0.45]) k.add(tube(0.15, 0.15, 0.36, 12), 'red', x, -0.5, 1.05).add(tube(0, 0.15, 0.24, 12), 'amber', x, -0.14, 1.05);
  }),
  /** Built up in stages. Each is a group of its own, called stage1 to stage4, that shows once it has been started. */
  gate() {
    const TURN = -(PI / 2 - 0.5), MID = 1.55, k = new Kit();
    pad(k, 5, 5);
    k.add(tube(2.2, 2.35, 0.16, 28), 'slate', 0, 0.08).add(tube(1.5, 1.5, 0.03, 24), 'dark', 0, 0.24, 0, flat3, false);
    for (const [x, z] of CORNERS) k.add(block(0.8, 0.3, 0.8, 0.2, 0.06), 'white', x * 1.95, 0.08, z * 1.95).add(box(0.4, 0.04, 0.4), 'dark', x * 1.95, 0.39, z * 1.95, flat3, false), lamp(k, x * 1.35, z * 2.3);
    for (const a of SIDES) k.put(0, 0, 0, a, () => stripes(k, 0, 0.11, 2.38, 1.8, 0.12));
    const g = k.done();
    const stage = (n: number, build: (k: Kit) => void) => { const s = new Kit(); build(s); const o = s.done(); o.name = `stage${n}`; g.add(o); };
    stage(1, (s) => {
      s.add(tube(1.95, 2.1, 0.3, 28), 'white', 0, 0.22).add(tube(1.6, 1.7, 0.1, 28), 'slate', 0, 0.5).add(hoop(1.95, 0.05), 'amber', 0, 0.5);
      for (let i = 0; i < 12; i++) { const a = ((i + 0.5) / 12) * PI * 2; s.light(box(0.34, 0.07, 0.05), 'cyan', Math.sin(a) * 2.06, 0.38, Math.cos(a) * 2.06, [0, a, 0]); }
      for (const q of [-1, 1]) {
        s.add(block(0.5, 1.9, 0.8, 0.12, 0.1, 0.08), 'white', q * 2.02, 0.3, 0).add(block(0.56, 0.16, 0.9, 0.1, 0.04), 'amber', q * 2.02, 1.2, 0).add(block(0.36, 0.3, 0.6, 0.08, 0.05), 'slate', q * 2.02, 2.15, 0);
        windows(s, q * 2.3, 0.8, 0, 3, 0.2, 0.18, (q * PI) / 2);
      }
      for (const q of [-1, 1]) vent(s, 0, 0.6, q * 1.35, 0.9, 0.3);
    });
    stage(2, (s) => {
      s.add(new THREE.TorusGeometry(1.75, 0.2, 10, 40).rotateX(TURN), 'white', 0, MID, 0).add(new THREE.TorusGeometry(1.75, 0.1, 8, 40).rotateX(TURN).translate(0, 0.17, 0.09), 'slate', 0, MID, 0, flat3, false);
      const up = new THREE.Matrix4().makeRotationX(TURN);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * PI * 2, seg = block(0.62, 0.34, 0.5, 0.08, 0.05).rotateX(PI / 2).translate(0, 0, -0.18).rotateZ(a), o = new THREE.Vector3(-Math.sin(a) * 1.75, Math.cos(a) * 1.75, 0).applyMatrix4(up);
        s.add(seg.applyMatrix4(up), i % 2 ? 'slate' : 'amber', o.x, MID + o.y, o.z);
      }
      s.light(new THREE.TorusGeometry(1.52, 0.035, 6, 48).rotateX(TURN), 'cyan', 0, MID, 0);
    });
    stage(3, (s) => {
      for (const [x, z] of CORNERS) {
        s.add(block(0.56, 0.7, 0.56, 0.12, 0.08, 0.05), 'white', x * 1.95, 0.36, z * 1.95).add(tube(0.2, 0.24, 0.12), 'slate', x * 1.95, 1.05, z * 1.95);
        s.add(tube(0.16, 0.16, 0.5, 12), 'glass', x * 1.95, 1.15, z * 1.95).light(tube(0.08, 0.08, 0.46, 8), 'violet', x * 1.95, 1.17, z * 1.95).add(dome(0.19, 0.6, 12), 'amber', x * 1.95, 1.64, z * 1.95);
        s.light(box(0.3, 0.05, 0.03), 'violet', x * 1.95, 0.75, z * 1.95 + 0.29);
        s.add(pipe(0.05, [x * 1.75, 0.6, z * 1.75], [x * 1.5, 0.75, z * 1.5], [x * 1.2, 0.55, z * 1.2]), 'steel');
      }
    });
    stage(4, (s) => {
      s.move({ how: 'spin', rate: 2.4 }, 0, 0.62, 0, (o) => { for (const a of SIDES) o.light(new THREE.OctahedronGeometry(0.16).scale(0.7, 1.3, 0.7), 'ice', Math.sin(a) * 0.95, 0, Math.cos(a) * 0.95).add(box(0.1, 0.05, 1.9), 'slate', 0, -0.06, 0, [0, a, 0], false); });
      s.add(tube(0.4, 0.55, 0.2, 16), 'slate', 0, 0.56).add(new THREE.OctahedronGeometry(0.4).scale(0.8, 1.3, 0.8), 'ice', 0, 1.15);
      s.name('portal', mergeGeometries([new THREE.CircleGeometry(1.5, 40).rotateX(TURN), new THREE.RingGeometry(0.5, 0.75, 40).rotateX(TURN).translate(0, 0.02, 0.01), new THREE.RingGeometry(1.05, 1.2, 40).rotateX(TURN).translate(0, 0.02, 0.01)])!, M.portal, 0, MID, 0);
    });
    return g;
  },
  /** A tall mast that keeps drones in touch. */
  net() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.3, 0.3, 1.3, 0.3, 0.08, 0.05), 'white', 0, 0.08).add(block(0.8, 0.14, 0.8, 0.2, 0.04), 'slate', 0, 0.36);
    for (const a of SIDES) k.put(0, 0, 0, a, () => { k.light(box(0.4, 0.05, 0.04), 'cyan', 0, 0.24, 0.63).add(pipe(0.03, [0.62, 0.14, 0.62], [0.36, 0.7, 0.36], [0.1, 1.5, 0.1]), 'steel'); });
    k.add(block(0.24, 1.9, 0.24, 0.06, 0.03, 0.05), 'white', 0, 0.45).add(box(0.2, 0.08, 0.2), 'amber', 0, 1.2).add(block(0.4, 0.12, 0.4, 0.1, 0.03), 'slate', 0, 1.62);
    k.light(hoop(0.42, 0.045), 'cyan', 0, 1.95).light(hoop(0.3, 0.04), 'cyan', 0, 2.2).add(tube(0.05, 0.08, 0.5, 8), 'steel', 0, 2.3).light(new THREE.IcosahedronGeometry(0.1), 'amber', 0, 2.84);
    dish(k, 0.52, 0.38, 0.5, 0.22, 0.6);
    dish(k, -0.52, 0.38, -0.5, 0.18, 2.6);
    lamp(k, 0.82, -0.82);
    lamp(k, -0.82, 0.82);
    return k.done();
  },
  /** A shed that is open on all four sides, so that track can come in from anywhere, with a crane under its roof. */
  /** Open at both short ends. The train goes through along z, and stands under a frame that lets the load be seen. */
  stop() {
    const k = new Kit();
    pad(k, 3, 4);
    k.add(box(1.24, 0.03, 3.9), 'dark', 0, 0.1, 0, flat3, false);
    for (let z = -1.75; z < 2; z += 0.5) k.light(box(0.26, 0.012, 0.07), 'azure', 0, 0.125, z);
    for (const s of [-1, 1]) {
      k.add(box(0.1, 0.03, 3.96), 'rust', s * 0.36, 0.12, 0, flat3, false).add(box(0.05, 0.04, 3.96), 'silver', s * 0.36, 0.15, 0, flat3, false);
      // Platforms along both sides, with the sign and crates.
      k.add(block(0.72, 0.42, 3.7, 0.12, 0.06, 0.03), 'white', s * 1.06, 0.08, 0).add(block(0.74, 0.08, 3.72, 0.12, 0.02), 'slate', s * 1.06, 0.09, 0);
      k.light(box(0.02, 0.035, 3.3), 'azure', s * 0.7, 0.4, 0);
      for (const z of [-1, 1]) {
        k.add(block(0.34, 1.02, 0.34, 0.09, 0.04, 0.02), 'slate', s * 1.12, 0.46, z * 1.62).add(block(0.4, 0.1, 0.4, 0.1, 0.03), 'amber', s * 1.12, 1.2, z * 1.62);
        k.light(box(0.05, 0.4, 0.05), 'azure', s * 0.93, 0.85, z * 1.62);
      }
      k.add(block(0.2, 0.16, 3.5, 0.05, 0.04), 'white', s * 1.12, 1.42, 0).add(box(0.04, 0.08, 1.7), 'amber', s * 1.23, 1.5, 0, flat3, false);
      k.name('sign', block(0.08, 0.2, 0.5, 0.03, 0.03), M.plate, s * 1.2, 1.56, 0);
      k.put(0, 0, 0, s * PI / 2, () => stripes(k, 0, 0.1, 1.36, 1.6, 0.1));
    }
    crate(k, 1.06, 0.5, 0.86, 0.26, 'amber', 0.3);
    crate(k, 1.02, 0.5, 0.4, 0.2, 'steel', 0.9);
    crate(k, -1.06, 0.5, -0.8, 0.24, 'steel', 0.8);
    for (const z of [-1.62, 1.62]) {
      k.add(block(2.5, 0.16, 0.2, 0.05, 0.04), 'white', 0, 1.42, z).light(box(0.8, 0.05, 0.03), 'azure', 0, 1.5, z + Math.sign(z) * 0.11);
      k.name('sign', block(0.5, 0.2, 0.08, 0.04, 0.03), M.plate, 0, 1.56, z);
    }
    for (const z of [-0.55, 0.55]) k.add(block(2.3, 0.1, 0.12, 0.03, 0.03), 'slate', 0, 1.48, z);
    // A crane arm reaches in from one side.
    k.move({ how: 'sweep', rate: 0.6, far: 0.7 }, 1.12, 1.56, 0, (c) => c.add(tube(0.16, 0.2, 0.12, 12), 'amber').add(box(0.84, 0.07, 0.1), 'steel', -0.42, 0.04, 0).add(tube(0.02, 0.02, 0.24, 6), 'dark', -0.76, -0.16, 0).add(block(0.16, 0.08, 0.16, 0.03, 0.02), 'slate', -0.76, -0.24, 0));
    antenna(k, 1.12, 1.3, -1.62, 0.5);
    return k.done();
  },
  beacon() {
    const k = new Kit();
    foot(k, 1, 'pink');
    k.add(block(0.2, 0.8, 0.2, 0.05, 0.03, 0.03), 'white', 0, 0.44).add(box(0.21, 0.06, 0.21), 'amber', 0, 0.7);
    k.light(hoop(0.36, 0.045), 'pink', 0, 1.12).add(new THREE.OctahedronGeometry(0.23).scale(0.85, 1.2, 0.85), 'pink', 0, 1.5);
    for (const a of SIDES) k.add(box(0.26, 0.04, 0.05), 'slate', Math.cos(a) * 0.2, 1.12, -Math.sin(a) * 0.2, [0, a, 0]);
    return k.done();
  },
  /** A long hall: a crane over an open pit where the work is done, with a tower of glowing tanks at one end. */
  fabricator() {
    const k = new Kit();
    pad(k, 4, 3);
    k.add(block(3.6, 0.14, 2.6, 0.22, 0.03), 'slate', 0, 0.08).add(block(3.3, 0.6, 2.2, 0.24, 0.12, 0.04), 'white', 0, 0.18, -0.1);
    // The pit, with something half finished in it.
    k.add(block(1.7, 0.12, 1.25, 0.12, 0.03), 'slate', -0.55, 0.76, -0.1).add(box(1.4, 0.05, 0.95), 'dark', -0.55, 0.88, -0.1, [0, 0, 0], false).name('glow', box(1.2, 0.03, 0.75), M.glow, -0.55, 0.905, -0.1);
    k.name('sign', block(0.6, 0.2, 0.42, 0.08, 0.04), M.frame, -0.55, 0.92, -0.1);
    for (const x of [-1.38, 0.28]) k.add(block(0.14, 1.0, 0.2, 0.04, 0.04), 'slate', x, 0.76, -0.68).add(block(0.14, 1.0, 0.2, 0.04, 0.04), 'slate', x, 0.76, 0.48).add(block(0.18, 0.12, 1.4, 0.05, 0.03), 'amber', x, 1.7, -0.1);
    k.move({ how: 'slide', rate: 0.5, far: 0.42 }, -0.55, 1.62, -0.1, (o) => o.add(block(0.34, 0.22, 0.32, 0.07, 0.04), 'slate', 0, -0.1, 0).add(tube(0.035, 0.035, 0.3, 6), 'steel', 0, -0.36, 0).light(new THREE.OctahedronGeometry(0.07), 'fire', 0, -0.4, 0));
    k.add(block(1.62, 0.14, 0.2, 0.05, 0.03), 'white', -0.55, 1.62, -0.1);
    // Tanks.
    k.add(block(0.95, 0.24, 1.9, 0.16, 0.06), 'slate', 1.12, 0.76, -0.1);
    for (const [z, h] of [[-0.72, 0.95], [-0.1, 0.75], [0.52, 0.55]]) {
      k.add(tube(0.27, 0.27, h, 16), 'glass', 1.12, 1.0, z).light(tube(0.12, 0.12, h * 0.9, 10), 'violet', 1.12, 1.02, z).add(tube(0.31, 0.31, 0.1, 16), 'amber', 1.12, 1.0 + h, z).add(dome(0.27, 0.5, 14), 'white', 1.12, 1.1 + h, z);
    }
    k.add(pipe(0.05, [1.12, 2.1, -0.72], [0.8, 2.0, -0.85], [0.5, 1.4, -0.9], [0.35, 0.85, -0.9]), 'steel');
    stack(k, -1.35, 0.76, -0.98, 0.9, 0.15);
    stack(k, -0.95, 0.76, -0.98, 0.9, 0.15);
    k.put(-0.55, 0.1, 1.05, 0, () => { gate(k, 0.95, 0.6); });
    hatch(k, -0.55, 1.26);
    windows(k, 0.95, 0.5, 1.02, 4, 0.2, 0.15);
    windows(k, 0, 0.5, -1.22, 9, 0.24, 0.15, PI);
    stripes(k, -0.55, 0.1, 1.42, 0.95, 0.07);
    for (const s of [-1, 1]) { vent(k, s * 1.0, 0.77, 0.78, 0.26, 0.2); lamp(k, s * 1.84, 1.36); lamp(k, s * 1.84, -1.36); }
    antenna(k, 1.5, 0.78, 0.8, 0.6);
    return k.done();
  },
  /** A tower on four legs over the ground it digs up. */
  rig() {
    const k = new Kit();
    pad(k, 3, 3);
    k.add(block(2.3, 0.12, 2.3, 0.3, 0.03), 'dark', 0, 0.08);
    for (const [x, z] of CORNERS) {
      k.add(block(0.52, 0.3, 0.52, 0.12, 0.06), 'white', x * 1.02, 0.08, z * 1.02).add(block(0.36, 0.08, 0.36, 0.08, 0.02), 'amber', x * 1.02, 0.38, z * 1.02);
      k.add(pipe(0.07, [x * 1.02, 0.42, z * 1.02], [x * 0.7, 1.15, z * 0.7], [x * 0.42, 1.9, z * 0.42]), 'slate');
      lamp(k, x * 1.36, z * 1.36);
    }
    for (const a of SIDES) k.put(0, 0, 0, a, () => { k.add(box(1.36, 0.06, 0.06), 'steel', 0, 1.1, 0.73, [0, 0, 0], false).add(box(1.04, 0.06, 0.06), 'steel', 0, 1.55, 0.55, [0, 0, 0], false); stripes(k, 0, 0.21, 0.98, 1.1, 0.08); });
    k.add(block(1.05, 0.34, 1.05, 0.18, 0.07), 'white', 0, 1.85).add(block(0.6, 0.12, 0.6, 0.14, 0.04), 'amber', 0, 2.18).add(tube(0.2, 0.24, 0.14), 'slate', 0, 2.29);
    antenna(k, 0.36, 2.19, -0.36, 0.4);
    // The drill turns and works its way down.
    k.move({ how: 'pump', rate: 0.6, far: 0.24 }, 0, 0.5, 0, (c) => c.move({ how: 'spin', rate: 7 }, 0, 0, 0, (o) => {
      o.add(tube(0.09, 0.09, 1.3, 10), 'steel').add(cyl(0.3, 0.03, 0.42, 6), 'slate', 0, -0.1, 0);
      for (const y of [0.24, 0.44, 0.64]) o.add(block(0.5, 0.05, 0.16, 0.03, 0.02), 'amber', 0, y, 0, [0, y * 6, 0.25]);
    }));
    k.name('glow', hoop(0.5, 0.045), M.glow, 0, 0.23, 0);
    // The box that belts take from.
    k.add(block(0.62, 0.34, 0.42, 0.08, 0.05), 'slate', 0, 0.16, 1.12);
    k.name('sign', block(0.44, 0.16, 0.28, 0.06, 0.04), M.blue, 0, 0.46, 1.12);
    return k.done();
  },
  /** The big processing plant: gates, a glass roof, silos, a domed tower and two chimneys. */
  assembler() {
    const k = new Kit();
    pad(k, 3, 3);
    k.add(block(2.6, 0.12, 2.6, 0.2, 0.03), 'slate', 0, 0.08);
    k.add(block(1.95, 0.72, 2.1, 0.22, 0.12, 0.04), 'white', 0.3, 0.16, -0.05).add(block(0.95, 0.5, 0.6, 0.14, 0.1, 0.04), 'white', 0.75, 0.16, 0.95);
    // Windows wrap round the front and the right.
    k.add(box(1.0, 0.15, 0.05), 'glass', 0.45, 0.62, 0.97, [0, 0, 0], false).add(box(0.05, 0.16, 1.3), 'glass', 1.255, 0.58, -0.15, [0, 0, 0], false);
    k.put(-0.3, 0.14, 1.0, 0, () => { k.add(block(0.98, 0.76, 0.34, 0.18, 0.09, 0.05), 'white'); k.put(0, 0, 0.12, 0, () => gate(k, 0.72, 0.62)); });
    k.put(0.8, 0.14, 1.22, 0, () => gate(k, 0.5, 0.42));
    k.put(1.24, 0.14, 0.62, PI / 2, () => gate(k, 0.5, 0.45));
    skylight(k, 0.42, 0.88, 0.28, 0.33, 0.95);
    k.name('glow', vault(0.345, 0.26, 0.82), M.glow, 0.26, 0.95, 0.28).name('glow', vault(0.345, 0.26, 0.82), M.glow, 0.58, 0.95, 0.28);
    for (const x of [0.5, 1.02]) stack(k, x, 0.86, -0.72, 0.95, 0.17);
    // The domed tower, and silos with their pipes.
    k.add(tube(0.48, 0.52, 0.86, 18), 'slate', -0.72, 0.16, -0.72).add(tube(0.52, 0.52, 0.18, 18), 'white', -0.72, 0.92, -0.72).add(hoop(0.52, 0.035), 'amber', -0.72, 1.1, -0.72);
    k.add(dome(0.48, 0.75, 18), 'white', -0.72, 1.1, -0.72).add(dome(0.37, 0.72, 18), 'glass', -0.72, 1.24, -0.72).add(tube(0.14, 0.17, 0.08), 'slate', -0.72, 1.48, -0.72);
    silo(k, -1.03, 0.18, 0.12, 0.78, 0.22);
    silo(k, -1.03, 0.18, 0.66, 0.78, 0.22);
    k.add(pipe(0.055, [-1.03, 1.05, 0.66], [-0.98, 1.2, 0.5], [-0.72, 1.18, 0.4], [-0.55, 0.85, 0.3]), 'steel').add(pipe(0.055, [-1.03, 1.05, 0.12], [-1.05, 1.2, 0], [-1.0, 1.05, -0.3]), 'amber');
    antenna(k, 1.1, 0.85, 0.3, 0.45);
    k.name('sign', block(0.42, 0.08, 0.42, 0.08, 0.02), M.sprocket, 0.75, 0.64, 1.0).name('sign', box(0.36, 0.13, 0.05), M.sprocket, -0.3, 0.83, 1.18);
    crate(k, 1.24, 0.1, 1.24, 0.22);
    crate(k, 1.24, 0.1, 0.98, 0.17, 'blue', 0.3);
    // Roof: fans, a grille, hatches, and joints between the panels.
    fan(k, -0.42, 0.88, 0.32, 0.15);
    fan(k, -0.42, 0.88, -0.08, 0.15);
    vent(k, 0.12, 0.88, -0.6, 0.36, 0.3);
    vent(k, 1.08, 0.88, 0.0, 0.2, 0.3);
    for (const z of [-0.28, 0.7]) thin(k, 0.36, 0.882, z, 1.6, 0.018);
    thin(k, -0.16, 0.882, 0.1, 0.018, 1.2);
    for (const x of [-0.12, 0.28, 0.76, 1.1]) k.add(box(0.03, 0.2, 0.03), 'slate', x, 0.62, 0.985, [0, 0, 0], false);
    for (const z of [-0.65, -0.35, -0.05, 0.25]) k.add(box(0.03, 0.2, 0.03), 'slate', 1.27, 0.58, z, [0, 0, 0], false);
    windows(k, 1.24, 0.34, -0.55, 4, 0.16, 0.1, PI / 2);
    windows(k, 0.3, 0.55, -1.09, 7, 0.2, 0.14, PI);
    // Silo yard: railing, a loading arm and marked floor.
    rails(k, -1.3, 0.2, 0.38, 0.95, PI / 2);
    rails(k, -1.03, 0.2, 0.92, 0.5);
    k.add(tube(0.1, 0.12, 0.1), 'slate', -1.1, 0.18, 1.14);
    k.move({ how: 'sweep', rate: 1.7, far: 1.0 }, -1.1, 0.27, 1.14, (a) => a.add(block(0.1, 0.34, 0.1, 0.02, 0.03), 'amber', 0, 0, 0, [0.25, 0, 0]).add(block(0.08, 0.3, 0.08, 0.02, 0.02), 'amber', 0, 0.31, 0.08, [1.9, 0, 0]).add(box(0.12, 0.06, 0.06), 'dark', 0, 0.19, 0.34), 0.5);
    // A crane runs along the glass roof, with a tool that goes up and down.
    for (const z of [-0.12, 0.68]) k.add(box(1.3, 0.05, 0.05), 'slate', 0.42, 0.92, z);
    k.move({ how: 'slide', rate: 1.5, far: 0.42 }, 0.42, 0.94, 0.28, (c) => {
      for (const z of [-0.4, 0.4]) c.add(block(0.16, 0.4, 0.07, 0.02, 0.03), 'amber', 0, 0, z);
      c.add(block(0.14, 0.1, 0.92, 0.03, 0.03), 'amber', 0, 0.37, 0).add(block(0.24, 0.1, 0.24, 0.05, 0.03), 'slate', 0, 0.45, 0).light(box(0.1, 0.03, 0.1), 'cyan', 0, 0.56, 0);
    });
    hatch(k, -0.3, 1.26);
    stripes(k, -0.3, 0.1, 1.42, 0.74, 0.07);
    stripes(k, 1.42, 0.1, 0.62, 0.5, 0.07, PI / 2);
    lamp(k, -0.86, 1.38);
    lamp(k, 0.36, 1.38);
    lamp(k, 1.38, -1.3);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * PI * 2; k.add(block(0.07, 0.7, 0.07, 0.02, 0.02), 'steel', -0.72 + Math.sin(a) * 0.5, 0.2, -0.72 + Math.cos(a) * 0.5, [0, a, 0], false); }
    k.add(pipe(0.06, [-0.3, 1.0, -0.8], [-0.05, 1.05, -0.95], [0.15, 0.95, -0.95], [0.36, 0.95, -0.85]), 'steel');
    return k.done();
  },
  pylon() {
    const k = new Kit();
    k.add(block(0.9, 0.14, 0.9, 0.24, 0.04), 'slate').add(block(0.66, 0.2, 0.66, 0.18, 0.06, 0.06), 'white', 0, 0.12);
    for (const a of SIDES) k.put(0, 0, 0, a, () => {
      k.add(box(0.22, 0.09, 0.05), 'amber', 0, 0.2, 0.31).light(box(0.07, 0.46, 0.03), 'cyan', 0, 0.72, 0.14);
      k.add(block(0.1, 0.34, 0.12, 0.02, 0.03), 'slate', 0, 1.1, 0.2, [0.3, 0, 0]);
    });
    for (const [x, z] of CORNERS) k.add(tube(0.035, 0.045, 0.05, 6), 'steel', x * 0.36, 0.13, z * 0.36, [0, 0, 0], false).add(pipe(0.022, [x * 0.26, 0.3, z * 0.26], [x * 0.22, 0.6, z * 0.22], [x * 0.15, 0.85, z * 0.15]), 'slate', 0, 0, 0, [0, 0, 0], false);
    k.add(block(0.32, 0.85, 0.32, 0.08, 0.04, 0.03), 'white', 0, 0.3).add(block(0.4, 0.12, 0.4, 0.1, 0.03), 'slate', 0, 1.06);
    k.add(new THREE.OctahedronGeometry(0.22).scale(0.85, 1.3, 0.85), 'ice', 0, 1.5).light(hoop(0.2, 0.025), 'cyan', 0, 1.2);
    return k.done();
  },
  smelter() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.6, 0.14, 1.6, 0.18, 0.03), 'slate', 0, 0.08).add(block(1.42, 0.72, 1.2, 0.2, 0.12, 0.05), 'white', 0, 0.18, 0.1);
    k.move({ how: 'spin', rate: 2.6 }, 0, 1.13, 0.2, (o) => o.add(box(0.46, 0.04, 0.06), 'slate').add(tube(0.07, 0.08, 0.1, 10), 'steel'));
    for (const s of [-1, 1]) k.move({ how: 'pump', rate: 1.1, far: 0.13, late: s < 0 ? 0 : 0.5 }, s * 0.6, 0.8, -0.12, (o) => o.add(tube(0.045, 0.045, 0.2, 8), 'steel').add(block(0.18, 0.09, 0.18, 0.05, 0.03), 'amber', 0, 0.18, 0));
    hatch(k, 0, 0.86);
    k.put(0, 0.1, 0.72, 0, () => {
      k.add(block(0.96, 0.68, 0.24, 0.16, 0.08, 0.05), 'slate').add(box(0.8, 0.08, 0.1), 'amber', 0, 0.56, 0.08).add(box(0.62, 0.36, 0.05), 'dark', 0, 0.26, 0.1, [0, 0, 0], false);
      k.name('glow', box(0.56, 0.3, 0.06), M.glow, 0, 0.26, 0.11);
    });
    k.add(tube(0.3, 0.38, 0.22), 'slate', 0, 0.88, 0.2).add(hoop(0.3, 0.035), 'amber', 0, 1.1, 0.2).add(tube(0.25, 0.25, 0.02), 'dark', 0, 1.09, 0.2, [0, 0, 0], false).name('glow', tube(0.24, 0.24, 0.03), M.glow, 0, 1.095, 0.2);
    for (const x of [-0.45, 0.45]) stack(k, x, 0.3, -0.55, 1.35, 0.17);
    for (const s of [-1, 1]) {
      for (const z of [-0.2, 0.44]) k.add(block(0.12, 0.62, 0.12, 0.03, 0.05), 'slate', s * 0.71, 0.18, z);
      k.add(pipe(0.05, [s * 0.45, 0.62, -0.38], [s * 0.45, 0.98, -0.3], [s * 0.36, 1.02, 0], [s * 0.26, 0.98, 0.14]), 'amber');
      vent(k, s * 0.48, 0.9, 0.42, 0.2, 0.2);
      k.add(tube(0.03, 0.03, 0.02, 6), 'steel', s * 0.4, 0.9, 0.62, [0, 0, 0], false);
      lamp(k, s * 0.84, 0.84, 'fire');
    }
    windows(k, 0, 0.62, -0.51, 5, 0.18, 0.15, PI);
    for (const s of [-1, 1]) windows(k, s * 0.7, 0.68, 0.12, 4, 0.17, 0.14, (s * PI) / 2);
    k.add(box(0.7, 0.16, 0.16), 'slate', 0, 0.5, -0.62).add(box(0.72, 0.05, 0.17), 'amber', 0, 0.56, -0.62, [0, 0, 0], false);
    stripes(k, 0, 0.1, 0.92, 0.8, 0.07);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * PI * 2; k.add(box(0.05, 0.16, 0.05), 'steel', Math.sin(a) * 0.35, 0.97, 0.2 + Math.cos(a) * 0.35, [0, a, 0], false); }
    for (const s of [-1, 1]) k.name('sign', box(0.07, 0.24, 0.6), M.plate, s * 0.7, 0.5, 0.12).light(box(0.04, 0.05, 0.4), 'cyan', s * 0.71, 0.3, 0.12);
    return k.done();
  },
  lab() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.7, 0.42, 1.7, 0.42, 0.08, 0.05), 'white', 0, 0.08).add(tube(0.76, 0.8, 0.16, 20), 'slate', 0, 0.48).name('glow', hoop(0.74, 0.05), M.study, 0, 0.64);
    k.add(dome(0.66, 0.85, 20), 'plum', 0, 0.64);
    for (const a of [0, 1, 2]) k.add(new THREE.TorusGeometry(0.67, 0.028, 6, 16, PI).scale(1, 0.86, 1), 'white', 0, 0.64, 0, [0, (a * PI) / 3, 0], false);
    k.add(tube(0.18, 0.22, 0.08), 'white', 0, 1.17);
    antenna(k, 0, 1.24, 0, 0.42, 'violet');
    dish(k, 0.68, 0.7, -0.68, 0.2, 2.4);
    k.move({ how: 'spin', rate: 2.2 }, 0, 0.74, 0, (o) => { for (let i = 0; i < 3; i++) { const a = (i / 3) * PI * 2; o.light(new THREE.IcosahedronGeometry(0.075, 1), 'ice', Math.sin(a) * 0.76, 0, Math.cos(a) * 0.76); } });
    for (const s of [-1, 1]) {
      windows(k, s * 0.83, 0.3, 0, 3, 0.2, 0.15, (s * PI) / 2);
      k.move({ how: 'pump', rate: 0.9, far: 0.1, late: s < 0 ? 0 : 0.5 }, s * 0.42, 0.62, 0.72, (o) => o.light(tube(0.112, 0.112, 0.035, 10), 'violet'));
      k.add(tube(0.09, 0.1, 0.3, 10), 'violet', s * 0.42, 0.44, 0.72).add(tube(0.1, 0.1, 0.04, 10), 'slate', s * 0.42, 0.74, 0.72).add(tube(0.105, 0.105, 0.03, 10), 'white', s * 0.42, 0.56, 0.72, [0, 0, 0], false);
      k.add(pipe(0.03, [s * 0.42, 0.78, 0.72], [s * 0.4, 0.86, 0.62], [s * 0.3, 0.72, 0.56]), 'steel');
      vent(k, s * 0.36, 0.5, -0.76, 0.24, 0.12);
    }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * PI * 2; k.add(box(0.04, 0.12, 0.03), 'steel', Math.sin(a) * 0.79, 0.56, Math.cos(a) * 0.79, [0, a, 0], false); }
    for (const s of [-1, 1]) k.name('sign', box(0.5, 0.2, 0.08), M.blue, 0, 0.28, s * 0.83).add(box(0.6, 0.06, 0.1), 'amber', 0, 0.43, s * 0.82);
    for (const [x, z] of CORNERS) k.add(block(0.3, 0.58, 0.3, 0.08, 0.05), 'slate', x * 0.68, 0.08, z * 0.68).light(box(0.15, 0.03, 0.15), 'violet', x * 0.68, 0.67, z * 0.68);
    return k.done();
  },
  /** An open hall: a round table in the middle, and a crane that reaches over it. */
  workshop() {
    const k = new Kit();
    pad(k, 3, 3);
    k.add(block(2.7, 0.14, 2.7, 0.3, 0.03), 'slate', 0, 0.08);
    k.add(block(2.5, 0.95, 0.6, 0.2, 0.12, 0.04), 'white', 0, 0.2, -0.95);
    for (const s of [-1, 1]) {
      k.add(block(0.55, 0.75, 1.5, 0.16, 0.1, 0.04), 'white', s * 1, 0.2, 0.05).add(block(0.4, 0.07, 1.2, 0.08, 0.02), 'amber', s * 1, 0.94, 0.05);
      k.put(s * 0.74, 0.24, 0.1, (-s * PI) / 2, () => gate(k, 0.8, 0.5));
      windows(k, s * 1.27, 0.55, 0.05, 5, 0.2, 0.14, (s * PI) / 2);
      lamp(k, s * 1.32, 1.32);
      crate(k, s * 1.05, 0.2, 1.05, 0.26, s < 0 ? 'blue' : 'amber', s * 0.3);
      fan(k, s * 0.8, 1.14, -0.95, 0.17);
    }
    vent(k, 0, 1.14, -0.95, 0.6, 0.3);
    windows(k, 0, 0.62, -0.64, 6, 0.24, 0.24);
    windows(k, 0, 0.7, -1.26, 9, 0.24, 0.2, PI);
    k.name('sign', box(0.8, 0.16, 0.05), M.plate, 0, 0.92, -0.63);
    k.add(tube(0.52, 0.6, 0.16, 20), 'slate', 0, 0.2, 0.35).add(hoop(0.52, 0.035), 'amber', 0, 0.36, 0.35).name('glow', tube(0.44, 0.44, 0.02), M.glow, 0, 0.37, 0.35);
    k.move({ how: 'spin', rate: 1.3 }, 0, 0.38, 0.35, (o) => o.add(block(0.4, 0.22, 0.4, 0.1, 0.06), 'steel').add(tube(0.1, 0.14, 0.2), 'amber', 0, 0.2, 0));
    k.add(block(0.24, 1.3, 0.24, 0.05, 0.04), 'slate', 0, 0.95, -0.75).light(box(0.1, 0.1, 0.02), 'amber', 0, 2.05, -0.62);
    k.move({ how: 'sweep', rate: 1.2, far: 0.5 }, 0, 2.2, -0.75, (o) => o.add(block(0.18, 0.14, 1.5, 0.04, 0.03), 'amber', 0, 0, 0.6).add(tube(0.02, 0.02, 0.7, 6), 'dark', 0, -0.68, 1.1).add(block(0.2, 0.12, 0.2, 0.05, 0.03), 'slate', 0, -0.76, 1.1));
    stripes(k, 0, 0.225, 1.2, 1.4, 0.1);
    antenna(k, 1.0, 1.0, -0.4, 0.4);
    return k.done();
  },
  drill() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.7, 0.3, 1.7, 0.3, 0.08), 'slate', 0, 0.08);
    for (const [x, z] of CORNERS) k.add(block(0.26, 1.5, 0.26, 0.06, 0.05), 'white', x * 0.62, 0.3, z * 0.62).add(block(0.3, 0.1, 0.3, 0.07, 0.03), 'amber', x * 0.62, 1.78, z * 0.62);
    k.add(block(1.5, 0.26, 1.5, 0.24, 0.07), 'white', 0, 1.5).add(tube(0.4, 0.46, 0.4, 16), 'slate', 0, 1.74).add(tube(0.3, 0.36, 0.14, 16), 'amber', 0, 2.12).name('glow', tube(0.26, 0.26, 0.03), M.glow, 0, 2.25, 0);
    k.move({ how: 'spin', rate: 9 }, 0, 0.1, 0, (o) => {
      o.add(tube(0.36, 0.04, 1.4, 12), 'steel');
      for (let i = 0; i < 6; i++) o.add(new THREE.TorusGeometry(0.12 + i * 0.05, 0.035, 5, 14, PI * 1.5).rotateX(PI / 2 + 0.2), 'dark', 0, 0.2 + i * 0.2, 0, [0, i * 1.3, 0], false);
    });
    for (const a of SIDES) k.put(0, 0, 0, a, () => { k.light(box(0.4, 0.07, 0.03), 'amber', 0, 1.64, 0.76); stripes(k, 0, 0.39, 0.7, 0.9, 0.09); });
    for (const a of SIDES) windows(k, Math.sin(a) * 0.86, 0.24, Math.cos(a) * 0.86, 4, 0.2, 0.14, a);
    antenna(k, 0.62, 1.88, -0.62, 0.35);
    return k.done();
  },
  /** Two tall prongs with rings of light between them. */
  resonator() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(tube(0.75, 0.86, 0.34, 20), 'slate', 0, 0.08).add(tube(0.62, 0.7, 0.16, 20), 'white', 0, 0.42).add(hoop(0.66, 0.04), 'amber', 0, 0.44);
    for (const s of [-1, 1]) k.add(block(0.24, 2.1, 0.4, 0.08, 0.08, 0.02), 'white', s * 0.46, 0.5).add(block(0.28, 0.12, 0.44, 0.08, 0.03), 'violet', s * 0.46, 2.3).add(block(0.28, 0.12, 0.44, 0.08, 0.03), 'slate', s * 0.46, 1.2).light(box(0.03, 1.5, 0.12), 'violet', s * 0.33, 1.5, 0);
    k.move({ how: 'pump', rate: 0.5, far: 0.7 }, 0, 0.9, 0, (o) => { for (const y of [0, 0.35, 0.7]) o.light(hoop(0.27 - y * 0.12, 0.025), 'ice', 0, y, 0); });
    k.move({ how: 'spin', rate: 2.4 }, 0, 1.2, 0, (o) => o.add(new THREE.OctahedronGeometry(0.2).scale(0.8, 1.6, 0.8), 'ice'));
    for (const [x, z] of CORNERS) lamp(k, x * 0.82, z * 0.82, 'violet');
    return k.done();
  },
  mast() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.5, 0.4, 1.5, 0.3, 0.08, 0.05), 'white', 0, 0.08).add(block(0.8, 0.2, 0.8, 0.2, 0.05), 'slate', 0, 0.46);
    for (const [x, z] of CORNERS) k.add(pipe(0.045, [x * 0.32, 0.6, z * 0.32], [x * 0.2, 1.9, z * 0.2], [x * 0.07, 3.1, z * 0.07]), 'white').add(pipe(0.03, [x * 0.66, 0.4, z * 0.66], [x * 0.3, 1.3, z * 0.3]), 'amber');
    for (const [y, r] of [[1.1, 0.5], [1.7, 0.4], [2.3, 0.3], [2.8, 0.2]]) k.add(block(r, 0.07, r, 0.05, 0.02), y > 2 ? 'amber' : 'slate', 0, y);
    k.name('glow', new THREE.IcosahedronGeometry(0.2, 1), M.glow, 0, 3.3, 0).add(tube(0.12, 0.16, 0.14), 'slate', 0, 3.06);
    k.move({ how: 'spin', rate: 2 }, 0, 3.3, 0, (o) => { for (const s of [-1, 1]) o.add(block(0.06, 0.34, 0.24, 0.02, 0.02), 'white', s * 0.3, -0.17, 0); });
    for (const a of SIDES) k.put(0, 0, 0, a, () => k.light(box(0.4, 0.06, 0.03), 'amber', 0, 0.3, 0.74));
    return k.done();
  },
  lens() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(block(1.6, 0.4, 1.6, 0.4, 0.08, 0.05), 'white', 0, 0.08).add(tube(0.5, 0.62, 0.24, 18), 'slate', 0, 0.46);
    for (const s of [-1, 1]) k.add(block(0.18, 1.15, 0.36, 0.06, 0.06), 'slate', s * 0.8, 0.4);
    k.put(0, 1.35, 0, 0, () => k.add(new THREE.TorusGeometry(0.66, 0.09, 8, 26), 'amber', 0, 0, 0, [-0.7, 0, 0]).add(new THREE.SphereGeometry(0.6, 18, 10).scale(1, 1, 0.28), 'glass', 0, 0, 0, [-0.7, 0, 0]));
    k.name('glow', new THREE.SphereGeometry(0.32, 14, 8).scale(1, 1, 0.65), M.glow, 0, 1.4, 0.06, [-0.7, 0, 0]);
    k.move({ how: 'spin', rate: 1.5 }, 0, 0.74, 0, (o) => { for (const a of SIDES) o.light(box(0.2, 0.05, 0.05), 'pink', Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5, [0, a, 0]); });
    for (const [x, z] of CORNERS) lamp(k, x * 0.84, z * 0.84, 'pink');
    return k.done();
  },
  heart() {
    const k = new Kit();
    pad(k, 2, 2);
    k.add(tube(0.8, 0.9, 0.36, 20), 'slate', 0, 0.08);
    for (const a of SIDES) k.put(0, 0, 0, a + PI / 4, () => k.add(block(0.2, 1.35, 0.3, 0.06, 0.06), 'white', 0, 0.3, 0.66).add(block(0.24, 0.12, 0.5, 0.06, 0.03), 'amber', 0, 1.6, 0.56).add(pipe(0.045, [0, 1.1, 0.6], [0, 1.0, 0.42], [0, 0.9, 0.3]), 'steel'));
    k.add(tube(0.36, 0.44, 0.2, 16), 'white', 0, 0.42).add(new THREE.SphereGeometry(0.4, 16, 12), 'teal', 0, 1.05).name('glow', hoop(0.52, 0.05), M.glow, 0, 1.05, 0);
    k.move({ how: 'spin', rate: 3 }, 0, 1.05, 0, (o) => { for (let i = 0; i < 4; i++) o.light(box(0.12, 0.12, 0.05), 'teal', Math.sin((i * PI) / 2) * 0.56, 0, Math.cos((i * PI) / 2) * 0.56, [0, (i * PI) / 2, 0]); });
    return k.done();
  },
  /** Old and half buried: rust, a broken mast, one light still on. */
  station() {
    const k = new Kit();
    k.add(block(1.5, 0.75, 1.1, 0.3, 0.2, 0.06), 'shade', -0.1, -0.06, 0, [0.05, 0.2, 0.06]).add(block(1.56, 0.12, 1.16, 0.3, 0.02), 'orange', -0.1, 0.2, 0, [0.05, 0.2, 0.06]);
    k.add(block(0.5, 0.5, 0.5, 0.1, 0.06), 'steel', 0.68, -0.04, 0.45, [0, 0.6, 0.2]).add(dome(0.36, 0.6, 12), 'glass', -0.25, 0.62, -0.05);
    k.add(tube(0.03, 0.045, 1.1, 6), 'dark', 0.45, 0.6, -0.2, [0, 0, -0.45]).light(new THREE.IcosahedronGeometry(0.07, 1), 'green', 0.92, 1.6, -0.2);
    crate(k, -0.7, 0, 0.72, 0.28, 'orange', 0.5);
    crate(k, 0.1, 0, 0.8, 0.2, 'slate', 0.2);
    return k.done();
  },
  /** A giant cluster of the blue mineral. */
  block() {
    const k = new Kit();
    k.add(block(2.98, 1.05, 2.98, 0.22, 0.12, 0.05), 'slate');
    k.add(block(2.4, 0.16, 2.4, 0.3, 0.06), 'steel', 0, 1.02, 0);
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.add(block(0.34, 0.14, 0.34, 0.08, 0.04), 'amber', x * 1.12, 1.05, z * 1.12, [0, 0, 0], false);
    return k.done();
  },
  crystal() {
    const g = new THREE.Group(), m = crystalMaterial('blue'), geo = crystals('blue');
    m.emissive.set('#3a3ad0');
    for (const [x, z, s, t] of [[0, 0, 4.6, 0], [0.7, 0.55, 2.6, 2], [-0.75, 0.5, 2.9, 4], [0.45, -0.75, 2.4, 1], [-0.6, -0.65, 2.1, 5]]) {
      const o = new THREE.Mesh(geo, m);
      o.position.set(x, 0, z);
      o.rotation.y = t;
      o.scale.setScalar(s);
      o.castShadow = o.receiveShadow = true;
      g.add(o);
    }
    return g;
  },
  factory() {
    const k = new Kit();
    pad(k, 3, 2);
    k.add(block(2.6, 0.12, 1.6, 0.18, 0.03), 'slate', 0, 0.08).add(block(2.35, 0.62, 1.3, 0.2, 0.1, 0.04), 'white', 0, 0.16, -0.05);
    k.put(-0.55, 0.12, 0.62, 0, () => gate(k, 0.8, 0.62));
    skylight(k, -0.35, 0.78, -0.05, 0.36, 1.15);
    k.name('glow', vault(0.375, 0.32, 0.82), M.glow, -0.545, 0.85, -0.05).name('glow', vault(0.375, 0.32, 0.82), M.glow, -0.155, 0.85, -0.05);
    // Two great cartridges say what it makes.
    for (const x of [0.32, 0.72]) k.add(tube(0.205, 0.215, 0.12), 'slate', x, 0.12, 0.72).move({ how: 'pump', rate: 0.8, far: 0.16, late: x < 0.5 ? 0 : 0.5 }, x, 0.12, 0.72, (o) => o.add(tube(0.17, 0.17, 0.5), 'amber').add(tube(0.06, 0.17, 0.22), 'orange', 0, 0.5, 0));
    k.light(box(0.5, 0.05, 0.03), 'cyan', 0.52, 0.66, 0.6).add(box(0.05, 0.16, 0.8), 'glass', 1.15, 0.52, -0.05, [0, 0, 0], false);
    stack(k, 0.85, 0.72, -0.35, 0.9, 0.18);
    fan(k, 0.42, 0.78, -0.42, 0.14);
    thin(k, 0.34, 0.782, 0.1, 0.018, 0.9);
    windows(k, 0, 0.5, -0.695, 9, 0.2, 0.14, PI);
    windows(k, -1.17, 0.5, -0.05, 4, 0.2, 0.14, -PI / 2);
    // A press beside the gate, a rack of finished rounds, and crates to carry them.
    for (const s of [-1, 1]) k.add(box(0.05, 0.62, 0.05), 'slate', 0.03 + s * 0.13, 0.42, 0.7);
    k.move({ how: 'stamp', rate: 1.2, far: 0.3 }, 0.03, 0.42, 0.7, (o) => o.add(block(0.36, 0.12, 0.2, 0.04, 0.03), 'amber', 0, 0.26, 0).add(tube(0.045, 0.045, 0.28, 8), 'steel').add(block(0.18, 0.07, 0.16, 0.02, 0.02), 'slate', 0, -0.04, 0));
    k.add(block(0.3, 0.12, 0.22, 0.03, 0.02), 'dark', 0.03, 0.12, 0.7);
    hatch(k, -0.55, 0.8);
    crate(k, 1.2, 0.1, 0.72, 0.24, 'amber', 0.2);
    crate(k, 1.28, 0.1, 0.44, 0.17, 'red');
    crate(k, -1.28, 0.1, 0.72, 0.2, 'blue', -0.2);
    stripes(k, -0.55, 0.1, 0.92, 0.8, 0.07);
    lamp(k, -1.06, 0.86);
    k.add(pipe(0.055, [0.85, 0.95, -0.15], [0.98, 1.0, 0], [1.08, 0.9, 0.05], [1.1, 0.7, 0.05]), 'steel');
    k.add(block(0.44, 0.1, 0.34, 0.05, 0.03), 'slate', 0.75, 0.77, 0.2).add(box(0.32, 0.02, 0.05), 'dark', 0.75, 0.875, 0.14, [0, 0, 0], false).add(box(0.32, 0.02, 0.05), 'dark', 0.75, 0.875, 0.25, [0, 0, 0], false);
    return k.done();
  },
};

/** What several drones carry together, and the ship at the end of the story. */
export function podModel(): THREE.Group {
  const k = new Kit();
  k.add(block(0.95, 0.5, 0.95, 0.24, 0.14, 0.05), 'white', 0, 0.1).add(block(1, 0.14, 1, 0.26, 0.03), 'slate', 0, 0.06).add(block(0.98, 0.09, 0.98, 0.25, 0.02), 'amber', 0, 0.3);
  k.add(dome(0.27, 0.7, 14), 'glass', 0, 0.6).add(tube(0.05, 0.07, 0.12, 8), 'slate', 0, 0.76);
  for (const a of SIDES) k.put(0, 0, 0, a, () => k.light(box(0.3, 0.07, 0.03), 'cyan', 0, 0.47, 0.455).add(pipe(0.022, [0.42, 0.5, 0.42], [0.2, 0.78, 0.2], [0, 0.9, 0]), 'dark', 0, 0, 0, flat3, false));
  return k.done();
}
export function shipModel(): THREE.Group {
  const k = new Kit();
  k.add(block(6, 2.2, 13, 1.8, 0.9, 0.3), 'white', 0, 0).add(block(6.3, 0.5, 13.3, 1.9, 0.1), 'slate', 0, 0.3).add(block(3.4, 1.3, 6.5, 0.9, 0.5, 0.2), 'shade', 0, 2.1, -0.6).add(block(2.2, 0.8, 2.4, 0.6, 0.3), 'glass', 0, 3.2, 1.4);
  for (const x of [-1, 1]) {
    k.add(block(0.5, 0.35, 11, 0.2, 0.1), 'amber', x * 3, 1, 0);
    for (const z of [-4, 0, 4]) k.add(tube(0.8, 1.05, 1.1), 'slate', x * 3.6, -0.5, z).light(tube(0.75, 0.55, 0.3), 'fire', x * 3.6, -0.75, z);
    for (let i = 0; i < 9; i++) k.light(box(0.05, 0.22, 0.5), i % 3 ? 'cyan' : 'amber', x * 2.95, 1.7, i * 1.1 - 4.4);
  }
  return k.done();
}

const built = new Map<BuildingType, THREE.Group>();
/** A copy of a model. Copies share their shapes, so a hundred turrets cost little more memory than one. */
export function model(type: BuildingType): THREE.Group {
  let g = built.get(type);
  if (!g) built.set(type, g = BUILD[type]());
  return g.clone(true);
}
/** Where smoke comes out while a building works. */
export const SMOKE: Partial<Record<BuildingType, [number, number, number][]>> = {
  assembler: [[0.5, 1.85, -0.72], [1.02, 1.85, -0.72]], smelter: [[-0.45, 1.7, -0.55], [0.45, 1.7, -0.55]], factory: [[0.85, 1.65, -0.35]], drill: [[0.4, 0.3, 0.5], [-0.5, 0.3, 0.4]], fabricator: [[-1.35, 1.75, -0.98], [-0.95, 1.75, -0.98]], rig: [[0.4, 0.3, 0.3], [-0.4, 0.3, 0.2]], workshop: [[0.8, 1.3, -0.95]],
};

/**
 * The arch that carries a turret over a belt. `open` says, for a cell and a side, whether the belt passes there.
 * Striped legs stand at the corners, and sides the belt does not use are closed with panels.
 */
export function housing(w: number, h: number, open: (x: number, y: number, side: number) => boolean): THREE.Group {
  const k = new Kit(), top = LIFT - 0.14;
  k.add(block(w - 0.02, 0.14, h - 0.02, 0.12, 0.05), 'white', 0, top);
  for (const [x, z] of CORNERS) {
    const px = x * (w / 2 - 0.09), pz = z * (h / 2 - 0.09);
    k.add(block(0.2, 0.1, 0.2, 0.03, 0.03), 'slate', px, 0, pz).add(box(0.13, top, 0.13), 'amber', px, top / 2, pz);
    for (const y of [0.2, 0.38]) k.add(box(0.142, 0.07, 0.142), 'dark', px, y, pz, [0, 0, 0], false);
  }
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) for (let s = 0; s < 4; s++) {
    const dx = [1, 0, -1, 0][s], dy = [0, 1, 0, -1][s], ox = x + dx, oy = y + dy;
    if (ox >= 0 && oy >= 0 && ox < w && oy < h) continue;
    k.put(x + 0.5 - w / 2 + dx * 0.45, 0, y + 0.5 - h / 2 + dy * 0.45, Math.atan2(dx, dy), () => {
      if (open(x, y, s)) k.light(box(0.34, 0.05, 0.03), 'cyan', 0, top + 0.05, 0.05);
      else k.add(box(0.94, top - 0.02, 0.07), 'shade', 0, top / 2, 0).light(box(0.3, 0.06, 0.03), 'cyan', 0, top * 0.55, 0.035);
    });
  }
  return k.done();
}

/** Height of the moving part of a belt, and of what lies on it. */
/** A short piece of track along z, with the lights in its sleeper, and a trestle one tile tall. */
export function trackPieces() {
  const k = new Kit(), p = new Kit();
  k.add(block(1.16, 0.05, 0.5, 0.01, 0.03), 'grit', 0, 0, 0, flat3, false);
  for (const [x, z, r] of [[-0.46, 0.1, 0.045], [0.45, -0.14, 0.05], [-0.4, -0.19, 0.035], [0.41, 0.18, 0.04], [0.12, 0.2, 0.04], [-0.14, -0.2, 0.035]]) k.add(new THREE.DodecahedronGeometry(r), 'grit', x, 0.045, z, [x * 9, z * 7, 0], false);
  k.add(block(1.04, 0.08, 0.2, 0.02, 0.02), 'dark', 0, 0.02, 0, flat3, false);
  k.light(box(0.26, 0.012, 0.07), 'azure', 0, 0.1, 0);
  for (const s of [-1, 1]) {
    k.add(box(0.1, 0.05, 0.54), 'rust', s * 0.36, 0.11, 0, flat3, false).add(box(0.05, 0.05, 0.54), 'silver', s * 0.36, 0.145, 0, flat3, false);
    k.light(box(0.06, 0.012, 0.08), 'azure', s * 0.47, 0.1, 0);
  }
  // One tall. They are stretched to fit.
  for (const s of [-1, 1]) {
    p.add(box(0.17, 1, 0.2).translate(0, 0.5, 0), 'white', s * 0.46, 0, 0, flat3, false).add(box(0.27, 0.09, 0.32), 'dark', s * 0.46, 0.045, 0, flat3, false);
    p.add(box(0.19, 0.07, 0.22), 'amber', s * 0.46, 0.62, 0, flat3, false);
  }
  p.add(box(0.8, 0.07, 0.09), 'steel', 0, 0.42, 0, flat3, false);
  // The deck: a floor between two beams, in the colors of the bridges that belts go over.
  const d = new Kit();
  d.add(box(1.12, 0.07, 0.53), 'dark', 0, -0.05, 0, flat3, false).add(box(1.1, 0.07, 0.1), 'steel', 0, -0.13, 0, flat3, false);
  for (const s of [-1, 1]) {
    d.add(box(0.1, 0.25, 0.62), 'slate', s * 0.6, -0.07, 0, flat3, false).add(box(0.14, 0.07, 0.62), 'amber', s * 0.6, 0.085, 0, flat3, false);
    d.light(box(0.02, 0.05, 0.24), 'cyan', s * 0.655, -0.05, 0);
  }
  return { piece: k.merged(), light: k.shining(), post: p.merged(), deck: d.merged(), glow: d.shining() };
}
/** What the siege cannon fires, pointing up, with its middle at 0: a finned rocket, and the flame behind it, which starts at 0. */
export function missileModel() {
  const k = new Kit(), f = new Kit();
  k.add(cyl(0.2, 0.2, 0.95, 16), 'white', 0, 0, 0, flat3).add(cyl(0.215, 0.215, 0.09, 16), 'amber', 0, 0.3, 0, flat3, false).add(cyl(0.215, 0.215, 0.14, 16), 'slate', 0, -0.36, 0, flat3, false);
  // The nose is rounded off in three steps.
  k.add(cyl(0.155, 0.2, 0.18, 16), 'red', 0, 0.565, 0, flat3).add(cyl(0.085, 0.155, 0.16, 16), 'red', 0, 0.735, 0, flat3).add(cyl(0.015, 0.085, 0.11, 16), 'red', 0, 0.87, 0, flat3);
  k.add(cyl(0.12, 0.17, 0.14, 14), 'dark', 0, -0.53, 0, flat3);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(0.17, 0.02), new THREE.Vector2(0.44, -0.3), new THREE.Vector2(0.44, -0.58), new THREE.Vector2(0.17, -0.44)]), { depth: 0.05, bevelEnabled: false }).translate(0, 0, -0.025);
    k.add(fin.rotateY((i * PI) / 2 + PI / 4), 'slate', 0, 0, 0, flat3);
    k.light(box(0.02, 0.26, 0.05).translate(0.2, 0.06, 0).rotateY((i * PI) / 2), 'fire', 0, 0, 0);
  }
  f.light(cyl(0.13, 0.02, 0.9, 12).translate(0, -0.45, 0), 'fire', 0, 0, 0).light(cyl(0.075, 0.01, 0.5, 10).translate(0, -0.25, 0).scale(1, 1, 1), 'amber', 0, 0, 0);
  return { body: k.merged(), light: k.shining(), flame: f.shining() };
}
/** Where a train rests on its rails. */
const DECK = 0.17;
const wheels = (k: Kit, ...at: number[]) => { for (const z of at) { for (const s of [-1, 1]) k.add(cyl(0.12, 0.12, 0.08, 14).rotateZ(PI / 2), 'steel', s * 0.36, DECK + 0.1, z, flat3, false); k.add(box(0.72, 0.05, 0.05), 'dark', 0, DECK + 0.1, z, flat3, false); } };
/** The front of a locomotive leans back, so that the lamp can be seen from above. */
const TILT: [number, number, number] = [0.6, 0, 0];
/** Radius of the big wheels of a locomotive, and how far from their middle the rods hold on to them. */
export const DRIVER = { r: 0.24, pin: 0.12 };
/** A pair of big spoked wheels on an axle. They are turned by whoever moves the train. */
function drivers(x: number, z: number): THREE.Group {
  const k = new Kit();
  for (const s of [-1, 1]) {
    k.add(new THREE.TorusGeometry(DRIVER.r - 0.025, 0.028, 6, 22).rotateY(PI / 2), 'silver', s * x, 0, 0, flat3, false);
    for (let i = 0; i < 4; i++) k.add(box(0.025, 0.42, 0.028), 'steel', s * x, 0, 0, [(i * PI) / 4, 0, 0], false);
    k.add(cyl(0.055, 0.055, 0.06, 10).rotateZ(PI / 2), 'gun', s * x, 0, 0, flat3, false);
    k.light(cyl(0.034, 0.034, 0.09, 10).rotateZ(PI / 2), 'azure', s * (x + 0.045), DRIVER.pin, 0);
  }
  k.add(box(2 * x, 0.05, 0.05), 'dark', 0, 0, 0, flat3, false);
  const g = k.done();
  g.name = 'wheel';
  g.position.set(0, DECK + DRIVER.r, z);
  return g;
}
/** The rods from one pair of wheels to the next, one tile long until they are fitted. */
function rods(x: number, z: number): THREE.Group {
  const k = new Kit();
  for (const s of [-1, 1]) {
    k.add(box(0.03, 0.065, 1), 'silver', s * x, 0, -0.5, flat3, false);
    k.light(box(0.012, 0.022, 0.8), 'azure', s * (x + 0.017), 0, -0.5);
  }
  const g = k.done();
  g.name = 'rod';
  g.position.set(0, DECK + DRIVER.r, z);
  g.userData = { z };
  return g;
}
/**
 * A steam-age locomotive with light in its veins. It points along -z, from its coupling at the origin. Folded up it is one
 * tile long: the boiler is a telescope of two parts, `sleeve` and `nose`, that slide into the cab and take their wheels along.
 */
export function engineModel(): THREE.Group {
  const k = new Kit(), sleeve = new Kit(), nose = new Kit(), y = 0.82, along = (r: number, long: number) => cyl(r, r, long, 24).rotateX(PI / 2);
  // The cab, under a rounded silver roof.
  k.add(block(0.62, 0.12, 0.9, 0.04, 0.02), 'dark', 0, 0.36, -0.46);
  k.add(block(0.84, 0.56, 0.84, 0.07, 0.03), 'gun', 0, 0.55, -0.46);
  k.add(block(0.96, 0.2, 1, 0.08, 0.1, 0.03), 'silver', 0, 1.07, -0.47).add(block(0.5, 0.05, 0.6, 0.06, 0.03), 'steel', 0, 1.265, -0.45).add(box(0.32, 0.02, 0.4), 'dark', 0, 1.315, -0.45, flat3, false);
  k.light(box(0.5, 0.02, 0.05), 'azure', 0, 1.265, -0.84);
  for (const s of [-1, 1]) {
    k.light(box(0.02, 0.22, 0.2), 'azure', s * 0.425, 0.92, -0.24).light(box(0.02, 0.22, 0.17), 'azure', s * 0.425, 0.92, -0.53, [0.25, 0, 0]);
    k.add(box(0.02, 0.2, 0.12), 'dark', s * 0.422, 0.92, -0.75, [0.25, 0, 0], false).add(box(0.03, 0.07, 0.84), 'silver', s * 0.425, 0.75, -0.46, [0.12, 0, 0], false);
    for (const i of [0, 1, 2]) k.light(box(0.02, 0.028, 0.24 - i * 0.04), 'azure', s * 0.427, 0.69 - i * 0.05, -0.22);
  }
  k.add(box(0.14, 0.08, 0.22), 'steel', 0, 0.36, 0.05, flat3, false);
  // The back of the boiler.
  sleeve.add(along(0.35, 0.9), 'gun', 0, y, -0.5).add(block(0.4, 0.1, 0.9, 0.02, 0.02), 'dark', 0, 0.4, -0.5, flat3, false);
  for (const z of [-0.93, -0.12]) sleeve.add(along(0.365, 0.05), 'silver', 0, y, z, flat3, false);
  for (const z of [-0.34, -0.7]) sleeve.light(along(0.358, 0.03), 'azure', 0, y, z);
  sleeve.add(block(0.26, 0.05, 0.7, 0.04, 0.02), 'dark', 0, y + 0.325, -0.52);
  for (const s of [-1, 1]) sleeve.add(box(0.1, 0.04, 0.9), 'steel', s * 0.31, 0.68, -0.5, flat3, false).light(box(0.02, 0.025, 0.88), 'azure', s * 0.365, 0.69, -0.5);
  // The front of it: a silver collar around the lamp, and an armoured plough.
  nose.add(along(0.31, 0.86), 'gun', 0, y, -0.52).add(block(0.38, 0.1, 0.86, 0.02, 0.02), 'dark', 0, 0.4, -0.52, flat3, false);
  nose.light(along(0.318, 0.03), 'azure', 0, y, -0.56);
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) nose.light(box(0.012, 0.03, 0.09), 'azure', s * 0.312, y - 0.06 + i * 0.06, -0.66);
  nose.add(block(0.2, 0.1, 0.2, 0.04, 0.03), 'gun', 0, y + 0.28, -0.56).light(box(0.11, 0.03, 0.12), 'azure', 0, y + 0.385, -0.56);
  nose.add(along(0.37, 0.26), 'silver', 0, y, -0.92).add(along(0.34, 0.2), 'gun', 0, y, -1.02, TILT).add(along(0.27, 0.04), 'dark', 0, y + 0.055, -1.115, TILT, false);
  nose.light(new THREE.TorusGeometry(0.2, 0.032, 8, 26), 'azure', 0, y + 0.065, -1.135, TILT).light(along(0.135, 0.03), 'ice', 0, y + 0.065, -1.135, TILT);
  nose.light(along(0.376, 0.025), 'azure', 0, y, -0.85);
  nose.add(block(0.14, 0.1, 0.16, 0.03, 0.03), 'silver', 0, y + 0.35, -0.88).light(box(0.08, 0.02, 0.1), 'azure', 0, y + 0.45, -0.88);
  nose.add(block(0.96, 0.2, 0.44, 0.18, 0.05, 0.03), 'gun', 0, 0.2, -1.12).add(block(0.86, 0.1, 0.44, 0.2, 0.06, 0.05), 'silver', 0, 0.39, -1.12);
  nose.add(block(1.06, 0.1, 0.52, 0.22, 0.03, 0.03), 'silver', 0, 0.16, -1.14);
  nose.light(box(0.4, 0.03, 0.07), 'azure', 0, 0.475, -1.27, [0.6, 0, 0]);
  for (const s of [-1, 1]) {
    nose.light(box(0.18, 0.05, 0.03), 'azure', s * 0.4, 0.32, -1.25, [0, -s * PI / 4, 0]);
    nose.add(box(0.1, 0.04, 0.8), 'steel', s * 0.3, 0.68, -0.52, flat3, false).light(box(0.02, 0.025, 0.78), 'azure', s * 0.355, 0.69, -0.52);
    // The cylinders that drive the rods, and small wheels under the front.
    nose.add(cyl(0.085, 0.085, 0.26, 12).rotateX(PI / 2), 'gun', s * 0.42, 0.42, -0.72).add(cyl(0.02, 0.02, 0.3, 8).rotateX(PI / 2), 'silver', s * 0.44, 0.42, -0.5, flat3, false);
    nose.add(cyl(0.11, 0.11, 0.06, 14).rotateZ(PI / 2), 'steel', s * 0.36, DECK + 0.11, -0.62, flat3, false);
  }
  const g = k.done(), a = sleeve.done(), b = nose.done();
  a.name = 'sleeve';
  b.name = 'nose';
  g.add(drivers(0.4, -0.5), rods(0.47, -0.5));
  a.add(drivers(0.395, -0.3), rods(0.475, -0.3));
  b.add(drivers(0.39, -0.1));
  return g.add(a, b);
}
/** The carriage: one long armoured hold in three bays, open above so that the load shows. */
export function carriageModel(): THREE.Group {
  const k = new Kit(), y = DECK + 0.12, L = 2.4;
  wheels(k, -0.95, -0.6, 0.6, 0.95);
  k.add(block(0.74, 0.16, L - 0.1, 0.05, 0.03), 'dark', 0, y - 0.05, 0).add(box(0.62, 0.05, L - 0.2), 'slate', 0, y + 0.12, 0, flat3, false);
  for (const s of [-1, 1]) {
    k.add(block(0.1, 0.56, L, 0.03, 0.02), 'gun', s * 0.39, y + 0.06, 0).add(block(0.15, 0.07, L + 0.02, 0.04, 0.03), 'silver', s * 0.39, y + 0.6, 0);
    k.light(box(0.02, 0.05, L - 0.12), 'azure', s * 0.443, y + 0.2, 0);
    k.add(block(0.86, 0.6, 0.12, 0.04, 0.03), 'gun', 0, y + 0.06, s * (L / 2 - 0.06)).add(block(0.92, 0.07, 0.16, 0.05, 0.03), 'silver', 0, y + 0.63, s * (L / 2 - 0.07)).add(box(0.1, 0.08, 0.12), 'steel', 0, y - 0.02, s * (L / 2 + 0.03), flat3, false);
    k.light(box(0.36, 0.02, 0.04), 'azure', 0, y + 0.7, s * (L / 2 - 0.07));
    // Ribs outside, with a light in each, and the walls between the bays.
    for (const z of [-1.1, -0.4, 0.4, 1.1]) k.add(block(0.12, 0.6, 0.12, 0.03, 0.03), 'silver', s * 0.41, y + 0.04, z).light(box(0.02, 0.24, 0.035), 'azure', s * 0.472, y + 0.4, z);
    k.add(block(0.74, 0.5, 0.07, 0.02, 0.03), 'slate', 0, y + 0.06, s * 0.4);
  }
  const g = k.done();
  for (const z of [-0.78, 0, 0.78]) {
    const heap = new THREE.Mesh(mergeGeometries([[-0.17, -0.2], [0.15, -0.16], [0, 0.02], [-0.16, 0.2], [0.17, 0.18]].map(([x, d], i) => new THREE.DodecahedronGeometry(0.2).rotateY(i).translate(x, 0.24 + (i === 2 ? 0.08 : 0), d)))!, M.blue);
    heap.name = 'load';
    heap.position.set(0, y + 0.12, z);
    heap.castShadow = true;
    g.add(heap);
  }
  return g;
}

export const BED = 0.15, ON_BELT = 0.31;
/** How high a bridge is in the middle and where it meets its ramps, and how much of it on each side of the middle is level. */
export const SPAN = { top: 0.5, edge: 0.31, level: 0.2 };
/** How high a bridge, or a ramp up to one, is this far from the middle of its tile. */
export const deckHeight = (d: number) => (d <= SPAN.level ? SPAN.top : SPAN.top + ((SPAN.edge - SPAN.top) * (d - SPAN.level)) / (0.5 - SPAN.level));
export const rampHeight = (d: number) => SPAN.edge * d * 2;
/** Outlines stop at the edge of a tile, so belts in a row look like one. */
const seam = (sides: string) => (x: number, _y: number, z: number, n: THREE.Vector3) => {
  if (Math.abs(x) > 0.495 && sides.includes(x > 0 ? 'E' : 'W')) n.x = 0;
  if (Math.abs(z) > 0.495 && sides.includes(z > 0 ? 'S' : 'N')) n.z = 0;
};
interface Piece { body: THREE.BufferGeometry; light?: THREE.BufferGeometry; ink: THREE.BufferGeometry }
/** Belt pieces run toward +x and are turned into place. A corner joins +x and +z. */
export function beltPieces(): { straight: Piece; corner: Piece; split: Piece; merge: Piece; cap: Piece; ramp: Piece; arch: Piece; level: Piece } {
  const bed = () => box(1, BED, 0.8).translate(0, BED / 2, 0);
  const piece = (sides: string, make: (k: Kit, line: (g: THREE.BufferGeometry) => void) => void): Piece => {
    const k = new Kit(), lines: THREE.BufferGeometry[] = [];
    make(k, (g) => lines.push(g));
    let light: THREE.BufferGeometry | undefined;
    try { light = k.shining(); } catch { light = undefined; }
    return { body: k.merged(), light, ink: mergeGeometries(lines.map((g) => inkOf(g, seam(sides))))! };
  };
  const rail = (k: Kit, line: (g: THREE.BufferGeometry) => void, x: number, z: number, len: number, turn = 0) => {
    const place = (g: THREE.BufferGeometry) => g.rotateY(turn).translate(x, 0, z);
    k.add(place(box(len, 0.17, 0.1).translate(0, 0.085, 0)), 'slate', 0, 0, 0, [0, 0, 0], false).add(place(box(len, 0.07, 0.12).translate(0, 0.205, 0)), 'white', 0, 0, 0, [0, 0, 0], false);
    line(place(box(len, 0.24, 0.12).translate(0, 0.12, 0)));
  };
  // Where lines part or come together: open on all sides, with a ring that tells which it is.
  const hub = (ring: 'cyan' | 'amber') => piece('', (k, line) => {
    k.add(box(1, BED, 1).translate(0, BED / 2, 0), 'dark', 0, 0, 0, [0, 0, 0], false).add(tube(0.36, 0.36, 0.02, 20), 'slate', 0, BED, 0, [0, 0, 0], false);
    k.light(new THREE.RingGeometry(0.3, 0.35, 24).rotateX(-PI / 2), ring, 0, BED + 0.025, 0);
    for (const [x, z] of CORNERS) { const g = () => block(0.18, 0.29, 0.18, 0.04, 0.04).translate(x * 0.4, 0, z * 0.4); k.add(g(), 'amber', 0, 0, 0, [0, 0, 0], false); line(g()); }
  });
  // Half a tile of bridge, from the middle to the edge at +x: a side view of the bed and rails, given some width.
  const slab = (top: [number, number][], from: number, to: number, wide: number, z = 0, ground = false) => {
    const under = [...top].reverse().map(([x, y]) => new THREE.Vector2(x, ground ? 0.005 : y + from));
    return new THREE.ExtrudeGeometry(new THREE.Shape([...top.map(([x, y]) => new THREE.Vector2(x, y + to)), ...under]), { depth: wide, bevelEnabled: false }).translate(0, 0, z - wide / 2);
  };
  const half = (top: [number, number][], ground: boolean) => piece('EW', (k, line) => {
    k.add(slab(top, 0.07, BED + 0.003, 0.84, 0, ground), 'dark', 0, 0, 0, [0, 0, 0], false);
    for (const z of [-0.42, 0.42]) {
      k.add(slab(top, 0.05, 0.18, 0.13, z, ground), 'slate', 0, 0, 0, [0, 0, 0], false).add(slab(top, 0.17, 0.25, 0.15, z), 'amber', 0, 0, 0, [0, 0, 0], false);
      k.light(slab(top, 0.08, 0.13, 0.02, z * 1.16), 'cyan');
      line(slab(top, 0.05, 0.25, 0.15, z, ground));
    }
  });
  return {
    ramp: half([[0, 0], [0.5, SPAN.edge]], true),
    arch: half([[0, SPAN.top], [SPAN.level, SPAN.top], [0.5, SPAN.edge]], false),
    level: half([[0, SPAN.top], [0.5, SPAN.top]], false),
    straight: piece('EW', (k, line) => {
      k.add(bed(), 'dark', 0, 0, 0, [0, 0, 0], false);
      for (const z of [-0.41, 0.41]) { rail(k, line, 0, z, 1); k.light(box(0.24, 0.05, 0.02), 'cyan', 0, 0.09, z * 1.13); for (const x of [-0.3, 0.3]) k.light(box(0.22, 0.05, 0.02), 'amber', x, 0.09, z * 1.13); }
    }),
    corner: piece('ES', (k, line) => {
      k.add(box(0.94, BED, 0.94).translate(0.03, BED / 2, 0.03), 'dark', 0, 0, 0, [0, 0, 0], false);
      rail(k, line, 0.03, -0.41, 0.94);
      rail(k, line, -0.41, 0.03, 0.94, PI / 2);
      for (const [x, z] of [[-0.4, -0.4], [0.42, 0.42]]) { const g = () => box(0.16, 0.27, 0.16).translate(x, 0.135, z); k.add(g(), 'amber', 0, 0, 0, [0, 0, 0], false); line(g()); }
    }),
    split: hub('cyan'),
    merge: hub('amber'),
    // Amber ends where a line starts or stops.
    cap: piece('', (k, line) => {
      for (const z of [-0.41, 0.41]) {
        const g = () => block(0.2, 0.31, 0.17, 0.04, 0.05).translate(0.39, 0, z);
        k.add(g(), 'amber', 0, 0, 0, [0, 0, 0], false).light(box(0.02, 0.12, 0.07), 'cyan', 0.495, 0.14, z).light(box(0.1, 0.1, 0.02), 'cyan', 0.39, 0.14, z * 1.225);
        line(g());
      }
      k.add(cyl(0.075, 0.075, 0.72, 10).rotateX(PI / 2), 'steel', 0.42, 0.08, 0, [0, 0, 0], false);
    }),
  };
}

/** The shape of each item, on belts and under drones, so colour is never the only difference. */
export const ITEM_SHAPE: Record<Res, () => THREE.BufferGeometry> = {
  blue: () => new THREE.OctahedronGeometry(0.17),
  red: () => new THREE.OctahedronGeometry(0.17).scale(0.75, 1.4, 0.75),
  plate: () => box(0.32, 0.08, 0.24),
  ammo: () => mergeGeometries([cyl(0.075, 0.075, 0.22).translate(-0.09, 0, 0), cyl(0.075, 0.075, 0.22).translate(0.09, 0, 0)])!,
  screw: () => mergeGeometries([cyl(0.05, 0.03, 0.26, 6).translate(0, -0.03, 0), cyl(0.12, 0.12, 0.07, 6).translate(0, 0.12, 0)])!,
  flux: () => new THREE.TetrahedronGeometry(0.2),
  sprocket: () => mergeGeometries([cyl(0.13, 0.13, 0.09, 8), ...[0, 1, 2].map((k) => box(0.38, 0.08, 0.09).rotateY((k * PI) / 3))].map((g) => g.toNonIndexed()))!,
  coil: () => mergeGeometries([-0.09, 0, 0.09].map((y) => new THREE.TorusGeometry(0.13, 0.035, 5, 10).rotateX(PI / 2).translate(0, y, 0)))!,
  shell: () => mergeGeometries([cyl(0.12, 0.12, 0.18, 8).translate(0, -0.05, 0), cyl(0, 0.12, 0.18, 8).translate(0, 0.13, 0)])!,
  chem: () => mergeGeometries([cyl(0.13, 0.13, 0.24, 10), cyl(0.05, 0.05, 0.08, 6).translate(0, 0.16, 0)])!,
  cell: () => box(0.18, 0.28, 0.18),
  green: () => new THREE.IcosahedronGeometry(0.17),
  // An ingot, a board with chips on it, a hollow square, and a chip with legs.
  alloy: () => cyl(0.13, 0.19, 0.13, 4).rotateY(PI / 4).scale(1.3, 1, 0.75),
  circuit: () => mergeGeometries([box(0.34, 0.04, 0.26), box(0.1, 0.07, 0.1).translate(-0.07, 0.05, 0.03), box(0.07, 0.05, 0.14).translate(0.09, 0.04, 0)])!,
  frame: () => mergeGeometries([-1, 1].flatMap((s) => [box(0.38, 0.1, 0.08).translate(0, 0, s * 0.15), box(0.08, 0.1, 0.38).translate(s * 0.15, 0, 0)]))!,
  warhead: () => mergeGeometries([cyl(0.11, 0.11, 0.2, 10).toNonIndexed(), cyl(0, 0.11, 0.18, 10).toNonIndexed().translate(0, 0.19, 0), box(0.34, 0.08, 0.03).toNonIndexed().translate(0, -0.08, 0), box(0.03, 0.08, 0.34).toNonIndexed().translate(0, -0.08, 0)])!,
  module: () => mergeGeometries([new THREE.OctahedronGeometry(0.17), new THREE.TorusGeometry(0.2, 0.035, 5, 12).rotateX(PI / 2).toNonIndexed()])!,
  processor: () => mergeGeometries([box(0.26, 0.1, 0.26), ...[-0.08, 0, 0.08].flatMap((a) => [box(0.4, 0.03, 0.03).translate(0, -0.03, a), box(0.03, 0.03, 0.4).translate(a, -0.03, 0)])])!,
};

/**
 * A cargo flyer: glass canopy, a fan pod on each side, and a crate on a cable. Flies toward -z. Buildings are white with
 * orange trim. Drones are the other way round, with a pale line around them, so that they can be told apart from above.
 */
let flyer: THREE.Group | undefined;
export function droneModel(): THREE.Group {
  if (!flyer) {
    const k = new Kit(), body = () => new THREE.SphereGeometry(0.25, 16, 10);
    k.add(body().scale(0.95, 0.62, 1.4), 'amber', 0, 0, 0.03).add(body().scale(0.99, 0.3, 1.44), 'white', 0, -0.03, 0.03, [0, 0, 0], false);
    k.add(body().scale(0.72, 0.62, 0.82), 'glass', 0, 0.06, -0.12).add(new THREE.TorusGeometry(0.185, 0.02, 6, 18).rotateX(PI / 2).scale(1, 1, 1.13), 'slate', 0, 0.07, -0.12, [0.12, 0, 0], false);
    k.add(block(0.16, 0.06, 0.22, 0.04, 0.02), 'white', 0, 0.12, 0.2).add(box(0.09, 0.02, 0.1), 'dark', 0, 0.185, 0.2, [0, 0, 0], false);
    for (const s of [-1, 1]) {
      k.add(box(0.2, 0.05, 0.13), 'slate', s * 0.27, 0.01, 0.05).light(box(0.1, 0.03, 0.02), 'cyan', s * 0.12, -0.03, -0.31, [0, s * -0.4, 0]);
      k.add(new THREE.TorusGeometry(0.145, 0.065, 8, 18).rotateX(PI / 2), 'white', s * 0.45, 0.02, 0.03).add(new THREE.TorusGeometry(0.145, 0.058, 6, 18).rotateX(PI / 2), 'amber', s * 0.45, 0.045, 0.03, [0, 0, 0], false);
      k.add(tube(0.13, 0.13, 0.03), 'dark', s * 0.45, 0, 0.03, [0, 0, 0], false).light(tube(0.13, 0.09, 0.03), 'cyan', s * 0.45, -0.07, 0.03);
    }
    const shape = inkOf(k.merged()), outline = [new THREE.Mesh(shape, rim), new THREE.Mesh(shape, rimEdge)];
    antenna(k, 0.09, 0.12, 0.28, 0.16);
    flyer = k.done();
    flyer.add(...outline);
    for (const s of [-1, 1]) {
      const f = new Kit();
      for (let i = 0; i < 3; i++) f.add(box(0.25, 0.012, 0.04), 'steel', 0, 0, 0, [0, (i * PI) / 3, 0], false);
      f.light(tube(0.045, 0.045, 0.03, 10), 'cyan');
      const fan = f.done();
      fan.name = 'fan';
      fan.position.set(s * 0.45, 0.045, 0.03);
      flyer.add(fan);
    }
    // An open crate, so what is in it can be seen.
    const c = new Kit();
    c.add(tube(0.018, 0.018, 0.36, 6), 'dark', 0, -0.44, 0);
    c.add(block(0.52, 0.26, 0.52, 0.08, 0.04), 'white', 0, -0.76).add(block(0.54, 0.07, 0.54, 0.08, 0.02), 'slate', 0, -0.77);
    for (const q of [-1, 1]) c.name('band', box(0.12, 0.24, 0.54), M.blue, q * 0.14, -0.625, 0);
    const crate = c.done(), load = new THREE.Mesh(ITEM_SHAPE.blue(), M.blue);
    crate.name = 'crate';
    load.name = 'cargo';
    load.position.y = -0.42;
    load.castShadow = true;
    crate.add(load);
    flyer.add(crate);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.84, 28), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }));
    ring.position.y = -0.1;
    ring.rotation.x = -PI / 2;
    ring.renderOrder = 5;
    ring.name = 'ring';
    flyer.add(ring);
  }
  return flyer.clone(true);
}
