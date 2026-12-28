import { beltAt, neighbour, opposite } from '../sim/belts';
import { buildingAt, passesUnder } from '../sim/sim';
import type { Dir, World } from '../sim/world';

/**
 * The belt the player is drawing. Follows the pointer tile by tile, goes around rocks, undoes itself
 * when traced backwards, and joins the first belt it runs into. It can be drawn on through buildings:
 * underneath turrets, and in one side and out of the other for anything that stores or makes things.
 */
export class Trace {
  /** Every tile the pointer went through, including those inside buildings. */
  private path: number[];
  /** The belt tile the path runs into. */
  private join: number | null = null;

  constructor(private w: World, start: number) {
    this.path = [this.entry(start)];
    if (this.path[0] !== start) this.to(start);
  }

  private building(t: number) { return buildingAt(this.w, t % this.w.size, Math.floor(t / this.w.size)); }
  /** Whether a belt can lie on this tile. */
  private open(t: number) { const b = this.building(t); return !this.w.rocks[t] && (!b || passesUnder(b.type)); }

  /** Starting on a turret that a belt already points into: begin where that belt arrives, so the line runs on. */
  private entry(start: number): number {
    const b = this.building(start);
    if (!b || !passesUnder(b.type) || beltAt(this.w, start)) return start;
    const feeds = this.w.belts.map((o) => neighbour(this.w, o.tile, o.dir)).filter((t) => t >= 0 && this.building(t) === b && !beltAt(this.w, t));
    return feeds.includes(start) ? start : feeds[0] ?? start;
  }

  /** The path without a last stretch under a turret: a belt that stops there points into it instead. */
  private get kept(): number[] {
    const last = this.building(this.path[this.path.length - 1]);
    let n = this.path.length;
    if (last) while (n > 0 && this.building(this.path[n - 1]) === last) n--;
    return this.path.slice(0, n);
  }

  get tiles(): number[] { return this.kept.filter((t) => this.open(t)); }
  /** The building or belt tile the path runs into. */
  get end(): number | null { return this.join ?? (this.tiles.length ? this.path[this.kept.length] ?? null : null); }

  to(target: number) {
    this.join = null;
    const last = this.path[this.path.length - 1];
    if (target === last) return;
    let route = this.direct(last, target);
    if (route.some((t) => this.w.rocks[t])) route = this.around(last, target);
    for (const t of route) {
      const seen = this.path.indexOf(t);
      if (seen >= 0) { this.path.length = seen + 1; continue; }
      if (beltAt(this.w, t) && this.path.some((p) => this.open(p))) { this.join = t; return; }
      this.path.push(t);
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
    const came = new Map([[from, from]]), queue = [from], home = this.building(from);
    const blocked = (t: number) => { const b = this.building(t); return (!!b && b !== home) || !!beltAt(this.w, t) || this.path.includes(t); };
    for (let q = 0; q < queue.length && !came.has(to); q++) {
      for (let d = 0 as Dir; d < 4; d++) {
        const t = neighbour(this.w, queue[q], d);
        if (t < 0 || came.has(t) || this.w.rocks[t] || (t !== to && blocked(t))) continue;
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
    const { path, kept, end } = this;
    return kept.flatMap((tile, i) => {
      if (!this.open(tile)) return [];
      const to = kept[i + 1] ?? end;
      const ahead = to === null ? null : this.dir(tile, to), behind = i ? this.dir(tile, path[i - 1]) : null;
      return [{ tile, dir: ahead ?? (behind === null ? (beltAt(this.w, tile)?.dir ?? 0) : opposite(behind)) }];
    });
  }
}
