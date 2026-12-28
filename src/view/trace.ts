import { beltAt, neighbour, opposite } from '../sim/belts';
import { buildingAt } from '../sim/sim';
import type { Dir, World } from '../sim/world';

/**
 * The belt the player is drawing. Follows the pointer tile by tile, goes around rocks,
 * undoes itself when traced backwards, and stops at the first building or belt it runs into.
 */
export class Trace {
  tiles: number[] = [];
  /** The building or belt tile the path runs into. */
  end: number | null = null;
  /** The tile it was started from, when that is inside a building. */
  private origin: number;

  constructor(private w: World, start: number) {
    this.origin = start;
    if (!this.building(start) && !w.rocks[start]) this.tiles = [start];
  }

  private building(t: number) { return buildingAt(this.w, t % this.w.size, Math.floor(t / this.w.size)); }
  private solid(t: number) { return !!this.building(t) || !!beltAt(this.w, t); }
  private get last() { return this.tiles[this.tiles.length - 1] ?? this.origin; }

  to(target: number) {
    this.end = null;
    if (target === this.last) return;
    let route = this.direct(this.last, target);
    if (route.some((t) => this.w.rocks[t])) route = this.around(this.last, target);
    for (const t of route) {
      const seen = this.tiles.indexOf(t);
      if (seen >= 0) { this.tiles.length = seen + 1; continue; }
      const b = this.building(t);
      if (b && this.tiles.length <= 1 && this.building(this.origin) === b) {
        this.tiles = [];
        this.origin = t;
        continue;
      }
      if (this.solid(t)) {
        if (this.tiles.length) { this.end = t; return; }
        if (b) { this.origin = t; continue; }
      }
      this.tiles.push(t);
    }
  }

  /** Straight there, long side first. */
  private direct(from: number, to: number): number[] {
    const n = this.w.size, out: number[] = [];
    let x = from % n, y = Math.floor(from / n);
    const tx = to % n, ty = Math.floor(to / n);
    while (x !== tx || y !== ty) {
      if (Math.abs(tx - x) >= Math.abs(ty - y)) x += Math.sign(tx - x);
      else y += Math.sign(ty - y);
      out.push(y * n + x);
    }
    return out;
  }

  /** Shortest way that avoids rocks, buildings and other belts. Empty if there is none. */
  private around(from: number, to: number): number[] {
    if (this.w.rocks[to]) return [];
    const came = new Map([[from, from]]), queue = [from];
    for (let q = 0; q < queue.length && !came.has(to); q++) {
      for (let d = 0 as Dir; d < 4; d++) {
        const t = neighbour(this.w, queue[q], d);
        if (t < 0 || came.has(t) || this.w.rocks[t] || (t !== to && (this.solid(t) || this.tiles.includes(t)))) continue;
        came.set(t, queue[q]);
        queue.push(t);
      }
    }
    if (!came.has(to)) return [];
    const out: number[] = [];
    for (let t = to; t !== from; t = came.get(t)!) out.unshift(t);
    return out;
  }

  private dir(a: number, b: number): Dir | null {
    for (let d = 0 as Dir; d < 4; d++) if (neighbour(this.w, a, d) === b) return d;
    return null;
  }

  belts(): { tile: number; dir: Dir }[] {
    const { tiles, end } = this;
    return tiles.map((tile, i) => {
      const to = tiles[i + 1] ?? end, before = i ? tiles[i - 1] : this.origin;
      const ahead = to === null ? null : this.dir(tile, to);
      const behind = this.dir(tile, before);
      return { tile, dir: ahead ?? (behind === null ? (beltAt(this.w, tile)?.dir ?? 0) : opposite(behind)) };
    });
  }
}
