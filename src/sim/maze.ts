import { BUILDINGS, SPOT_KINDS, type BuildingType } from './data';
import type { GameEvent } from './sim';
import { centre, type Building, type Enemy, type MazeState, type World } from './world';

// Tower defense in an open basin: there is no lane. Creatures take the shortest way to the Core around whatever the
// player builds, so walls and turrets together make the maze. Everything stands on a grid of big squares.

interface Point { x: number; y: number }
/** Squares along each side, how wide one is in tiles, and how much of the map around them is the basin's rim. */
export const MAZE = { side: 20, cell: 3, rim: 2, apart: 13, rocks: 55, spots: 12, pairs: 3, inset: 2 };
const N = MAZE.side;
export const middleOf = (cell: number): Point => ({ x: MAZE.rim + ((cell % N) + 0.5) * MAZE.cell, y: MAZE.rim + (Math.floor(cell / N) + 0.5) * MAZE.cell });
/** The square a point is in, or -1. */
export function cellAt(x: number, y: number): number {
  const cx = Math.floor((x - MAZE.rim) / MAZE.cell), cy = Math.floor((y - MAZE.rim) / MAZE.cell);
  return cx < 0 || cy < 0 || cx >= N || cy >= N ? -1 : cy * N + cx;
}
/** How many squares there are between a square and the closest edge of the basin. */
export const fromEdge = (cell: number) => Math.min(cell % N, N - 1 - (cell % N), Math.floor(cell / N), N - 1 - Math.floor(cell / N));
const far = (a: number, b: number) => Math.hypot((a % N) - (b % N), Math.floor(a / N) - Math.floor(b / N));
/** The squares around one, straight ones first. `past`: the two that a slanted step squeezes between. */
function around(cell: number): { to: number; cost: number; past: number[] }[] {
  const x = cell % N, y = Math.floor(cell / N), out: { to: number; cost: number; past: number[] }[] = [];
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    if (x + dx < 0 || y + dy < 0 || x + dx >= N || y + dy >= N) continue;
    out.push({ to: cell + dy * N + dx, cost: dx && dy ? 7 : 5, past: dx && dy ? [cell + dx, cell + dy * N] : [] });
  }
  return out;
}
const AROUND = Array.from({ length: N * N }, (_, k) => around(k));

/** How far every square is from the Core, going around what is in the way: 5 for a straight step, 7 for a slanted one. */
export function spread(end: number, shut: Uint8Array): Float64Array {
  const dist = new Float64Array(N * N).fill(Infinity), waves: number[][] = [[end]];
  dist[end] = 0;
  for (let d = 0; d < waves.length; d++) for (const c of waves[d] ?? []) {
    if (dist[c] !== d) continue;
    for (const { to, cost, past } of AROUND[c]) {
      if (shut[to] || past.some((p) => shut[p]) || d + cost >= dist[to]) continue;
      dist[to] = d + cost;
      (waves[d + cost] ??= []).push(to);
    }
  }
  return dist;
}

/** A new basin. Tries until the rocks leave a way through. */
export function createMaze(rand: () => number): MazeState {
  for (;;) {
    const pick = () => Math.floor(rand() * N * N), end = pick(), start = pick();
    if (far(start, end) < MAZE.apart) continue;
    const shut = new Uint8Array(N * N), clear = (c: number) => far(c, start) >= 2.5 && far(c, end) >= 2.5;
    let left = MAZE.rocks + Math.floor(rand() * 7) - 3;
    // Clusters of three to six, each growing outwards from one square.
    while (left > 0) {
      let c = pick();
      for (let k = 3 + Math.floor(rand() * 4); k > 0 && left > 0; k--) {
        if (!shut[c] && clear(c)) { shut[c] = 1; left--; }
        const next = AROUND[c].filter((a) => a.cost === 5);
        c = next[Math.floor(rand() * next.length)].to;
      }
    }
    const dist = spread(end, shut);
    if (dist[start] === Infinity) continue;
    const spots: MazeState['spots'] = [];
    for (let tries = 0; spots.length < MAZE.spots && tries < 5000; tries++) {
      const cell = pick();
      // Not along the edge, where half of what a turret can reach is outside.
      if (fromEdge(cell) < MAZE.inset || shut[cell] || dist[cell] === Infinity || !clear(cell) || spots.some((s) => far(s.cell, cell) < 3)) continue;
      spots.push({ cell, kind: SPOT_KINDS[spots.length % SPOT_KINDS.length] });
    }
    // One to three pairs of portals, the two of a pair well apart.
    const doors: number[] = [], want = 2 * (1 + Math.floor(rand() * MAZE.pairs));
    for (let tries = 0; doors.length < want && tries < 5000; tries++) {
      const cell = pick(), other = doors.length % 2 ? doors[doors.length - 1] : -1;
      if (fromEdge(cell) < 1 || shut[cell] || dist[cell] === Infinity || far(cell, start) < 3 || far(cell, end) < 4 || spots.some((s) => s.cell === cell)) continue;
      if (doors.some((d) => far(d, cell) < 3) || (other >= 0 && far(other, cell) < 7)) continue;
      doors.push(cell);
    }
    if (spots.length < MAZE.spots || doors.length < want) continue;
    const portals = Array.from({ length: want / 2 }, (_, k): [number, number] => [doors[k * 2], doors[k * 2 + 1]]);
    return { start, end, rocks: [...shut].flatMap((s, k) => (s ? [k] : [])), spots, portals, rev: 0 };
  }
}

