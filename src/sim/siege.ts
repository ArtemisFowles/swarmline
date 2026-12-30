import { makeEnemy, stepEffects, stepTurret } from './combat';
import { BASIN, canAim, SPOTS, WALL, wareOf, type SpotKind, HARM_NAMES, QUAKE, TOWER_TYPES, OFFER, RELIC, RELICS, type RelicId, COLD, FOES, MATCH, type Upgrade3, GOODS, SHOP, BUILDINGS, ENEMIES, ENEMY, EFFECTS, RANKS, SIEGE, TICKS_PER_SECOND, TOWERS, upgradesFor, type BuildingType, type EnemyType, type GoodId } from './data';
import { chillOf, force, maxShots, ranked, reach, shotDamage, shotTicks } from './research';
import { locked, beside, cellAt, changed, createMaze, leftToGo, middleOf, rimOf, spotAt, walk, wallAt, whyNot } from './maze';
import type { Command, GameEvent } from './sim';
import { bareWorld, blob, centre, makeBuilding, rng, type Building, type Enemy, type ModeId, type World } from './world';

// Tower defense: creatures walk along fixed lanes to the Core, and the player buys turrets on high ground with
// what each kill pays. There are no drones, no ore and no ammo to look after.

export type SiegeId = 'switchback' | 'fork' | 'crossfire' | 'maze';
interface Point { x: number; y: number }
export interface SiegeMap {
  id: SiegeId;
  name: string;
  about: string;
  /** The corners of each lane, from where creatures appear to the Core. */
  lanes: [number, number][][];
  /** The middle of the Core. */
  core: Point;
  /** Blocks of high ground: left, top, width, height. Whatever is too close to a lane is cut away. */
  high: [number, number, number, number][];
  /** Places where the lane narrows, so that creatures bunch up and slow down. */
  chokes: Point[];
  /** How much tougher creatures get with every wave: 1.1 is 10%. */
  growth: number;
  /** How many lanes a wave uses. */
  open: (wave: number) => number;
}

export const SIEGE_MAPS: SiegeMap[] = [
  {
    id: 'switchback', name: 'Switchback', about: 'One long lane that doubles back on itself. A good place to start.',
    lanes: [[[2, 14], [50, 14], [50, 31], [14, 31], [14, 48], [52, 48]]], core: { x: 53.5, y: 48 },
    high: [[8, 5, 10, 8], [26, 4, 8, 8], [20, 17, 12, 11], [38, 17, 10, 12], [53, 18, 7, 12], [4, 34, 8, 11], [17, 34, 11, 11], [36, 34, 10, 11], [24, 51, 9, 7]],
    chokes: [{ x: 32, y: 31 }, { x: 32, y: 48 }],
    growth: 1.145,
    open: () => 1,
  },
  {
    id: 'fork', name: 'The Fork', about: 'Two lanes that join for the last stretch. Guard both, or make a stand where they meet.',
    lanes: [[[2, 8], [36, 8], [36, 20], [16, 20], [16, 32], [56, 32]], [[2, 56], [36, 56], [36, 44], [16, 44], [16, 32], [56, 32]]], core: { x: 57.5, y: 32 },
    high: [[14, 11, 9, 6], [27, 11, 7, 7], [39, 9, 7, 9], [7, 26, 6, 12], [20, 23, 9, 7], [34, 23, 10, 7], [20, 34, 9, 7], [34, 34, 10, 7], [14, 47, 9, 6], [27, 46, 7, 7], [39, 46, 7, 9]],
    chokes: [{ x: 26, y: 20 }, { x: 26, y: 44 }, { x: 36, y: 32 }],
    growth: 1.165,
    open: (wave) => (wave < 4 ? 1 : 2),
  },
  {
    id: 'crossfire', name: 'Crossfire', about: 'Three lanes from three sides, and never quite enough credits.',
    lanes: [
      [[32, 2], [32, 12], [40, 12], [40, 22], [24, 22], [24, 34], [37, 34], [37, 44], [32, 44], [32, 54]],
      [[2, 10], [15, 10], [15, 26], [6, 26], [6, 43], [20, 43], [20, 56], [31, 56]],
      [[62, 10], [49, 10], [49, 26], [58, 26], [58, 43], [45, 43], [45, 56], [33, 56]],
    ], core: { x: 32, y: 56 },
    high: [[18, 8, 9, 9], [42, 6, 5, 12], [28, 14, 9, 6], [27, 25, 11, 7], [9, 29, 12, 11], [42, 26, 13, 14], [23, 38, 11, 15], [35, 46, 8, 8], [4, 13, 8, 10], [52, 13, 8, 10]],
    chokes: [{ x: 32, y: 22 }, { x: 6, y: 34 }, { x: 58, y: 34 }],
    growth: 1.125,
    open: (wave) => (wave < 3 ? 1 : wave < 7 ? 2 : 3),
  },
];
/** The basin is different every time, so what is where is part of the game itself. See maze.ts. */
export const BASIN_MAP: SiegeMap = { id: 'maze', name: 'The Basin', about: 'No lanes. Wall off your own maze, and make them walk it.', lanes: [], core: { x: 0, y: 0 }, high: [], chokes: [], growth: BASIN.growth, open: () => 1 };
const byId = new Map<ModeId, SiegeMap>([...SIEGE_MAPS, BASIN_MAP].map((m) => [m.id, m]));
export const isSiege = (id: string): id is SiegeId => byId.has(id as ModeId);
export const siegeMap = (w: World): SiegeMap | undefined => (w.siege ? byId.get(w.mode!) : undefined);

