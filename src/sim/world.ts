import { BUILDINGS, DRONE, MAP_SIZE, START_ORE, type BuildingType } from './data';

// The whole game state is plain JSON: saving is JSON.stringify, loading is JSON.parse.

export type Job =
  | { kind: 'mine'; tile: number }
  | { kind: 'build'; site: number }
  | { kind: 'ferry'; from: number }
  | { kind: 'move'; x: number; y: number };

export type DroneStatus =
  | 'idle' | 'moving' | 'mining' | 'delivering' | 'building' | 'ferrying' | 'storage-full' | 'no-ore';

export interface Drone {
  id: number;
  x: number;
  y: number;
  cargo: number;
  job: Job | null;
  /** The job to go back to once construction is finished. */
  prev: Job | null;
  /** Mining: on the way to storage. Building: digging the ore itself because storage is empty. */
  unloading: boolean;
  gathering: boolean;
  timer: number;
  status: DroneStatus;
}

export interface Building {
  id: number;
  type: BuildingType;
  /** Top-left tile. */
  x: number;
  y: number;
  delivered: number;
  done: boolean;
  ore: number;
  /** Drones waiting to be built (Core only), and ticks left on the current one. */
  queue: number;
  timer: number;
}

export interface World {
  version: number;
  seed: number;
  tick: number;
  size: number;
  nextId: number;
  rocks: number[];
  ore: number[];
  oreMax: number[];
  buildings: Building[];
  drones: Drone[];
  mined: number;
  objective: number;
  finishedTick: number | null;
}

export const WORLD_VERSION = 1;

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeDrone(id: number, x: number, y: number): Drone {
  return { id, x, y, cargo: 0, job: null, prev: null, unloading: false, gathering: false, timer: 0, status: 'idle' };
}

export function centre(b: { type: BuildingType; x: number; y: number }): { x: number; y: number } {
  const d = BUILDINGS[b.type];
  return { x: b.x + d.w / 2, y: b.y + d.h / 2 };
}

export function createWorld(seed: number): World {
  const size = MAP_SIZE;
  const rand = rng(seed);
  const n = size * size;
  const w: World = {
    version: WORLD_VERSION, seed, tick: 0, size, nextId: 1,
    rocks: new Array(n).fill(0), ore: new Array(n).fill(0), oreMax: new Array(n).fill(0),
    buildings: [], drones: [], mined: 0, objective: 0, finishedTick: null,
  };
  const mid = size / 2;
  const core: Building = {
    id: w.nextId++, type: 'core', x: Math.floor(mid) - 1, y: Math.floor(mid) - 1,
    delivered: 0, done: true, ore: START_ORE, queue: 0, timer: 0,
  };
  w.buildings.push(core);
  const c = centre(core);

  const blob = (cx: number, cy: number, count: number, ok: (i: number) => boolean, put: (i: number) => void) => {
    const frontier = [[Math.round(cx), Math.round(cy)]];
    const seen = new Set<number>();
    let placed = 0;
    while (placed < count && frontier.length) {
      const [x, y] = frontier.splice(Math.floor(rand() * Math.min(frontier.length, 5)), 1)[0];
      const i = y * size + x;
      if (x < 1 || y < 1 || x >= size - 1 || y >= size - 1 || seen.has(i)) continue;
      seen.add(i);
      if (!ok(i)) continue;
      put(i);
      placed++;
      frontier.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  };
  const distToCore = (i: number) => Math.hypot((i % size) + 0.5 - c.x, Math.floor(i / size) + 0.5 - c.y);

  // A small patch near the Core, then rings of bigger and richer ones farther out.
  const base = rand() * Math.PI * 2;
  const ring = (count: number, dist: number, tiles: number, richness: number, offset: number) => {
    for (let k = 0; k < count; k++) {
      const a = base + offset + (k / count) * Math.PI * 2 + (rand() - 0.5) * 0.4;
      const r = dist + (rand() - 0.5) * 3;
      blob(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, tiles,
        (i) => distToCore(i) > 4 && !w.ore[i],
        (i) => { w.ore[i] = w.oreMax[i] = Math.round(richness * (0.8 + rand() * 0.4)); });
    }
  };
  ring(1, 9, 10, 15, 0);
  ring(4, 17, 18, 24, 0.8);
  ring(6, 26, 26, 40, 0.3);

  for (let k = 0; k < 44; k++) {
    blob(rand() * size, rand() * size, 2 + Math.floor(rand() * 6),
      (i) => distToCore(i) > 6 && !w.ore[i], (i) => { w.rocks[i] = 1; });
  }

  for (let k = 0; k < DRONE.startCount; k++) {
    w.drones.push(makeDrone(w.nextId++, c.x - 1 + k * 2, c.y + 2.4));
  }
  return w;
}
