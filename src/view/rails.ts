import * as THREE from 'three';
import { beltAt } from '../sim/belts';
import { RESOURCES, TRAIN } from '../sim/data';
import { DOCK, INSIDE, linesOf, pointOn } from '../sim/trains';
import type { Line, World } from '../sim/world';
import { box, inkMany, shine, solid } from './kit';
import { DRIVER, M, carriageModel, engineModel, trackPieces } from './models';

// Track and trains. The rules keep a line as a row of tiles. Here it becomes a smooth curve that climbs over
// belts and high ground, with trestles wherever it leaves the ground, and the cars follow the same curve.

/** Over how many tiles a locomotive folds up. */
const FOLDS = 4;
/** Height of the top of the rails. */
const RAIL = 0.17;
const PIECE = 0.5, HALF = 1.4, OVER_BELT = 0.62, SLOPE = 0.34, DEEP = 5, MOST = 8192;
type Way = { tiles: number[]; high: number[] };
interface Pose { x: number; y: number; z: number }

export class Rails {
  readonly group = new THREE.Group();
  private pieces: THREE.InstancedMesh;
  private posts: THREE.InstancedMesh;
  private plan: THREE.InstancedMesh;
  private trains = new Map<number, { cars: THREE.Group[]; slides: THREE.Object3D[][]; wheels: THREE.Object3D[][]; rods: THREE.Object3D[][]; heaps: THREE.Object3D[]; was: number }>();
  private ways = new Map<number, Way>();
  private key = '';
  private planned: { tiles: number[] | null; way: Way | null } = { tiles: null, way: null };

