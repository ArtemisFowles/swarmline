import { makeEnemy, stepEffects, stepTurret } from './combat';
import { GOODS, SHOP, BUILDINGS, ENEMIES, ENEMY, EFFECTS, RANKS, SIEGE, TICKS_PER_SECOND, TOWERS, upgradesFor, type BuildingType, type EnemyType, type GoodId } from './data';
import { maxShots } from './research';
import type { Command, GameEvent } from './sim';
import { bareWorld, blob, centre, makeBuilding, rng, type Building, type Enemy, type ModeId, type World } from './world';

// Tower defense: creatures walk along fixed lanes to the Core, and the player buys turrets on high ground with
// what each kill pays. There are no drones, no ore and no ammo to look after.

export type SiegeId = 'switchback' | 'fork' | 'crossfire';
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
    growth: 1.135,
    open: () => 1,
  },
  {
    id: 'fork', name: 'The Fork', about: 'Two lanes that join for the last stretch. Guard both, or make a stand where they meet.',
    lanes: [[[2, 8], [36, 8], [36, 20], [16, 20], [16, 32], [56, 32]], [[2, 56], [36, 56], [36, 44], [16, 44], [16, 32], [56, 32]]], core: { x: 57.5, y: 32 },
    high: [[14, 11, 9, 6], [27, 11, 7, 7], [39, 9, 7, 9], [4, 24, 9, 16], [20, 23, 9, 7], [34, 23, 10, 7], [20, 34, 9, 7], [34, 34, 10, 7], [14, 47, 9, 6], [27, 46, 7, 7], [39, 46, 7, 9]],
    chokes: [{ x: 26, y: 20 }, { x: 26, y: 44 }, { x: 36, y: 32 }],
    growth: 1.145,
    open: (wave) => (wave < 4 ? 1 : 2),
  },
  {
    id: 'crossfire', name: 'Crossfire', about: 'Three lanes from three sides, and never quite enough credits.',
    lanes: [
      [[32, 2], [32, 12], [40, 12], [40, 22], [24, 22], [24, 34], [37, 34], [37, 44], [32, 44], [32, 54]],
      [[2, 10], [15, 10], [15, 26], [6, 26], [6, 43], [20, 43], [20, 56], [31, 56]],
      [[62, 10], [49, 10], [49, 26], [58, 26], [58, 43], [45, 43], [45, 56], [33, 56]],
    ], core: { x: 32, y: 56 },
    high: [[18, 8, 11, 11], [42, 6, 5, 12], [27, 14, 10, 6], [27, 25, 11, 7], [9, 29, 12, 11], [42, 26, 13, 14], [23, 38, 11, 15], [35, 46, 8, 8], [4, 13, 8, 10], [52, 13, 8, 10]],
    chokes: [{ x: 32, y: 22 }, { x: 6, y: 34 }, { x: 58, y: 34 }],
    growth: 1.115,
    open: (wave) => (wave < 3 ? 1 : wave < 7 ? 2 : 3),
  },
];
const byId = new Map<ModeId, SiegeMap>(SIEGE_MAPS.map((m) => [m.id, m]));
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
interface Ground { lanes: Point[][]; high: Uint8Array }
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

export function groundOf(m: SiegeMap, size: number): Ground {
  const known = grounds.get(m.id);
  if (known) return known;
  const lanes = m.lanes.map(path), high = new Uint8Array(size * size);
  for (const [x0, y0, w, h] of m.high) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    // The corners of a block are left off, so that it looks less like a box.
    if ((x === x0 || x === x0 + w - 1) && (y === y0 || y === y0 + h - 1)) continue;
    if (x < 1 || y < 1 || x >= size - 1 || y >= size - 1 || Math.hypot(x + 0.5 - m.core.x, y + 0.5 - m.core.y) < 4) continue;
    if (lanes.every((l) => l.every((p) => Math.hypot(p.x - x - 0.5, p.y - y - 0.5) >= LANE.apart))) high[y * size + x] = 1;
  }
  const g = { lanes, high };
  grounds.set(m.id, g);
  return g;
}
export const laneLength = (w: World, lane: number) => (groundOf(siegeMap(w)!, w.size).lanes[lane].length - 1) * STEP;
/** Whether a tile is high ground, where turrets can stand. */
export const isHigh = (w: World, tile: number) => { const m = siegeMap(w); return !!m && !!groundOf(m, w.size).high[tile]; };

/** Puts a creature where it has got to on its lane. */
function stand(w: World, e: Enemy) {
  const l = groundOf(siegeMap(w)!, w.size).lanes[e.lane!], f = Math.max(0, Math.min(l.length - 1.001, e.gone! / STEP)), i = Math.floor(f), t = f - i;
  const a = l[i], b = l[i + 1], back = l[Math.max(0, i - 2)], on = l[Math.min(l.length - 1, i + 3)], len = Math.hypot(on.x - back.x, on.y - back.y) || 1;
  const side = e.side! * squeeze(siegeMap(w)!, a.x, a.y);
  e.x = a.x + (b.x - a.x) * t - ((on.y - back.y) / len) * side;
  e.y = a.y + (b.y - a.y) * t + ((on.x - back.x) / len) * side;
}
/** How far a creature still has to go. Turrets shoot at whichever is closest to getting through. */
export const toGo = (w: World, e: Enemy) => laneLength(w, e.lane ?? 0) - (e.gone ?? 0);

