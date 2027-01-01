import type { MissionId } from './missions';
import { RAIL, RAIL_MAP, ENEMIES, MARKS, NEST, WIDE_MAP, ORE_RICHNESS, BUILDINGS, DRONE, MAP_SIZE, START_ORE, TICKS_PER_SECOND, WAVES, amounts, type Amounts, type BuildingType, type EnemyType, type GoodId, type Hard, type RelicId, type PartType, type Res, type Upgrade3, type SpotKind, type Aim, footprint, RESOURCES } from './data';

// The whole game state is plain JSON: saving is JSON.stringify, loading is JSON.parse.

export type Job =
  | { kind: 'mine'; tile: number }
  | { kind: 'build'; site: number }
  | { kind: 'ferry'; from: number }
  | { kind: 'supply'; turret: number }
  /** One automatic delivery, then back to the previous job. */
  | { kind: 'refill'; turret: number }
  /** Keeps a machine stocked with what it needs. */
  | { kind: 'feed'; machine: number }
  /** Moves out what a depot held before its type was changed. `loaded` once the cargo is from there. */
  | { kind: 'clear'; depot: number; loaded: boolean }
  /** Mends a building with blue ore. When posted there, it stays and looks after everything around. */
  | { kind: 'repair'; building: number; post: boolean }
  /** Carries a heavy load together with others. */
  | { kind: 'haul'; item: number }
  | { kind: 'move'; x: number; y: number };

export type DroneStatus =
  | 'idle' | 'moving' | 'mining' | 'delivering' | 'building' | 'ferrying' | 'supplying' | 'standing-by' | 'storage-full' | 'no-ore' | 'repairing' | 'hauling';

export interface Drone {
  id: number;
  x: number;
  y: number;
  cargo: number;
  cargoType: Res;
  job: Job | null;
  /** The job to go back to once construction is finished. */
  prev: Job | null;
  /** Mining: on the way to storage. Building: digging the ore itself because storage is empty. */
  unloading: boolean;
  gathering: boolean;
  timer: number;
  status: DroneStatus;
  /** The building it waits at, because that has no room for it or nothing to give. */
  holding?: number;
  /** Where it fetches something, what, and for which building. It stays with that until it gets there or nothing is left. `got`: it has been there. */
  src?: { id: number; res: Res; to: number; got?: true };
  /** The mast whose network it belongs to. Without one it is the Core's. */
  zone?: number;
}

export interface Building {
  id: number;
  type: BuildingType;
  /** Top-left tile. */
  x: number;
  y: number;
  /** Turned by a quarter. Only for buildings that are not square. */
  turned?: boolean;
  delivered: Amounts;
  done: boolean;
  ore: Amounts;
  /** Depot: the item it stores. Machine: the item it makes (see recipeOf). Mining rig: the ore it digs. */
  holds: Res;
  /** Drones waiting to be built (Core only). */
  queue: number;
  /** Core: ticks left on the current drone. Turret: ticks until it can fire again. */
  timer: number;
  hp: number;
  /** Tick of the last hit taken. */
  hurt: number;
  /** Turret only: shots loaded, and how many of those are real ammo. */
  ammo: number;
  good: number;
  /** Workshop: the part it is working on. */
  part?: PartType;
  /** Machines: which version this is, 1 if missing, and what has been brought for the next one while it is being upgraded. */
  mark?: number;
  /** The Gate: how many stages have been powered up, the one under way included. */
  stage?: number;
  raise?: Amounts;
  /** Train station: the items it sends off. Anything else in it has arrived. */
  sends?: Res[];
  /** Lab: what the current research still lacks. See askLabs. */
  asks?: Partial<Amounts>;
  /** Story machines: broken down until repaired. */
  off?: boolean;
  /** Machines and labs: switched off by the player. They take nothing in and start nothing new. */
  paused?: boolean;
  /** Tower defense: creatures killed or helped to kill, and what was picked at each rank. */
  kills?: number;
  ups?: Upgrade3[];
  /** The basin: what the square it stands on does for it. */
  spot?: SpotKind;
  /** Tower defense: which creature it goes for, the one closest to getting through if missing. */
  aim?: Aim;
}

/** 0 right (+x), 1 down (+y), 2 left, 3 up. */
export type Dir = 0 | 1 | 2 | 3;

export interface BeltItem {
  res: Res;
  /** Progress across the tile, 0 to 1. */
  at: number;
  /** The side of the tile it came in from. */
  from: Dir;
  /** On a splitter: the way out it was given. */
  to?: Dir;
}

export interface Belt {
  tile: number;
  dir: Dir;
  /** A bridge: it runs one storey up, over whatever belt is on the same tile. */
  up?: true;
  /** Splitter: further ways out besides `dir`, and whose turn it is. */
  split?: Dir[];
  turn?: number;
  /** Merger: the way the last item came, so that the lines take turns. */
  fed?: Dir;
  /** Front item first. */
  items: BeltItem[];
  /** Damage taken so far. */
  worn?: number;
}

