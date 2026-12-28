import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DX, DY, beltAt, destination, inlet, opposite, openings, waysOut } from '../sim/belts';
import { LAB, bonus, maxShots, reach, recipeOf } from '../sim/research';
import { isUp, pylons, shields } from '../sim/shields';
import { BUILDINGS, EFFECTS, ENEMIES, ENEMY, RESOURCES, TICKS_PER_SECOND, amounts, type BuildingType, type EnemyType, type Res } from '../sim/data';
import { craftProgress, crewOf, getBuilding, inArea, isStore, leftovers, passesUnder, type GameEvent } from '../sim/sim';
import { centre, rng, type BeltItem, type Building, type Dir, type Drone, type World } from '../sim/world';

// Draws the world. Reads the simulation, never changes it.
// Sim (x, y) is ground (x, z) here; one tile is one unit.

const MAX_BELTS = 4096, MAX_ITEMS = 8192;
/** Provoked creatures turn orange, so you can see them going for a turret. */
const CALM_BUG = new THREE.Color('#ffffff'), ANGRY_BUG = new THREE.Color('#ff8a5a').multiplyScalar(1.5);
/** What to call a number of something. */
export const NOUN: Record<Res, string> = {
  blue: 'blue', red: 'red', plate: 'plates', ammo: 'ammo', screw: 'screws', flux: 'flux', sprocket: 'sprockets', coil: 'coils', shell: 'shells', chem: 'chemicals', cell: 'power cells',
};
/** The colour of each thing a creature can suffer from, and of the turret that does it. */
const PIP = { burn: '#ff8a2a', poison: '#5fe08a', chill: '#8fe4ff', mark: '#ff6ad0' };
const PIPS = Object.entries(PIP).map(([k, c]) => [k as keyof typeof PIP, new THREE.Color(c)] as const);
const COLD_BUG = new THREE.Color(0.35, 0.75, 6);
/** The bar under a special turret has the colour of what it is loaded with. */
const TONE: Partial<Record<Res, string>> = { shell: '#ff8a66', chem: '#5fe08a', coil: '#e0a0ff', cell: '#7ff5e0' };
/** How far a turret rises to let a belt pass underneath. */
const LIFT = 0.58;
const TILT = THREE.MathUtils.degToRad(30); // camera angle away from straight down
/** How far the grid is turned on screen, in degrees. Q and E change it while playing. */
export const DEFAULT_YAW = 25;
const HOVER = 1.7;
const C = { ground: '#8a5d80', dark: '#5d3c5c', blue: '#3aa6ff', red: '#ff3f55', rock: '#6b4a72', white: '#f4eef2', grey: '#a99aad', deep: '#3a2442', trim: '#ffc93c', bug: '#c2f04a', plate: '#dfe9f2', ammo: '#ffb020', screw: '#9fb2c4', flux: '#ff5ac0', sprocket: '#c9a16a', coil: '#d58cff', shell: '#ff6b4a', chem: '#4fd67a', cell: '#5ff0d8', shield: '#7fe9ff', study: '#b79bff', bad: '#ff3f55' };

const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true, ...extra });
const M = {
  white: mat(C.white), grey: mat(C.grey), deep: mat(C.deep), trim: mat(C.trim),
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
  glow: new THREE.MeshBasicMaterial({ color: '#ff9a3c' }),
  shield: new THREE.MeshBasicMaterial({ color: C.shield }),
  study: new THREE.MeshBasicMaterial({ color: C.study }),
  dome: mat('#5b4a78', { roughness: 0.25, metalness: 0.2 }),
  ice: mat('#bfefff', { roughness: 0.15, emissive: '#2a7fa8', emissiveIntensity: 0.6 }),
  mark: new THREE.MeshBasicMaterial({ color: PIP.mark }),
  bug: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, flatShading: true }),
  spark: new THREE.MeshBasicMaterial(),
  rock: mat(C.rock, { roughness: 1 }),
  ghostOk: new THREE.MeshBasicMaterial({ color: C.blue, transparent: true, opacity: 0.45, depthWrite: false }),
  ghostBad: new THREE.MeshBasicMaterial({ color: C.bad, transparent: true, opacity: 0.5, depthWrite: false }),
  site: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false }),
};