function join(w: World, e: Enemy, lane: number, gone: number, side: number, tough: number) {
  e.max = e.hp = Math.round(ENEMIES[e.type ?? 'crawler'].hp * tough);
  e.lane = lane;
  e.gone = Math.max(0, gone);
  e.side = Math.max(-LANE.spread, Math.min(LANE.spread, side));
  stand(w, e);
}
/** Young creatures carry on along their parent's lane. */
export function follow(w: World, young: Enemy, parent: Enemy, k: number) {
  join(w, young, parent.lane!, parent.gone! + (k % 3 - 1) * 0.5, parent.side! + ((k * 2) % 3 - 1) * 0.5, SIEGE.tough(parent.wave ?? 1, siegeMap(w)!.growth));
  young.wave = parent.wave;
}

export function createSiege(id: SiegeId): World {
  const m = byId.get(id)!, seed = 4100 + SIEGE_MAPS.indexOf(m) * 37, w = bareWorld(seed, Math.round(m.core.x - 1.5), Math.round(m.core.y - 1.5)), n = w.size;
  w.mode = id;
  w.siege = { cash: SIEGE.cash, lives: SIEGE.lives, goods: { damage: 0, rate: 0, range: 0, bounty: 0 }, hearts: 0, queue: [] };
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
  return [{ type: 'crawler', count: Math.max(3, Math.round(left)) }, ...mix];
}
/** The lanes a wave comes down. They take turns until all are in use. */
export function siegeLanes(w: World, wave: number): number[] {
  const m = siegeMap(w)!, all = m.lanes.length, open = Math.min(all, m.open(wave));
  return Array.from({ length: open }, (_, k) => (wave - 1 + k) % all);
}
export const laneStart = (w: World, lane: number): Point => groundOf(siegeMap(w)!, w.size).lanes[lane][0];

function launch(w: World, ev: GameEvent[]) {
  const wave = ++w.wave, lanes = siegeLanes(w, wave), rand = rng(w.seed * 977 + wave);
  w.nextWave = w.tick + SIEGE.everySeconds * TICKS_PER_SECOND;
  // Slow ones and quick ones come mixed together.
  const all = siegeMix(w, wave).flatMap((m) => Array<EnemyType>(m.count).fill(m.type)).map((type) => ({ type, at: rand() })).sort((a, b) => a.at - b.at);
  const apart = Math.max(3, Math.min(18, (15 * TICKS_PER_SECOND) / all.length));
  all.forEach(({ type }, k) => w.siege!.queue.push({ type, wave, lane: lanes[k % lanes.length], at: w.tick + Math.round(k * apart), side: (rand() * 2 - 1) * LANE.spread }));
  ev.push({ type: 'wave', wave });
}

// ---- Rules ----

export const canBuildTower = (w: World, type: BuildingType, x: number, y: number) => {
  const d = BUILDINGS[type];
  if (!TOWERS[type] || x < 0 || y < 0 || x + d.w > w.size || y + d.h > w.size) return false;
  for (let ty = y; ty < y + d.h; ty++) for (let tx = x; tx < x + d.w; tx++) if (!isHigh(w, ty * w.size + tx)) return false;
  return !w.buildings.some((b) => { const o = BUILDINGS[b.type]; return x < b.x + o.w && b.x < x + d.w && y < b.y + o.h && b.y < y + d.h; });
};
export const sellPrice = (type: BuildingType) => Math.floor((TOWERS[type]?.cost ?? 0) * SIEGE.refund);
export const goodPrice = (w: World, g: GoodId) => Math.round((GOODS[g].cost * SHOP.dearer ** w.siege!.goods[g]) / 10) * 10;
/** What calling the next wave now would pay. */
export const earlyPay = (w: World) => Math.floor(Math.max(0, w.nextWave - w.tick) / TICKS_PER_SECOND) * SIEGE.early;