// ---- The ground ----

/** Half the width of a lane, and how far from its middle creatures may walk. */
export const LANE = { half: 1.6, spread: 1.05, apart: 2.3 };
/** A choke squeezes the lane to this share of its width over so many tiles, and creatures to this share of their speed. */
export const CHOKE = { reach: 3.5, width: 0.42, pace: 0.55 };
/** How wide the lane is at a point, compared with usual: 1, or less in a choke. */
export function squeeze(m: SiegeMap, x: number, y: number): number {
  let k = 1;
  for (const c of m.chokes) { const d = Math.hypot(c.x - x, c.y - y) / CHOKE.reach; if (d < 1) k = Math.min(k, CHOKE.width + (1 - CHOKE.width) * Math.max(0, d - 0.45) / 0.55); }
  return k;
}
const STEP = 0.25;
interface Ground { lanes: Point[][]; high: Uint8Array; pads: Point[] }
const grounds = new Map<string, Ground>();

/** A lane as closely spaced points, with its corners rounded. */
function path(corners: [number, number][]): Point[] {
  const pts: Point[] = [], R = 2.6;
  corners.forEach(([x, y], k) => {
    const a = corners[k - 1], b = corners[k + 1];
    if (!a || !b) { pts.push({ x, y }); return; }
    const la = Math.hypot(a[0] - x, a[1] - y), lb = Math.hypot(b[0] - x, b[1] - y), r = Math.min(R, la / 2, lb / 2);
    const p = { x: x + ((a[0] - x) / la) * r, y: y + ((a[1] - y) / la) * r }, q = { x: x + ((b[0] - x) / lb) * r, y: y + ((b[1] - y) / lb) * r };
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, u = 1 - t;
      pts.push({ x: u * u * p.x + 2 * u * t * x + t * t * q.x, y: u * u * p.y + 2 * u * t * y + t * t * q.y });
    }
  });
  // Even steps, so that distance along the lane is just an index.
  const out = [pts[0]];
  let owed = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], len = Math.hypot(b.x - a.x, b.y - a.y);
    for (owed += len; owed >= STEP; owed -= STEP) { const t = 1 - (owed - STEP) / len; out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
  }
  return out;
}

/** How wide a pad is, in tiles. Each holds one turret, whatever its size. */
export const PAD = 3;
/** The most pads along one side of a block, unless the block is exactly as big as a longer grid. */
export const SIDE = 3;
/** The biggest grid of pads that fits in one spot, as central as can be: where it starts, and how many pads it has each way. */
function gridIn([x0, y0, w, h]: [number, number, number, number], free: (x: number, y: number) => boolean): [number, number, number, number] | undefined {
  // The long block of the Fork is drawn to size.
  if (w === 2 * PAD && h === 4 * PAD) return [x0, y0, 2, 4];
  let best: [number, number, number, number] | undefined, most = -Infinity;
  for (let cols = 1; cols <= SIDE; cols++) for (let rows = 1; rows <= SIDE; rows++) {
    const wide = cols * PAD, deep = rows * PAD;
    for (let x = 0; x <= w - wide; x++) for (let y = 0; y <= h - deep; y++) {
      const score = cols * rows * 1000 - Math.hypot(x - (w - wide) / 2, y - (h - deep) / 2);
      if (score <= most) continue;
      let ok = true;
      for (let k = 0; ok && k < wide * deep; k++) ok = free(x0 + x + (k % wide), y0 + y + Math.floor(k / wide));
      if (ok) { best = [x0 + x, y0 + y, cols, rows]; most = score; }
    }
  }
  return best;
}

export function groundOf(m: SiegeMap, size: number): Ground {
  const known = grounds.get(m.id);
  if (known) return known;
  if (m.id === 'maze') { const g = { lanes: [], high: rimOf(size), pads: [] }; grounds.set(m.id, g); return g; }
  const lanes = m.lanes.map(path), high = new Uint8Array(size * size);
  const pads: Point[] = [], free = (x: number, y: number) => x >= 1 && y >= 1 && x < size - 1 && y < size - 1 && !high[y * size + x]
    && Math.hypot(x + 0.5 - m.core.x, y + 0.5 - m.core.y) >= 4 && lanes.every((l) => l.every((p) => Math.hypot(p.x - x - 0.5, p.y - y - 0.5) >= LANE.apart));
  // Each block is exactly as big as its pads, so that turrets stand right up to the edges and in the corners.
  for (const spot of m.high) {
    const grid = gridIn(spot, free);
    if (!grid) continue;
    const [x0, y0, cols, rows] = grid;
    for (let y = 0; y < rows * PAD; y++) for (let x = 0; x < cols * PAD; x++) high[(y0 + y) * size + x0 + x] = 1;
    for (let k = 0; k < cols * rows; k++) pads.push({ x: x0 + ((k % cols) + 0.5) * PAD, y: y0 + (Math.floor(k / cols) + 0.5) * PAD });
  }
  const g = { lanes, high, pads };
  grounds.set(m.id, g);
  return g;
}
export const laneLength = (w: World, lane: number) => (groundOf(siegeMap(w)!, w.size).lanes[lane].length - 1) * STEP;
/** Whether a tile is high ground, where turrets can stand. */
export const isHigh = (w: World, tile: number) => { const m = siegeMap(w); return !!m && !!groundOf(m, w.size).high[tile]; };