/** Track from one station to another, and the train on it. */
/** Track without a train: it starts in a station and does not reach another one yet. */
export interface Track {
  id: number;
  /** Every tile it runs over. A finished line goes all the way through the stations at both ends. */
  tiles: number[];
}
export interface Line extends Track {
  /** The middle of the train, in tiles from the start, which way it goes or will go next, and tiles a second. */
  at: number;
  way: 1 | -1;
  speed: number;
  /** Ticks until it is ready to leave a station, at least 1 for as long as it stands there, and how long it has been ready. */
  wait: number;
  idle?: number;
  /** Crossings it has to itself until it is through, as tiles. */
  claims?: number[];
  load: Partial<Amounts>;
}

export interface Enemy {
  id: number;
  x: number;
  y: number;
  hp: number;
  timer: number;
  /** The basin: the square it is on its way to. */
  to?: number;
  /** The basin: the portals it has walked into, as bits. Each works only once for it. */
  ported?: number;
  /** An ordinary crawler if missing. */
  type?: EnemyType;
  /** The wave it belongs to. Creatures sent on demand belong to none. */
  wave?: number;
  /** The nest it guards. */
  home?: number;
  /** Nest: tick of the last hit, and its health then, to notice the next one. */
  hurt?: number;
  was?: number;
  /** Part of an attack that a story mission set off. */
  raid?: number;
  /** Raider: items eaten. Spitter: times it has spat. Brood mother: young laid. */
  count?: number;
  /** Burrower: ticks left underground. */
  under?: number;
  /** The turret it is going after, once provoked. */
  target?: number;
  /** Ticks left on fire, poisoned, chilled and marked. */
  burn?: number;
  poison?: number;
  chill?: number;
  /** Tower defense: ticks until it can be chilled again. */
  thaw?: number;
  /** Tower defense: the turrets that have hurt it. All of them share the kill. */
  hit?: number[];
  mark?: number;
  /** Tower defense: which lane it is on, how far along, how far off the middle, and its full health. */
  lane?: number;
  gone?: number;
  /** The turrets behind whatever it suffers from, and how strong that is. */
  by?: Partial<Record<'burn' | 'poison' | 'chill' | 'mark', { id: number; power: number }>>;
  side?: number;
  max?: number;
  /** The basin: how often it has been killed. */
  pops?: number;
}

/** Something heavy that drones carry together to a set place. `x` and `y` are its middle. */
export interface Item { id: number; what: 'pod' | PartType; x: number; y: number; tx: number; ty: number; crew: number }

export interface MissionState {
  id: MissionId;
  /** Beginner if missing. */
  hard?: Hard;
  /** Drones allowed on top of what the buildings allow. */
  cap: number;
  items: Item[];
  /** How many of the mission's special parts are finished. */
  part: number;
  /** Ticks the special machine has run for. */
  ran: number;
  /** Buildings destroyed so far. */
  losses: number;
  /** When things happened, by name. */
  flags: Record<string, number>;
}
/** The last four are the tower defense maps. */
export type ModeId = 'endless' | 'rush' | 'order' | 'weekly' | 'switchback' | 'fork' | 'crossfire' | 'maze';

/** Tower defense in the open basin. All places are squares of its grid. */
export interface MazeState {
  start: number; end: number; rocks: number[];
  spots: { cell: number; kind: SpotKind }[];
  /** Pairs of portals. Whoever walks into one comes out of the other. */
  portals?: [number, number][];
  /** Goes up whenever something is built or sold. */
  rev: number;
}
/** Tower defense: what the player has, and the creatures of launched waves that have not set out yet. */
export interface SiegeState {
  cash: number; lives: number;
  /** What has been bought in the shop, swarm hearts to spend, and what one was spent on. */
  goods: Record<GoodId, number>; hearts: number; relic?: RelicId;
  /** The changes a swarm heart can buy in this game, and whether the heart has been handed out. */
  offer?: RelicId[]; given?: boolean;
  /** Set once every turret is known to stand on a pad. */
  pads?: number;
  /** Set in the open basin, which has no lanes. */
  maze?: MazeState;
  /** The basin: damage done so far. */
  dealt?: number;
  queue: { type: EnemyType; wave: number; lane: number; at: number; side: number }[] }

