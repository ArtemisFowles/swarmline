import { beltAt, deckAt, destination, fits, inlet, neighbour, opposite, waysOut } from '../sim/belts';
import { BUILDINGS } from '../sim/data';
import { buildingAt, isStore, passesUnder, type BeltPlan } from '../sim/sim';
import { tooSteep } from '../sim/trains';
import type { Belt, Dir, World } from '../sim/world';

/**
 * The belt the player is drawing. Follows the pointer tile by tile, goes around rocks, undoes itself
 * when traced backwards, and joins a belt if it ends on one. It can be drawn on through buildings:
 * underneath turrets, and in one side and out of the other for anything that stores or makes things.
 *
 * Drawing away from a belt that already leads somewhere makes a splitter there. So does drawing across one:
 * if the stroke began at nothing that supplies items, both halves run outward, left and right. Going only one
 * tile past it joins it all the same.
 *
 * Drawing along a belt against its direction turns it around, also underneath turrets.
 *
 * With `bridge` on, drawing straight across a belt goes over it instead, and leaves it alone.
 */
export class Trace {
  /** Every tile the pointer went through, including those inside buildings. */
  private path: number[];
  constructor(private w: World, start: number, public bridge = false) {
    this.path = [this.entry(start)];
    if (this.path[0] !== start) this.to(start);
  }

  private building(t: number) { return buildingAt(this.w, t % this.w.size, Math.floor(t / this.w.size)); }
  /** Ground that belts can't cross: rocks, chasms and high ground. */
  private bars(t: number) { return !!this.w.rocks[t] || !!this.w.high?.[t]; }
  /** Whether a belt can lie on this tile. */
  private open(t: number) { const b = this.building(t); return !this.bars(t) && (!b || passesUnder(b.type)); }

  /** Starting on a turret that a belt already points into: begin where that belt arrives, so the line runs on. */
  private entry(start: number): number {
    const b = this.building(start);
    if (!b || !passesUnder(b.type) || beltAt(this.w, start)) return start;
    const feeds = this.w.belts.map((o) => neighbour(this.w, o.tile, o.dir)).filter((t) => t >= 0 && this.building(t) === b && !beltAt(this.w, t));
    return feeds.includes(start) ? start : feeds[0] ?? start;
  }

  /** Went one tile too far while drawing into a belt that leads somewhere, with nothing there. That still means joining it. */
  private get overshot(): boolean {
    const { w, path } = this, n = path.length, tip = path[n - 1], joined = n > 2 ? beltAt(w, path[n - 2]) : undefined;
    if (this.bridge || !joined || beltAt(w, tip) || beltAt(w, path[n - 3]) || !this.open(tip) || !destination(w, joined)) return false;
    const on = neighbour(w, tip, this.dir(path[n - 2], tip)!);
    return on < 0 || (!this.building(on) && !beltAt(w, on));
  }

  /** The belt at this point of the path, if it runs the opposite way: straight back to where the path came from. */
  private against(i: number): Belt | undefined {
    const { w, path } = this;
    if (i < 1 || i >= path.length) return undefined;
    return [deckAt(w, path[i]), beltAt(w, path[i])].find((b) => b && waysOut(b).some((d) => neighbour(w, path[i], d) === path[i - 1]));
  }
  /** The belt the path starts on, if it is turned around with the rest. One that other lines run into stays, and gets another way out. */
  private get turnedStart(): Belt | undefined {
    const { w, path } = this, first = deckAt(w, path[0]) ?? beltAt(w, path[0]);
    if (!first || !this.against(1)) return undefined;
    return w.belts.some((o) => o.tile !== path[1] && o !== first && waysOut(o).some((d) => neighbour(w, o.tile, d) === path[0])) ? undefined : first;
  }

  /** Whether some belt gets turned around. */
  get turns(): boolean { return this.kept.some((_, i) => this.against(i)); }

  /** Whether the path goes straight over a belt at this point. */
  private over(i: number): boolean {
    const { w, path } = this, on = beltAt(w, path[i]);
    if (!this.bridge || !on || i < 1 || i >= path.length - 1) return false;
    const d = this.dir(path[i - 1], path[i]);
    return d !== null && d === this.dir(path[i], path[i + 1]) && waysOut(on).some((o) => o % 2 !== d % 2) && deckAt(w, path[i])?.dir !== d;
  }
  /** Something is in the way of a bridge. */
  get blocked(): boolean { const plan = this.belts(); return plan.some((p) => p.up && !fits(this.w, plan, p)); }

  /** It goes under track too close to a station for that to climb over it. */
  get steep(): boolean { return tooSteep(this.w, this.tiles); }