function part(parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const p = new THREE.Mesh(geo, m);
  p.position.set(x, y, z);
  p.castShadow = p.receiveShadow = true;
  parent.add(p);
  return p;
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const sum = (a: Record<Res, number>) => RESOURCES.reduce((n, r) => n + a[r], 0);
const cyl = (r1: number, r2: number, h: number, n = 8) => new THREE.CylinderGeometry(r1, r2, h, n);

/** Models are centred on the footprint, sitting on y = 0. */
const MODELS: Record<BuildingType, () => THREE.Group> = {
  core() {
    const g = new THREE.Group();
    part(g, cyl(1.45, 1.5, 0.35), M.deep, 0, 0.17).rotation.y = Math.PI / 8;
    part(g, cyl(1.15, 1.4, 0.7), M.white, 0, 0.7).rotation.y = Math.PI / 8;
    part(g, cyl(0.8, 0.8, 0.12), M.trim, 0, 1.1).rotation.y = Math.PI / 8;
    part(g, cyl(0.62, 0.62, 0.16), M.deep, 0, 1.14).rotation.y = Math.PI / 8;
    part(g, new THREE.OctahedronGeometry(0.3), M.blue, 0, 1.4);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      part(g, box(0.45, 0.9, 0.45), M.grey, Math.cos(a) * 1.5, 0.45, Math.sin(a) * 1.5).rotation.y = -a;
    }
    return g;
  },
  depot() {
    const g = new THREE.Group();
    part(g, box(1.85, 0.2, 1.85), M.deep, 0, 0.1);
    for (const s of [-1, 1]) {
      part(g, box(1.8, 0.75, 0.16), M.white, 0, 0.5, s * 0.82);
      part(g, box(0.16, 0.75, 1.8), M.white, s * 0.82, 0.5, 0);
      part(g, box(0.9, 0.2, 0.24), M.blue, 0, 0.92, s * 0.82).name = 'sign';
    }
    const heap = part(g, box(1.45, 0.6, 1.45), M.blue, 0, 0.2, 0);
    heap.name = 'fill';
    return g;
  },
  bay() {
    const g = new THREE.Group();
    part(g, box(1.85, 0.3, 1.85), M.deep, 0, 0.15);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      part(g, cyl(0.38, 0.42, 0.2, 12), M.white, x * 0.45, 0.4, z * 0.45);
      part(g, cyl(0.2, 0.2, 0.06, 12), M.trim, x * 0.45, 0.52, z * 0.45);
    }
    part(g, box(0.16, 1, 0.16), M.grey, 0, 0.6, 0);
    part(g, box(0.34, 0.12, 0.34), M.white, 0, 1.12, 0);
    return g;
  },
  turret() {
    const g = new THREE.Group(), head = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.3), M.deep, 0, 0.15);
    head.name = 'head';
    head.position.y = 0.52;
    part(head, box(0.5, 0.36, 0.5), M.white);
    part(head, box(0.3, 0.1, 0.3), M.trim, 0, 0.22, 0);
    part(head, box(0.14, 0.14, 0.6), M.deep, 0, 0.02, -0.5);
    g.add(head);
    return g;
  },
  heavy() {
    const g = new THREE.Group(), head = new THREE.Group();
    part(g, cyl(0.9, 0.98, 0.35), M.deep, 0, 0.17);
    part(g, cyl(0.68, 0.76, 0.3), M.grey, 0, 0.48);
    head.name = 'head';
    head.position.y = 0.95;
    part(head, box(0.95, 0.6, 1.05), M.white);
    part(head, box(0.5, 0.14, 0.5), M.red, 0, 0.36, 0.1);
    for (const s of [-1, 1]) {
      part(head, box(0.2, 0.2, 1), M.deep, s * 0.25, 0, -0.95);
      part(head, box(0.26, 0.26, 0.16), M.trim, s * 0.25, 0, -1.4);
    }
    g.add(head);
    return g;
  },
  mortar() {
    const g = new THREE.Group(), head = new THREE.Group();
    part(g, box(1.8, 0.3, 1.8), M.deep, 0, 0.15);
    part(g, cyl(0.72, 0.8, 0.3, 10), M.grey, 0, 0.45);
    head.name = 'head';
    head.position.y = 0.75;
    const tube = new THREE.Group();
    tube.rotation.x = -0.6;
    part(tube, cyl(0.34, 0.4, 1.2, 10), M.white, 0, 0.35);
    part(tube, cyl(0.42, 0.42, 0.18, 10), M.shell, 0, 0.9);
    part(tube, cyl(0.25, 0.25, 0.02, 10), M.deep, 0, 1);
    head.add(tube);
    for (const s of [-1, 1]) part(head, box(0.16, 0.6, 0.6), M.deep, s * 0.48, 0.05, 0);
    g.add(head);
    return g;
  },
  flame() {
    const g = new THREE.Group(), head = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.3), M.deep, 0, 0.15);
    head.name = 'head';
    head.position.y = 0.5;
    part(head, box(0.44, 0.34, 0.4), M.white, 0, 0, 0.02);
    for (const s of [-1, 1]) part(head, cyl(0.12, 0.12, 0.42), M.chem, s * 0.18, 0.12, 0.28);
    part(head, cyl(0.13, 0.07, 0.42), M.deep, 0, 0.02, -0.36).rotation.x = Math.PI / 2;
    part(head, new THREE.OctahedronGeometry(0.08), M.glow, 0, 0.02, -0.6);
    g.add(head);
    return g;
  },
  venom() {
    const g = new THREE.Group(), head = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.3), M.deep, 0, 0.15);
    head.name = 'head';
    head.position.y = 0.52;
    part(head, new THREE.IcosahedronGeometry(0.32, 1), M.chem, 0, 0.1, 0.1);
    part(head, cyl(0.34, 0.34, 0.1, 10), M.white, 0, 0, 0.1);
    part(head, box(0.16, 0.16, 0.5), M.white, 0, 0, -0.35);
    part(head, box(0.22, 0.22, 0.1), M.chem, 0, 0, -0.6);
    g.add(head);
    return g;
  },
  frost() {
    const g = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.3), M.deep, 0, 0.15);
    part(g, cyl(0.2, 0.32, 0.4), M.white, 0, 0.48);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * 6.2832, c = part(g, new THREE.OctahedronGeometry(0.16).scale(0.7, 2, 0.7), M.ice, Math.cos(a) * 0.24, 0.78, Math.sin(a) * 0.24);
      c.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
    }
    part(g, new THREE.OctahedronGeometry(0.2).scale(0.7, 2.2, 0.7), M.ice, 0, 0.98);
    return g;
  },
  arc() {
    const g = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.3), M.deep, 0, 0.15);
    part(g, cyl(0.12, 0.2, 0.9), M.white, 0, 0.7);
    for (const [y, r] of [[0.5, 0.3], [0.72, 0.25], [0.94, 0.2]]) part(g, new THREE.TorusGeometry(r, 0.05, 6, 14).rotateX(Math.PI / 2), M.coil, 0, y);
    part(g, new THREE.IcosahedronGeometry(0.2, 1), M.white, 0, 1.25);
    return g;
  },
  laser() {
    const g = new THREE.Group(), head = new THREE.Group();
    part(g, cyl(0.9, 0.98, 0.3, 6), M.deep, 0, 0.15);
    part(g, cyl(0.5, 0.7, 0.35, 6), M.white, 0, 0.47);
    head.name = 'head';
    head.position.y = 0.95;
    part(head, box(0.55, 0.5, 1.1), M.white, 0, 0, 0.15);
    part(head, box(0.62, 0.16, 0.8), M.cell, 0, 0.2, 0.2);
    for (const z of [-0.5, -0.75, -1]) part(head, cyl(0.24, 0.24, 0.08, 10), M.deep, 0, 0, z).rotation.x = Math.PI / 2;
    part(head, cyl(0.12, 0.12, 0.8), M.cell, 0, 0, -0.7).rotation.x = Math.PI / 2;
    g.add(head);
    return g;
  },
  beacon() {
    const g = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.24), M.deep, 0, 0.12);
    part(g, box(0.14, 1.1, 0.14), M.white, 0, 0.75);
    part(g, new THREE.OctahedronGeometry(0.24), M.mark, 0, 1.45);
    part(g, new THREE.TorusGeometry(0.38, 0.04, 6, 18).rotateX(Math.PI / 2), M.mark, 0, 1.1);
    return g;
  },
  assembler() {
    const g = new THREE.Group();
    part(g, box(2.85, 0.25, 2.85), M.deep, 0, 0.12);
    part(g, box(2.3, 0.55, 2.3), M.white, 0, 0.5);
    part(g, cyl(0.85, 0.95, 0.3, 12), M.grey, 0, 0.9);
    part(g, cyl(0.6, 0.6, 0.06, 12), M.glow, 0, 1.06).name = 'glow';
    // Two arms reach in over the table, one for each ingredient.
    for (const s of [-1, 1]) {
      part(g, box(0.3, 0.9, 0.3), M.trim, s * 0.95, 1.15, s * 0.95);
      const arm = part(g, box(0.9, 0.14, 0.18), M.white, s * 0.62, 1.6, s * 0.62);
      arm.rotation.y = -Math.PI / 4;
      part(g, box(0.12, 0.3, 0.12), M.deep, s * 0.32, 1.46, s * 0.32);
    }
    for (const s of [-1, 1]) part(g, box(0.9, 0.3, 0.12), M.sprocket, 0, 0.5, s * 1.18).name = 'sign';
    return g;
  },
  pylon() {
    const g = new THREE.Group();
    part(g, cyl(0.42, 0.48, 0.22, 6), M.deep, 0, 0.11);
    part(g, cyl(0.16, 0.3, 1.1, 6), M.white, 0, 0.75);
    part(g, new THREE.OctahedronGeometry(0.24), M.shield, 0, 1.45).castShadow = false;
    return g;
  },
  smelter() {
    const g = new THREE.Group();
    part(g, box(1.85, 0.25, 1.85), M.deep, 0, 0.12);
    part(g, box(1.5, 0.8, 1.3), M.white, 0, 0.6, 0.12);
    part(g, box(0.9, 0.42, 0.1), M.deep, 0, 0.5, 0.79);
    part(g, box(0.74, 0.28, 0.12), M.glow, 0, 0.48, 0.81).name = 'glow';
    for (const x of [-0.45, 0.45]) {
      part(g, cyl(0.17, 0.22, 1.1), M.grey, x, 1.1, -0.35);
      part(g, cyl(0.2, 0.2, 0.12), M.trim, x, 1.6, -0.35);
    }
    for (const s of [-1, 1]) part(g, box(0.12, 0.26, 0.8), M.plate, s * 0.8, 0.62, 0.12).name = 'sign';
    return g;
  },
  lab() {
    const g = new THREE.Group();
    part(g, box(1.85, 0.25, 1.85), M.deep, 0, 0.12);
    part(g, cyl(0.8, 0.86, 0.5, 12), M.white, 0, 0.5);
    part(g, new THREE.SphereGeometry(0.66, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.dome, 0, 0.75);
    part(g, new THREE.TorusGeometry(0.68, 0.06, 6, 20).rotateX(Math.PI / 2), M.study, 0, 0.78).name = 'glow';
    part(g, cyl(0.04, 0.04, 0.7), M.grey, 0, 1.6);
    part(g, new THREE.OctahedronGeometry(0.14), M.study, 0, 2.0);
    for (const s of [-1, 1]) part(g, box(0.5, 0.2, 0.16), M.blue, 0, 0.36, s * 0.88).name = 'sign';
    return g;
  },
  factory() {
    const g = new THREE.Group();
    part(g, box(2.85, 0.25, 1.85), M.deep, 0, 0.12);
    part(g, box(2.4, 0.7, 1.35), M.white, 0, 0.55);
    for (const x of [-0.8, 0, 0.8]) part(g, box(0.5, 0.26, 1.35), M.grey, x, 1.0, 0);
    for (const x of [-0.8, 0, 0.8]) part(g, box(0.34, 0.1, 0.9), M.glow, x, 1.15, 0).name = 'glow';
    for (const x of [-0.18, 0.18]) part(g, cyl(0.12, 0.12, 0.5), M.ammo, x, 0.55, 0.78).rotation.x = Math.PI / 2;
    return g;
  },
};

/** The shape of each item, on belts and under drones, so colour is never the only difference. */
const ITEM_SHAPE: Record<Res, () => THREE.BufferGeometry> = {
  blue: () => new THREE.OctahedronGeometry(0.17),
  red: () => new THREE.OctahedronGeometry(0.17).scale(0.75, 1.4, 0.75),
  plate: () => box(0.32, 0.08, 0.24),
  ammo: () => mergeGeometries([cyl(0.075, 0.075, 0.22).translate(-0.09, 0, 0), cyl(0.075, 0.075, 0.22).translate(0.09, 0, 0)])!,
  screw: () => mergeGeometries([cyl(0.05, 0.03, 0.26, 6).translate(0, -0.03, 0), cyl(0.12, 0.12, 0.07, 6).translate(0, 0.12, 0)])!,
  flux: () => new THREE.TetrahedronGeometry(0.2),
  sprocket: () => mergeGeometries([cyl(0.13, 0.13, 0.09, 8), ...[0, 1, 2].map((k) => box(0.38, 0.08, 0.09).rotateY((k * Math.PI) / 3))].map((g) => g.toNonIndexed()))!,
  coil: () => mergeGeometries([-0.09, 0, 0.09].map((y) => new THREE.TorusGeometry(0.13, 0.035, 5, 10).rotateX(Math.PI / 2).translate(0, y, 0)))!,
  shell: () => mergeGeometries([cyl(0.12, 0.12, 0.18, 8).translate(0, -0.05, 0), cyl(0, 0.12, 0.18, 8).translate(0, 0.13, 0)])!,
  chem: () => mergeGeometries([cyl(0.13, 0.13, 0.24, 10), cyl(0.05, 0.05, 0.08, 6).translate(0, 0.16, 0)])!,
  cell: () => box(0.18, 0.28, 0.18),
};

const TYPES = Object.keys(ENEMIES) as EnemyType[];
/** Body, head and leg colours of each creature. */
const SKIN: Record<EnemyType, [string, string, string]> = {
  crawler: [C.bug, '#e9ffa0', '#2b1d33'], runner: ['#ffd23c', '#fff0a0', '#4a2a10'], splitter: ['#35c9a8', '#a8f5e0', '#143a38'],
  brute: ['#5f7d3a', '#93b050', '#22300f'], beetle: ['#4a63b8', '#8ea4e8', '#1a2040'], spitter: ['#a8e04a', '#5a8a1c', '#2b3a10'],
  breaker: ['#f0607a', '#ffd0d8', '#4a1020'], raider: ['#5cb8ff', '#d0ecff', '#16304a'], bloater: ['#d9c86a', '#f5edb0', '#4a4010'],
  burrower: ['#b57a4a', '#e8b888', '#3a2010'], brood: ['#d8b0ee', '#f5e4ff', '#4a2a5a'], splitling: ['#35c9a8', '#a8f5e0', '#143a38'], hatchling: ['#d8b0ee', '#f5e4ff', '#4a2a5a'],
};
const LEGLESS: EnemyType[] = ['bloater'];

