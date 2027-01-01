import { BUILDINGS, NOUN, RESOURCES, TICKS_PER_SECOND, TRAIN, amounts, type Amounts, type Res, footprint } from './data';
import { beltAt, neighbour, onBridge } from './belts';
import { ram } from './combat';
import { reserved } from './missions';
import { bonus } from './research';
import { buildingAt, type GameEvent } from './sim';
import type { Building, Dir, Line, Track, World } from './world';

// Trains. A line is a stretch of track between two stations, with one train that goes back and forth on it.
// Track crosses belts, shields, chasms and high ground, and the swarm has no interest in it. The stations are
// ordinary buildings, and what each of them sends is up to the player. Everything else in a station has arrived there.

/** How many tiles at each end of a line lie inside its station: all the way through it. */
export const INSIDE = BUILDINGS.stop.h;
/**
 * Where the middle of the train is when it stands at the start of its line. The carriage and the folded locomotive are
 * inside the station then, and the other locomotive sticks out, ready to go. At the end it is as far from the other side.
 */
export const DOCK = TRAIN.folded + TRAIN.plough + TRAIN.gap + TRAIN.carriage / 2 - 0.5;
/** From the middle of the train to either end. */
const HALF = TRAIN.carriage / 2 + TRAIN.gap + TRAIN.engine + TRAIN.plough;
/** A train has a crossing to itself while its middle is this close to it. */
const HOLD = HALF + TRAIN.clear;
/** Lines don't cross this close to the end of one, where trains stand. */
const APRON = Math.ceil(DOCK + HOLD);

/** How high track runs on high ground and over a belt, with room for what lies on it, and how much it climbs in a tile. */
export const RAILS = { high: 1.1, over: 1.15, slope: 0.42 };
/** Free tiles that track needs between a station and whatever it climbs over. */
export const CLIMB = Math.ceil(RAILS.over / RAILS.slope);

export const linesOf = (w: World): Line[] => w.lines ?? [];
export const tracksOf = (w: World): Track[] => w.tracks ?? [];
/** All track, finished or not. */
export const railsOf = (w: World): Track[] => [...linesOf(w), ...tracksOf(w)];
/** Whether it leads from station to station, with a train on it. */
const runs = (l: Track): l is Line => 'at' in l;
type Site = { x: number; y: number; turned?: boolean };
/** The two ways out of a station: which way each goes, and the tiles through the station that lead there. */
const lanes = (w: World, b: Site): { dir: Dir; tiles: number[] }[] => {
  const tiles = Array.from({ length: INSIDE }, (_, i) => (b.turned ? (b.y + 1) * w.size + b.x + i : (b.y + i) * w.size + b.x + 1));
  return [{ dir: b.turned ? 0 : 1, tiles }, { dir: b.turned ? 2 : 3, tiles: [...tiles].reverse() }];
};
const same = (a: number[], b: number[]) => a.every((t, i) => t === b[i]);
/** Whether a station at this place would be the one at an end of a line. */
const endsHere = (w: World, l: Track, b: Site) => lanes(w, b).some(({ tiles }) => same(tiles, l.tiles) || (runs(l) && same(tiles, l.tiles.slice(-INSIDE).reverse())));
/** Where a lost station was, if there is one close to a place, so that a new one can take over its track. */
export function lostStation(w: World, x: number, y: number): Site | undefined {
  for (const l of railsOf(w)) for (const end of [false, true]) {
    if (endOf(w, l, end) || (end && !runs(l))) continue;
    const t = end ? l.tiles.slice(-INSIDE) : l.tiles.slice(0, INSIDE), xs = t.map((i) => i % w.size), ys = t.map((i) => Math.floor(i / w.size)), turned = ys[0] === ys[1];
    const at = { x: Math.min(...xs) - (turned ? 0 : 1), y: Math.min(...ys) - (turned ? 1 : 0), turned }, d = footprint({ type: 'stop', turned });
    if (Math.hypot(at.x + d.w / 2 - x, at.y + d.h / 2 - y) < 3) return at;
  }
}
export const stationAt = (w: World, tile: number): Building | undefined => {
  const b = tile < 0 ? undefined : buildingAt(w, tile % w.size, Math.floor(tile / w.size));
  return b?.type === 'stop' ? b : undefined;
};
/** The station at the start of a line, or with `end` the one at its end, if it is there. */
export const endOf = (w: World, l: Track, end: boolean) => stationAt(w, l.tiles[end ? l.tiles.length - 1 : 0]);
export const linesAt = (w: World, b: Building) => linesOf(w).filter((l) => endOf(w, l, false) === b || endOf(w, l, true) === b);
/** The unfinished track that starts in a station, and the one on a tile. */
export const trackFrom = (w: World, b: Building) => tracksOf(w).find((l) => endOf(w, l, false) === b);
export const trackAt = (w: World, tile: number) => tracksOf(w).find((l) => l.tiles.includes(tile));