export interface World {
  /** Set in story missions. */
  mission?: MissionState;
  /** Set in games that count for a best score. */
  mode?: ModeId;
  /** Set in tower defense. */
  siege?: SiegeState;
  /** The open game: how many stages of the Gate are finished. */
  gate?: number;
  /** Everything machines have made, by item. */
  tally?: Amounts;
  version: number;
  seed: number;
  tick: number;
  size: number;
  nextId: number;
  /** What nothing can be built on or walk through: 1 is rock and 2 a chasm. Drones fly over both. */
  rocks: number[];
  /** Wide maps: 1 where the ground is high, and the tiles with a heat vent. */
  high?: number[];
  vents?: number[];
  /** Wide maps: how many nests there were to begin with. */
  nests?: number;
  ore: number[];
  /** Which ore a tile has: 0 blue, 1 red, 2 green. See ORES. */
  red: number[];
  oreMax: number[];
  buildings: Building[];
  drones: Drone[];
  belts: Belt[];
  /** Drones only work inside their own network. Games on wide maps from before there were networks go on without. */
  zones?: boolean;
  /** Train lines, if there are any. */
  lines?: Line[];
  /** Track that has only been laid part of the way. */
  tracks?: Track[];
  /** Pairs of pylons with a shield between them. */
  links: [number, number][];
  /** Goes up whenever belts or shields change, so derived data can be cached. */
  beltRev: number;
  /** Ore delivered by belt. */
  belted: number;
  /** Drones keep turrets loaded without being told. */
  autoLoad: boolean;
  enemies: Enemy[];
  /** Mortar shells in the air, following their target until it dies, and patches of burning ground. */
  shells: { x: number; y: number; to: number; turret: number; left: number; /** A warhead, and the damage it does. */ big?: number }[];
  /** Tower defense: ground that a mortar shell left quaking. */
  quakes?: { x: number; y: number; left: number; id: number; perSecond: number }[];
  fires: { x: number; y: number; left: number; by?: { id: number; power: number } }[];
  /** Puddles left by bloaters. */
  goo: { x: number; y: number; left: number }[];
  /** Kinds of creatures the player has left out of the waves. */
  leftOut: EnemyType[];
  /** How many ordinary waves come together as one. One if missing. */
  pack?: number;
  /** The first wave with ironbacks, once they have been announced. */
  iron?: number;
  /** Waves launched so far, waves fully beaten, and the tick when the next one arrives. */
  wave: number;
  cleared: number;
  nextWave: number;
  kills: number;
  lost: boolean;
  mined: Amounts;
  /** Ammo made so far. */
  made: number;
  /** Items used up by labs so far, finished technologies, the ones to work on next (the first is being worked on), and what was handed in for each. */
  studied: Amounts;
  research: string[];
  queue: string[];
  given: Record<string, Partial<Amounts>>;
  /** Drones repair damaged buildings without being told. */
  autoRepair: boolean;
  objective: number;
  finishedTick: number | null;
}

/**
 * Cheap test for "the layout may have changed since last time", for caches. Within one tick, adding a
 * building always raises nextId and losing one always lowers the count.
 */
export const stamp = (w: World) => `${w.tick},${w.nextId},${w.buildings.length},${w.beltRev}`;

export const WORLD_VERSION = 12;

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
  return { id, x, y, cargo: 0, cargoType: 'blue', job: null, prev: null, unloading: false, gathering: false, timer: 0, status: 'idle' };
}

export function makeBuilding(id: number, type: BuildingType, x: number, y: number): Building {
  return { id, type, x, y, delivered: amounts(), done: false, ore: amounts(), holds: 'blue', queue: 0, timer: 0, hp: BUILDINGS[type].hp, hurt: -1e9, ammo: 0, good: 0 };
}

const freshBelts = () => ({ belts: [] as Belt[], beltRev: 0, belted: 0, autoLoad: true });

const freshThreat = (tick: number) => ({
  enemies: [] as Enemy[], shells: [] as World['shells'], fires: [] as World['fires'], goo: [] as World['goo'], leftOut: [] as EnemyType[], wave: 0, cleared: 0, nextWave: tick + WAVES.firstSeconds * TICKS_PER_SECOND, kills: 0, lost: false,
});

const freshResearch = () => ({ studied: amounts(), research: [] as string[], queue: [] as string[], given: {} as World['given'], autoRepair: true });