/** How many waves there are to beat, and the one that brings the warden. */
export const wavesOf = (w: World) => (w.siege?.maze ? BASIN.waves : SIEGE.waves);
/** Nothing can be stopped in the basin, so there is no warden to kill there, and no swarm heart. */
export const hasHeart = (w: World) => !!w.siege && !w.siege.maze;
/** The score of a game in the basin, which has no lives to lose. */
export const scoreOf = (w: World) => Math.round((w.siege?.dealt ?? 0) + w.kills * BASIN.kill);
/** In tiles a second. */
export const speedOf = (w: World, type: EnemyType) => (w.siege?.maze ? BASIN.speed(ENEMIES[type].speed) : ENEMIES[type].speed);

/** The share of its usual speed that a creature has. */
const paceOf = (e: Enemy) => (e.chill ? 1 - (e.by?.chill?.power || 1 - EFFECTS.chill.pace) : 1);
/** The order in which a turret picks its target: the lowest goes first. Among equals, whichever is closest to getting through. */
export function choice(w: World, b: Building, e: Enemy): number {
  const left = toGo(w, e), speed = speedOf(w, e.type ?? 'crawler') * paceOf(e);
  switch (b.aim) {
    case 'last': return -left;
    case 'strong': return -e.hp * 1e4 + left;
    case 'weak': return e.hp * 1e4 + left;
    case 'fast': return -Math.round(speed * 100) * 1e4 + left;
    case 'slow': return Math.round(speed * 100) * 1e4 + left;
    default: return left;
  }
}
/** Puts a creature where it has got to on its lane. */
function stand(w: World, e: Enemy) {
  const l = groundOf(siegeMap(w)!, w.size).lanes[e.lane!], f = Math.max(0, Math.min(l.length - 1.001, e.gone! / STEP)), i = Math.floor(f), t = f - i;
  const a = l[i], b = l[i + 1], back = l[Math.max(0, i - 2)], on = l[Math.min(l.length - 1, i + 3)], len = Math.hypot(on.x - back.x, on.y - back.y) || 1;
  const side = e.side! * squeeze(siegeMap(w)!, a.x, a.y);
  e.x = a.x + (b.x - a.x) * t - ((on.y - back.y) / len) * side;
  e.y = a.y + (b.y - a.y) * t + ((on.x - back.x) / len) * side;
}
/** How far a creature still has to go. Turrets shoot at whichever is closest to getting through. */
export const toGo = (w: World, e: Enemy) => w.siege!.maze ? leftToGo(w, e) : laneLength(w, e.lane ?? 0) - (e.gone ?? 0);

function join(w: World, e: Enemy, lane: number, gone: number, side: number, tough: number) {
  e.max = e.hp = Math.round(ENEMIES[e.type ?? 'crawler'].hp * tough * (w.siege!.maze ? BASIN.tough : 1) * (w.siege!.relic === 'march' ? RELIC.tough : 1));
  e.lane = lane;
  if (w.siege!.maze) { e.side = side; return; }
  e.gone = Math.max(0, gone);
  e.side = Math.max(-LANE.spread, Math.min(LANE.spread, side));
  stand(w, e);
}
/** Young creatures carry on along their parent's lane. */
export function follow(w: World, young: Enemy, parent: Enemy, k: number) {
  join(w, young, parent.lane!, parent.gone! + (k % 3 - 1) * 0.5, parent.side! + ((k * 2) % 3 - 1) * 0.5, SIEGE.tough(parent.wave ?? 1, siegeMap(w)!.growth));
  if (w.siege!.maze) beside(young, parent, k);
  young.wave = parent.wave;
}