const maps = new WeakMap<World, { lines?: Line[]; tracks?: Track[]; count: number; at: Map<number, Track[]> }>();
/** Which track runs over each tile, with the ends inside the stations. */
function railMap(w: World): Map<number, Track[]> {
  const all = railsOf(w), old = maps.get(w);
  if (old && old.lines === w.lines && old.tracks === w.tracks && old.count === all.length) return old.at;
  const at = new Map<number, Track[]>();
  for (const l of all) for (const t of l.tiles) at.set(t, [...(at.get(t) ?? []), l]);
  maps.set(w, { lines: w.lines, tracks: w.tracks, count: all.length, at });
  return at;
}
export const railsAt = (w: World, tile: number): Track[] => railMap(w).get(tile) ?? [];
/** Whether track keeps a building off a tile. A new station may go exactly where the one at the end of a line was. */
export const railBlocks = (w: World, tile: number, station: Site | null) => railsAt(w, tile).some((l) => !station || !endsHere(w, l, station));

/** Track over a chasm or high ground stands on trestles. */
export const bridged = (w: World, tile: number) => w.rocks[tile] === 2 || !!w.high?.[tile];
const plates = (w: World, tiles: number[]) => Math.ceil(tiles.reduce((n, t) => n + (bridged(w, t) ? TRAIN.bridge : TRAIN.track), 0));
export const railCost = (w: World, tiles: number[]) => plates(w, tiles.slice(INSIDE, -INSIDE));
/** The same for track that only starts in a station. */
const partCost = (w: World, tiles: number[]) => plates(w, tiles.slice(INSIDE));

/** On high ground or right beside it, also at a corner. The edges of it stick out over the tiles around it. */
function nearHigh(w: World, t: number): boolean {
  if (!w.high) return false;
  const x = t % w.size, y = Math.floor(t / w.size);
  for (let v = y - 1; v <= y + 1; v++) for (let u = x - 1; u <= x + 1; u++) if (u >= 0 && v >= 0 && u < w.size && v < w.size && w.high[v * w.size + u]) return true;
  return false;
}
/**
 * How high track runs at each of its tiles: level across whatever it has to clear, and climbing towards that in good
 * time. Where lines cross, both are equally high.
 */