/** Brings a saved game up to date, or returns null if it cannot be used. */
export function migrate(saved: any): World | null {
  if (saved?.version === 1) {
    // Version 1 had no enemies and only blue ore. Keep the base, add red patches,
    // and give the full grace period from now.
    const w: World = {
      ...saved, ...freshThreat(saved.tick), ...freshBelts(), version: 3, objective: 0, finishedTick: null,
      buildings: saved.buildings.map((b: Building) => ({
        ...makeBuilding(b.id, b.type, b.x, b.y), ...b,
        ore: amounts({ blue: b.ore as unknown as number }), delivered: amounts({ blue: b.delivered as unknown as number }),
      })),
      drones: saved.drones.map((d: Drone) => ({ ...makeDrone(d.id, d.x, d.y), ...d })),
      mined: amounts({ blue: saved.mined }), red: new Array(saved.size * saved.size).fill(0),
    };
    addPatches(w, 1, 1); // the last upgrade below doubles it with the rest
    return migrate(w);
  }
  if (saved?.version === 2) {
    // Version 2 had no belts, one goal fewer, and turrets that held more.
    return migrate({
      ...saved, ...freshBelts(), version: 3, objective: saved.objective + (saved.objective >= 6 ? 1 : 0),
      buildings: saved.buildings.map((b: Building) => ({ ...b, ammo: Math.min(b.ammo, b.type === 'heavy' ? 12 : b.type === 'turret' ? 32 : 0) })),
    });
  }
  if (saved?.version === 3) {
    // Version 3 had only the two ores, and one goal fewer.
    return migrate({
      ...saved, version: 4, made: 0, links: [], mined: amounts(saved.mined), objective: saved.objective + (saved.objective >= 10 ? 1 : 0),
      buildings: saved.buildings.map((b: Building) => ({ ...b, good: 0, ore: amounts(b.ore), delivered: amounts(b.delivered) })),
    });
  }
  if (saved?.version === 4) {
    // Version 4 had half as much ore in the ground.
    const twice = (a: number[]) => a.map((o) => o * 2);
    return migrate({ ...saved, version: 5, ore: twice(saved.ore), oreMax: twice(saved.oreMax) });
  }
  if (saved?.version === 5) {
    // Version 5 had no research, no repairs, and one goal fewer.
    return migrate({ ...saved, ...freshResearch(), version: 6, objective: saved.objective + (saved.objective >= 11 ? 1 : 0) });
  }
  if (saved?.version === 6) {
    // Version 6 had four kinds of items, guns with fewer and heavier shots, and one goal fewer.
    const shots: Partial<Record<BuildingType, number>> = { turret: 2, heavy: 4 };
    return migrate({
      ...saved, version: 7, shells: [], fires: [], mined: amounts(saved.mined), studied: amounts(saved.studied),
      objective: saved.objective + (saved.objective >= 12 ? 1 : 0),
      buildings: saved.buildings.map((b: Building) => ({
        ...b, ore: amounts(b.ore), delivered: amounts(b.delivered), ammo: b.ammo * (shots[b.type] ?? 1), good: b.good * (shots[b.type] ?? 1),
      })),
    });
  }
  // Version 7 had only one kind of creature.
  if (saved?.version === 7) return migrate({ ...saved, version: 8, goo: [], leftOut: [], enemies: saved.enemies.map((e: Enemy) => ({ ...e, wave: saved.wave })) });
  if (saved?.version === 8) {
    // Version 8 had research points instead of items for each technology, five kinds of items fewer, and no verdanite.
    const { points: _, ...rest } = saved;
    const w: World = {
      ...rest, version: 9, queue: [], given: {}, mined: amounts(saved.mined), studied: amounts(saved.studied), tally: amounts(saved.tally),
      buildings: saved.buildings.map((b: Building) => ({ ...b, ore: amounts(b.ore), delivered: amounts(b.delivered) })),
    };
    if (!w.mission && !w.siege) addPatches(w, 2);
    return migrate(w);
  }
  if (saved?.version === 9) {
    // In version 9 research sped up every machine at once, and there was one goal fewer.
    const mark = saved.research.includes('plasma') ? 3 : saved.research.includes('furnaces') ? 2 : 1;
    return migrate({
      ...saved, version: 10, objective: saved.objective + (!saved.mission && !saved.mode && saved.objective >= 13 ? 1 : 0),
      buildings: saved.buildings.map((b: Building) => (mark > 1 && b.done && MARKS.cost[b.type] ? { ...b, mark } : b)),
    });
  }
  if (saved?.version === 10) {
    // Version 10 had two kinds of items fewer, and the open game was over after ten waves. Now those are a step on the way to the Gate.
    const goesOn = !saved.mission && !saved.mode && !saved.siege && saved.red.includes(2);
    return migrate({
      ...saved, version: 11, mined: amounts(saved.mined), studied: amounts(saved.studied), tally: amounts(saved.tally), finishedTick: goesOn ? null : saved.finishedTick,
      buildings: saved.buildings.map((b: Building) => ({ ...b, ore: amounts(b.ore), delivered: amounts(b.delivered), ...(b.raise ? { raise: amounts(b.raise) } : {}) })),
    });
  }
  if (saved?.version === 11) {
    // In version 11 train stations were smaller. They go, and everything in them and on the trains goes back to the Core.
    const gone: Building[] = saved.buildings.filter((b: Building) => b.type === 'stop'), core: Building = saved.buildings[0], ore = { ...core.ore };
    const back = (a: Partial<Amounts>) => { for (const r of RESOURCES) ore[r] += a[r] ?? 0; };
    for (const b of gone) { back(b.done ? BUILDINGS.stop.cost : b.delivered); back(b.ore); }
    for (const l of (saved.lines ?? []) as Line[]) { back(l.load); back({ plate: Math.ceil(l.tiles.length / 2) }); }
    return { ...saved, version: WORLD_VERSION, lines: [], buildings: saved.buildings.filter((b: Building) => b.type !== 'stop').map((b: Building) => (b === core && gone.length ? { ...b, ore } : b)) };
  }
  if (saved?.version !== WORLD_VERSION) return null;
  // The first games in Rail World had ordinary waves.
  if (isRail(saved) && !saved.pack && !saved.mode) packUp(saved);
  return saved;
}

/** How many ordinary waves one wave of this game stands for. */
export const packOf = (w: World) => w.pack ?? 1;
/** Has waves come several at a time. What has been counted so far is counted in those as well. */
function packUp(w: World) {
  const p = w.pack = RAIL.pack;
  if (!w.wave) w.nextWave += (p - 1) * WAVES.everySeconds * TICKS_PER_SECOND;
  for (const e of w.enemies) if (e.wave) e.wave = Math.max(1, Math.floor(e.wave / p));
  w.wave = Math.floor(w.wave / p);
  w.cleared = Math.min(w.wave, Math.floor(w.cleared / p));
  if (w.iron) w.iron = Math.max(w.wave + 1, Math.ceil(w.iron / p));
}