export function siegeCommand(w: World, c: Command): GameEvent[] {
  const s = w.siege!, ev: GameEvent[] = [], notice = (text: string) => ev.push({ type: 'notice', text });
  const sell = (ids: number[]) => {
    for (const id of ids) {
      const b = w.buildings.find((o) => o.id === id);
      if (!b || !TOWERS[b.type]) continue;
      s.cash += sellPrice(b.type);
      w.buildings.splice(w.buildings.indexOf(b), 1);
    }
  };
  if (w.lost) return ev;
  if (c.type === 'place') {
    const cost = TOWERS[c.building]?.cost ?? Infinity;
    if (!canBuildTower(w, c.building, c.x, c.y)) notice('Turrets need free high ground');
    else if (cost > s.cash) notice(`You need ${Math.ceil(cost - s.cash)} more credits`);
    else {
      const b = makeBuilding(w.nextId++, c.building, c.x, c.y);
      b.done = true;
      b.ammo = maxShots(w, b);
      s.cash -= cost;
      w.buildings.push(b);
      ev.push({ type: 'bought', id: b.id });
    }
  }
  if (c.type === 'upgrade') {
    const b = w.buildings.find((o) => o.id === c.id);
    if (b && canRank(b) && upgradesFor(b.type).some((u) => u.id === c.pick)) { (b.ups ??= []).push(c.pick); ev.push({ type: 'bought', id: b.id }); }
  }
  if (c.type === 'buy' && s.goods[c.good] < SHOP.most) {
    const cost = goodPrice(w, c.good);
    if (cost > s.cash) notice(`You need ${Math.ceil(cost - s.cash)} more credits`);
    else { s.cash -= cost; s.goods[c.good]++; }
  }
  if (c.type === 'relic' && s.hearts > 0 && !s.relic) { s.hearts--; s.relic = c.relic; }
  if (c.type === 'demolish') sell([c.id]);
  if (c.type === 'remove-area') sell(w.buildings.filter((b) => { const d = BUILDINGS[b.type]; return b.x <= c.x1 && b.x + d.w > c.x0 && b.y <= c.y1 && b.y + d.h > c.y0; }).map((b) => b.id));
  if (c.type === 'call-wave') { s.cash += earlyPay(w); w.nextWave = w.tick; }
  return ev;
}

/** The kills a turret needs for its next rank, or undefined at the top. */
export const nextRank = (b: Building): number | undefined => RANKS.kills[b.ups?.length ?? 0];
export const canRank = (b: Building) => !!TOWERS[b.type] && (b.kills ?? 0) >= (nextRank(b) ?? Infinity);
/** Counts a kill for the turret that made it, and for those that had chilled or marked the creature. */
export function credit(w: World, e: Enemy, id: number | undefined, ev: GameEvent[]) {
  const ids = new Set([id, e.chill ? e.by?.chill?.id : undefined, e.mark ? e.by?.mark?.id : undefined]);
  for (const b of w.buildings) {
    if (!ids.has(b.id)) continue;
    b.kills = (b.kills ?? 0) + 1;
    if (b.kills === nextRank(b)) ev.push({ type: 'ranked', id: b.id });
  }
}

/** What a kill pays. Young ones pay little, so that broods and splitters are no gold mine. */
export const bounty = (w: World, type: EnemyType) => Math.max(1, ENEMIES[type].worth * SIEGE.kill * (1 + SHOP.step * w.siege!.goods.bounty));

export function stepSiege(w: World, ev: GameEvent[]) {
  const s = w.siege!;
  if (w.tick >= w.nextWave) launch(w, ev);
  if (s.queue.length) {
    for (const q of s.queue) if (q.at <= w.tick) {
      const e = makeEnemy(w, q.type, 0, 0);
      e.wave = q.wave;
      join(w, e, q.lane, 0, q.side, SIEGE.tough(q.wave, siegeMap(w)!.growth));
    }
    s.queue = s.queue.filter((q) => q.at > w.tick);
  }
  for (const b of w.buildings) if (BUILDINGS[b.type].turret) { b.ammo = maxShots(w, b); stepTurret(w, b, ev); }
  stepEffects(w, ev);
  w.enemies = w.enemies.filter((e) => e.hp > 0);
  for (const e of [...w.enemies]) {
    const def = ENEMIES[e.type ?? 'crawler'], pace = e.chill ? EFFECTS.chill.pace * RANKS.colder ** (e.by?.chill?.power ?? 0) : 1;
    const tight = squeeze(siegeMap(w)!, e.x, e.y) < 0.99 ? CHOKE.pace : 1;
    e.gone! += (def.speed * pace * tight) / TICKS_PER_SECOND;
    if (e.type === 'brood' && (e.count ?? 0) < ENEMY.brood.young && (e.timer += pace) >= ENEMY.brood.everySeconds * TICKS_PER_SECOND) {
      e.timer = 0;
      e.count = (e.count ?? 0) + 1;
      follow(w, makeEnemy(w, 'hatchling', e.x, e.y), e, e.count);
    }
    stand(w, e);
    if (e.gone! < laneLength(w, e.lane!)) continue;
    const cost = Math.max(1, Math.round(def.worth));
    e.hp = 0;
    s.lives = Math.max(0, s.lives - cost);
    ev.push({ type: 'leak', lives: s.lives, ...centre(w.buildings[0]) });
    if (!s.lives) { w.lost = true; ev.push({ type: 'lost' }); return; }
  }
  w.enemies = w.enemies.filter((e) => e.hp > 0);
  // A wave is beaten once none of it is left, on the lane or still to come.
  const oldest = Math.min(w.wave + 1, ...w.enemies.map((e) => e.wave ?? Infinity), ...s.queue.map((q) => q.wave));
  while (w.cleared < oldest - 1) {
    s.cash += SIEGE.beaten(++w.cleared);
    if (w.cleared === SIEGE.heartAfter) { s.hearts++; ev.push({ type: 'heart' }); }
  }
}