/** The first four, for games from before there were more to draw from. */
const FIRST: RelicId[] = ['longshot', 'overdrive', 'siege', 'toxic'];
export const offered = (w: World): RelicId[] => w.siege!.offer ?? FIRST;
function offerOf(luck: number): RelicId[] {
  if (!luck) return FIRST;
  const pool = Object.keys(RELICS) as RelicId[], rand = rng(luck);
  return Array.from({ length: OFFER }, () => pool.splice(Math.floor(rand() * pool.length), 1)[0]);
}
/** `luck`: which of the big changes this game offers. */
export function createSiege(id: SiegeId, luck = 0): World {
  if (id === 'maze') return createBasin(luck || 1);
  const m = byId.get(id)!, seed = 4100 + SIEGE_MAPS.indexOf(m) * 37, w = bareWorld(seed, Math.round(m.core.x - 1.5), Math.round(m.core.y - 1.5)), n = w.size;
  w.mode = id;
  w.siege = { cash: SIEGE.cash, lives: SIEGE.lives, goods: { damage: 0, rate: 0, range: 0, bounty: 0 }, hearts: 0, queue: [], pads: PADS, offer: offerOf(luck) };
  w.nextWave = SIEGE.firstSeconds * TICKS_PER_SECOND;
  w.buildings[0].ore.blue = 0;
  // Loose rocks lie about wherever there is neither a lane nor high ground.
  const g = groundOf(m, n), rand = rng(seed);
  const free = (i: number) => {
    const x = (i % n) + 0.5, y = Math.floor(i / n) + 0.5;
    return !g.high[i] && ![1, -1, n, -n].some((d) => g.high[i + d]) && Math.hypot(x - m.core.x, y - m.core.y) > 4 && g.lanes.every((l) => l.every((p) => Math.hypot(p.x - x, p.y - y) > 2.6));
  };
  // Rocks pinch the lane at the chokes.
  for (const c of m.chokes) for (let y = Math.floor(c.y) - 3; y <= c.y + 3; y++) for (let x = Math.floor(c.x) - 3; x <= c.x + 3; x++) {
    const px = x + 0.5, py = y + 0.5, i = y * n + x, off = Math.min(...g.lanes.flatMap((l) => l.map((p) => Math.hypot(p.x - px, p.y - py))));
    if (!g.high[i] && off > 1.35 && off < 2.6 && Math.hypot(px - c.x, py - c.y) < 2.7) w.rocks[i] = 1;
  }
  for (let k = 0; k < 60; k++) blob(n, rand, rand() * n, rand() * n, 2 + Math.floor(rand() * 6), free, (i) => { w.rocks[i] = 1; });
  return w;
}

function createBasin(seed: number): World {
  const maze = createMaze(rng(seed)), c = middleOf(maze.end), w = bareWorld(seed, c.x - 1.5, c.y - 1.5);
  w.mode = 'maze';
  w.siege = { cash: BASIN.cash, lives: SIEGE.lives, goods: { damage: 0, rate: 0, range: 0, bounty: 0 }, hearts: 0, queue: [], pads: PADS, offer: [], maze, dealt: 0 };
  w.nextWave = BASIN.firstSeconds * TICKS_PER_SECOND;
  w.buildings[0].ore.blue = 0;
  for (const r of maze.rocks) { const m = middleOf(r); for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) w.rocks[Math.floor(m.y + y) * w.size + Math.floor(m.x + x)] = 1; }
  return w;
}

// ---- Waves ----

/** The creatures that make sense on a lane, and the wave each first comes in. */
const COMES: [EnemyType, number][] = [['runner', 2], ['splitter', 4], ['beetle', 5], ['brute', 7], ['bloater', 8], ['brood', 12]];
export function siegeMix(w: World, wave: number): { type: EnemyType; count: number }[] {
  const size = SIEGE.size(wave), rand = rng(w.seed * 57 + wave * 13), pool = COMES.filter(([, from]) => from <= wave);
  // Whatever is new gets an entrance. After that each wave leans on one or two kinds, and every fifth brings brutes.
  const fresh = pool.find(([, from]) => from === wave), kinds = new Set<EnemyType>(fresh ? [fresh[0]] : []);
  if (wave % 5 === 0 && wave >= 10) kinds.add('brute');
  while (kinds.size < Math.min(pool.length, wave < 9 ? 1 : 2)) kinds.add(pool[Math.floor(rand() * pool.length)][0]);
  let left = size;
  const mix = [...kinds].map((type) => {
    const count = Math.max(1, Math.round((size * 0.6) / kinds.size / ENEMIES[type].worth));
    left -= count * ENEMIES[type].worth;
    return { type, count };
  });
  // The warden brings the heart. If it gets through, it comes again with the next wave until it is killed.
  const s = w.siege!, about = w.enemies.some((e) => e.type === 'warden') || s.queue.some((q) => q.type === 'warden');
  if (hasHeart(w) && wave >= SIEGE.heartAfter && !s.given && !about) mix.push({ type: 'warden', count: 1 });
  return [{ type: 'crawler', count: Math.max(3, Math.round(left)) }, ...mix];
}
/** The lanes a wave comes down. They take turns until all are in use. */
export function siegeLanes(w: World, wave: number): number[] {
  if (w.siege!.maze) return [0];
  const m = siegeMap(w)!, all = m.lanes.length, open = Math.min(all, m.open(wave));
  return Array.from({ length: open }, (_, k) => (wave - 1 + k) % all);
}
export const laneStart = (w: World, lane: number): Point => w.siege!.maze ? middleOf(w.siege!.maze.start) : groundOf(siegeMap(w)!, w.size).lanes[lane][0];