/** Verdanite beside a nest is out of reach of drones and rigs for as long as the nest is alive. */
export function guarded(w: World, tile: number): boolean {
  if (!w.nests || w.red[tile] !== 2) return false;
  const x = (tile % w.size) + 0.5, y = Math.floor(tile / w.size) + 0.5;
  return w.enemies.some((e) => e.type === 'nest' && e.hp > 0 && Math.hypot(e.x - x, e.y - y) <= NEST.wakes);
}
export function centre(b: { type: BuildingType; x: number; y: number; turned?: boolean }): { x: number; y: number } {
  const d = footprint(b);
  return { x: b.x + d.w / 2, y: b.y + d.h / 2 };
}

type Rand = () => number;

/** Grows a random patch of tiles outward from a point. */
export function blob(size: number, rand: Rand, cx: number, cy: number, count: number, ok: (i: number) => boolean, put: (i: number) => void): number {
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
  return placed;
}

/** Where each kind of ore lies around the Core: how many patches, how far out, how many tiles each, and how rich. */
const RINGS = {
  red: [[2, 14, 7, 10], [3, 24, 12, 16]], green: [[3, 28, 14, 20]],
  wide: { red: [[2, 14, 7, 10], [3, 24, 12, 16], [4, 40, 16, 30], [4, 54, 20, 40]], green: [[2, 30, 10, 14]] },
  rail: { red: [[2, 14, 7, 10], [2, 25, 12, 32]], green: [[2, 30, 10, 14]] },
};
/** Red is rare: a few small patches, none right beside the Core, kept clear of blue ore. */
function addPatches(w: World, kind: 1 | 2, scale = ORE_RICHNESS) {
  const n = w.size, rand = rng(w.seed * 53 + (kind === 1 ? 7 : 31)), mid = n / 2;
  const built = new Set<number>(w.belts.map((b) => b.tile));
  for (const b of w.buildings) {
    const d = footprint(b);
    for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) built.add(y * n + x);
  }
  if (w.vents) for (const t of keepClear(w)) built.add(t);
  const clear = (i: number) => {
    return !w.oreMax[i] && !w.high?.[i] && !w.rocks[i] && !built.has(i) && ![1, -1, n, -n].some((o) => w.oreMax[i + o] && w.red[i + o] !== kind);
  };
  for (const [count, dist, tiles, richness] of (w.size >= RAIL_MAP ? RINGS.rail : w.size > 64 ? RINGS.wide : RINGS)[kind === 1 ? 'red' : 'green']) {
    const base = rand() * Math.PI * 2;
    for (let k = 0; k < count; k++) {
      // Try spots around the ring until one has room.
      for (let tries = 0; tries < 60; tries++) {
        const a = base + (k / count) * Math.PI * 2 + (rand() - 0.5) * (0.4 + tries * 0.1), r = dist + (rand() - 0.5) * 4;
        const spots: number[] = [];
        if (blob(n, rand, mid + Math.cos(a) * r, mid + Math.sin(a) * r, tiles, clear, (i) => spots.push(i)) < tiles) continue;
        for (const i of spots) {
          w.red[i] = kind;
          w.ore[i] = w.oreMax[i] = Math.round(richness * scale * (0.8 + rand() * 0.4));
        }
        break;
      }
    }
  }
}

/** Tiles around nests and vents, which stay free of loose rock. */
function keepClear(w: World): Set<number> {
  const out = new Set<number>(), n = w.size;
  const add = (cx: number, cy: number, r: number) => { for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (x >= 0 && y >= 0 && x < n && y < n) out.add(y * n + x); };
  for (const e of w.enemies) add(Math.floor(e.x), Math.floor(e.y), 3);
  for (const t of w.vents ?? []) add(t % n, Math.floor(t / n), 2);
  return out;
}