export function railHeights(w: World, all: Track[], belt = (t: number) => !!beltAt(w, t)): number[][] {
  const ground = (t: number | undefined) => (t !== undefined && w.high?.[t] ? RAILS.high : 0);
  const out = all.map((l) => {
    const h = l.tiles.map((t) => (nearHigh(w, t) ? RAILS.high : 0));
    for (let i = INSIDE; i < l.tiles.length - (runs(l) ? INSIDE : 0); i++) if (belt(l.tiles[i])) for (const k of [i - 1, i, i + 1]) if (k < h.length) h[k] = Math.max(h[k], ground(l.tiles[i]) + RAILS.over);
    return h;
  });
  const seen = new Map<number, [number, number][]>();
  all.forEach((l, k) => l.tiles.forEach((t, i) => seen.set(t, [...(seen.get(t) ?? []), [k, i]])));
  const shared = [...seen.values()].filter((o) => o.length > 1);
  for (let round = 0, more = true; more && round < 12; round++) {
    more = false;
    for (const h of out) {
      for (let i = 1; i < h.length; i++) h[i] = Math.max(h[i], h[i - 1] - RAILS.slope);
      for (let i = h.length - 2; i >= 0; i--) h[i] = Math.max(h[i], h[i + 1] - RAILS.slope);
    }
    for (const o of shared) {
      const top = Math.max(...o.map(([k, i]) => out[k][i]));
      for (const [k, i] of o) if (out[k][i] < top) { out[k][i] = top; more = true; }
    }
  }
  return out;
}
/** The stations that track would leave in midair, because it has to climb right outside. */
function floating(w: World, all: Track[], belt?: (t: number) => boolean): Set<number> {
  const out = new Set<number>(), high = railHeights(w, all, belt);
  all.forEach((l, k) => { for (const i of runs(l) ? [INSIDE - 1, l.tiles.length - INSIDE] : [INSIDE - 1]) if (high[k][i] > (w.high?.[l.tiles[i]] ? RAILS.high : 0) + 1e-6) out.add(l.tiles[i]); });
  return out;
}
/** Whether belts on these tiles would lie under track that has no room to climb over them. */
export function tooSteep(w: World, tiles: number[]): boolean {
  if (!tiles.some((t) => railsAt(w, t).length && !beltAt(w, t))) return false;
  const all = railsOf(w), was = floating(w, all), more = new Set(tiles);
  return [...floating(w, all, (t) => more.has(t) || !!beltAt(w, t))].some((t) => !was.has(t));
}

export interface RailPlan { tiles: number[]; /** It ends in a second station and can be laid. */ ok: boolean; /** It does not reach a station yet, and whether it can be laid like that. */ open?: boolean; part?: boolean; cost: number; /** How many other lines it crosses. */ crosses?: number; why?: string }

/** Whether the line on a tile runs straight across the way a new one is going. Only then may they cross. */
function crossable(w: World, tile: number, dir: Dir): boolean {
  return railsAt(w, tile).every((l) => {
    const i = l.tiles.indexOf(tile), a = l.tiles[i - 1], b = l.tiles[i + 1];
    if (i < APRON || (runs(l) && i >= l.tiles.length - APRON)) return false;
    return Math.abs(a - b) === (dir % 2 ? 2 : 2 * w.size);
  });
}

