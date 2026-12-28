import { SHIELD } from './data';
import { buildingAt, canPlace } from './sim';
import { stamp, type Building, type World } from './world';

// Shield walls. Two pylons in the same row or column can hold a shield between them.
// It stands while both are finished, blocks the swarm, and passes every hit on to its two pylons.
// Drones, turret fire and belts are not affected by it.

export interface Shield { a: number; b: number; tiles: number[] }
interface Net { stamp: string; list: Shield[]; at: Map<number, Shield> }
const nets = new WeakMap<World, Net>();

/** Tiles strictly between two tiles in one row or column, or null if they are not lined up. */
export function between(w: World, from: number, to: number): number[] | null {
  const n = w.size, x0 = from % n, y0 = Math.floor(from / n), x1 = to % n, y1 = Math.floor(to / n);
  if (from === to || (x0 !== x1 && y0 !== y1)) return null;
  const step = x0 === x1 ? Math.sign(y1 - y0) * n : Math.sign(x1 - x0), out: number[] = [];
  for (let t = from + step; t !== to; t += step) out.push(t);
  return out;
}

function net(w: World): Net {
  const now = stamp(w), old = nets.get(w);
  if (old?.stamp === now) return old;
  const n: Net = { stamp: now, list: [], at: new Map() };
  const by = new Map(w.buildings.map((b) => [b.id, b]));
  for (const [a, b] of w.links) {
    const p = by.get(a), q = by.get(b);
    const tiles = p && q && between(w, p.y * w.size + p.x, q.y * w.size + q.x);
    if (!tiles) continue;
    const s = { a, b, tiles };
    n.list.push(s);
    for (const t of tiles) n.at.set(t, s);
  }
  nets.set(w, n);
  return n;
}

export const shields = (w: World) => net(w).list;
/** The shield planned or standing on a tile. */
export const shieldAt = (w: World, tile: number) => net(w).at.get(tile);
export const pylons = (w: World, s: Shield) => w.buildings.filter((b) => b.id === s.a || b.id === s.b);
export const isUp = (w: World, s: Shield) => pylons(w, s).every((b) => b.done);

const pylonAt = (w: World, t: number): Building | undefined => {
  const b = buildingAt(w, t % w.size, Math.floor(t / w.size));
  return b?.type === 'pylon' ? b : undefined;
};

/**
 * Pylon spots for a stretch of wall. Keeps to the row or column the pointer is closest to,
 * and adds pylons along the way when the stretch is too long for one shield.
 */
export function planShield(w: World, from: number | null, to: number): { points: number[]; ok: boolean } {
  if (from === null) return { points: [to], ok: !!pylonAt(w, to) || canPlace(w, 'pylon', to % w.size, Math.floor(to / w.size)) };
  const n = w.size, x0 = from % n, y0 = Math.floor(from / n), dx = (to % n) - x0, dy = Math.floor(to / n) - y0;
  const across = Math.abs(dx) >= Math.abs(dy), length = across ? dx : dy, step = across ? 1 : n;
  if (!length) return { points: [from], ok: false };
  const count = Math.ceil(Math.abs(length) / (SHIELD.maxGap + 1));
  const points = Array.from({ length: count + 1 }, (_, i) => from + Math.round((length * i) / count) * step);
  return { points, ok: validShield(w, points) };
}

/** Every point must be a pylon or free ground, with nothing built in between. */
export function validShield(w: World, points: number[]): boolean {
  const spot = (t: number) => !!pylonAt(w, t) || canPlace(w, 'pylon', t % w.size, Math.floor(t / w.size));
  return points.length > 0 && points.every(spot) && points.slice(1).every((p, i) => {
    const gap = between(w, points[i], p);
    return !!gap && gap.length <= SHIELD.maxGap && gap.every((t) => !buildingAt(w, t % w.size, Math.floor(t / w.size)));
  });
}

export function link(w: World, a: number, b: number) {
  if (a === b || w.links.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) return;
  w.links.push([a, b]);
  w.beltRev++;
}

/** Forgets the shields of a pylon that is gone. */
export function unlink(w: World, id: number) {
  const left = w.links.filter(([a, b]) => a !== id && b !== id);
  if (left.length === w.links.length) return;
  w.links = left;
  w.beltRev++;
}