/** The squares nothing can walk through. */
function shutIn(w: World, also = -1): Uint8Array {
  const shut = new Uint8Array(N * N);
  for (const r of w.siege!.maze!.rocks) shut[r] = 1;
  for (const b of w.buildings) if (b.type !== 'core') { const c = centre(b), k = cellAt(c.x, c.y); if (k >= 0) shut[k] = 1; }
  if (also >= 0) shut[also] = 1;
  return shut;
}
/** The portal on a square: which one, counted through all pairs, and where it leads. */
export function portalAt(m: MazeState, cell: number): { n: number; exit: number } | undefined {
  for (const [k, [a, b]] of (m.portals ?? []).entries()) {
    if (cell === a) return { n: k * 2, exit: b };
    if (cell === b) return { n: k * 2 + 1, exit: a };
  }
  return undefined;
}
interface Ways { rev: number; shut: Uint8Array; dist: Float64Array; left: Map<number, number> }
const known = new WeakMap<World, Ways>();
function ways(w: World): Ways {
  const m = w.siege!.maze!, old = known.get(w);
  if (old?.rev === m.rev) return old;
  const shut = shutIn(w), now = { rev: m.rev, shut, dist: spread(m.end, shut), left: new Map<number, number>() };
  known.set(w, now);
  return now;
}
/** Something was built or sold: creatures look for their way again from where they are. `same`: a turret took the place of a wall. */
export function changed(w: World, same = false) {
  w.siege!.maze!.rev++;
  if (same) return;
  for (const e of w.enemies) e.to = undefined;
}

/** The next square on the shortest way from one. */
function next(cell: number, shut: Uint8Array, dist: Float64Array): number {
  let best = cell, least = Infinity;
  for (const { to, cost, past } of AROUND[cell]) if (dist[to] + cost < least && !past.some((p) => shut[p])) { least = dist[to] + cost; best = to; }
  return best;
}
/**
 * The way creatures take from where they appear to the Core, in one stretch for each time they come out of a portal.
 * They always make for the Core on foot, and never look for a portal, but walk into any that is on their way.
 * `also`: as if this square were built on.
 */
export function stretches(w: World, also = -1): number[][] {
  const m = w.siege!.maze!, now = ways(w), shut = also >= 0 ? shutIn(w, also) : now.shut, dist = also >= 0 ? spread(m.end, shut) : now.dist;
  if (dist[m.start] === Infinity) return [];
  const out = [[m.start]];
  for (let at = m.start, used = 0; at !== m.end;) {
    at = next(at, shut, dist);
    out[out.length - 1].push(at);
    const p = portalAt(m, at);
    if (!p || (used >> p.n) & 1 || dist[p.exit] === Infinity) continue;
    used |= 1 << p.n;
    out.push([at = p.exit]);
  }
  return out;
}
export const route = (w: World, also = -1) => stretches(w, also).flat();
/** How long that way is, in tiles. */
export const routeLength = (w: World, also = -1) => stretches(w, also).reduce((sum, l) => sum + l.slice(1).reduce((n, c, k) => n + far(c, l[k]), 0), 0) * MAZE.cell;

/** While creatures are out the maze stays as it is, so that nobody can open and close a gap to walk them back and forth. */
export const locked = (w: World) => !!w.siege?.maze && (w.enemies.length > 0 || w.siege.queue.length > 0);
/** Why something cannot be built on a square, or null if it can. */
export function whyNot(w: World, type: BuildingType, x: number, y: number): string | null {
  const m = w.siege!.maze!, c = centre({ type, x, y }), cell = cellAt(c.x, c.y), at = cell < 0 ? undefined : middleOf(cell);
  if (!at || Math.hypot(at.x - c.x, at.y - c.y) > 0.1) return 'That is outside the basin';
  if (m.rocks.includes(cell)) return 'Rock is in the way';
  if (cell === m.start) return 'Creatures come out here';
  if (cell === m.end) return 'The Core stands here';
  if (portalAt(m, cell)) return 'A portal is here';
  const old = wallAt(w, cell);
  // A turret can take the place of a wall. The way stays the same.
  if (old) return old.type === 'block' && type !== 'block' ? null : 'Something already stands here';
  if (locked(w)) return 'The maze is locked until this wave is gone. Turrets can still go on top of walls';
  if (w.enemies.some((e) => Math.abs(e.x - at.x) < MAZE.cell / 2 + 0.2 && Math.abs(e.y - at.y) < MAZE.cell / 2 + 0.2)) return 'A creature is in the way';
  const dist = spread(m.end, shutIn(w, cell));
  if (dist[m.start] === Infinity) return 'That would close the last way to the Core';
  if (m.portals?.some((p) => p.some((c) => dist[c] === Infinity))) return 'That would seal off a portal';
  return w.enemies.some((e) => dist[cellAt(e.x, e.y)] === Infinity) ? 'That would lock creatures in' : null;
}
/** What stands on a square. */
export const wallAt = (w: World, cell: number): Building | undefined => w.buildings.find((b) => { const c = centre(b); return b.type !== 'core' && cellAt(c.x, c.y) === cell; });
export const spotAt = (w: World, x: number, y: number) => { const cell = cellAt(x, y); return w.siege?.maze?.spots.find((s) => s.cell === cell)?.kind; };