/** Shapes a wide map: nests beside the richest verdanite, high ground, chasms and heat vents. */
function carve(w: World) {
  const n = w.size, rail = n >= RAIL_MAP, mid = n / 2, rand = rng(w.seed * 7919 + 11), high = w.high = new Array(n * n).fill(0) as number[];
  const at = (x: number, y: number) => Math.floor(y) * n + Math.floor(x), inside = (x: number, y: number, m: number) => x >= m && y >= m && x < n - m && y < n - m;
  const far = (x: number, y: number) => Math.hypot(x - mid, y - mid);

  const turn = rand() * Math.PI * 2, sides = rail ? nestSides(rand, turn) : [];
  w.nests = NEST.count;
  for (let k = 0; k < NEST.count; k++) {
    const a = rail ? sides[k] : turn + ((k + (rand() - 0.5) * 0.4) / NEST.count) * Math.PI * 2, r = rail ? outTo(n, a) * (RAIL.nests.out + rand() * RAIL.nests.more) : 46 + rand() * 7;
    const x = Math.floor(mid + Math.cos(a) * r), y = Math.floor(mid + Math.sin(a) * r), side = rand() < 0.5 ? 1 : -1;
    for (let ty = y - 3; ty <= y + 3; ty++) for (let tx = x - 3; tx <= x + 3; tx++) { const i = at(tx, ty); w.ore[i] = w.oreMax[i] = w.red[i] = 0; }
    w.enemies.push({ id: w.nextId++, type: 'nest', x: x + 0.5, y: y + 0.5, hp: ENEMIES.nest.hp, timer: 0 });
    // Verdanite off to one side of it, so that it is never in the way of a wave.
    blob(n, rand, x - Math.sin(a) * 7 * side, y + Math.cos(a) * 7 * side, 24, (i) => Math.hypot((i % n) - x, Math.floor(i / n) - y) > 3.5,
      (i) => { w.red[i] = 2; w.ore[i] = w.oreMax[i] = Math.round(40 * ORE_RICHNESS * (0.8 + rand() * 0.4)); });
  }
  const nests = w.enemies.map((e) => ({ x: e.x, y: e.y })), apart = (x: number, y: number, d: number) => nests.every((e) => Math.hypot(e.x - x, e.y - y) > d);

  if (rail) canyons(w, rand, farPatches(w, rand, nests), apart);

  // High ground. The first is close to the Core, so that everybody finds one.
  for (let k = 0, tries = 0; k < (rail ? RAIL.hills : 10) && tries < (rail ? 1500 : 500); tries++) {
    const a = rand() * Math.PI * 2, r = k ? 20 + rand() * (rail ? outTo(n, a) - 20 : 36) : 11 + rand() * 4, cx = mid + Math.cos(a) * r, cy = mid + Math.sin(a) * r;
    const wide = 2.6 + rand() * 3, deep = 2.4 + rand() * 2, lean = rand() * Math.PI, wave = rand() * 6, tiles: number[] = [];
    let ok = true;
    for (let y = Math.floor(cy - 8); y <= cy + 8 && ok; y++) for (let x = Math.floor(cx - 8); x <= cx + 8; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, u = dx * Math.cos(lean) + dy * Math.sin(lean), v = dy * Math.cos(lean) - dx * Math.sin(lean);
      const edge = Math.hypot(u / wide, v / deep) - 0.16 * Math.sin(3 * Math.atan2(v, u) + wave);
      if (edge > 1 + 1.3 / deep) continue;
      if (!inside(x, y, 3) || far(x, y) < 6 || w.oreMax[at(x, y)] || w.rocks[at(x, y)] || high[at(x, y)] || !apart(x, y, 7)) { ok = false; break; }
      if (edge <= 1) tiles.push(at(x, y));
    }
    if (!ok || tiles.length < 14) continue;
    for (const i of tiles) high[i] = 1;
    k++;
  }

  // Chasms: long crooked rifts, each with a bridge of solid ground somewhere in the middle.
  const nearHigh = (x: number, y: number) => [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => high[at(x + dx, y + dy)]));
  for (let k = 0, all = rail ? RAIL.canyons.far : 7; k < all; k++) {
    const a = turn + ((k + rand()) / all) * Math.PI * 2, r = rail ? 50 + rand() * (outTo(n, a) - 50) : 18 + rand() * 26, steps = 16 + Math.floor(rand() * 14), bridge = Math.floor(steps * (0.35 + rand() * 0.3));
    let x = mid + Math.cos(a) * r, y = mid + Math.sin(a) * r, way = a + Math.PI / 2 + (rand() - 0.5) * 1.2;
    for (let s = 0; s < steps; s++) {
      way += (rand() - 0.5) * 0.7;
      x += Math.cos(way);
      y += Math.sin(way);
      if (Math.abs(s - bridge) <= 2) continue;
      const wide = 0.8 + Math.sin((s / steps) * Math.PI) * 1.1;
      for (let ty = Math.floor(y - 3); ty <= y + 3; ty++) for (let tx = Math.floor(x - 3); tx <= x + 3; tx++) {
        if (!inside(tx, ty, 1) || Math.hypot(tx + 0.5 - x, ty + 0.5 - y) > wide || far(tx, ty) < 10 || !apart(tx, ty, 6)) continue;
        if (!w.oreMax[at(tx, ty)] && !nearHigh(tx, ty)) w.rocks[at(tx, ty)] = 2;
      }
    }
  }

  // Vents, the first within easy reach.
  const vents: number[] = w.vents = [];
  for (let tries = 0; vents.length < (rail ? RAIL.vents : 8) && tries < (rail ? 2000 : 800); tries++) {
    const a = rand() * Math.PI * 2, r = vents.length ? 12 + rand() * (rail ? outTo(n, a) - 12 : 40) : 7 + rand() * 4, x = Math.floor(mid + Math.cos(a) * r), y = Math.floor(mid + Math.sin(a) * r);
    let ok = inside(x, y, 4) && apart(x, y, 8) && vents.every((t) => Math.hypot((t % n) - x, Math.floor(t / n) - y) > 9);
    for (let dy = -2; dy <= 2 && ok; dy++) for (let dx = -2; dx <= 2; dx++) { const i = at(x + dx, y + dy); if (w.oreMax[i] || w.rocks[i] || high[i]) ok = false; }
    if (ok) vents.push(at(x, y));
  }
}