  constructor(private rise: number) {
    const many = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const o = new THREE.InstancedMesh(g, m, MOST);
      o.frustumCulled = false;
      o.count = 0;
      o.castShadow = o.receiveShadow = m === solid;
      this.group.add(o);
      return o;
    };
    const t = trackPieces();
    this.pieces = many(t.piece, solid);
    const lights = inkMany(this.pieces, t.light);
    lights.material = shine;
    this.group.add(lights);
    this.posts = many(t.post, solid);
    this.plan = many(box(0.62, 0.06, PIECE * 0.9), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false }));
  }

  load() {
    for (const t of this.trains.values()) this.group.remove(...t.cars);
    this.trains.clear();
    this.ways.clear();
    this.key = '';
    this.planned = { tiles: null, way: null };
  }

  /** How high the track runs at each tile: as high as it must, and rising towards that in good time. */
  private wayOf(w: World, tiles: number[]): Way {
    const high = tiles.map((t, i) => (w.high?.[t] || w.high?.[tiles[i - 1]] || w.high?.[tiles[i + 1]] ? this.rise : 0) + (i >= INSIDE && i < tiles.length - INSIDE && beltAt(w, t) ? OVER_BELT : 0));
    for (let i = 1; i < high.length; i++) high[i] = Math.max(high[i], high[i - 1] - SLOPE);
    for (let i = high.length - 2; i >= 0; i--) high[i] = Math.max(high[i], high[i + 1] - SLOPE);
    return { tiles, high };
  }
  private at(w: World, way: Way, s: number): Pose {
    const end = way.tiles.length - 1, reach = Math.min(HALF, Math.max(0, s), Math.max(0, end - s));
    let x = 0, y = 0, z = 0;
    // The average of a short stretch turns corners into bends.
    for (let k = -2; k <= 2; k++) {
      const at = Math.max(0, Math.min(end, s + (k / 2) * reach)), p = pointOn(w, way, at), i = Math.min(end - 1, Math.floor(at));
      x += p.x / 5;
      z += p.y / 5;
      y += (way.high[i] + (way.high[i + 1] - way.high[i]) * (at - i)) / 5;
    }
    return { x, y, z };
  }
  private look = new THREE.Matrix4();
  private turn = new THREE.Quaternion();
  private spot = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private static UP = new THREE.Vector3(0, 1, 0);
  /** Where something on the track stands, turned along it. */
  private pose(w: World, way: Way, s: number, half: number): THREE.Matrix4 {
    const a = this.at(w, way, s - half), b = this.at(w, way, s + half);
    this.look.lookAt(new THREE.Vector3(b.x, b.y, b.z), new THREE.Vector3(a.x, a.y, a.z), Rails.UP);
    this.turn.setFromRotationMatrix(this.look);
    return new THREE.Matrix4().compose(this.spot.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), this.turn, this.one);
  }
  private lay(w: World, way: Way, mesh: THREE.InstancedMesh, from: number, up: number) {
    let n = from;
    for (let s = INSIDE - 0.75; s < way.tiles.length - INSIDE - 0.2 && n < MOST; s += PIECE) {
      const m = this.pose(w, way, s, PIECE / 2);
      m.elements[13] += up;
      mesh.setMatrixAt(n++, m);
    }
    return n;
  }

  /** Remembers where trains are before a tick. */
  before(w: World) { for (const l of linesOf(w)) { const t = this.trains.get(l.id); if (t) t.was = l.at; } }

  draw(w: World, alpha: number, plan: { tiles: number[]; ok: boolean } | null, glow: (x: number, y: number, z: number) => void) {
    const lines = linesOf(w), key = lines.length ? `${w.beltRev}:${w.belts.length}:${lines.map((l) => l.id)}` : '';
    if (key !== this.key) {
      this.key = key;
      this.ways.clear();
      let n = 0, k = 0;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion();
      for (const l of lines) {
        const way = this.wayOf(w, l.tiles);
        this.ways.set(l.id, way);
        n = this.lay(w, way, this.pieces, n, 0);
        // Trestles hold it up wherever there is nothing right below it, down to the bottom of a chasm.
        for (let i = INSIDE; i < l.tiles.length - INSIDE && k < MOST; i++) {
          const p = this.at(w, way, i), t = Math.floor(p.z) * w.size + Math.floor(p.x);
          const ground = w.rocks[t] === 2 ? -DEEP : w.high?.[t] ? this.rise : 0, tall = p.y - ground;
          if (tall < 0.2 || beltAt(w, t)) continue;
          const o = this.pose(w, way, i, 0.3);
          q.setFromRotationMatrix(o);
          this.posts.setMatrixAt(k++, m.compose(new THREE.Vector3(p.x, ground, p.z), q, new THREE.Vector3(1, tall + 0.02, 1)));
        }
      }
      this.pieces.count = n;
      this.posts.count = k;
      this.pieces.instanceMatrix.needsUpdate = this.posts.instanceMatrix.needsUpdate = true;
    }
    for (const l of lines) this.train(w, l, alpha, glow);
    for (const [id, t] of this.trains) if (!lines.some((l) => l.id === id)) { this.group.remove(...t.cars); this.trains.delete(id); }

    if (this.planned.tiles !== (plan?.tiles ?? null)) {
      this.planned = { tiles: plan?.tiles ?? null, way: plan && plan.tiles.length > 1 ? this.wayOf(w, plan.tiles) : null };
      this.plan.count = this.planned.way ? this.lay(w, this.planned.way, this.plan, 0, 0.16) : 0;
      this.plan.instanceMatrix.needsUpdate = true;
    }
    if (plan) (this.plan.material as THREE.MeshBasicMaterial).color.set(plan.ok ? '#8fd0ff' : '#ff4a52');
  }

  private train(w: World, l: Line, alpha: number, glow: (x: number, y: number, z: number) => void) {
    let t = this.trains.get(l.id);
    if (!t) {
      const box = carriageModel(), engines = [engineModel(), engineModel()], cars = [engines[0], box, engines[1]];
      this.group.add(...cars);
      const all = (name: string) => engines.map((e) => { const found: THREE.Object3D[] = []; e.traverse((o) => { if (o.name === name) found.push(o); }); return found; });
      this.trains.set(l.id, t = { cars, wheels: all('wheel'), rods: all('rod'), slides: engines.map((e) => ['sleeve', 'nose'].map((n) => e.getObjectByName(n)!)), heaps: box.children.filter((o) => o.name === 'load'), was: l.at });
    }
    const way = this.ways.get(l.id)!, at = t.was + (l.at - t.was) * alpha, end = way.tiles.length - 1, back = TRAIN.carriage / 2 + TRAIN.gap;
    this.pose(w, way, at, TRAIN.carriage * 0.36).decompose(t.cars[1].position, t.cars[1].quaternion, t.cars[1].scale);
    for (const [k, side] of [[0, -1], [1, 1]] as const) {
      // Coming into a station, the locomotive in front slides into itself. It stretches again on the way out.
      const near = Math.max(0, Math.min(1, ((side < 0 ? at : end - at) - DOCK) / FOLDS)), long = TRAIN.folded + (TRAIN.engine - TRAIN.folded) * near * near * (3 - 2 * near);
      const e = t.cars[k * 2], a = this.at(w, way, at + side * back), b = this.at(w, way, at + side * (back + Math.max(1.2, long * 0.85)));
      e.position.set(a.x, a.y, a.z);
      this.look.lookAt(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z), Rails.UP);
      e.quaternion.setFromRotationMatrix(this.look);
      const out = long - TRAIN.folded;
      t.slides[k][0].position.z = -out / 2;
      t.slides[k][1].position.z = -out;
      // The wheels turn as far as the train goes, and the rods go round with them.
      const turn = (-side * at) / DRIVER.r;
      for (const o of t.wheels[k]) o.rotation.x = turn;
      for (const o of t.rods[k]) {
        o.position.set(0, RAIL + DRIVER.r + Math.cos(turn) * DRIVER.pin, o.userData.z + Math.sin(turn) * DRIVER.pin);
        o.scale.z = Math.max(0.05, out / 2 - 0.2);
      }
    }
    if (!l.wait) {
      const front = t.cars[l.way > 0 ? 2 : 0], p = new THREE.Vector3(0, 0.05, -3.5).applyQuaternion(front.quaternion).add(front.position);
      glow(p.x, p.y + 0.06, p.z);
    }
    // Each bay of the carriage shows one of the things on board, piled as high as the train is full.
    const what = RESOURCES.filter((r) => l.load[r]), all = what.reduce((n, r) => n + l.load[r]!, 0);
    t.heaps.forEach((h, k) => {
      const r = what[k % Math.max(1, what.length)];
      h.visible = !!r && all > k * 50;
      if (r) (h as THREE.Mesh).material = M[r];
      h.scale.y = Math.max(0.25, Math.min(1, (all - k * 50) / 50));
    });
  }

  /** The line under a place on the map, close enough to click. */
  lineAt(w: World, x: number, y: number): number | null {
    let best = 0.8, found: number | null = null;
    for (const l of linesOf(w)) for (let i = INSIDE; i < l.tiles.length - INSIDE; i++) {
      const t = l.tiles[i], d = Math.hypot((t % w.size) + 0.5 - x, Math.floor(t / w.size) + 0.5 - y);
      if (d < best) { best = d; found = l.id; }
    }
    return found;
  }
}