function launch(w: World, ev: GameEvent[]) {
  const wave = ++w.wave, lanes = siegeLanes(w, wave), rand = rng(w.seed * 977 + wave);
  w.nextWave = w.tick + SIEGE.everySeconds * TICKS_PER_SECOND;
  // Slow ones and quick ones come mixed together.
  const all = siegeMix(w, wave).flatMap((m) => Array<EnemyType>(m.count).fill(m.type)).map((type) => ({ type, at: rand() })).sort((a, b) => a.at - b.at);
  const apart = w.siege!.maze ? Math.min(BASIN.gap, (BASIN.pours * TICKS_PER_SECOND) / all.length) : Math.max(3, Math.min(18, (15 * TICKS_PER_SECOND) / all.length));
  all.forEach(({ type }, k) => w.siege!.queue.push({ type, wave, lane: lanes[k % lanes.length], at: w.tick + Math.round(k * apart), side: (rand() * 2 - 1) * LANE.spread }));
  ev.push({ type: 'wave', wave });
  if (all.some((a) => a.type === 'warden')) ev.push({ type: 'notice', text: 'The hive warden is coming. Kill it to win the swarm heart' });
}

// ---- Rules ----

const pads = (w: World) => groundOf(siegeMap(w)!, w.size).pads;
const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.1;
/** Where a turret goes to stand in the middle of a pad. */
export const onPad = (type: BuildingType, p: Point): Point => ({ x: p.x - BUILDINGS[type].w / 2, y: p.y - BUILDINGS[type].h / 2 });
/** The pad closest to a point, if one is near. */
export function padNear(w: World, x: number, y: number, within = PAD): Point | undefined {
  if (w.siege!.maze) { const cell = cellAt(x, y); return cell < 0 ? undefined : middleOf(cell); }
  const far = (p: Point) => Math.hypot(p.x - x, p.y - y);
  return pads(w).filter((p) => far(p) <= within).sort((a, b) => far(a) - far(b))[0];
}
/** Whether a turret, together with its pad, covers a point. */
export const covers = (b: Building, x: number, y: number) => { const c = centre(b); return Math.abs(c.x - x) <= PAD / 2 && Math.abs(c.y - y) <= PAD / 2; };
export const canBuildTower = (w: World, type: BuildingType, x: number, y: number) => {
  if (w.siege!.maze) return !!wareOf(type) && !whyNot(w, type, x, y);
  if (!TOWERS[type]) return false;
  const c = centre({ type, x, y });
  return pads(w).some((p) => same(p, c)) && !w.buildings.some((b) => same(centre(b), c));
};
/** Counts up whenever the pads move. */
const PADS = 2;
/** Games saved when the pads were elsewhere: turrets move to the closest free pad, and any left over are bought back at their full price. */
function clearPads(w: World, ev: GameEvent[]) {
  const s = w.siege!, stray = w.buildings.filter((b) => TOWERS[b.type] && !pads(w).some((p) => same(p, centre(b))));
  s.pads = PADS;
  if (!stray.length) return;
  const free = pads(w).filter((p) => !w.buildings.some((b) => same(p, centre(b)))), left: Building[] = [];
  for (const b of stray.sort((a, z) => (z.kills ?? 0) - (a.kills ?? 0))) {
    const c = centre(b), far = (p: Point) => Math.hypot(p.x - c.x, p.y - c.y), to = [...free].sort((a, z) => far(a) - far(z))[0];
    if (!to) { left.push(b); s.cash += TOWERS[b.type]!.cost; continue; }
    free.splice(free.indexOf(to), 1);
    Object.assign(b, onPad(b.type, to));
  }
  w.buildings = w.buildings.filter((b) => !left.includes(b));
  ev.push({ type: 'notice', text: left.length ? 'Turret patches have moved. Turrets without a place were bought back at full price' : 'Turret patches have moved, and your turrets with them' });
}
export const sellPrice = (type: BuildingType) => Math.floor((wareOf(type)?.cost ?? 0) * SIEGE.refund);
export const goodPrice = (w: World, g: GoodId) => Math.round((GOODS[g].cost * SHOP.dearer ** w.siege!.goods[g] * (w.siege!.relic === 'bonds' ? RELIC.dear : 1)) / 10) * 10;
/** The last wave is out and has to be dealt with first. Whoever plays on after that gets the next one on the usual timer. */
export const lastStand = (w: World) => !!w.siege && w.wave === wavesOf(w) && w.cleared < wavesOf(w);
/** What calling the next wave now would pay. */
export const earlyPay = (w: World) => Math.floor(Math.max(0, Math.min(w.nextWave - w.tick, w.siege!.maze ? SIEGE.everySeconds * TICKS_PER_SECOND : Infinity)) / TICKS_PER_SECOND) * SIEGE.early;

