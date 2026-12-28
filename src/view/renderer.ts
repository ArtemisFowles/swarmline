import * as THREE from 'three';
import { BUILDINGS, type BuildingType } from '../sim/data';
import { crewOf, getBuilding, isStore } from '../sim/sim';
import { centre, rng, type Building, type Drone, type World } from '../sim/world';

// Draws the world. Reads the simulation, never changes it.
// Sim (x, y) is ground (x, z) here; one tile is one unit.

const TILT = THREE.MathUtils.degToRad(30); // camera angle away from straight down
const HOVER = 1.7;
const C = { ground: '#8a5d80', dark: '#5d3c5c', ore: '#2fdcc6', rock: '#6b4a72', white: '#f4eef2', grey: '#a99aad', deep: '#3a2442', hot: '#ff6f5c' };

const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true, ...extra });
const M = {
  white: mat(C.white), grey: mat(C.grey), deep: mat(C.deep), hot: mat(C.hot),
  ore: mat(C.ore, { roughness: 0.3, emissive: '#0d6f68', emissiveIntensity: 0.7 }),
  rock: mat(C.rock, { roughness: 1 }),
  ghostOk: new THREE.MeshBasicMaterial({ color: C.ore, transparent: true, opacity: 0.45, depthWrite: false }),
  ghostBad: new THREE.MeshBasicMaterial({ color: C.hot, transparent: true, opacity: 0.5, depthWrite: false }),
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
const cyl = (r1: number, r2: number, h: number, n = 8) => new THREE.CylinderGeometry(r1, r2, h, n);

/** Models are centred on the footprint, sitting on y = 0. */
const MODELS: Record<BuildingType, () => THREE.Group> = {
  core() {
    const g = new THREE.Group();
    part(g, cyl(1.45, 1.5, 0.35), M.deep, 0, 0.17).rotation.y = Math.PI / 8;
    part(g, cyl(1.15, 1.4, 0.7), M.white, 0, 0.7).rotation.y = Math.PI / 8;
    part(g, cyl(0.8, 0.8, 0.12), M.hot, 0, 1.1).rotation.y = Math.PI / 8;
    part(g, cyl(0.62, 0.62, 0.16), M.deep, 0, 1.14).rotation.y = Math.PI / 8;
    part(g, new THREE.OctahedronGeometry(0.3), M.ore, 0, 1.4);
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
      part(g, box(0.5, 0.2, 0.2), M.hot, 0, 0.92, s * 0.82);
    }
    const heap = part(g, box(1.45, 0.6, 1.45), M.ore, 0, 0.2, 0);
    heap.name = 'fill';
    return g;
  },
  bay() {
    const g = new THREE.Group();
    part(g, box(1.85, 0.3, 1.85), M.deep, 0, 0.15);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      part(g, cyl(0.38, 0.42, 0.2, 12), M.white, x * 0.45, 0.4, z * 0.45);
      part(g, cyl(0.2, 0.2, 0.06, 12), M.hot, x * 0.45, 0.52, z * 0.45);
    }
    part(g, box(0.16, 1, 0.16), M.grey, 0, 0.6, 0);
    part(g, box(0.34, 0.12, 0.34), M.white, 0, 1.12, 0);
    return g;
  },
};

function droneModel() {
  const g = new THREE.Group();
  part(g, box(0.36, 0.2, 0.5), M.white);
  part(g, box(0.2, 0.1, 0.12), M.hot, 0, 0.06, -0.26);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    part(g, box(0.12, 0.07, 0.12), M.grey, x * 0.25, 0.04, z * 0.25);
    const r = part(g, cyl(0.21, 0.21, 0.03, 10), M.deep, x * 0.34, 0.11, z * 0.34);
    r.castShadow = false;
  }
  part(g, new THREE.OctahedronGeometry(0.2), M.ore, 0, -0.22, 0).name = 'cargo';
  const ring = part(g, new THREE.RingGeometry(0.56, 0.68, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }), 0, -0.1, 0);
  ring.rotation.x = -Math.PI / 2;
  ring.castShadow = ring.receiveShadow = false;
  ring.renderOrder = 5;
  ring.name = 'ring';
  return g;
}

interface DroneView { g: THREE.Group; cargo: THREE.Object3D; ring: THREE.Object3D; px: number; py: number; x: number; y: number; h: number }
interface BuildingView { g: THREE.Group; model: THREE.Group; ghost: THREE.Group; fill?: THREE.Object3D }

export interface Ghost { type: BuildingType; x: number; y: number; ok: boolean }

export class Renderer {
  readonly camera = new THREE.PerspectiveCamera(35, 1, 1, 250);
  target = new THREE.Vector2();
  distance = 30;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private map = new THREE.Group();
  private things = new THREE.Group();
  private grid!: THREE.LineSegments;
  private oreMesh!: THREE.InstancedMesh;
  private oreSlots: { tile: number; pos: THREE.Vector3; rot: number; size: number }[] = [];
  private oreSeen: number[] = [];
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
    this.scene.add(this.routes, this.outline);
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

