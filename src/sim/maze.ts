import { BUILDINGS, SPOT_KINDS, type BuildingType } from './data';
import { centre, type Building, type Enemy, type MazeState, type World } from './world';

// Tower defense in an open basin: there is no lane. Creatures take the shortest way to the Core around whatever the
// player builds, so walls and turrets together make the maze. Everything stands on a grid of big squares.

interface Point { x: number; y: number }
/** Squares along each side, how wide one is in tiles, and how much of the map around them is the basin's rim. */
export const MAZE = { side: 20, cell: 3, rim: 2, apart: 13, rocks: 55, spots: 12 };
const N = MAZE.side;
export const middleOf = (cell: number): Point => ({ x: MAZE.rim + ((cell % N) + 0.5) * MAZE.cell, y: MAZE.rim + (Math.floor(cell / N) + 0.5) * MAZE.cell });
/** The square a point is in, or -1. */
export function cellAt(x: number, y: number): number {
  const cx = Math.floor((x - MAZE.rim) / MAZE.cell), cy = Math.floor((y - MAZE.rim) / MAZE.cell);
  return cx < 0 || cy < 0 || cx >= N || cy >= N ? -1 : cy * N + cx;
}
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
      if (shut[cell] || dist[cell] === Infinity || !clear(cell) || spots.some((s) => far(s.cell, cell) < 3)) continue;
      spots.push({ cell, kind: SPOT_KINDS[spots.length % SPOT_KINDS.length] });
    }
    if (spots.length === MAZE.spots) return { start, end, rocks: [...shut].flatMap((s, k) => (s ? [k] : [])), spots, rev: 0 };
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
const known = new WeakMap<World, { rev: number; shut: Uint8Array; dist: Float64Array }>();
function ways(w: World) {
  const m = w.siege!.maze!, old = known.get(w);
  if (old?.rev === m.rev) return old;
  const shut = shutIn(w), now = { rev: m.rev, shut, dist: spread(m.end, shut) };
  known.set(w, now);
  return now;
}
/** Something was built or sold: creatures look for their way again from where they are. */
export function changed(w: World) {
  w.siege!.maze!.rev++;
  for (const e of w.enemies) e.to = undefined;
}

/** The next square on the shortest way from one. */
function next(cell: number, shut: Uint8Array, dist: Float64Array): number {
  let best = cell, least = Infinity;
  for (const { to, cost, past } of AROUND[cell]) if (dist[to] + cost < least && !past.some((p) => shut[p])) { least = dist[to] + cost; best = to; }
  return best;
}
/** The way creatures take from where they appear to the Core. `also`: as if this square were built on. */
export function route(w: World, also = -1): number[] {
  const m = w.siege!.maze!, now = ways(w), shut = also >= 0 ? shutIn(w, also) : now.shut, dist = also >= 0 ? spread(m.end, shut) : now.dist;
  if (dist[m.start] === Infinity) return [];
  const out = [m.start];
  while (out[out.length - 1] !== m.end) out.push(next(out[out.length - 1], shut, dist));
  return out;
}
/** How long that way is, in tiles. */
export const routeLength = (w: World, also = -1) => (also >= 0 ? spread(w.siege!.maze!.end, shutIn(w, also)) : ways(w).dist)[w.siege!.maze!.start] / 5 * MAZE.cell;

/** While creatures are out the maze stays as it is, so that nobody can open and close a gap to walk them back and forth. */
export const locked = (w: World) => !!w.siege?.maze && (w.enemies.length > 0 || w.siege.queue.length > 0);
/** Why something cannot be built on a square, or null if it can. */
export function whyNot(w: World, type: BuildingType, x: number, y: number): string | null {
  const m = w.siege!.maze!, c = centre({ type, x, y }), cell = cellAt(c.x, c.y), at = cell < 0 ? undefined : middleOf(cell);
  if (!at || Math.hypot(at.x - c.x, at.y - c.y) > 0.1) return 'That is outside the basin';
  if (m.rocks.includes(cell)) return 'Rock is in the way';
  if (cell === m.start) return 'Creatures come out here';
  if (cell === m.end) return 'The Core stands here';
  const old = wallAt(w, cell);
  // A turret can take the place of a wall. The way stays the same.
  if (old) return old.type === 'block' && type !== 'block' ? null : 'Something already stands here';
  if (locked(w)) return 'The maze is locked until this wave is gone. Turrets can still go on top of walls';
  if (w.enemies.some((e) => Math.abs(e.x - at.x) < MAZE.cell / 2 + 0.2 && Math.abs(e.y - at.y) < MAZE.cell / 2 + 0.2)) return 'A creature is in the way';
  const dist = spread(m.end, shutIn(w, cell));
  if (dist[m.start] === Infinity) return 'That would close the last way to the Core';
  return w.enemies.some((e) => dist[cellAt(e.x, e.y)] === Infinity) ? 'That would lock creatures in' : null;
}
/** What stands on a square. */
export const wallAt = (w: World, cell: number): Building | undefined => w.buildings.find((b) => { const c = centre(b); return b.type !== 'core' && cellAt(c.x, c.y) === cell; });
export const spotAt = (w: World, x: number, y: number) => { const cell = cellAt(x, y); return w.siege?.maze?.spots.find((s) => s.cell === cell)?.kind; };

/** Creatures keep to their own side of each square, so that a crowd is as wide as the way. */
const aim = (e: Enemy, cell: number): Point => { const c = middleOf(cell); return { x: c.x + (e.side ?? 0) * 0.85, y: c.y + ((((e.id * 7919) % 100) / 50) - 1) * 0.85 }; };
/** How far a creature still has to go, in tiles. */
export function leftToGo(w: World, e: Enemy): number {
  const { dist } = ways(w), cell = e.to ?? cellAt(e.x, e.y), p = aim(e, cell);
  return (dist[cell] / 5) * MAZE.cell + Math.hypot(p.x - e.x, p.y - e.y);
}
/** Moves a creature along. True once it has reached the Core. */
export function walk(w: World, e: Enemy, step: number): boolean {
  const { shut, dist } = ways(w), end = w.siege!.maze!.end;
  for (let k = 0; k < 8 && step > 0; k++) {
    if (e.to === undefined) e.to = next(cellAt(e.x, e.y), shut, dist);
    const p = aim(e, e.to), d = Math.hypot(p.x - e.x, p.y - e.y);
    if (d > step) { e.x += ((p.x - e.x) / d) * step; e.y += ((p.y - e.y) / d) * step; break; }
    Object.assign(e, p);
    step -= d;
    if (e.to === end) return true;
    e.to = next(e.to, shut, dist);
  }
  return cellAt(e.x, e.y) === end;
}
/** Young creatures appear beside their parent, but never inside a wall. */
export function beside(young: Enemy, parent: Enemy, k: number) {
  const c = middleOf(cellAt(parent.x, parent.y)), half = MAZE.cell / 2 - 0.1, keep = (v: number, m: number) => Math.max(m - half, Math.min(m + half, v));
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