/** Rail World: how far it is from the Core to where the map gets too narrow to use, in a direction. */
const outTo = (n: number, a: number) => (n / 2 - RAIL.margin) / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
/** Rail World: the directions of the nests. They are spread evenly along the sides of the map, and leave the corners to rich patches. */
function nestSides(rand: Rand, turn: number): number[] {
  const half = RAIL_MAP / 2 - RAIL.margin, side = 2 * (half - RAIL.nests.corner), all = side * 4;
  return Array.from({ length: NEST.count }, (_, k) => {
    // So far along the sides, one after the other.
    const at = ((turn / (Math.PI * 2) + (k + (rand() - 0.5) * 0.3) / NEST.count + 1) % 1) * all, s = Math.floor(at / side);
    return Math.atan2(at - s * side - side / 2, half) + (s * Math.PI) / 2;
  });
}

/** Rail World: rich patches all over the land outside the canyons, well away from the nests and from each other. The richest are in the corners. */
function farPatches(w: World, rand: Rand, nests: { x: number; y: number }[]): { x: number; y: number }[] {
  const n = w.size, mid = n / 2, { blue, red, near, out, corner, prize, apart, clear } = RAIL.patches, all = blue.count + red.count, first = Math.floor(rand() * corner), spots: { x: number; y: number }[] = [];
  for (let k = 0; k < all; k++) {
    // Red ones spread out evenly among the others.
    const kind = Math.floor(((k + 1) * red.count) / all) > Math.floor((k * red.count) / all) ? 1 : 0, lot = kind ? red : blue, far = k < corner;
    let best: { x: number; y: number } | undefined, most = -Infinity;
    for (let tries = 0; tries < 200; tries++) {
      const a = far ? ((first + k + 0.5) / corner) * Math.PI * 2 + (rand() - 0.5) * 0.12 : rand() * Math.PI * 2, r = far ? outTo(n, a) * (out - rand() * 0.06) : near + rand() * (outTo(n, a) * out - near);
      const x = mid + Math.cos(a) * r, y = mid + Math.sin(a) * r;
      // Wherever there is most room, counted in what it should have at least.
      const room = Math.min(...nests.map((e) => Math.hypot(e.x - x, e.y - y) / clear), ...spots.map((o) => Math.hypot(o.x - x, o.y - y) / apart));
      if (room > most) { most = room; best = { x, y }; }
    }
    spots.push(best!);
    blob(n, rand, best!.x, best!.y, lot.tiles, (i) => !w.oreMax[i], (i) => { w.red[i] = kind; w.ore[i] = w.oreMax[i] = Math.round(lot.rich * (far ? prize : 1) * ORE_RICHNESS * (0.8 + rand() * 0.4)); });
  }
  return spots;
}

/** Rail World: a broken ring of canyons around the starting area, and a crescent before each far patch. Belts and the swarm have to go around, track does not. */
function canyons(w: World, rand: Rand, patches: { x: number; y: number }[], apart: (x: number, y: number, d: number) => boolean) {
  const n = w.size, mid = n / 2, { at, passes, pass } = RAIL.canyons, turn = rand() * Math.PI * 2, phase = rand() * 6, step = 0.5 / at;
  const dig = (x: number, y: number, wide: number) => {
    for (let ty = Math.floor(y - 3); ty <= y + 3; ty++) for (let tx = Math.floor(x - 3); tx <= x + 3; tx++) {
      if (tx > 0 && ty > 0 && tx < n - 1 && ty < n - 1 && Math.hypot(tx + 0.5 - x, ty + 0.5 - y) <= wide && !w.oreMax[ty * n + tx] && apart(tx, ty, 6)) w.rocks[ty * n + tx] = 2;
    }
  };
  for (let a = 0; a < Math.PI * 2; a += step) {
    // How far along it is from the middle of the nearest pass, in tiles.
    const part = (a / (Math.PI * 2)) * passes, gap = Math.abs(part - Math.round(part)) * ((Math.PI * 2 * at) / passes) - pass / 2;
    if (gap < 0) continue;
    const r = at + Math.sin(a * 3 + phase) * 3 + Math.sin(a * 7 + phase * 2) * 1.3, x = mid + Math.cos(a + turn) * r, y = mid + Math.sin(a + turn) * r, wide = Math.min(2.3, 1 + gap * 0.25) + Math.sin(a * 11 + phase) * 0.35;
    dig(x, y, wide);
  }
  const { round, half } = RAIL.canyons;
  for (const p of patches) {
    const facing = Math.atan2(mid - p.y, mid - p.x), wave = rand() * 6;
    for (let a = -half; a <= half; a += 0.5 / round / (Math.PI * 2)) {
      const r = round + Math.sin(a * 20 + wave) * 1.2, turned = facing + a * Math.PI * 2;
      dig(p.x + Math.cos(turned) * r, p.y + Math.sin(turned) * r, 0.9 + (1 - Math.abs(a) / half) * 1.3);
    }
  }
}