  /** The path without its last belt or last stretch under a turret: what stops there points into it instead. */
  private get kept(): number[] {
    const end = this.path[this.path.length - 1], last = this.building(end);
    let n = this.path.length;
    if (this.against(n - 1)) {
      // A new belt that only just meets one coming the other way stops in front of it.
      const before = this.path[n - 2];
      return this.path.slice(0, beltAt(this.w, before) || !this.open(before) ? n : n - 1);
    }
    if (last) while (n > 0 && this.building(this.path[n - 1]) === last) n--;
    else if (n > 1 && beltAt(this.w, end)) n--;
    else if (this.overshot) n -= 2;
    return this.path.slice(0, n);
  }

  get tiles(): number[] { return this.kept.filter((t) => this.open(t)); }
  /** The building or belt tile the path runs into. */
  get end(): number | null { return this.tiles.length ? this.path[this.kept.length] ?? null : null; }

  to(target: number) {
    const last = this.path[this.path.length - 1];
    if (target === last) return;
    let route = this.direct(last, target);
    if (route.some((t) => this.bars(t))) route = this.around(last, target);
    for (const t of route) {
      const seen = this.path.indexOf(t);
      if (seen >= 0) { this.path.length = seen + 1; continue; }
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
    if (this.bars(to)) return [];
    const came = new Map([[from, from]]), queue = [from], home = this.building(from);
    const blocked = (t: number) => { const b = this.building(t); return (!!b && b !== home) || !!beltAt(this.w, t) || this.path.includes(t); };
    for (let q = 0; q < queue.length && !came.has(to); q++) {
      for (let d = 0 as Dir; d < 4; d++) {
        const t = neighbour(this.w, queue[q], d);
        if (t < 0 || came.has(t) || this.bars(t) || (t !== to && blocked(t))) continue;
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

  /** Whether anything at the start of the path would put items on it: a belt, or a building straight behind that has something to give. */
  private supplied(): boolean {
    const { w, path } = this, start = path[0];
    if (!this.open(start) || beltAt(w, start)) return true;
    const near = ([0, 1, 2, 3] as Dir[]).map((d) => neighbour(w, start, d)).filter((o) => o >= 0);
    const first = path.length > 1 ? this.dir(start, path[1]) : null, behind = first === null ? -1 : neighbour(w, start, opposite(first));
    const from = behind < 0 ? undefined : this.building(behind);
    return near.some((t) => { const b = beltAt(w, t); return !!b && waysOut(b).some((d) => neighbour(w, t, d) === start); })
      || (!!from?.done && (!!BUILDINGS[from.type].makes || (isStore(from) && Object.values(from.ore).some((n) => n > 0))));
  }

  belts(): BeltPlan[] {
    const { path, kept, end, w } = this, out: BeltPlan[] = [];
    const cross = kept.findIndex((t, i) => i > 0 && !!beltAt(w, t) && !this.over(i) && !this.against(i));
    const outward = cross > 0 && !this.supplied();
    const add = (tile: number, dir: Dir, up: boolean) => {
      if (up) { out.push({ tile, dir, up }); return; }
      const deck = deckAt(w, tile), old = deck && deck.dir % 2 === dir % 2 ? deck : beltAt(w, tile);
      if (old && waysOut(old).includes(dir)) return;
      // A belt that already leads somewhere keeps doing so and gets another way out. A loose end is turned.
      const split = !!old && (!!destination(w, old) || out.some((o) => o.tile === tile));
      out.push(split ? { tile, dir, split } : { tile, dir });
    };
    kept.forEach((tile, i) => {
      if (!this.open(tile)) return;
      const to = kept[i + 1] ?? end, ahead = to === null ? null : this.dir(tile, to), behind = i ? this.dir(tile, path[i - 1]) : null;
      const old = i ? this.against(i) : this.turnedStart;
      if (old) {
        // The last one goes on to where it was fed from.
        const from = inlet(w, old), dir = ahead ?? (from !== behind ? from : opposite(behind!));
        out.push({ tile, dir });
        // Branches off to the side stay.
        if (i && !old.up) for (const d of waysOut(old)) if (d !== dir && d !== behind) out.push({ tile, dir: d, split: true });
        return;
      }
      if (outward && i <= cross) {
        // The first half runs back toward where the stroke began. Under a turret at the very start it is not needed.
        const first = this.building(path[0]);
        if (i < cross && first && this.building(tile) === first) return;
        const back = behind ?? (ahead === null ? null : opposite(ahead));
        if (back !== null) add(tile, back, this.over(i));
        if (i < cross) return;
      }
      const dir = ahead ?? (behind === null ? null : opposite(behind));
      if (dir !== null) add(tile, dir, this.over(i));
      else if (!beltAt(w, tile)) add(tile, 0, false);
    });
    return out;
  }

  /** The stroke leaves a building but turns at once, so the first belt does not point straight out of it. */
  get turnsAtOnce(): boolean {
    const first = this.belts()[0];
    if (!first || this.open(this.path[0])) return false;
    const back = neighbour(this.w, first.tile, opposite(first.dir));
    return back < 0 || !this.building(back);
  }
}