export function siegeCommand(w: World, c: Command): GameEvent[] {
  const s = w.siege!, ev: GameEvent[] = [], notice = (text: string) => ev.push({ type: 'notice', text });
  const sell = (ids: number[]) => {
    if (ids.length && locked(w)) { notice('Nothing can be sold until this wave is gone'); return; }
    for (const id of ids) {
      const b = w.buildings.find((o) => o.id === id);
      if (!b || !wareOf(b.type)) continue;
      s.cash += sellPrice(b.type);
      w.buildings.splice(w.buildings.indexOf(b), 1);
      if (s.maze) changed(w);
    }
  };
  if (w.lost) return ev;
  if (c.type === 'place') {
    const at = centre({ type: c.building, x: c.x, y: c.y }), wall = s.maze && wallAt(w, cellAt(at.x, at.y)), cost = (wareOf(c.building)?.cost ?? Infinity) - (wall ? WALL.cost : 0);
    if (!canBuildTower(w, c.building, c.x, c.y)) notice(s.maze ? whyNot(w, c.building, c.x, c.y) ?? 'That is not for sale here' : 'Turrets need a free patch');
    else if (cost > s.cash) notice(`You need ${Math.ceil(cost - s.cash)} more credits`);
    else {
      const b = makeBuilding(w.nextId++, c.building, c.x, c.y);
      b.done = true;
      if (BUILDINGS[b.type].turret) { b.ammo = maxShots(w, b); const spot = spotAt(w, at.x, at.y); if (spot) b.spot = spot; }
      s.cash -= cost;
      if (wall) w.buildings.splice(w.buildings.indexOf(wall), 1);
      w.buildings.push(b);
      if (s.maze) changed(w, !!wall);
      ev.push({ type: 'bought', id: b.id });
    }
  }
  if (c.type === 'upgrade') {
    const b = w.buildings.find((o) => o.id === c.id);
    if (b && canRank(b) && upgradesFor(b.type).some((u) => u.id === c.pick)) { (b.ups ??= []).push(c.pick); ev.push({ type: 'bought', id: b.id }); }
  }
  if (c.type === 'aim') { const b = w.buildings.find((o) => o.id === c.id); if (b && canAim(b.type)) b.aim = c.aim; }
  if (c.type === 'buy' && s.goods[c.good] < SHOP.most) {
    const cost = goodPrice(w, c.good);
    if (cost > s.cash) notice(`You need ${Math.ceil(cost - s.cash)} more credits`);
    else { s.cash -= cost; s.goods[c.good]++; }
  }
  if (c.type === 'relic' && s.hearts > 0 && !s.relic && offered(w).includes(c.relic)) {
    s.hearts--;
    s.relic = c.relic;
    if (c.relic === 'stand') s.lives = Math.max(1, s.lives - RELIC.lives);
    ev.push({ type: 'notice', text: `${RELICS[c.relic].name} is now in use` });
  }
  if (c.type === 'demolish') sell([c.id]);
  if (c.type === 'remove-area') sell(w.buildings.filter((b) => { const m = centre(b), r = PAD / 2; return m.x - r < c.x1 + 1 && m.x + r > c.x0 && m.y - r < c.y1 + 1 && m.y + r > c.y0; }).map((b) => b.id));
  if (c.type === 'call-wave' && !lastStand(w) && !(s.maze && w.cleared >= wavesOf(w)) && !locked(w)) { s.cash += earlyPay(w); w.nextWave = w.tick; }
  return ev;
}

/** The kills a turret needs for its next rank, or undefined at the top. */
export const nextRank = (b: Building): number | undefined => RANKS.kills[b.ups?.length ?? 0];
export const canRank = (b: Building) => !!TOWERS[b.type] && (b.kills ?? 0) >= (nextRank(b) ?? Infinity);
/** The swarm heart, taken from the warden. */
export function winHeart(w: World, ev: GameEvent[]) {
  const s = w.siege!;
  if (s.given || !hasHeart(w)) return;
  s.given = true;
  s.hearts = 1;
  ev.push({ type: 'heart' });
}
/** Counts a kill for every turret that had a part in it, so that one strong turret does not keep all the others from ranking up. */
export function credit(w: World, e: Enemy, ev: GameEvent[]) {
  const ids = new Set([...(e.hit ?? []), e.chill ? e.by?.chill?.id : undefined, e.mark ? e.by?.mark?.id : undefined]);
  for (const b of w.buildings) {
    if (!ids.has(b.id)) continue;
    const was = b.kills ?? 0, need = nextRank(b) ?? Infinity;
    b.kills = was + (b.spot === 'learn' ? 2 : 1);
    if (was < need && b.kills >= need) ev.push({ type: 'ranked', id: b.id });
  }
}

/** What a kill pays. Young ones pay little, so that broods and splitters are no gold mine. */
export const bounty = (w: World, type: EnemyType) => Math.max(w.siege!.maze ? 0 : 1, ENEMIES[type].worth * (w.siege!.maze ? BASIN.pays : SIEGE.kill) * (1 + SHOP.step * w.siege!.goods.bounty) * (w.siege!.relic === 'bonds' ? RELIC.pay : 1));