/** Makes sure that every nest can be reached on foot, by breaking a way straight to the Core if need be. */
function openWays(w: World) {
  const n = w.size, mid = n / 2;
  for (const e of w.enemies) {
    const seen = new Uint8Array(n * n), todo = [Math.floor(mid) * n + Math.floor(mid)];
    seen[todo[0]] = 1;
    for (let i = todo.pop(); i !== undefined; i = todo.pop()) for (const [j, ok] of [[i + 1, (i + 1) % n], [i - 1, i % n], [i + n, i + n < n * n], [i - n, i >= n]] as [number, unknown][]) {
      if (ok && !seen[j] && !w.rocks[j] && !w.high?.[j]) { seen[j] = 1; todo.push(j); }
    }
    if (seen[Math.floor(e.y) * n + Math.floor(e.x)]) continue;
    for (let t = 0; t <= 1; t += 0.5 / n) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1]]) {
      const i = Math.floor(e.y + (mid - e.y) * t + dy) * n + Math.floor(e.x + (mid - e.x) * t + dx);
      w.rocks[i] = 0;
      if (w.high) w.high[i] = 0;
    }
  }
}

/** A map with nothing on it but the Core, given by its top-left tile. */
export function bareWorld(seed: number, cx = MAP_SIZE / 2 - 1, cy = MAP_SIZE / 2 - 1, size = MAP_SIZE): World {
  const n = size * size;
  const w: World = {
    version: WORLD_VERSION, seed, tick: 0, size, nextId: 1,
    rocks: new Array(n).fill(0), ore: new Array(n).fill(0), red: new Array(n).fill(0), oreMax: new Array(n).fill(0),
    buildings: [], drones: [], ...freshThreat(0), ...freshBelts(), mined: amounts(), made: 0, links: [], ...freshResearch(), objective: 0, finishedTick: null,
  };
  const core = makeBuilding(w.nextId++, 'core', cx, cy);
  core.done = true;
  core.ore.blue = START_ORE;
  w.buildings.push(core);
  w.tally = amounts();
  return w;
}

/** Everything but the story and tower defense is played on a wide map. */
export const createWide = (seed: number, mode?: ModeId) => createWorld(seed, mode, WIDE_MAP);
/** The open game as Rail World. Its size is what tells it apart. */
export const createRail = (seed: number) => createWorld(seed, undefined, RAIL_MAP);
export const isRail = (w: World) => w.size >= RAIL_MAP;
/** A random map. The one of 64 tiles is the open kind from before there were wide ones, which tests still build on. */
export function createWorld(seed: number, mode?: ModeId, across = MAP_SIZE): World {
  const w = bareWorld(seed, across / 2 - 1, across / 2 - 1, across), size = w.size, rand = rng(seed), c = centre(w.buildings[0]);
  if (mode) w.mode = mode;
  if (across >= WIDE_MAP) w.zones = true;
  if (across >= RAIL_MAP) packUp(w);

  const distToCore = (i: number) => Math.hypot((i % size) + 0.5 - c.x, Math.floor(i / size) + 0.5 - c.y);

  // A small patch near the Core, then rings of bigger and richer ones farther out.
  const base = rand() * Math.PI * 2;
  const ring = (count: number, dist: number, tiles: number, richness: number, offset: number) => {
    for (let k = 0; k < count; k++) {
      const a = base + offset + (k / count) * Math.PI * 2 + (rand() - 0.5) * 0.4;
      const r = dist + (rand() - 0.5) * 3;
      blob(size, rand, c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, tiles,
        (i) => distToCore(i) > 4 && !w.ore[i],
        (i) => { w.ore[i] = w.oreMax[i] = Math.round(richness * ORE_RICHNESS * (0.8 + rand() * 0.4)); });
    }
  };
  ring(1, 9, 10, 15, 0);
  ring(4, 17, 18, 24, 0.8);
  if (size >= RAIL_MAP) ring(3, 27, 30, 80, 0.3); else ring(6, 26, 26, 40, 0.3);
  if (size === WIDE_MAP) {
    ring(7, 40, 32, 50, 0.9);
    ring(5, 54, 36, 70, 0.1);
    carve(w);
  }
  if (size >= RAIL_MAP) carve(w);

  const crowded = keepClear(w);
  for (let k = 0; k < (size >= RAIL_MAP ? RAIL.rocks : size === WIDE_MAP ? 130 : 44); k++) {
    blob(size, rand, rand() * size, rand() * size, 2 + Math.floor(rand() * 6),
      (i) => distToCore(i) > 6 && !w.ore[i] && !w.high?.[i] && !w.rocks[i] && !crowded.has(i), (i) => { w.rocks[i] = 1; });
  }

  addPatches(w, 1);
  addPatches(w, 2);
  if (size >= WIDE_MAP) openWays(w);

  for (let k = 0; k < DRONE.startCount; k++) {
    w.drones.push(makeDrone(w.nextId++, c.x - 1 + k * 2, c.y + 2.4));
  }
  return w;
}