/** Creatures keep to their own side of each square, so that a crowd is as wide as the way. */
const aim = (e: Enemy, cell: number): Point => { const c = middleOf(cell); return { x: c.x + (e.side ?? 0) * 0.85, y: c.y + ((((e.id * 7919) % 100) / 50) - 1) * 0.85 }; };
/** How far it is from a square to the Core for a creature that has used some portals already, going through all others on the way. */
function leftFrom(m: MazeState, now: Ways, cell: number, used: number): number {
  const key = used * N * N + cell, known = now.left.get(key);
  if (known !== undefined) return known;
  let sum = 0;
  for (let at = cell, k = 0; at !== m.end && k < N * N; k++) {
    const p = portalAt(m, at);
    if (p && !((used >> p.n) & 1)) {
      // It comes out of the other portal, and the first step from there never leads back into it.
      const on = next(p.exit, now.shut, now.dist);
      sum += far(p.exit, on) * MAZE.cell + leftFrom(m, now, on, used | (1 << p.n));
      break;
    }
    const to = next(at, now.shut, now.dist);
    sum += far(at, to) * MAZE.cell;
    at = to;
  }
  now.left.set(key, sum);
  return sum;
}
/** How far a creature still has to go, in tiles, portals included. */
export function leftToGo(w: World, e: Enemy): number {
  const now = ways(w), cell = e.to ?? cellAt(e.x, e.y), p = aim(e, cell);
  return leftFrom(w.siege!.maze!, now, cell, e.ported ?? 0) + Math.hypot(p.x - e.x, p.y - e.y);
}
/** Moves a creature along. True once it has reached the Core. */
export function walk(w: World, e: Enemy, step: number, ev: GameEvent[]): boolean {
  const { shut, dist } = ways(w), m = w.siege!.maze!;
  for (let k = 0; k < 8 && step > 0; k++) {
    if (e.to === undefined) e.to = next(cellAt(e.x, e.y), shut, dist);
    const p = aim(e, e.to), d = Math.hypot(p.x - e.x, p.y - e.y);
    if (d > step) { e.x += ((p.x - e.x) / d) * step; e.y += ((p.y - e.y) / d) * step; break; }
    Object.assign(e, p);
    step -= d;
    if (e.to === m.end) return true;
    const door = portalAt(m, e.to);
    if (door && !(((e.ported ?? 0) >> door.n) & 1)) {
      e.ported = (e.ported ?? 0) | (1 << door.n);
      const out = aim(e, door.exit);
      ev.push({ type: 'ported', id: e.id, pair: door.n >> 1, x: e.x, y: e.y, toX: out.x, toY: out.y });
      Object.assign(e, out);
      e.to = next(door.exit, shut, dist);
      break;
    }
    e.to = next(e.to, shut, dist);
  }
  return cellAt(e.x, e.y) === m.end;
}
/** Young creatures appear beside their parent, but never inside a wall. */
export function beside(young: Enemy, parent: Enemy, k: number) {
  const c = middleOf(cellAt(parent.x, parent.y)), half = MAZE.cell / 2 - 0.1, keep = (v: number, m: number) => Math.max(m - half, Math.min(m + half, v));
  // They go where their parent was going, and through the same portals.
  young.to = parent.to;
  young.ported = parent.ported;
  young.x = keep(parent.x + ((k % 3) - 1) * 0.5, c.x);
  young.y = keep(parent.y + (((k * 2) % 3) - 1) * 0.5, c.y);
}
/** The tiles of the rim, which is raised. */
export function rimOf(size: number): Uint8Array {
  const high = new Uint8Array(size * size), lo = MAZE.rim, hi = MAZE.rim + N * MAZE.cell;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (x < lo || y < lo || x >= hi || y >= hi) high[y * size + x] = 1;
  return high;
}
export const isWall = (type: BuildingType) => type === 'block';
/** Whether a building takes up a whole square in tower defense. */
export const fillsPad = (type: BuildingType) => !!BUILDINGS[type].turret || isWall(type);