/** The easiest way from one tile to another, or from the mouth of a station to that of another: short, with few bends, and around rocks and buildings. */
function route(w: World, from: number, to: number, a: Building | undefined, z: Building | undefined, used: Set<number>, neat: boolean, clear: boolean, /** It ends on the loose end of other track. */ joins: boolean): number[] | null {
  const cost = new Map<number, number>(), came = new Map<number, number>();
  const mouths = (b: Building) => lanes(w, b).map((l) => ({ tile: l.tiles[INSIDE - 1], dir: l.dir }));
  const doors = z && mouths(z), enters = (t: number, d: Dir) => !!doors?.some((m) => m.tile === t && (m.dir + 2) % 4 === d);
  // Best is a stretch straight out of a station, as long as the locomotive that waits there.
  const by = (t: number, b?: Building) => {
    if (!b) return false;
    const d = footprint(b), x = t % w.size, y = Math.floor(t / w.size);
    return Math.max(b.x - x, x - b.x - d.w + 1, b.y - y, y - b.y - d.h + 1) <= CLIMB;
  };
  const open = (t: number, d: Dir) => {
    if (joins && t === to) return true;
    if (w.rocks[t] === 1 || used.has(t) || reserved(w, t) || onBridge(w, t)) return false;
    // Track has to come down again before it gets to a station.
    if (clear && !buildings(w).has(t)) for (const b of [a, z]) if (by(t, b) && (beltAt(w, t) || (nearHigh(w, t) && !w.high![b!.y * w.size + b!.x]))) return false;
    return buildings(w).has(t) ? enters(t, d) : crossable(w, t, d);
  };
  // Costs are small whole numbers, so tiles to look at next can be kept in a row of buckets.
  const buckets: number[][] = [[]];
  // The least it can still cost from a tile, so that the search heads for the far end instead of spreading out evenly.
  const n = w.size, size = z ? footprint(z) : { w: 1, h: 1 }, x0 = z ? z.x : to % n, y0 = z ? z.y : Math.floor(to / n);
  const left = (t: number) => { const x = t % n, y = Math.floor(t / n); return 4 * (Math.max(0, x0 - x, x - x0 - size.w + 1) + Math.max(0, y0 - y, y - y0 - size.h + 1)); };
  const reach = (key: number, c: number, by: number) => {
    if (c >= (cost.get(key) ?? Infinity)) return;
    cost.set(key, c);
    came.set(key, by);
    (buckets[c + left(key >> 2)] ??= []).push(key);
  };
  for (const { tile, dir } of a ? mouths(a) : ([0, 1, 2, 3] as Dir[]).map((dir) => ({ tile: from, dir }))) { cost.set(tile * 4 + dir, 0); (buckets[left(tile)] ??= []).push(tile * 4 + dir); }
  for (let k = 0; k < buckets.length; k++) for (const key of buckets[k] ?? []) {
    const t = key >> 2, c = k - left(t);
    if (cost.get(key) !== c) continue;
    const was = (key & 3) as Dir;
    if (z ? enters(t, was) : t === to) {
      const out: number[] = [];
      for (let k: number | undefined = key; k !== undefined; k = came.get(k)) out.unshift(k >> 2);
      return out;
    }
    // Lines cross each other and station walls only straight on.
    const straight = t !== from && (railsAt(w, t).length > 0 || buildings(w).has(t) || (neat && (by(t, a) || by(t, z))));
    for (let d = 0 as Dir; d < 4; d++) {
      if ((d + 2) % 4 === was || (d !== was && straight)) continue;
      const o = neighbour(w, t, d);
      if (o < 0 || !open(o, d)) continue;
      reach(o * 4 + d, c + 4 + (d !== was ? 6 : 0) + (bridged(w, o) ? 6 : 0) + (beltAt(w, o) ? 1 : 0) + (w.ore[o] > 0 ? 2 : 0) + (railsAt(w, o).length ? 24 : 0), key);
    }
  }
  return null;
}
const plots = new WeakMap<World, { stamp: string; at: Map<number, number> }>();
function buildings(w: World): Map<number, number> {
  const stamp = `${w.nextId},${w.buildings.length},${w.buildings[w.buildings.length - 1]?.id}`, old = plots.get(w);
  if (old?.stamp === stamp) return old.at;
  const at = new Map<number, number>();
  for (const b of w.buildings) { const d = BUILDINGS[b.type]; for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) at.set(y * w.size + x, b.id); }
  plots.set(w, { stamp, at });
  return at;
}

/**
 * Track through all these points in turn. The first has to be in a station or on unfinished track, which it goes on
 * from. If the last is in another station, or on the track that starts there, the line is complete.
 */