    this.oreSlots = [];
    w.oreMax.forEach((max, tile) => {
      if (!max) return;
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * 6.28 + rand() * 1.5;
        this.oreSlots.push({
          tile, rot: rand() * 6, size: 0.65 + rand() * 0.5,
          pos: new THREE.Vector3((tile % n) + 0.5 + Math.cos(ang) * 0.25, 0.12, Math.floor(tile / n) + 0.5 + Math.sin(ang) * 0.25),
        });
      }
    });
    this.oreMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.26), M.ore, this.oreSlots.length);
    this.oreMesh.castShadow = true;
    this.oreMesh.frustumCulled = false;
    this.oreSeen = [];
    this.map.add(this.oreMesh);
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
  }

  placeCamera(size: number) {
    this.distance = Math.min(75, Math.max(12, this.distance));
    this.target.x = Math.min(size, Math.max(0, this.target.x));
    this.target.y = Math.min(size, Math.max(0, this.target.y));
    this.camera.position.set(this.target.x, Math.cos(TILT) * this.distance, this.target.y + Math.sin(TILT) * this.distance);
    this.camera.lookAt(this.target.x, 0, this.target.y);
    this.camera.updateMatrixWorld();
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

  draw(w: World, alpha: number, time: number, selected: Set<number>, selectedBuilding: number | null, ghost: Ghost | null) {
    this.placeCamera(w.size);
    this.drawOre(w);
    for (const b of w.buildings) this.drawBuilding(b);
    for (const [id, v] of this.buildings) {
      if (!getBuilding(w, id)) { this.things.remove(v.g); this.buildings.delete(id); }
    }
    const lines: number[] = [];
    for (const d of w.drones) this.drawDrone(w, d, alpha, time, selected.has(d.id), lines);
    this.routes.geometry.dispose();
    this.routes.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));

    (this.grid.material as THREE.LineBasicMaterial).opacity = ghost ? 0.5 : 0.16;
    for (const g of this.ghosts.values()) g.visible = false;
    if (ghost) {
      let g = this.ghosts.get(ghost.type);
      if (!g) { g = MODELS[ghost.type](); this.ghosts.set(ghost.type, g); this.things.add(g); }
      const c = centre(ghost);
      g.visible = true;
      g.position.set(c.x, 0.03, c.y);
      this.paint(g, ghost.ok ? M.ghostOk : M.ghostBad);
    }
    const sel = selectedBuilding === null ? undefined : getBuilding(w, selectedBuilding);
    this.outline.visible = !!(ghost || sel);
    const o = ghost ?? sel;
    if (o) {
      const c = centre(o), def = BUILDINGS[o.type];
      this.outline.position.set(c.x, 0.05, c.y);
      this.outline.scale.set(def.w + 0.15, 1, def.h + 0.15);
    }
    this.gl.render(this.scene, this.camera);
  }

  private paint(g: THREE.Group, m: THREE.Material) {
    g.traverse((o) => { if (o instanceof THREE.Mesh) { o.material = m; o.castShadow = o.receiveShadow = false; } });
  }

  private drawOre(w: World) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3();
    let changed = false;
    this.oreSlots.forEach((o, k) => {
      const left = w.ore[o.tile];
      if (this.oreSeen[k] === left) return;
      this.oreSeen[k] = left;
      changed = true;
      const f = left > 0 ? (0.45 + 0.55 * (left / w.oreMax[o.tile])) * o.size : 0;
      this.oreMesh.setMatrixAt(k, m4.compose(o.pos, q.setFromAxisAngle(up, o.rot), s.set(f, f * 1.9, f)));
    });
    if (changed) this.oreMesh.instanceMatrix.needsUpdate = true;
  }

  private drawBuilding(b: Building) {
    let v = this.buildings.get(b.id);
    if (!v) {
      const g = new THREE.Group(), model = MODELS[b.type](), ghost = MODELS[b.type](), c = centre(b);
      this.paint(ghost, M.site);
      g.position.set(c.x, 0, c.y);
      g.add(model, ghost);
      this.things.add(g);
      v = { g, model, ghost, fill: model.getObjectByName('fill') };
      this.buildings.set(b.id, v);
    }
    const def = BUILDINGS[b.type];
    v.ghost.visible = !b.done;
    v.model.visible = b.done || b.delivered > 0;
    v.model.scale.y = b.done ? 1 : Math.max(0.05, b.delivered / def.cost);
    if (v.fill) {
      const f = isStore(b) ? b.ore / def.storage : 0;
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
      v = { g, cargo: g.getObjectByName('cargo')!, ring: g.getObjectByName('ring')!, px: d.x, py: d.y, x: d.x, y: d.y, h: HOVER };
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
    v.cargo.scale.setScalar(0.6 + d.cargo * 0.15);
    v.ring.visible = selected;
    if (!selected || !d.job) return;
    const j = d.job;
    let to: { x: number; y: number } | undefined;
    if (j.kind === 'move') to = j;
    else if (j.kind === 'mine') to = { x: (j.tile % w.size) + 0.5, y: Math.floor(j.tile / w.size) + 0.5 };
    else {
      const b = getBuilding(w, j.kind === 'build' ? j.site : j.from);
      if (b) to = centre(b);
    }
    if (to) lines.push(x, v.h, y, to.x, 0.2, to.y);
  }

  /** Text shown over buildings. */
  labels(w: World): { id: number; text: string; warn: boolean; x: number; y: number }[] {
    return w.buildings.filter((b) => !b.done || isStore(b)).map((b) => {
      const c = centre(b), def = BUILDINGS[b.type];
      const orphan = !b.done && crewOf(w, b.id) === 0;
      return {
        id: b.id, warn: orphan,
        text: b.done ? `${b.ore}/${def.storage}` : orphan ? 'Needs a drone' : `${b.delivered}/${def.cost}`,
        ...this.toScreen(c.x, c.y + def.h / 2 + 0.35),
      };
    });
  }
}