/** One merged mesh per kind of creature, drawn many times, so big swarms stay cheap. Faces -z. */
function bugGeometry(type: EnemyType) {
  const tint = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number, ry = 0, rz = 0) => {
    const o = (g.index ? g.toNonIndexed() : g).rotateZ(rz).rotateY(ry).translate(x, y, z), c = new THREE.Color(color);
    const n = o.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    o.deleteAttribute('uv');
    return o.setAttribute('color', new THREE.BufferAttribute(a, 3));
  };
  const [body, head, dark] = SKIN[type], ball = (r: number, x = 1, y = 1, z = 1, d = 0) => new THREE.IcosahedronGeometry(r, d).scale(x, y, z);
  const spike = (r: number, h: number, tilt: number) => new THREE.ConeGeometry(r, h, 6).rotateX(tilt);
  const parts: THREE.BufferGeometry[] = [];
  const jaws = () => { for (const s of [-1, 1]) parts.push(tint(box(0.06, 0.06, 0.22), dark, s * 0.1, 0.24, -0.5, s * -0.35)); };
  switch (type) {
    case 'runner':
      parts.push(tint(ball(0.24, 0.75, 0.7, 1.8), body, 0, 0.34, 0.12), tint(ball(0.15, 0.9, 0.9, 1.4), head, 0, 0.36, -0.42));
      for (const s of [-1, 1]) parts.push(tint(spike(0.04, 0.4, 1.2), head, s * 0.1, 0.5, -0.4));
      break;
    case 'splitter':
      // Three bodies in one: that is what it breaks into.
      parts.push(tint(ball(0.21), body, 0, 0.32, -0.14), tint(ball(0.21), body, -0.17, 0.32, 0.2), tint(ball(0.21), body, 0.17, 0.32, 0.2), tint(ball(0.12), head, 0, 0.32, -0.4));
      jaws();
      break;
    case 'brute':
      parts.push(tint(ball(0.34, 1.05, 0.85, 1.15), body, 0, 0.36, 0.12), tint(ball(0.2), head, 0, 0.3, -0.32));
      for (const s of [-1, 1]) parts.push(tint(spike(0.07, 0.34, -1.9), '#f0e6c8', s * 0.17, 0.36, -0.52));
      for (const z of [-0.08, 0.14, 0.34]) parts.push(tint(spike(0.07, 0.18, 0.3), dark, 0, 0.66 - Math.abs(z) * 0.3, z));
      break;
    case 'beetle':
      // A smooth shell in two halves.
      for (const s of [-1, 1]) parts.push(tint(new THREE.SphereGeometry(0.36, 8, 5, s < 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI, 0, Math.PI / 2).rotateY(Math.PI / 2 * (s < 0 ? 2 : 2)).scale(1, 1, 1.2), body, s * 0.015, 0.2, 0.08));
      parts.push(tint(box(0.03, 0.02, 0.8), '#cfe0ff', 0, 0.56, 0.08), tint(ball(0.17, 1.2, 0.8, 1), head, 0, 0.26, -0.4), tint(spike(0.06, 0.34, -1.1), '#cfe0ff', 0, 0.4, -0.55));
      break;
    case 'spitter':
      parts.push(tint(ball(0.28, 1, 0.9, 1.1), body, 0, 0.32, 0.2), tint(cyl(0.08, 0.13, 0.5, 6).rotateX(-0.7), body, 0, 0.5, -0.12), tint(ball(0.14), head, 0, 0.7, -0.3),
        tint(cyl(0.05, 0.08, 0.16, 6).rotateX(-1.4), dark, 0, 0.72, -0.44), tint(ball(0.16, 1, 1, 1), '#e4ff5a', 0, 0.5, 0.36));
      break;
    case 'breaker':
      // A battering ram.
      parts.push(tint(ball(0.28, 0.95, 0.8, 1.3), body, 0, 0.32, 0.16), tint(box(0.62, 0.3, 0.16), head, 0, 0.32, -0.42), tint(box(0.5, 0.18, 0.1), dark, 0, 0.32, -0.52));
      break;
    case 'raider':
      parts.push(tint(ball(0.22, 0.9, 0.7, 1.2), body, 0, 0.28, 0.05), tint(ball(0.24, 1, 0.9, 1), '#8a6a4a', 0, 0.5, 0.2), tint(ball(0.14), head, 0, 0.28, -0.3));
      for (const s of [-1, 1]) parts.push(tint(box(0.07, 0.07, 0.34), dark, s * 0.17, 0.26, -0.5, s * 0.5));
      break;
    case 'bloater':
      parts.push(tint(ball(0.42, 1, 0.92, 1, 1), body, 0, 0.42, 0.05), tint(ball(0.13), head, 0, 0.3, -0.4));
      for (const [x, y, z] of [[0.2, 0.7, 0.1], [-0.25, 0.62, -0.05], [0.05, 0.76, -0.12], [-0.1, 0.72, 0.25], [0.32, 0.5, -0.12]]) parts.push(tint(ball(0.09), '#8fd03c', x, y, z));
      for (const s of [-1, 1]) for (const z of [-0.2, 0.28]) parts.push(tint(box(0.14, 0.12, 0.16), dark, s * 0.28, 0.06, z));
      break;
    case 'burrower':
      parts.push(tint(ball(0.25, 1, 0.8, 1.5), body, 0, 0.3, 0.12), tint(spike(0.2, 0.42, -Math.PI / 2), '#e6dccf', 0, 0.28, -0.52));
      for (const s of [-1, 1]) parts.push(tint(box(0.24, 0.06, 0.2), '#e6dccf', s * 0.34, 0.16, -0.34, s * 0.5));
      for (const z of [0, 0.22, 0.42]) parts.push(tint(new THREE.TorusGeometry(0.22 - z * 0.12, 0.03, 4, 8), dark, 0, 0.3, z));
      break;
    case 'brood':
      parts.push(tint(ball(0.2, 1, 0.8, 1.2), body, 0, 0.32, -0.16), tint(ball(0.15), head, 0, 0.36, -0.42), tint(ball(0.36, 1, 0.85, 1.2, 1), '#f3d9ff', 0, 0.4, 0.32));
      for (const [x, y, z] of [[0.18, 0.62, 0.2], [-0.2, 0.58, 0.36], [0.02, 0.7, 0.42], [0.24, 0.48, 0.52], [-0.12, 0.6, 0.6]]) parts.push(tint(ball(0.08), '#b060d8', x, y, z));
      jaws();
      break;
    default:
      parts.push(tint(ball(0.3, 1, 0.75, 1.25), body, 0, 0.32, 0.12), tint(ball(0.18), head, 0, 0.3, -0.3));
      jaws();
  }
  if (!LEGLESS.includes(type)) for (const s of [-1, 1]) for (const z of [-0.2, 0.05, 0.3]) {
    parts.push(tint(box(type === 'brute' ? 0.36 : 0.42, 0.06, type === 'brute' ? 0.12 : 0.07), dark, s * 0.38, 0.2, z * 1.2, s * z * -1.4, s * -0.55));
  }
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

const CARGO: Partial<Record<Res, THREE.BufferGeometry>> = {};

function droneModel() {
  const g = new THREE.Group();
  part(g, box(0.36, 0.2, 0.5), M.white);
  part(g, box(0.2, 0.1, 0.12), M.trim, 0, 0.06, -0.26);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    part(g, box(0.12, 0.07, 0.12), M.grey, x * 0.25, 0.04, z * 0.25);
    const r = part(g, cyl(0.21, 0.21, 0.03, 10), M.deep, x * 0.34, 0.11, z * 0.34);
    r.castShadow = false;
  }
  part(g, new THREE.OctahedronGeometry(0.2), M.blue, 0, -0.22, 0).name = 'cargo';
  const ring = part(g, new THREE.RingGeometry(0.56, 0.68, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }), 0, -0.1, 0);
  ring.rotation.x = -Math.PI / 2;
  ring.castShadow = ring.receiveShadow = false;
  ring.renderOrder = 5;
  ring.name = 'ring';
  return g;
}

interface DroneView { g: THREE.Group; cargo: THREE.Mesh; ring: THREE.Object3D; px: number; py: number; x: number; y: number; h: number }
interface BuildingView { type: BuildingType; g: THREE.Group; model: THREE.Group; ghost: THREE.Group; glow: THREE.Object3D[]; fill?: THREE.Mesh; signs: THREE.Mesh[]; head?: THREE.Object3D; aim: number; holds?: Res; heap?: Res; doomed?: THREE.Group; lift: number; housing?: THREE.Group; housingKey?: string }
interface BugView { x: number; y: number; px: number; py: number; turn: number }
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; born: number; color: THREE.Color; life: number; fall: number }
/** A bright line that fades, and a ring that spreads out along the ground. */
interface Beam { from: THREE.Vector3; to: THREE.Vector3; width: number; color: THREE.Color; born: number; life: number }
interface Ring { x: number; y: number; reach: number; color: THREE.Color; born: number }
const RING_LIFE = 0.45;
const HUE = { dirt: new THREE.Color('#8a6068'), acid: new THREE.Color('#8fd020'), bug: new THREE.Color(C.bug), fire: new THREE.Color('#ff7a1c'), ember: new THREE.Color('#d8480a'), hot: new THREE.Color('#ffdf7a'), toxic: new THREE.Color('#2fc060'), ice: new THREE.Color('#2f9fe0'), mark: new THREE.Color('#d0208a'), arc: new THREE.Color('#b070ff'), laser: new THREE.Color('#20e0c0') };

export interface Area { x0: number; y0: number; x1: number; y1: number }
export interface Ghost { type: BuildingType; x: number; y: number; ok: boolean; holds: Res }

