import { reserved } from './missions';
import { SHIELD } from './data';
import { buildingAt, canPlace } from './sim';
import { stamp, type Building, type World } from './world';

// Shield walls. Two pylons can hold a shield between them, at any angle.
// It stands while both are finished, blocks the swarm, and passes every hit on to its two pylons.
// Drones, turret fire and belts are not affected by it.

export interface Shield { a: number; b: number; tiles: number[] }
interface Net { stamp: string; list: Shield[]; at: Map<number, Shield[]> }
const nets = new WeakMap<World, Net>();

/**
 * The tiles a shield covers, without the two pylons. Every tile shares a side with the next,
 * so a slanted shield has no diagonal gaps to slip through.
 */
export function between(w: World, from: number, to: number): number[] {
  // Always worked out in the same direction, so it does not matter which pylon came first.
  const [a, b] = from < to ? [from, to] : [to, from], n = w.size;
  let x = a % n, y = Math.floor(a / n);
  const dx = (b % n) - x, dy = Math.floor(b / n) - y, nx = Math.abs(dx), ny = Math.abs(dy), out: number[] = [];
  for (let ix = 0, iy = 0; ix + iy < nx + ny - 1;) {
    if (iy >= ny || (ix < nx && (0.5 + ix) / nx <= (0.5 + iy) / ny)) { x += Math.sign(dx); ix++; } else { y += Math.sign(dy); iy++; }
    out.push(y * n + x);
  }
  return out;
}

const distance = (w: World, a: number, b: number) => Math.hypot((a % w.size) - (b % w.size), Math.floor(a / w.size) - Math.floor(b / w.size));

function net(w: World): Net {
  const now = stamp(w), old = nets.get(w);
  if (old?.stamp === now) return old;
  const n: Net = { stamp: now, list: [], at: new Map() };
  const by = new Map(w.buildings.map((b) => [b.id, b]));
  for (const [a, b] of w.links) {
    const p = by.get(a), q = by.get(b);
    if (!p || !q) continue;
    const tiles = between(w, p.y * w.size + p.x, q.y * w.size + q.x);
    const s = { a, b, tiles };
    n.list.push(s);
    for (const t of tiles) n.at.set(t, [...(n.at.get(t) ?? []), s]);
  }
  nets.set(w, n);
  return n;
}

export const shields = (w: World) => net(w).list;
/** The shield on a tile. Where several cross, one that is standing comes first. */
export const shieldAt = (w: World, tile: number): Shield | undefined => {
  const all = net(w).at.get(tile);
  return all?.find((s) => isUp(w, s)) ?? all?.[0];
};
export const pylons = (w: World, s: Shield) => w.buildings.filter((b) => b.id === s.a || b.id === s.b);
export const isUp = (w: World, s: Shield) => pylons(w, s).every((b) => b.done);

const pylonAt = (w: World, t: number): Building | undefined => {
  const b = buildingAt(w, t % w.size, Math.floor(t / w.size));
  return b?.type === 'pylon' ? b : undefined;
};

/** Pylon spots for a stretch of wall, at any angle. Adds pylons along the way when it is too long for one shield. */
export function planShield(w: World, from: number | null, to: number): { points: number[]; ok: boolean } {
  if (from === null) return { points: [to], ok: !!pylonAt(w, to) || canPlace(w, 'pylon', to % w.size, Math.floor(to / w.size)) };
  if (from === to) return { points: [from], ok: false };
  const n = w.size, x0 = from % n, y0 = Math.floor(from / n), dx = (to % n) - x0, dy = Math.floor(to / n) - y0;
  // Rounding to tiles can stretch a piece a little too far, so allow for one more.
  for (let count = Math.ceil(Math.hypot(dx, dy) / SHIELD.maxSpan); ; count++) {
    const points = Array.from({ length: count + 1 }, (_, i) => Math.round(y0 + (dy * i) / count) * n + Math.round(x0 + (dx * i) / count));
    if (points.slice(1).every((p, i) => distance(w, points[i], p) <= SHIELD.maxSpan)) return { points, ok: validShield(w, points) };
  }
}

/** Every point must be a pylon or free ground, with nothing built in between. */
export function validShield(w: World, points: number[]): boolean {
  const spot = (t: number) => !!pylonAt(w, t) || canPlace(w, 'pylon', t % w.size, Math.floor(t / w.size));
  return points.length > 0 && points.every(spot) && points.slice(1).every((p, i) => {
    return points[i] !== p && distance(w, points[i], p) <= SHIELD.maxSpan
      && between(w, points[i], p).every((t) => !buildingAt(w, t % w.size, Math.floor(t / w.size)) && !reserved(w, t) && !w.high?.[t]);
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
