import { BUILDINGS, TICKS_PER_SECOND, amounts, type BuildingType, type EnemyType, type Res } from './sim/data';
import { makeEnemy } from './sim/combat';
import { command, getCore, step, type BeltPlan, type GameEvent } from './sim/sim';
import { layLine, planRail } from './sim/trains';
import { bareWorld, makeDrone, rng, type Building, type Dir, type World } from './sim/world';

// The game behind the menu: a small base that builds itself, sends out a train and holds off an attack, always in
// the same way, while the camera goes from one thing to the next. It is the real game with a script for a player.

/** How long one round takes, in seconds. */
export const ROUND = 96;
/** Where the camera is at each moment: what it looks at, from how far, and how far around. It cuts wherever two share a moment. */
interface Shot { at: number; x: number; y: number; far: number; turn: number }
const SHOTS: Shot[] = [
  // The Core and the first drones.
  { at: 0, x: 31, y: 31, far: 24, turn: 0.2 }, { at: 15, x: 31, y: 28, far: 33, turn: 0.5 },
  // Along the first production line.
  { at: 15, x: 22, y: 24, far: 17, turn: 0.35 }, { at: 30, x: 37, y: 24, far: 19, turn: 0.62 },
  // The train.
  { at: 30, x: 23, y: 42, far: 15, turn: 0.45 }, { at: 41, x: 40, y: 43, far: 19, turn: 0.05 },
  // The attack.
  { at: 41, x: 52, y: 32, far: 27, turn: -0.5 }, { at: 57, x: 50, y: 31, far: 20, turn: -0.2 },
  { at: 57, x: 50, y: 31, far: 17, turn: 1.2 }, { at: 76, x: 51, y: 31, far: 24, turn: 0.7 },
  // All of it.
  { at: 76, x: 39, y: 31, far: 30, turn: 0.55 }, { at: ROUND, x: 36, y: 30, far: 38, turn: 0.25 },
];
/** Seconds of darkness around the start and the end. */
const FADE = 1.2;

export class Demo {
  readonly world: World;
  private plan: { at: number; do: () => void }[] = [];
  private guns: Building[] = [];
  private owed = 0;