export class Renderer {
  readonly camera = new THREE.PerspectiveCamera(35, 1, 1, 250);
  target = new THREE.Vector2();
  distance = 30;
  yaw = THREE.MathUtils.degToRad(DEFAULT_YAW);
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private map = new THREE.Group();
  private things = new THREE.Group();
  private grid!: THREE.LineSegments;
  private oreMeshes: { mesh: THREE.InstancedMesh; slots: { tile: number; pos: THREE.Vector3; rot: number; size: number }[]; seen: number[]; res: Res }[] = [];
  private bugs: Record<EnemyType, THREE.InstancedMesh>;
  /** Dirt pushed up by burrowers, health bars of the bigger creatures, and puddles of goo. */
  private mounds: THREE.InstancedMesh;
  private bars: THREE.InstancedMesh;
  private gooMesh: THREE.InstancedMesh;
  private bugViews = new Map<number, BugView>();
  private sparks: Spark[] = [];
  private sparkMesh: THREE.InstancedMesh;
  private shots: { from: THREE.Vector3; to: THREE.Vector3; born: number }[] = [];
  private tracers: THREE.LineSegments;
  private beams: Beam[] = [];
  private rings: Ring[] = [];
  private beamMesh: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private fireMesh: THREE.InstancedMesh;
  private shellMesh: THREE.InstancedMesh;
  private pips: THREE.InstancedMesh;
  /** Lines from drones to what they are repairing. */
  private welds: THREE.LineSegments;
  private range: THREE.LineLoop;
  private now = 0;
  private extraRange = 0;
  private beltStraight: THREE.InstancedMesh;
  private beltCorner: THREE.InstancedMesh;
  private beltSplit: THREE.InstancedMesh;
  private beltArrow: THREE.InstancedMesh;
  private beltPlan: THREE.InstancedMesh;
  private items: Record<Res, THREE.InstancedMesh>;
  private itemAt = new WeakMap<BeltItem, { x: number; y: number }>();
  /** Seconds since the last picture. */
  private frame = 0;
  private beltKey = '';
  private fields = new THREE.Group();
  private planPosts = new THREE.Group();
  private area = new THREE.Mesh(box(1, 0.06, 1), new THREE.MeshBasicMaterial({ color: C.bad, transparent: true, opacity: 0.32, depthWrite: false }));
  private drones = new Map<number, DroneView>();
  private buildings = new Map<number, BuildingView>();
  private ghosts = new Map<BuildingType, THREE.Group>();
  private routes: THREE.LineSegments;
  private outline: THREE.LineSegments;
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private still = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.gl.shadowMap.enabled = true;
    this.scene.background = new THREE.Color(C.dark);
    this.scene.add(this.map, this.things);
    this.scene.add(new THREE.HemisphereLight('#fff1fb', '#6b4470', 1.7));
    this.routes = new THREE.LineSegments(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthTest: false }));
    this.routes.frustumCulled = false;
    this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(box(1, 0.02, 1)),
      new THREE.LineBasicMaterial({ color: '#ffffff', depthTest: false }));
    this.outline.renderOrder = 5;
    const many = (g: THREE.BufferGeometry, m: THREE.Material, max: number, shadow = false) => {
      const mesh = new THREE.InstancedMesh(g, m, max);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.castShadow = shadow;
      this.scene.add(mesh);
      return mesh;
    };
    // Belt pieces are modelled running toward +x and turned into place.
    const tint = (g: THREE.BufferGeometry, color: string) => {
      const o = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), a = new Float32Array(o.attributes.position.count * 3);
      for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
      return o.setAttribute('color', new THREE.BufferAttribute(a, 3));
    };
    const bed = () => tint(box(1, 0.1, 1).translate(0, 0.05, 0), '#43334d');
    const rail = (z: number) => tint(box(1, 0.2, 0.1).translate(0, 0.1, z), '#d9cddb');
    this.beltStraight = many(mergeGeometries([bed(), rail(-0.45), rail(0.45)])!, M.bug, MAX_BELTS, true);
    // Corner: open toward +x and +z.
    this.beltCorner = many(mergeGeometries([bed(), rail(-0.45), tint(box(0.1, 0.2, 1).translate(-0.45, 0.1, 0), '#d9cddb'),
      tint(box(0.1, 0.2, 0.1).translate(0.45, 0.1, 0.45), '#d9cddb')])!, M.bug, MAX_BELTS, true);
    // Splitter: open on all sides, with a turntable in the middle.
    this.beltSplit = many(mergeGeometries([bed(), ...[-1, 1].flatMap((x) => [-1, 1].map((z) => tint(box(0.14, 0.26, 0.14).translate(x * 0.43, 0.13, z * 0.43), C.trim))),
      tint(cyl(0.34, 0.34, 0.03, 16).translate(0, 0.105, 0), '#6b5478')])!, M.bug, MAX_BELTS, true);
    const chevron = new THREE.Shape([[0.14, 0], [-0.04, 0.2], [-0.14, 0.2], [0.04, 0], [-0.14, -0.2], [-0.04, -0.2]].map(([x, y]) => new THREE.Vector2(x, y)));
    const arrow = new THREE.ShapeGeometry(chevron).rotateX(-Math.PI / 2).translate(0, 0.115, 0);
    this.beltArrow = many(arrow, new THREE.MeshBasicMaterial({ color: '#8d7896' }), MAX_BELTS * 2);
    this.beltPlan = many(mergeGeometries([box(0.9, 0.04, 0.9).toNonIndexed().translate(0, 0.14, 0),
      new THREE.ShapeGeometry(chevron).toNonIndexed().rotateX(-Math.PI / 2).scale(1.6, 1, 1.6).translate(0, 0.2, 0)])!,
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false }), MAX_BELTS);
    this.items = Object.fromEntries(RESOURCES.map((r) => [r, many(ITEM_SHAPE[r](), M[r], MAX_ITEMS, true)])) as typeof this.items;
    this.scene.add(this.fields, this.planPosts, this.area);
    this.bugs = Object.fromEntries(TYPES.map((t) => [t, many(bugGeometry(t), M.bug, 600, true)])) as typeof this.bugs;
    this.sparkMesh = new THREE.InstancedMesh(box(0.13, 0.13, 0.13), M.spark, 600);
    // Light is added to what is behind it, so fading to black fades it out.
    const light = () => new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    this.beamMesh = many(box(1, 1, 1), light(), 500);
    this.ringMesh = many(new THREE.RingGeometry(0.93, 1, 56).rotateX(-Math.PI / 2), light(), 80);
    this.fireMesh = many(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2), light(), EFFECTS.flame.groundMost);
    this.shellMesh = many(ITEM_SHAPE.shell().scale(1.6, 1.6, 1.6), M.shell, 60, true);
    this.mounds = many(new THREE.DodecahedronGeometry(0.36).scale(1, 0.55, 1), mat('#6b4a50', { roughness: 1 }), 200, true);
    this.bars = many(box(1, 0.03, 0.12), new THREE.MeshBasicMaterial(), 600);
    this.gooMesh = many(new THREE.CircleGeometry(1, 22).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8fbf2c', roughness: 0.15, transparent: true, opacity: 0.6, depthWrite: false }), 60);
    this.pips = many(new THREE.OctahedronGeometry(0.14), new THREE.MeshBasicMaterial(), 2400);
    for (const m of [this.beamMesh, this.ringMesh, this.fireMesh, this.shellMesh, this.pips, this.bars]) m.receiveShadow = false;
    this.tracers = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#fff3c4' }));
    for (const m of [this.sparkMesh, this.tracers]) m.frustumCulled = false;
    this.range = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 72 }, (_, i) => new THREE.Vector3(Math.cos((i / 72) * 6.2832), 0, Math.sin((i / 72) * 6.2832)))),
      new THREE.LineBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, opacity: 0.8 }));
    this.welds = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#c2f04a' }));
    this.welds.frustumCulled = false;
    this.scene.add(this.welds, this.routes, this.outline, this.sparkMesh, this.tracers, this.range);
  }

  /** Builds everything that only changes with a new map. */
  load(w: World) {
    const clear = (g: THREE.Group) => {
      g.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose(); });
      g.clear();
    };
    clear(this.map);
    clear(this.things);
    this.drones.clear();
    this.buildings.clear();
    this.ghosts.clear();
    this.bugViews.clear();
    this.beltKey = '';
    this.sparks = [];
    this.shots = [];
    this.beams = [];
    this.rings = [];
    const n = w.size, rand = rng(w.seed + 99);

    const sun = new THREE.DirectionalLight('#fff0dc', 2.6);
    sun.position.set(n / 2 - 22, 45, n / 2 - 14);
    sun.target.position.set(n / 2, 0, n / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 110 });
    sun.shadow.normalBias = 0.05;
    this.map.add(sun, sun.target);

    // Ground: slight per-tile colour variation painted into one texture, with darker soil under ore.
    const cv = document.createElement('canvas');
    cv.width = cv.height = n * 8;
    const g2 = cv.getContext('2d')!;
    const a = new THREE.Color(C.ground), b = new THREE.Color('#7a4f73'), soil = new THREE.Color('#55405f'), col = new THREE.Color();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const wave = 0.5 + 0.5 * Math.sin(x * 0.33 + w.seed) * Math.cos(y * 0.27 - w.seed);
      col.copy(a).lerp(b, wave * 0.8 + rand() * 0.2);
      if (w.oreMax[y * n + x]) col.lerp(soil, 0.75);
      g2.fillStyle = `#${col.getHexString()}`;
      g2.fillRect(x * 8, y * 8, 8, 8);
      if (rand() < 0.3) { g2.fillStyle = '#ffffff0d'; g2.fillRect(x * 8 + rand() * 6, y * 8 + rand() * 6, 2, 2); }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(n, n), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(n / 2, 0, n / 2);
    ground.receiveShadow = true;
    this.map.add(ground);

    const lines: number[] = [];
    for (let i = 0; i <= n; i++) lines.push(i, 0.02, 0, i, 0.02, n, 0, 0.02, i, n, 0.02, i);
    this.grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)),
      new THREE.LineBasicMaterial({ color: '#2a1730', transparent: true, opacity: 0.16 }));
    this.map.add(this.grid);

    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const rocks = w.rocks.flatMap((r, i) => (r ? [i] : []));
    const rockMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.6), M.rock, rocks.length);
    rocks.forEach((i, k) => {
      const s = 0.8 + rand() * 0.5;
      m4.compose(new THREE.Vector3((i % n) + 0.5, 0.2, Math.floor(i / n) + 0.5),
        q.setFromEuler(e.set(rand() * 3, rand() * 3, rand() * 3)), new THREE.Vector3(s, s * (0.8 + rand() * 0.7), s));
      rockMesh.setMatrixAt(k, m4);
    });
    rockMesh.castShadow = rockMesh.receiveShadow = true;
    this.map.add(rockMesh);

    // Red crystals are taller and thinner than blue, so shape tells them apart as well as colour.
    this.oreMeshes = (['blue', 'red'] as Res[]).map((res) => {
      const slots: (typeof this.oreMeshes)[number]['slots'] = [];
      w.oreMax.forEach((max, tile) => {
        if (!max || !!w.red[tile] !== (res === 'red')) return;
        for (let k = 0; k < 3; k++) {
          const ang = (k / 3) * 6.28 + rand() * 1.5;
          slots.push({
            tile, rot: rand() * 6, size: 0.65 + rand() * 0.5,
            pos: new THREE.Vector3((tile % n) + 0.5 + Math.cos(ang) * 0.25, 0.12, Math.floor(tile / n) + 0.5 + Math.sin(ang) * 0.25),
          });
        }
      });
      const mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.26), M[res], slots.length);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.map.add(mesh);
      return { mesh, slots, seen: [], res };
    });
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Remembers positions before a tick, so frames can glide between ticks. */
  beforeStep(w: World) {
    for (const d of w.drones) {
      const v = this.drones.get(d.id);
      if (v) { v.px = d.x; v.py = d.y; }
    }
    for (const b of w.belts) for (const i of b.items) this.itemAt.set(i, this.itemSpot(w, b.tile, b.dir, i));
    for (const e of w.enemies) {
      const v = this.bugViews.get(e.id);
      if (v) { v.px = e.x; v.py = e.y; }
    }
  }

  placeCamera(size: number) {
    this.distance = Math.min(75, Math.max(12, this.distance));
    this.target.x = Math.min(size, Math.max(0, this.target.x));
    this.target.y = Math.min(size, Math.max(0, this.target.y));
    const back = Math.sin(TILT) * this.distance;
    this.camera.position.set(this.target.x + Math.sin(this.yaw) * back, Math.cos(TILT) * this.distance, this.target.y + Math.cos(this.yaw) * back);
    this.camera.lookAt(this.target.x, 0, this.target.y);
    this.camera.updateMatrixWorld();
  }

  /** Turns a screen direction (right, down) into a ground direction. */
  toGround(right: number, down: number) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return { x: right * c + down * s, y: down * c - right * s };
  }

  /** Turns a ground direction into a screen direction (right, down). */
  toView(x: number, y: number) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return { x: x * c - y * s, y: x * s + y * c };
  }

  private faces?: Partial<Record<EnemyType, string>>;
  /** A small picture of every creature, drawn once. */
  portraits(): Partial<Record<EnemyType, string>> {
    if (this.faces) return this.faces;
    const px = 168, gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), scene = new THREE.Scene();
    gl.setPixelRatio(1);
    gl.setSize(px, px, false);
    const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 20), sun = new THREE.DirectionalLight('#fff0dc', 2.8);
    cam.position.set(-1.6, 1.8, -2.3);
    cam.lookAt(0, 0.32, 0);
    sun.position.set(-2, 5, -3);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), M.bug);
    scene.add(new THREE.HemisphereLight('#fff1fb', '#6b4470', 1.9), sun, mesh);
    this.faces = {};
    for (const t of TYPES) {
      mesh.geometry = this.bugs[t].geometry.clone();
      gl.render(scene, cam);
      this.faces[t] = gl.domElement.toDataURL();
      mesh.geometry.dispose();
    }
    gl.dispose();
    gl.forceContextLoss();
    return this.faces;
  }

  /** Shows the shots and deaths a tick produced. */
  effects(events: GameEvent[]) {
    for (const e of events) {
      if (e.type === 'shot') {
        const v = this.buildings.get(e.turret);
        if (!v) continue;
        const p = v.g.position;
        v.aim = Math.atan2(p.x - e.x, p.z - e.y);
        const kind = BUILDINGS[v.type].turret!.kind, raise = Math.max(0, v.lift);
        const muzzle = (out: number) => new THREE.Vector3(p.x - Math.sin(v.aim) * out, (v.head?.position.y ?? 0.5) + raise, p.z - Math.cos(v.aim) * out);
        const hit = new THREE.Vector3(e.x, 0.3, e.y);
        if (kind === 'gun') this.shots.push({ from: muzzle(0.7), to: hit, born: this.now });
        if (kind === 'flame') {
          const from = muzzle(0.6), d = Math.hypot(e.x - from.x, e.y - from.z);
          for (let i = 0; i < 9; i++) {
            const a = v.aim + (Math.random() - 0.5) * 0.9, go = (Math.max(1.2, d) * (0.7 + Math.random() * 0.5)) / 0.4;
            this.spark(from, -Math.sin(a) * go, 0.3 + Math.random(), -Math.cos(a) * go, i % 3 ? HUE.fire : HUE.hot, 0.4, 2);
          }
        }
        if (kind === 'venom') {
          this.beams.push({ from: muzzle(0.6), to: hit, width: 0.12, color: HUE.toxic, born: this.now, life: 0.18 });
          this.rings.push({ x: e.x, y: e.y, reach: EFFECTS.venom.splash, color: HUE.toxic, born: this.now });
        }
        if (kind === 'frost' || kind === 'beacon') this.rings.push({ x: p.x, y: p.z, reach: BUILDINGS[v.type].turret!.range + this.extraRange, color: kind === 'frost' ? HUE.ice : HUE.mark, born: this.now });
        if (kind === 'laser') this.beams.push({ from: muzzle(1), to: new THREE.Vector3(e.x, 0.35, e.y), width: 0.16, color: HUE.laser, born: this.now, life: 0.14 });
        if (kind === 'arc') {
          let from = new THREE.Vector3(p.x, 1.25 + raise, p.z);
          for (const h of e.hits ?? []) {
            const to = new THREE.Vector3(h.x, 0.35, h.y);
            // Each jump is drawn as a few crooked pieces.
            let last = from;
            for (let k = 1; k <= 4; k++) {
              const next = from.clone().lerp(to, k / 4);
              if (k < 4) next.add(new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(0.6));
              this.beams.push({ from: last, to: next, width: 0.07, color: HUE.arc, born: this.now, life: 0.22 });
              last = next;
            }
            from = to;
          }
        }
      }
      if (e.type === 'spit') {
        const from = new THREE.Vector3(e.fromX, 0.8, e.fromY), to = new THREE.Vector3(e.x, 0.5, e.y), mid = from.clone().lerp(to, 0.5).setY(2.4);
        this.beams.push({ from, to: mid, width: 0.1, color: HUE.acid, born: this.now, life: 0.3 }, { from: mid, to, width: 0.1, color: HUE.acid, born: this.now, life: 0.3 });
        for (let i = 0; i < 5; i++) this.spark({ x: e.x, y: 0.6, z: e.y }, (Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3, HUE.acid, 0.4);
      }
      if (e.type === 'blast') {
        const color = e.kind === 'shell' ? HUE.fire : e.kind === 'goo' ? HUE.acid : HUE.toxic;
        this.rings.push({ x: e.x, y: e.y, reach: e.reach, color, born: this.now });
        for (let i = 0; i < 16; i++) {
          const a = Math.random() * 6.28, go = e.reach * (0.8 + Math.random() * 1.4);
          this.spark({ x: e.x, y: 0.3, z: e.y }, Math.cos(a) * go, 1.5 + Math.random() * 3, Math.sin(a) * go, i % 3 ? color : HUE.hot, 0.55);
        }
      }
      if (e.type === 'killed' || e.type === 'destroyed' || e.type === 'belt-cut') {
        const n = e.type === 'destroyed' ? 24 : 7;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * 6.28, s = 1 + Math.random() * 2.5;
          this.spark({ x: e.x, y: 0.4, z: e.y }, Math.cos(a) * s, 2 + Math.random() * 3, Math.sin(a) * s, e.type === 'killed' ? new THREE.Color(SKIN[e.enemy][0]) : HUE.bug);
        }
      }
    }
  }

  private spark(p: { x: number; y: number; z: number }, vx: number, vy: number, vz: number, color: THREE.Color, life = 0.6, fall = 7) {
    if (this.sparks.length < 600) this.sparks.push({ x: p.x, y: p.y, z: p.z, vx, vy, vz, born: this.now, color, life, fall });
  }

  /** Point on the ground under a screen position. */
  groundAt(sx: number, sy: number): { x: number; y: number } {
    this.ray.setFromCamera(new THREE.Vector2((sx / innerWidth) * 2 - 1, 1 - (sy / innerHeight) * 2), this.camera);
    const p = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3()) ?? new THREE.Vector3();
    return { x: p.x, y: p.z };
  }

  toScreen(x: number, y: number, height = 0): { x: number; y: number } {
    const v = new THREE.Vector3(x, height, y).project(this.camera);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
  }

  droneOnScreen(d: Drone) {
    const v = this.drones.get(d.id);
    return this.toScreen(v?.x ?? d.x, v?.y ?? d.y, v?.h ?? HOVER);
  }

  draw(w: World, alpha: number, time: number, selected: Set<number>, selectedBuilding: number | null, ghost: Ghost | null, plan: { tile: number; dir: Dir }[] | null, planOk: boolean, selectedBelt: number | null,
    wall: { points: number[]; ok: boolean } | null, area: Area | null) {
    this.frame = Math.min(0.1, Math.max(0, time - this.now));
    this.now = time;
    this.placeCamera(w.size);
    this.drawOre(w);
    this.drawBelts(w, alpha, plan, planOk);
    this.drawShields(w, wall);
    this.drawArea(w, area);
    this.drawBugs(w, alpha);
    this.extraRange = bonus(w).range;
    this.drawEffects(w, alpha);
    for (const b of w.buildings) this.drawBuilding(w, b);
    for (const [id, v] of this.buildings) {
      if (!getBuilding(w, id)) { this.things.remove(v.g); this.buildings.delete(id); }
    }
    const lines: number[] = [];
    for (const d of w.drones) this.drawDrone(w, d, alpha, time, selected.has(d.id), lines);
    const weld: number[] = [];
    for (const d of w.drones) {
      const v = this.drones.get(d.id);
      if (d.status !== 'repairing' || !v) continue;
      // Flickers around the spot under the drone.
      for (let k = 0; k < 3; k++) {
        const a = this.still.matches ? k * 2 : this.now * 9 + k * 2.1 + d.id;
        weld.push(v.x, v.h - 0.1, v.y, v.x + Math.cos(a) * 0.35, 0.55, v.y + Math.sin(a * 1.3) * 0.35);
      }
    }
    this.welds.geometry.dispose();
    this.welds.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(weld, 3));
    this.routes.geometry.dispose();
    this.routes.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));

    (this.grid.material as THREE.LineBasicMaterial).opacity = ghost || plan || wall || area ? 0.5 : 0.16;
    for (const g of this.ghosts.values()) g.visible = false;
    if (ghost) {
      let g = this.ghosts.get(ghost.type);
      if (!g) { g = MODELS[ghost.type](); this.ghosts.set(ghost.type, g); this.things.add(g); }
      const c = centre(ghost);
      g.visible = true;
      const { w: gw, h: gh } = BUILDINGS[ghost.type];
      const over = w.belts.some((t) => { const x = (t.tile % w.size) - ghost.x, y = Math.floor(t.tile / w.size) - ghost.y; return x >= 0 && y >= 0 && x < gw && y < gh; });
      g.position.set(c.x, over && passesUnder(ghost.type) ? LIFT : 0.03, c.y);
      this.paint(g, ghost.ok ? M.ghostOk : M.ghostBad);
      // A depot shows its ore colour in solid, so blue and red cannot be confused.
      if (ghost.ok && ghost.type === 'depot') {
        g.traverse((o) => { if (o instanceof THREE.Mesh && (o.name === 'fill' || o.name === 'sign')) o.material = M[ghost.holds]; });
      }
    }
    const sel = selectedBuilding === null ? undefined : getBuilding(w, selectedBuilding);
    const onBelt = !ghost && !sel && selectedBelt !== null;
    this.outline.visible = !!(ghost || sel || onBelt);
    if (onBelt) {
      this.outline.position.set((selectedBelt % w.size) + 0.5, 0.25, Math.floor(selectedBelt / w.size) + 0.5);
      this.outline.scale.set(1.05, 1, 1.05);
    }
    const o = ghost ?? sel;
    this.range.visible = !!o && !!BUILDINGS[o.type].turret;
    if (o) {
      const c = centre(o), def = BUILDINGS[o.type];
      if (def.turret) {
        this.range.position.set(c.x, 0.06, c.y);
        this.range.scale.setScalar(reach(w, o.type));
      }
      this.outline.position.set(c.x, 0.05, c.y);
      this.outline.scale.set(def.w + 0.15, 1, def.h + 0.15);
    }
    this.gl.render(this.scene, this.camera);
  }

  private paint(g: THREE.Group, m: THREE.Material) {
    g.traverse((o) => { if (o instanceof THREE.Mesh) { o.material = m; o.castShadow = o.receiveShadow = false; } });
  }

  /** Where an item sits: in from one side to the middle, then out toward the belt's direction. */
  private itemSpot(w: World, tile: number, dir: Dir, i: BeltItem) {
    const x = (tile % w.size) + 0.5, y = Math.floor(tile / w.size) + 0.5, t = i.at;
    const d = t < 0.5 ? i.from : i.to ?? dir, k = Math.abs(t - 0.5);
    return { x: x + DX[d] * k, y: y + DY[d] * k };
  }

  private drawBelts(w: World, alpha: number, plan: { tile: number; dir: Dir }[] | null, planOk: boolean) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const spot = (tile: number) => at.set((tile % w.size) + 0.5, 0, Math.floor(tile / w.size) + 0.5);
    const facing = (d: Dir) => q.setFromAxisAngle(up, -d * Math.PI / 2);
    const key = `${w.beltRev}:${w.belts.length}`;
    if (key !== this.beltKey) {
      this.beltKey = key;
      let s = 0, c = 0, x = 0;
      for (const b of w.belts) {
        const side = inlet(w, b);
        if (b.split) { this.beltSplit.setMatrixAt(x++, m4.compose(spot(b.tile), facing(0), one)); continue; }
        if (side === opposite(b.dir)) this.beltStraight.setMatrixAt(s++, m4.compose(spot(b.tile), facing(b.dir), one));
        else {
          // The corner piece joins +x and +z. Turn it so those two sides are the way in and the way out.
          const turn = ((side + 1) % 4 === b.dir ? side : b.dir) as Dir;
          this.beltCorner.setMatrixAt(c++, m4.compose(spot(b.tile), facing(turn), one));
        }
      }
      this.beltStraight.count = s;
      this.beltCorner.count = c;
      this.beltSplit.count = x;
      this.beltSplit.instanceMatrix.needsUpdate = true;
      this.beltStraight.instanceMatrix.needsUpdate = this.beltCorner.instanceMatrix.needsUpdate = true;
    }
    // Arrows slide along with the belt while the game runs.
    const phase = this.still.matches ? 0.5 : (((w.tick + alpha) / 20) * 2 * bonus(w).belt) % 1;
    let k = 0;
    const arrow = (b: { tile: number }, dir: Dir, from: Dir, t: number) => {
      if (k >= MAX_BELTS * 2) return;
      const p = this.itemSpot(w, b.tile, dir, { res: 'blue', at: t, from });
      this.beltArrow.setMatrixAt(k++, m4.compose(at.set(p.x, 0.02, p.y), facing(t < 0.5 ? opposite(from) : dir), one));
    };
    for (const b of w.belts) {
      // A splitter shows one arrow for each way out.
      if (b.split) for (const d of waysOut(b)) arrow(b, d, opposite(d), 0.8);
      else arrow(b, b.dir, inlet(w, b), phase);
    }
    this.beltArrow.count = k;
    this.beltArrow.instanceMatrix.needsUpdate = true;

    const n = amounts();
    q.identity();
    for (const b of w.belts) for (const i of b.items) {
      if (n[i.res] >= MAX_ITEMS) continue;
      const now = this.itemSpot(w, b.tile, b.dir, i), was = this.itemAt.get(i) ?? now;
      this.items[i.res].setMatrixAt(n[i.res]++, m4.makeTranslation(was.x + (now.x - was.x) * alpha, 0.29, was.y + (now.y - was.y) * alpha));
    }
    for (const r of RESOURCES) { this.items[r].count = n[r]; this.items[r].instanceMatrix.needsUpdate = true; }

    (this.beltPlan.material as THREE.MeshBasicMaterial).color.set(planOk ? '#8fd0ff' : C.bad);
    plan?.forEach((b, k) => this.beltPlan.setMatrixAt(k, m4.compose(spot(b.tile), facing(b.dir), one)));
    this.beltPlan.count = plan?.length ?? 0;
    this.beltPlan.instanceMatrix.needsUpdate = true;
  }

  /** Shields glow blue-green and turn red as their pylons weaken. Unfinished ones show as a thin line. */
  private drawShields(w: World, plan: { points: number[]; ok: boolean } | null) {
    const list = shields(w);
    while (this.fields.children.length < list.length) {
      const m = new THREE.Mesh(box(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.renderOrder = 4;
      this.fields.add(m);
    }
    this.fields.children.forEach((o, i) => {
      const s = list[i], m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      m.visible = !!s;
      if (!s) return;
      const [p, q] = pylons(w, s), up = isUp(w, s), a = centre(p), b = centre(q);
      const health = Math.min(p.hp / BUILDINGS.pylon.hp, q.hp / BUILDINGS.pylon.hp), struck = w.tick - Math.max(p.hurt, q.hurt) < 6;
      const height = up ? 1.15 : 0.06;
      m.position.set((a.x + b.x) / 2, height / 2 + 0.05, (a.y + b.y) / 2);
      m.scale.set(Math.hypot(a.x - b.x, a.y - b.y), height, 0.1);
      m.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
      m.material.color.set(C.bad).lerp(new THREE.Color(C.shield), up ? health : 1);
      m.material.opacity = struck ? 0.75 : 0.42 + (this.still.matches ? 0 : Math.sin(this.now * 2.5 + i) * 0.06);
    });
    const spots = plan?.points ?? [], n = w.size;
    while (this.planPosts.children.length < spots.length * 2) {
      const k = this.planPosts.children.length;
      this.planPosts.add(new THREE.Mesh(k % 2 ? box(1, 0.7, 1) : cyl(0.3, 0.42, 1.2, 6), M.ghostOk));
    }
    this.planPosts.children.forEach((o, k) => {
      const i = k >> 1, t = spots[i], next = spots[i + 1], m = o as THREE.Mesh;
      m.visible = t !== undefined && (k % 2 === 0 || next !== undefined);
      if (!m.visible) return;
      m.material = plan!.ok ? M.ghostOk : M.ghostBad;
      const x = (t % n) + 0.5, y = Math.floor(t / n) + 0.5;
      if (k % 2 === 0) { m.position.set(x, 0.6, y); return; }
      const dx = (next % n) + 0.5 - x, dy = Math.floor(next / n) + 0.5 - y;
      m.position.set(x + dx / 2, 0.4, y + dy / 2);
      m.scale.set(Math.hypot(dx, dy), 1, 0.08);
      m.rotation.y = -Math.atan2(dy, dx);
    });
  }

  private marked: THREE.Group[] = [];
  /** The remove tool's area, with everything that would go shown in red. */
  private drawArea(w: World, a: Area | null) {
    this.area.visible = !!a;
    for (const g of this.marked) g.visible = false;
    if (!a) return;
    this.area.position.set((a.x0 + a.x1 + 1) / 2, 0.3, (a.y0 + a.y1 + 1) / 2);
    this.area.scale.set(a.x1 - a.x0 + 1, 1, a.y1 - a.y0 + 1);
    for (const b of inArea(w, a.x0, a.y0, a.x1, a.y1)) {
      const v = this.buildings.get(b.id);
      if (!v) continue;
      if (!v.doomed) { v.doomed = MODELS[b.type](); v.doomed.scale.setScalar(1.04); this.paint(v.doomed, M.ghostBad); v.g.add(v.doomed); }
      v.doomed.visible = true;
      this.marked.push(v.doomed);
    }
    this.marked = this.marked.filter((g) => g.visible);
  }

  private drawBugs(w: World, alpha: number) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), size = new THREE.Vector3();
    const alive = new Set<number>();
    const n = Object.fromEntries(TYPES.map((t) => [t, 0])) as Record<EnemyType, number>, tint = new THREE.Color();
    let pip = 0, dirt = 0, bar = 0;
    for (const e of w.enemies) {
      const type = e.type ?? 'crawler', def = ENEMIES[type], mesh = this.bugs[type], big = def.size;
      if (n[type] >= 600) continue;
      alive.add(e.id);
      let v = this.bugViews.get(e.id);
      if (!v) this.bugViews.set(e.id, v = { x: e.x, y: e.y, px: e.x, py: e.y, turn: 0 });
      const dx = e.x - v.px, dy = e.y - v.py;
      if (Math.abs(dx) + Math.abs(dy) > 0.005) {
        const t = Math.atan2(-dx, -dy) - v.turn;
        v.turn += Math.atan2(Math.sin(t), Math.cos(t)) * 0.2;
      }
      v.x = v.px + dx * alpha;
      v.y = v.py + dy * alpha;
      const hop = this.still.matches ? 0 : Math.abs(Math.sin(this.now * 9 + e.id)) * 0.06;
      if (e.under) {
        if (dirt < 200) this.mounds.setMatrixAt(dirt++, m4.compose(at.set(v.x, 0.05, v.y), q.setFromAxisAngle(up, v.turn), one));
        if (!this.still.matches && Math.random() < this.frame * 12) this.spark({ x: v.x, y: 0.2, z: v.y }, Math.random() - 0.5, 1.5, Math.random() - 0.5, HUE.dirt, 0.4);
        continue;
      }
      // Ordinary crawlers turn orange. Others keep their own colours, so you can tell them apart.
      mesh.setColorAt(n[type], e.chill ? COLD_BUG : e.target !== undefined && type === 'crawler' ? ANGRY_BUG : CALM_BUG);
      mesh.setMatrixAt(n[type]++, m4.compose(at.set(v.x, hop, v.y), q.setFromAxisAngle(up, v.turn), size.setScalar(big)));
      if (def.hp >= 60 && e.hp < def.hp && bar < 598) {
        const len = 0.5 * big, share = e.hp / def.hp, shift = this.toGround((-len * (1 - share)) / 2, 0), top = 0.85 * big + 0.15;
        q.setFromAxisAngle(up, this.yaw);
        this.bars.setColorAt(bar, tint.set('#1a0d1f'));
        this.bars.setMatrixAt(bar++, m4.compose(at.set(v.x, top, v.y), q, size.set(len + 0.06, 1, 1.4)));
        this.bars.setColorAt(bar, tint.set('#ff5468'));
        this.bars.setMatrixAt(bar++, m4.compose(at.set(v.x + shift.x, top + 0.02, v.y + shift.y), q, size.set(len * share, 1, 1)));
      }
      // A coloured gem over the creature for each thing it suffers from.
      const on = PIPS.filter(([key]) => e[key]);
      on.forEach(([, color], i) => {
        const side = this.toGround((i - (on.length - 1) / 2) * 0.3, 0);
        this.pips.setColorAt(pip, color);
        this.pips.setMatrixAt(pip++, m4.makeTranslation(v.x + side.x, 0.65 * big + (def.hp >= 60 ? 0.5 : 0.2), v.y + side.y));
      });
    }
    for (const [m, count] of [...TYPES.map((t) => [this.bugs[t], n[t]] as const), [this.mounds, dirt] as const, [this.bars, bar] as const]) {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.pips.count = pip;
    this.pips.instanceMatrix.needsUpdate = true;
    if (this.pips.instanceColor) this.pips.instanceColor.needsUpdate = true;
    for (const id of this.bugViews.keys()) if (!alive.has(id)) this.bugViews.delete(id);
  }

  private drawEffects(w: World, alpha: number) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3(), color = new THREE.Color(), along = new THREE.Vector3(1, 0, 0);
    const done = (m: THREE.InstancedMesh, count: number) => {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    };
    // Burning ground flickers and throws off a few sparks.
    w.fires.slice(0, EFFECTS.flame.groundMost).forEach((f, k) => {
      const calm = this.still.matches, wave = calm ? 0.8 : 0.7 + Math.sin(this.now * 13 + k * 2) * 0.15, left = Math.min(1, f.left / TICKS_PER_SECOND);
      this.fireMesh.setColorAt(k, color.copy(HUE.ember).multiplyScalar(wave * left));
      this.fireMesh.setMatrixAt(k, m4.compose(at.set(f.x, 0.05, f.y), q.identity(), size.setScalar(EFFECTS.flame.groundReach * wave)));
      if (!calm && Math.random() < this.frame * 14) {
        const a = Math.random() * 6.28, d = Math.random() * 0.6;
        this.spark({ x: f.x + Math.cos(a) * d, y: 0.1, z: f.y + Math.sin(a) * d }, 0, 1.6 + Math.random(), 0, Math.random() < 0.4 ? HUE.hot : HUE.fire, 0.5, 0);
      }
    });
    done(this.fireMesh, Math.min(w.fires.length, EFFECTS.flame.groundMost));

    w.goo.slice(0, 60).forEach((g, k) => {
      const age = ENEMY.goo.seconds * TICKS_PER_SECOND - g.left;
      this.gooMesh.setMatrixAt(k, m4.compose(at.set(g.x, 0.07 + k * 0.001, g.y), q.identity(), size.setScalar(ENEMY.goo.reach * Math.min(1, 0.3 + age / 8, g.left / 20))));
    });
    done(this.gooMesh, Math.min(60, w.goo.length));

    let n = 0;
    for (const s of w.shells) {
      const from = this.buildings.get(s.turret)?.g.position;
      if (!from || n >= 60) continue;
      const total = EFFECTS.mortar.flight * TICKS_PER_SECOND, t = Math.min(1, Math.max(0, 1 - (s.left - alpha) / total));
      const x = from.x + (s.x - from.x) * t, z = from.z + (s.y - from.z) * t;
      this.shellMesh.setMatrixAt(n++, m4.makeTranslation(x, 1 + Math.sin(t * Math.PI) * 4 - t * 0.8, z));
    }
    done(this.shellMesh, n);

    this.sparks = this.sparks.filter((s) => this.now - s.born < s.life);
    this.sparks.forEach((s, k) => {
      const t = this.now - s.born, big = 1 - t / s.life;
      m4.makeScale(big, big, big).setPosition(s.x + s.vx * t, Math.max(0.05, s.y + s.vy * t - s.fall * t * t), s.z + s.vz * t);
      this.sparkMesh.setMatrixAt(k, m4);
      this.sparkMesh.setColorAt(k, s.color);
    });
    done(this.sparkMesh, this.sparks.length);

    this.beams = this.beams.filter((b) => this.now - b.born < b.life).slice(-500);
    this.beams.forEach((b, k) => {
      const len = b.from.distanceTo(b.to) || 0.01, fade = 1 - (this.now - b.born) / b.life;
      q.setFromUnitVectors(along, size.subVectors(b.to, b.from).divideScalar(len));
      this.beamMesh.setColorAt(k, color.copy(b.color).multiplyScalar(0.3 + fade * 0.7));
      this.beamMesh.setMatrixAt(k, m4.compose(at.addVectors(b.from, b.to).multiplyScalar(0.5), q, size.set(len, b.width, b.width)));
    });
    done(this.beamMesh, this.beams.length);

    this.rings = this.rings.filter((o) => this.now - o.born < RING_LIFE).slice(-80);
    this.rings.forEach((o, k) => {
      const t = (this.now - o.born) / RING_LIFE;
      this.ringMesh.setColorAt(k, color.copy(o.color).multiplyScalar((1 - t) * 0.8));
      this.ringMesh.setMatrixAt(k, m4.compose(at.set(o.x, 0.12, o.y), q.identity(), size.setScalar(o.reach * (0.25 + 0.75 * Math.sqrt(t)))));
    });
    done(this.ringMesh, this.rings.length);

    this.shots = this.shots.filter((s) => this.now - s.born < 0.09);
    this.tracers.geometry.dispose();
    this.tracers.geometry = new THREE.BufferGeometry().setFromPoints(this.shots.flatMap((s) => [s.from, s.to]));
    this.tracers.visible = this.shots.length > 0;
  }

  private drawOre(w: World) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3();
    for (const { mesh, slots, seen, res } of this.oreMeshes) {
      let changed = false;
      slots.forEach((o, k) => {
        // Crystals under a belt are flattened, but still there to dig.
        const left = beltAt(w, o.tile) ? 0 : w.ore[o.tile];
        if (seen[k] === left) return;
        seen[k] = left;
        changed = true;
        const f = left > 0 ? (0.45 + 0.55 * (left / w.oreMax[o.tile])) * o.size : 0;
        const wide = res === 'red' ? f * 0.7 : f;
        mesh.setMatrixAt(k, m4.compose(o.pos, q.setFromAxisAngle(up, o.rot), s.set(wide, f * (res === 'red' ? 2.9 : 1.9), wide)));
      });
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * A turret with a belt underneath stands on a housing with a gap where the belt runs in and out.
   * It rises when the belt arrives and settles back on the ground when the belt goes.
   */
  private drawHousing(w: World, b: Building, v: BuildingView) {
    const open = [...openings(w, b.id)], key = open.join(), goal = open.length ? LIFT : 0;
    // Already raised when first seen, for example after loading a save.
    if (v.lift < 0 || this.still.matches) v.lift = goal;
    else v.lift += Math.sign(goal - v.lift) * Math.min(Math.abs(goal - v.lift), this.frame * LIFT / 0.35);
    if (open.length && v.housingKey !== key) {
      if (v.housing) { v.g.remove(v.housing); v.housing.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); }
      v.housingKey = key;
      const { w: bw, h: bh } = BUILDINGS[b.type], g = v.housing = new THREE.Group();
      part(g, box(bw - 0.04, 0.1, bh - 0.04), M.grey, 0, LIFT - 0.05);
      for (const x of [-1, 1]) for (const y of [-1, 1]) part(g, box(0.14, LIFT - 0.1, 0.14), M.deep, x * (bw / 2 - 0.09), (LIFT - 0.1) / 2, y * (bh / 2 - 0.09));
      // Walls on every side the belt does not use.
      for (let x = 0; x < bw; x++) for (let y = 0; y < bh; y++) for (let s = 0; s < 4; s++) {
        const ox = x + DX[s], oy = y + DY[s];
        if ((ox >= 0 && oy >= 0 && ox < bw && oy < bh) || open.includes(`${(b.y + y) * w.size + b.x + x}:${s}`)) continue;
        part(g, box(DX[s] ? 0.08 : 0.8, LIFT - 0.1, DX[s] ? 0.8 : 0.08), M.white, x + 0.5 - bw / 2 + DX[s] * 0.44, (LIFT - 0.1) / 2, y + 0.5 - bh / 2 + DY[s] * 0.44);
      }
      v.g.add(g);
    }
    if (v.housing) {
      v.housing.visible = v.lift > 0.01;
      v.housing.scale.y = Math.max(0.01, v.lift / LIFT);
    }
    v.model.position.y = v.ghost.position.y = v.lift;
    if (v.doomed) v.doomed.position.y = v.lift;
  }

  private drawBuilding(w: World, b: Building) {
    let v = this.buildings.get(b.id);
    if (!v) {
      const g = new THREE.Group(), model = MODELS[b.type](), ghost = MODELS[b.type](), c = centre(b);
      this.paint(ghost, M.site);
      g.position.set(c.x, 0, c.y);
      g.add(model, ghost);
      this.things.add(g);
      const signs: THREE.Mesh[] = [], glow: THREE.Object3D[] = [];
      model.traverse((o) => { if (o.name === 'sign') signs.push(o as THREE.Mesh); if (o.name === 'glow') glow.push(o); });
      v = { type: b.type, g, model, ghost, signs, glow, aim: 0, lift: b.done ? -1 : 0, fill: model.getObjectByName('fill') as THREE.Mesh | undefined, head: model.getObjectByName('head') };
      this.buildings.set(b.id, v);
    }
    if (passesUnder(b.type)) this.drawHousing(w, b, v);
    const def = BUILDINGS[b.type];
    v.ghost.visible = !b.done;
    v.model.visible = b.done || sum(b.delivered) > 0;
    v.model.scale.y = b.done ? 1 : Math.max(0.05, sum(b.delivered) / sum(def.cost));
    for (const o of v.glow) o.visible = b.timer > 0;
    if (v.head) {
      const t = v.aim - v.head.rotation.y;
      v.head.rotation.y += Math.atan2(Math.sin(t), Math.cos(t)) * 0.35;
    }
    const shows = recipeOf(b)?.to ?? b.holds;
    if (v.signs.length && v.holds !== shows) {
      v.holds = shows;
      for (const m of v.signs) m.material = M[shows];
    }
    if (v.fill) {
      // While old contents are moved out, the heap still shows those.
      const heap = leftovers(b)[0] ?? b.holds;
      if (v.heap !== heap) { v.heap = heap; v.fill.material = M[heap]; }
      const f = isStore(b) ? b.ore[heap] / def.storage[heap] : 0;
      v.fill.visible = f > 0;
      v.fill.scale.y = Math.max(0.02, f);
      v.fill.position.y = 0.2 + 0.3 * f;
    }
  }

  private drawDrone(w: World, d: Drone, alpha: number, time: number, selected: boolean, lines: number[]) {
    let v = this.drones.get(d.id);
    if (!v) {
      const g = droneModel();
      this.things.add(g);
      v = { g, cargo: g.getObjectByName('cargo') as THREE.Mesh, ring: g.getObjectByName('ring')!, px: d.x, py: d.y, x: d.x, y: d.y, h: HOVER };
      this.drones.set(d.id, v);
    }
    const x = v.px + (d.x - v.px) * alpha, y = v.py + (d.y - v.py) * alpha;
    const dx = d.x - v.px, dy = d.y - v.py;
    if (Math.abs(dx) + Math.abs(dy) > 0.01) {
      const turn = Math.atan2(-dx, -dy) - v.g.rotation.y;
      v.g.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.2;
    }
    const goal = d.status === 'mining' ? 0.85 : HOVER;
    v.h += (goal - v.h) * 0.12;
    const bob = this.still.matches ? 0 : Math.sin(time * 3 + d.id) * 0.05;
    v.x = x;
    v.y = y;
    v.g.position.set(x, v.h + bob, y);
    v.cargo.visible = d.cargo > 0;
    if (v.cargo.material !== M[d.cargoType]) {
      v.cargo.material = M[d.cargoType];
      v.cargo.geometry = CARGO[d.cargoType] ??= ITEM_SHAPE[d.cargoType]().scale(1.25, 1.25, 1.25);
    }
    v.cargo.scale.setScalar(0.6 + d.cargo * 0.15);
    v.ring.visible = selected;
    if (!selected || !d.job) return;
    const j = d.job;
    let to: { x: number; y: number } | undefined;
    if (j.kind === 'move') to = j;
    else if (j.kind === 'mine') to = { x: (j.tile % w.size) + 0.5, y: Math.floor(j.tile / w.size) + 0.5 };
    else {
      const b = getBuilding(w, j.kind === 'build' ? j.site : j.kind === 'supply' || j.kind === 'refill' ? j.turret : j.kind === 'feed' ? j.machine : j.kind === 'clear' ? j.depot : j.kind === 'repair' ? j.building : j.from);
      if (b) to = centre(b);
    }
    if (to) lines.push(x, v.h, y, to.x, 0.2, to.y);
  }

  /** Text shown under buildings. `health` is 0 to 1. */
  labels(w: World): { id: number; text: string; warn: boolean; health: number; meter?: number; good?: number; making?: boolean; tone?: string; x: number; y: number }[] {
    // The end of a line that leads nowhere gets a note, since it will not carry anything.
    const loose = w.belts.filter((b) => !destination(w, b) && !beltAt(w, b.tile + DX[b.dir] + DY[b.dir] * w.size)).map((b) => ({
      id: -1 - b.tile, text: 'Leads nowhere', warn: true, health: 1,
      ...this.toScreen((b.tile % w.size) + 0.5, Math.floor(b.tile / w.size) + 0.9),
    }));
    return loose.concat(w.buildings.flatMap((b) => {
      const c = centre(b), def = BUILDINGS[b.type], health = b.hp / def.hp;
      let text = '', warn = false, meter: number | undefined, good: number | undefined;
      const craft = craftProgress(w, b);
      if (!b.done) {
        const left = RESOURCES.filter((r) => b.delivered[r] < def.cost[r]);
        warn = crewOf(w, b.id) === 0;
        text = warn ? 'Needs a drone' : left.map((r) => `${b.delivered[r]}/${def.cost[r]} ${NOUN[r]}`).join(', ');
      } else if (def.turret) {
        meter = b.ammo / maxShots(w, b);
        if (def.turret.kind === 'gun') good = b.good / maxShots(w, b);
        warn = meter < 0.2;
        text = `${b.ammo}/${maxShots(w, b)}`;
      } else if (b.type === 'core') text = `${b.ore.blue} blue, ${b.ore.red} red`;
      else if (def.makes) {
        const { needs, to, toCount } = recipeOf(b)!;
        const full = b.ore[to] + toCount > def.storage[to], short = needs.filter(([r, n]) => b.ore[r] < n).map(([r]) => NOUN[r]);
        warn = !b.timer;
        text = b.timer ? `${b.ore[to]} ${NOUN[to]} ready` : full ? 'Output full' : short.length ? `Needs ${short.join(' and ')}` : '';
      } else if (def.lab) {
        warn = !b.timer;
        text = b.timer ? `+${LAB.points[b.holds]} a second` : `Needs ${NOUN[b.holds]}`;
      } else if (leftovers(b).length) text = leftovers(b).map((r) => `Clearing ${b.ore[r]} ${NOUN[r]}`).join(', ');
      else if (b.type === 'depot') text = `${b.ore[b.holds]}/${def.storage[b.holds]} ${NOUN[b.holds]}`;
      if (craft !== undefined) meter = craft;
      if (!text && (health < 1 || craft !== undefined)) text = def.name;
      if (!text) return [];
      const down = this.toGround(0, def.h * 0.68 + 0.35);
      return [{ id: b.id, text, warn, health, meter, good, making: craft !== undefined, tone: def.turret && TONE[def.turret.feeds[0]], ...this.toScreen(c.x + down.x, c.y + down.y) }];
    }));
  }
}