export function stepSiege(w: World, ev: GameEvent[]) {
  const s = w.siege!;
  if (s.pads !== PADS) clearPads(w, ev);
  // Games in the basin from when it still had a warden and a heart go on without them.
  if (s.maze && (s.offer?.length !== 0 || s.relic)) {
    s.offer = [];
    s.hearts = 0;
    delete s.relic;
    s.queue = s.queue.filter((q) => q.type !== 'warden');
    w.enemies = w.enemies.filter((e) => e.type !== 'warden');
  }
  // Games from before the warden may have had their heart already.
  if (s.hearts || s.relic) s.given = true;
  // The trial in the basin ends with its last wave.
  if (lastStand(w) || (s.maze && w.cleared >= wavesOf(w))) w.nextWave = w.tick + SIEGE.everySeconds * TICKS_PER_SECOND;
  // In the basin each wave has to be gone before the time to the next one starts to run.
  else if (locked(w)) w.nextWave = w.tick + BASIN.pause * TICKS_PER_SECOND;
  else if (w.tick >= w.nextWave) launch(w, ev);
  if (s.queue.length) {
    for (const q of s.queue) if (q.at <= w.tick) {
      const at = s.maze ? middleOf(s.maze.start) : { x: 0, y: 0 }, e = makeEnemy(w, q.type, at.x, at.y);
      e.wave = q.wave;
      join(w, e, q.lane, 0, q.side, SIEGE.tough(q.wave, siegeMap(w)!.growth));
    }
    s.queue = s.queue.filter((q) => q.at > w.tick);
  }
  for (const b of w.buildings) if (BUILDINGS[b.type].turret) { b.ammo = maxShots(w, b);
    stepTurret(w, b, ev);
    // With enough upgrades a turret is owed more than one shot in a tick.
    for (let was = 0; b.timer < 0 && b.timer !== was;) { was = b.timer; stepTurret(w, b, ev); if (b.timer !== was) b.timer++; }
  }
  stepEffects(w, ev);
  w.enemies = w.enemies.filter((e) => e.hp > 0);
  for (const e of [...w.enemies]) {
    const def = ENEMIES[e.type ?? 'crawler'], pace = paceOf(e);
    const tight = squeeze(siegeMap(w)!, e.x, e.y) < 0.99 ? CHOKE.pace : 1;
    const far = (speedOf(w, e.type ?? 'crawler') * pace * tight * (w.siege!.relic === 'march' ? RELIC.march : 1)) / TICKS_PER_SECOND;
    let there = false;
    if (s.maze) there = walk(w, e, far, ev);
    else e.gone! += far;
    if (e.type === 'brood' && !s.maze && (e.count ?? 0) < ENEMY.brood.young && (e.timer += pace) >= ENEMY.brood.everySeconds * TICKS_PER_SECOND) {
      e.timer = 0;
      e.count = (e.count ?? 0) + 1;
      follow(w, makeEnemy(w, 'hatchling', e.x, e.y), e, e.count);
    }
    if (!s.maze) { stand(w, e); there = e.gone! >= laneLength(w, e.lane!); }
    if (!there) continue;
    const cost = Math.max(1, Math.round(def.worth));
    e.hp = 0;
    // In the basin they were always going to get here. What counts is what it took out of them.
    if (s.maze) continue;
    s.lives = Math.max(0, s.lives - cost);
    ev.push({ type: 'leak', lives: s.lives, ...centre(w.buildings[0]) });
    if (!s.lives) { w.lost = true; ev.push({ type: 'lost' }); return; }
  }
  w.enemies = w.enemies.filter((e) => e.hp > 0);
  // A wave is beaten once none of it is left, on the lane or still to come.
  const oldest = Math.min(w.wave + 1, ...w.enemies.map((e) => e.wave ?? Infinity), ...s.queue.map((q) => q.wave));
  while (w.cleared < oldest - 1) {
    const pay = (s.maze ? BASIN.wage : SIEGE.beaten)(++w.cleared);
    s.cash += pay;
    if (s.maze) ev.push({ type: 'notice', text: `Wave ${w.cleared} is over: ${pay} credits` });
  }
}

// ---- What a turret does, in numbers ----