export function planRail(w: World, points: number[]): RailPlan {
  const last = points[points.length - 1], here = stationAt(w, points[0]), there = stationAt(w, last);
  const old = here ? trackFrom(w, here) : trackAt(w, points[0]), met = there ? trackFrom(w, there) : trackAt(w, last);
  const from = old ? endOf(w, old, false) : here, to = met ? endOf(w, met, false) : there, open = !to;
  const none = (why: string, tiles: number[] = []): RailPlan => ({ tiles, ok: false, open, cost: 0, why }), taken = 'A station has room for one train. Build another station beside it';
  if (!from || (met && !to)) return none(old || met ? 'The station this track starts from is gone. Build it again first' : 'Track starts at a train station');
  if (points.length < 2 || (to === from && points.length === 2)) return none('Pick where the track goes');
  if (to === from) return none('Track has to lead to another station');
  if (to && linesAt(w, from).some((l) => linesAt(w, to).includes(l))) return none('These stations are already connected');
  if (linesAt(w, from).length || (to && linesAt(w, to).length)) return none(taken);
  let tiles: number[] = old ? [...old.tiles] : [];
  for (const [k, q] of points.slice(1).entries()) {
    const ends = k === points.length - 2, joins = ends && !!met, z = ends && !met ? to : undefined, p = joins ? met!.tiles[met!.tiles.length - 1] : q;
    const at = tiles[tiles.length - 1] ?? -1, a = tiles.length ? undefined : from;
    if (p === at) continue;
    const used = new Set([...tiles.slice(0, -1), ...(met?.tiles ?? [])]);
    let part: number[] | null = null;
    for (const [neat, clear] of [[true, true], [false, true], [true, false], [false, false]]) if ((part = route(w, at, p, a, z, used, neat, clear, joins))) break;
    if (!part) return none('No way through here for track', tiles);
    // All the way through the stations at both ends.
    const lane = (b: Building, mouth: number) => lanes(w, b).find((l) => l.tiles[INSIDE - 1] === mouth)!.tiles.slice(0, -1);
    tiles = [...tiles, ...(a ? lane(a, part[0]) : []), ...part.slice(a ? 0 : 1), ...(z ? lane(z, part[part.length - 1]).reverse() : []), ...(joins ? [...met!.tiles].reverse().slice(1) : [])];
  }
  const others = (t: number) => railsAt(w, t).filter((l) => l !== old && l !== met), end = tiles.length - (open ? 0 : INSIDE);
  // A corner may have been put on another line, where there can't be a bend.
  if (tiles.some((t, i) => i >= INSIDE && i < tiles.length - 1 && others(t).length && Math.abs(tiles[i - 1] - tiles[i + 1]) !== 2 * w.size && Math.abs(tiles[i - 1] - tiles[i + 1]) !== 2)) return none('Track can only cross other track straight on', tiles);
  // Near its own stations a train would stand in the way of the other line.
  if (tiles.some((t, i) => i >= INSIDE && i < end && (i < APRON || (!open && i >= tiles.length - APRON)) && others(t).length)) return none(`Too close to a station to cross other track. Leave ${APRON - INSIDE} tiles`, tiles);
  if (!open && tiles.length < TRAIN.shortest + 2 * INSIDE) return none(`Too close. Track has to be at least ${TRAIN.shortest} tiles long`, tiles);
  const rest = railsOf(w).filter((l) => l !== old && l !== met), was = floating(w, rest), self = open ? { id: -1, tiles } : ({ id: -1, tiles, at: 0 } as Line);
  if ([...floating(w, [...rest, self])].some((t) => !was.has(t))) return none(`Track has to climb over belts and up to high ground. Leave ${CLIMB} free tiles between those and a station`, tiles);
  const paid = [old, met].reduce((n, l) => n + (l ? partCost(w, l.tiles) : 0), 0), cost = Math.max(0, (open ? partCost(w, tiles) : railCost(w, tiles)) - paid);
  const crosses = new Set(tiles.slice(INSIDE, end).flatMap((t) => others(t).map((l) => l.id))).size;
  if (open) return { tiles, ok: false, open, part: tiles.length > (old?.tiles.length ?? INSIDE) && !others(last).length, cost, crosses };
  return { tiles, ok: true, cost, crosses };
}