  constructor() {
    const w = this.world = bareWorld(77, 31, 31), n = w.size, rand = rng(5);
    const patch = (cx: number, cy: number, r: number, red = 0) => {
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) + rand() * 1.4 > r + 0.4) continue;
        const i = y * n + x;
        w.ore[i] = w.oreMax[i] = 400; w.red[i] = red;
      }
    };
    patch(19, 23, 4); patch(37, 13, 4, 1); patch(24, 34, 3); patch(27, 16, 3); patch(13, 38, 4, 1); patch(52, 52, 4); patch(10, 12, 4);
    for (const [x, y, r] of [[45, 17, 2], [15, 48, 2], [30, 50, 2], [54, 14, 3], [8, 28, 2], [36, 6, 2]]) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (Math.hypot(i, j) + rand() < r + 0.3) w.rocks[(y + j) * n + x + i] = 1;
    w.nextWave = 1e9;
    w.research = ['holds', 'engines', 'drills', 'belts1', 'train', 'express', 'shield', 'rig', 'mortar', 'flame', 'frost', 'arc', 'laser', 'rapid', 'range'];
    for (let k = 0; k < 9; k++) w.drones.push(makeDrone(w.nextId++, 30.5 + (k % 3) * 1.5, 34.6 + Math.floor(k / 3) * 0.9));
    this.script();
  }
  get seconds() { return this.world.tick / TICKS_PER_SECOND; }
  get done() { return this.seconds >= ROUND; }
  /** How dark the picture is, from 0 to 1. */
  get dark() { const t = this.seconds; return Math.max(0, 1 - t / FADE, 1 - (ROUND - t) / FADE); }

  private at(seconds: number, fn: () => void) { this.plan.push({ at: Math.round(seconds * TICKS_PER_SECOND), do: fn }); }
  /** A building that the drones put up, or with `ready` one that is there at once. */
  private put(at: number, building: BuildingType, x: number, y: number, holds: Res = 'blue', ready = false, turned = false) {
    this.at(at, () => {
      const w = this.world, free = w.drones.filter((d) => !d.job || at < 1).map((d) => d.id).slice(0, 3);
      command(w, { type: 'place', building, x, y, turned, holds, drones: ready ? [] : free });
      const b = w.buildings[w.buildings.length - 1];
      if (b.type !== building) return;
      b.holds = holds;
      if (BUILDINGS[building].turret) this.guns.push(b);
      const finish = () => { b.done = true; b.delivered = amounts(BUILDINGS[building].cost); };
      // The film goes on whether or not the drones are done in time.
      if (ready) finish(); else this.at(at + 7, finish);
    });
  }
  /** Belts, laid tile by tile. Runs through these corners. `over`: the tiles where it goes over another belt. */
  private belt(at: number, corners: [number, number][], last: Dir, over: number[] = []) {
    const n = this.world.size, tiles: number[] = [];
    corners.forEach(([x, y], k) => {
      if (!k) { tiles.push(y * n + x); return; }
      let [px, py] = corners[k - 1];
      while (px !== x || py !== y) { px += Math.sign(x - px); py += Math.sign(y - py); tiles.push(py * n + px); }
    });
    const dir = (a: number, b?: number): Dir => (b === undefined ? last : b - a === 1 ? 0 : b - a === n ? 1 : a - b === 1 ? 2 : 3);
    const all: BeltPlan[] = tiles.map((tile, k) => ({ tile, dir: dir(tile, tiles[k + 1]), ...(over.includes(tile) ? { up: true } : {}) }));
    let t = at;
    for (let k = 0; k < all.length; k++) {
      const part = [all[k]];
      while (part[part.length - 1].up) part.push(all[++k]);
      this.at(t, () => command(this.world, { type: 'lay-belt', belts: part }));
      t += 0.1;
    }
  }
  private swarm(at: number, count: number, type: EnemyType, y = 31, spread = 14) {
    for (let k = 0; k < count; k++) this.at(at + k * 0.28, () => {
      // Tough ones, so that they last long enough to be seen.
      const e = makeEnemy(this.world, type, 58.5, y + (((k * 7) % count) / count - 0.5) * spread);
      e.max = e.hp *= 9;
    });
  }

  private script() {
    const w = this.world, n = w.size;
    this.at(0, () => {
      command(w, { type: 'order', drones: w.drones.slice(3, 7).map((d) => d.id), target: { kind: 'ore', tile: 34 * n + 24 } });
    });
    // Cyrium to plates, plates to ammo.
    this.put(0, 'rig', 18, 22, 'blue', true);
    this.put(0.5, 'smelter', 25, 23);
    this.belt(4, [[21, 23], [24, 23]], 0);
    this.put(5, 'factory', 30, 23);
    this.belt(8, [[27, 23], [29, 23]], 0);
    this.belt(10, [[33, 23], [41, 23], [41, 39]], 1);
    // Emberite to flux, over the ammo line to the Core.
    this.put(6, 'rig', 36, 12, 'red', true);
    this.put(9, 'smelter', 36, 28, 'flux');
    this.belt(16, [[37, 15], [37, 27]], 1, [23 * n + 37]);
    this.belt(19, [[36, 30], [36, 32], [34, 32]], 2);
    this.put(2, 'assembler', 30, 26, 'blue', true); this.put(11, 'lab', 33, 27); this.put(14, 'bay', 29, 36); this.put(16, 'bay', 33, 36);
    this.put(12, 'depot', 27, 28, 'plate'); this.put(13, 'depot', 27, 31, 'red');
    // Turrets, two of them on the belt.
    for (const [t, y] of [[12, 26], [14, 29], [17, 33], [20, 36]]) this.put(t, 'turret', 41, y, 'blue', t > 16);
    this.put(18, 'heavy', 43, 25, 'blue', true); this.put(20, 'arc', 44, 29, 'blue', true); this.put(22, 'laser', 43, 31, 'blue', true);
    this.put(23, 'mortar', 38, 34, 'blue', true); this.put(24, 'frost', 45, 34, 'blue', true); this.put(25, 'heavy', 43, 36, 'blue', true); this.put(26, 'flame', 46, 31, 'blue', true);
    this.at(27, () => { command(w, { type: 'place-shield', points: [[49, 23], [49, 31], [49, 39]].map(([x, y]) => y * n + x), drones: [] }); for (const b of w.buildings) if (b.type === 'pylon') b.done = true; });
    // The train.
    this.put(3, 'stop', 17, 42, 'blue', true, true); this.put(3, 'stop', 47, 44, 'blue', true, true);
    this.at(19, () => {
      const s = w.buildings.filter((b) => b.type === 'stop'), plan = s.length === 2 ? planRail(w, s.map((b) => (b.y + 1) * n + b.x + 1)) : null;
      if (plan?.ok) layLine(w, plan.tiles);
      for (const b of s) { b.ore.plate = b.ore.red = 200; b.sends = b === s[0] ? ['red'] : ['plate']; }
    });
    // The attack comes in from the east.
    this.swarm(37, 16, 'crawler'); this.swarm(43, 10, 'runner', 28); this.swarm(48, 14, 'crawler', 33); this.swarm(50, 4, 'beetle', 30, 8);
    this.swarm(56, 12, 'splitter', 32); this.swarm(60, 3, 'brute', 31, 10); this.swarm(63, 18, 'crawler', 30); this.swarm(66, 2, 'brood', 32, 6); this.swarm(70, 12, 'runner', 34); this.swarm(76, 14, 'crawler'); this.swarm(80, 5, 'beetle', 30);
  }

  /** Takes one step. */
  private step(): GameEvent[] {
    const w = this.world, core = getCore(w);
    for (const p of this.plan) if (p.at === w.tick) p.do();
    // Nothing runs out while the camera is on it.
    Object.assign(core.ore, { blue: 150, red: 50, plate: 50, sprocket: 50, flux: Math.min(core.ore.flux, 20) });
    for (const b of w.buildings) if (b.done) b.hp = BUILDINGS[b.type].hp;
    if (w.tick % 20 === 0) for (const b of this.guns) if (b.done && b.type !== 'turret') b.ammo = b.good = BUILDINGS[b.type].turret!.maxShots;
    return step(w);
  }
  /** Goes on for `dt` seconds. Returns how far it is between two steps. */
  run(dt: number, before: () => void, on: (events: GameEvent[]) => void): number {
    this.owed += dt * TICKS_PER_SECOND;
    while (this.owed >= 1) { before(); on(this.step()); this.owed--; }
    return this.owed;
  }
  /** Where the camera is now. */
  view(): Omit<Shot, 'at'> {
    const t = Math.min(ROUND - 0.01, this.seconds + this.owed / TICKS_PER_SECOND);
    let k = 0;
    while (k < SHOTS.length - 2 && SHOTS[k + 1].at <= t) k++;
    if (SHOTS[k].at === SHOTS[k + 1].at) k++;
    const a = SHOTS[k], b = SHOTS[k + 1], u = (t - a.at) / (b.at - a.at), s = u * u * (3 - 2 * u), mix = (p: number, q: number) => p + (q - p) * (0.5 * s + 0.5 * u);
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), far: mix(a.far, b.far), turn: mix(a.turn, b.turn) };
  }
}