export interface Fact { name: string; value: string }
const short = (n: number) => String(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
const plural = (n: number, what: string) => `${short(n)} ${what}${short(n) === '1' ? '' : 's'}`;
/** Everything worth knowing about a turret as it is now, with its ranks and whatever the shop added. */
export function factsOf(w: World, b: { type: BuildingType; ups?: Upgrade3[]; spot?: SpotKind }): Fact[] {
  const kind = BUILDINGS[b.type].turret!.kind, damage = shotDamage(w, b), rate = TICKS_PER_SECOND / shotTicks(w, b), more = ranked(b, 'power') * force(w), E = EFFECTS;
  const facts: Fact[] = [], add = (name: string, value: string) => { facts.push({ name, value }); };
  const burn = E.flame.perSecond * more, poison = E.venom.perSecond * more;
  if (kind === 'frost') {
    add('Slows by', `${Math.round(chillOf(b) * 100)}% for ${plural(COLD.seconds - (w.siege?.relic === 'freeze' ? RELIC.brief : 0), 'second')}`);
    add('Pulses', `every ${plural(1 / rate, 'second')}`);
    add('Then', `${plural(COLD.rest, 'second')} before it can be slowed again`);
  } else if (kind === 'beacon') {
    add('Marked take', `${Math.round((E.mark.damage + ranked(b, 'power', RANKS.half) - 2) * 100)}% more damage`);
    add('Mark lasts', plural(E.mark.seconds, 'second'));
  } else {
    add('Damage', `${short(damage)} a ${kind === 'mortar' ? 'shell' : kind === 'arc' ? 'bolt' : 'hit'}`);
    add('Fire rate', `${short(rate)} a second`);
    if (kind === 'flame') add('Burning', `${short(burn)} a second for ${plural(E.flame.seconds, 'second')}`);
    if (kind === 'venom') add('Poison', `${short(poison)} a second for ${plural(E.venom.seconds, 'second')}`);
    add('Total', `${short(damage * rate + (kind === 'flame' ? burn : kind === 'venom' ? poison : 0))} a second${kind === 'gun' ? '' : ' to each'}`);
    if (kind === 'mortar') add('Earthquake', `${short(QUAKE.perSecond * more)} a second for ${plural(QUAKE.seconds, 'second')}`);
    if (kind === 'mortar') add('Hits', `all within ${plural(E.mortar.blast, 'tile')}`);
    if (kind === 'venom') add('Hits', `all within ${plural(E.venom.splash, 'tile')}`);
    if (kind === 'flame') add('Hits', 'all in front of it');
    if (kind === 'laser') add('Hits', 'all in a line');
    if (kind === 'arc') { add('Hits', `${E.arc.jumps + 1} in a row, ${Math.round((1 - E.arc.keeps) * 100)}% less each`); add('If slowed', `${E.arc.chilled} times the damage`); }
  }
  add('Range', plural(reach(w, b), 'tile'));
  if (b.spot) add('Stands on', `${SPOTS[b.spot].name}: ${SPOTS[b.spot].text}`);
  // With this heart everything counts as poison.
  const counts = w.siege?.relic === 'toxic' && kind !== 'frost' && kind !== 'beacon' ? 'venom' : kind, foes = (k: 'weak' | 'resists') => (Object.keys(FOES) as EnemyType[]).filter((t) => FOES[t]![k] === counts).map((t) => `${ENEMIES[t].name.toLowerCase()}s`).join(', ');
  if (foes('weak')) add('Strong', `${foes('weak')}: ${MATCH.weak} times`);
  if (foes('resists')) add('Weak', `${foes('resists')}: only ${Math.round(MATCH.resists * 100)}%`);
  return facts;
}

/** The turrets that do each kind of harm. */
const makers = (kind: string) => TOWER_TYPES.filter((t) => BUILDINGS[t].turret!.kind === kind).map((t) => BUILDINGS[t].name.toLowerCase()).join(' and ');
/** What there is to know about a creature: what hurts it, what does not, and how it is doing. */
export function foeFacts(w: World, e: Enemy): Fact[] {
  const type = e.type ?? 'crawler', d = ENEMIES[type], foe = w.siege && FOES[type], facts: Fact[] = [], add = (name: string, value: string) => { facts.push({ name, value }); };
  add('Health', `${Math.ceil(e.hp)} of ${Math.max(e.max ?? d.hp, Math.ceil(e.hp))}`);
  if (foe?.weak) add('Weak to', `${HARM_NAMES[foe.weak]}, ${MATCH.weak} times the damage (${makers(foe.weak)})`);
  if (d.hide) add('Weak to', `everything but bullets, ${d.hide.others} times the damage`);
  if (foe?.resists) add('Resists', `${HARM_NAMES[foe.resists]}, only ${Math.round(MATCH.resists * 100)}% gets through (${makers(foe.resists)})`);
  if (d.hide) add('Resists', `bullets, only ${Math.round(d.hide.bullets * 100)}% gets through`);
  if (d.armour) add('Armour', `takes ${d.armour} off every hit. Fire and poison ignore it`);
  if (type === 'warden') add('Carries', 'the swarm heart');
  if (w.siege && !foe && !d.hide) add('Weak to', 'nothing special');
  if (e.pops) add('Killed', plural(e.pops, 'time'));
  add('Speed', `${plural(speedOf(w, type), 'tile')} a second`);
  const has = [e.chill && 'slowed', e.burn && 'burning', e.poison && 'poisoned', e.mark && 'marked'].filter(Boolean).join(', ');
  if (has) add('Now', has);
  if (w.siege) { if (!w.siege.maze) add('Costs you', plural(Math.max(1, Math.round(d.worth)), 'life').replace('lifes', 'lives')); add('Pays', plural(w.siege.maze ? bounty(w, type) : Math.round(bounty(w, type)), 'credit')); }
  return facts;
}