/** Lays track that doesn't reach another station yet, in place of the part of it that was there. */
export function layPart(w: World, tiles: number[]) {
  w.tracks = [...tracksOf(w).filter((o) => o.tiles[0] !== tiles[0]), { id: w.nextId++, tiles }];
  w.beltRev++;
}
export function layLine(w: World, tiles: number[]) {
  if (w.tracks) w.tracks = w.tracks.filter((o) => o.tiles[0] !== tiles[0] && o.tiles[0] !== tiles[tiles.length - 1]);
  // A new list, so that what was worked out for the old one is forgotten.
  w.lines = [...linesOf(w), { id: w.nextId++, tiles, at: DOCK, way: 1, speed: 0, wait: TRAIN.wait * TICKS_PER_SECOND, load: {} }];
  w.beltRev++;
}
/** Takes up a line. Returns what it was made of and what the train carried. */
export function liftLine(w: World, l: Track): Amounts {
  w.beltRev++;
  if (!runs(l)) { w.tracks = tracksOf(w).filter((o) => o !== l); return amounts({ plate: partCost(w, l.tiles) }); }
  w.lines = linesOf(w).filter((o) => o !== l);
  return amounts({ ...l.load, plate: (l.load.plate ?? 0) + railCost(w, l.tiles) });
}

/** How much a train carries, how fast it goes in tiles a second, and how fast it gets there and brakes. */
export const trainStats = (w: World) => ({ holds: TRAIN.holds * bonus(w).cargo, speed: TRAIN.speed * bonus(w).steam, gain: TRAIN.gain * bonus(w).steam });

const onBoard = (l: Line) => RESOURCES.reduce((n, r) => n + (l.load[r] ?? 0), 0);
/** Room for something that arrives, whether or not the station sends it on as well. */
const berth = (b: Building, r: Res) => Math.max(0, BUILDINGS.stop.storage[r] - b.ore[r]);
/** What a station has ready for another one: all that it sends, as long as the other doesn't send it too, and there is room for it. */
const waitingFor = (from: Building, to: Building, r: Res) => (from.sends?.includes(r) && !to.sends?.includes(r) ? Math.min(from.ore[r], berth(to, r)) : 0);
export const freight = (from: Building, to: Building) => RESOURCES.reduce((n, r) => n + waitingFor(from, to, r), 0);

/** Fills the train with a fair share of everything that is ready. */
function board(w: World, l: Line, from: Building, to: Building) {
  let room = trainStats(w).holds - onBoard(l);
  const ready = new Map(RESOURCES.map((r) => [r, waitingFor(from, to, r) - (l.load[r] ?? 0)] as const).filter(([, n]) => n > 0));
  while (room > 0 && ready.size) for (const [r, n] of ready) {
    const k = Math.min(room, n, Math.max(1, Math.floor(room / ready.size)));
    if (k <= 0) break;
    from.ore[r] -= k;
    l.load[r] = (l.load[r] ?? 0) + k;
    room -= k;
    if (n > k) ready.set(r, n - k); else ready.delete(r);
  }
}

/** Where along a line something is, as a point on the map. */
export function pointOn(w: World, l: { tiles: number[] }, at: number): { x: number; y: number } {
  const i = Math.max(0, Math.min(l.tiles.length - 2, Math.floor(at))), f = Math.max(0, Math.min(1, at - i)), a = l.tiles[i], b = l.tiles[i + 1], n = w.size;
  return { x: (a % n) * (1 - f) + (b % n) * f + 0.5, y: Math.floor(a / n) * (1 - f) + Math.floor(b / n) * f + 0.5 };
}
/** Points along the train, from its middle, that hit whatever is on the track. */
const ALONG = [-3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6];

const crossed = new WeakMap<Line[], Map<number, number[][]>>();
/** Where other lines cross this one, as places along it. Those too close together to stop in between are in one group. */
function crossings(w: World, l: Line): number[][] {
  const lines = linesOf(w), all = crossed.get(lines) ?? new Map<number, number[][]>();
  crossed.set(lines, all);
  const old = all.get(l.id);
  if (old) return old;
  const groups: number[][] = [];
  l.tiles.forEach((t, i) => {
    const there = railsAt(w, t).filter(runs);
    if (there.length < 2 || there.some((o) => { const k = o.tiles.indexOf(t); return k < APRON || k >= o.tiles.length - APRON; })) return;
    const last = groups[groups.length - 1];
    if (last && i - last[last.length - 1] <= 2 * HOLD) last.push(i); else groups.push([i]);
  });
  all.set(l.id, groups);
  return groups;
}
/**
 * How far a train may go on before it has to stop for a crossing. It takes a whole group of them at once or none at all,
 * and waits clear of every other one, so trains can't end up waiting for each other in a ring.
 */
function wayFree(w: World, l: Line): number {
  const past = (i: number) => (l.at - i) * l.way > HOLD, held = (l.claims ?? []).filter((t) => !past(l.tiles.indexOf(t)));
  l.claims = held;
  const groups = crossings(w, l), brakes = l.speed ** 2 / (2 * trainStats(w).gain) + 1;
  for (const g of l.way > 0 ? groups : [...groups].reverse()) {
    const ahead = g.filter((i) => !past(i));
    if (!ahead.length || ahead.every((i) => held.includes(l.tiles[i]))) continue;
    const first = l.way > 0 ? ahead[0] : ahead[ahead.length - 1], room = (first - l.at) * l.way - HOLD;
    if (room > brakes) return Infinity;
    const tiles = ahead.map((i) => l.tiles[i]);
    if (linesOf(w).some((o) => o !== l && o.claims?.some((t) => tiles.includes(t)))) return Math.max(0, room);
    held.push(...tiles.filter((t) => !held.includes(t)));
  }
  return Infinity;
}

export function stepTrains(w: World, ev: GameEvent[]) {
  for (const l of linesOf(w)) {
    const far = l.tiles.length - 1 - DOCK, goal = l.way > 0 ? far : DOCK, left = Math.abs(goal - l.at);
    if (l.wait) {
      // It stands at the station it will leave from.
      const here = endOf(w, l, l.way < 0), there = endOf(w, l, l.way > 0);
      if (l.wait > 1) l.wait--;
      if (!here?.done) continue;
      for (const r of RESOURCES) {
        const n = Math.min(l.load[r] ?? 0, berth(here, r));
        if (!n) continue;
        here.ore[r] += n;
        l.load[r]! -= n;
      }
      if (l.wait > 1 || !there?.done) continue;
      // It leaves with a good load, or when there is a good load to fetch, or in the end with whatever there is.
      const ready = freight(here, there), back = freight(there, here), most = Math.max(ready, back);
      l.idle = (l.idle ?? 0) + 1;
      if (!most || (most < TRAIN.worth && l.idle < TRAIN.patience * TICKS_PER_SECOND)) continue;
      board(w, l, here, there);
      l.wait = l.idle = 0;
      l.speed = 0;
      const p = pointOn(w, l, l.at);
      ev.push({ type: 'train', id: l.id, leaves: true, x: p.x, y: p.y });
    }
    const now = trainStats(w), gain = now.gain / TICKS_PER_SECOND, open = Math.min(left, wayFree(w, l));
    if (open < 1e-3 && left > 1e-3) { l.speed = 0; continue; }
    l.speed = Math.min(l.speed + gain, now.speed, Math.sqrt(2 * now.gain * open) + 0.05);
    const move = Math.min(open, l.speed / TICKS_PER_SECOND);
    l.at += l.way * move;
    if (l.speed > TRAIN.rams) ram(w, ALONG.map((c) => pointOn(w, l, l.at + c)), ev);
    if (left - move < 1e-3) {
      l.at = goal;
      delete l.claims;
      l.speed = 0;
      l.way = l.way > 0 ? -1 : 1;
      l.wait = TRAIN.wait * TICKS_PER_SECOND;
      const p = pointOn(w, l, l.at);
      ev.push({ type: 'train', id: l.id, leaves: false, x: p.x, y: p.y });
    }
  }
}

/** In words, for the panel: what goes each way on the lines of a station. */
export const cargoText = (l: Line) => RESOURCES.filter((r) => l.load[r]).map((r) => `${l.load[r]} ${NOUN[r]}`).join(', ');
