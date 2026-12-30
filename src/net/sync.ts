import { command, step, type Command, type GameEvent } from '../sim/sim';
import type { World } from '../sim/world';

// Keeps two copies of one game the same. The host's game leads. Everything that happens in it, steps and orders in
// their exact sequence, goes into a feed, and the guest's copy does the same things in the same sequence. Now and
// then the feed carries a sum of the host's game, so the guest notices if the copies ever differ.

export type Who = 'host' | 'guest';
/** A number of steps, an order somebody gave, or the sum of the host's game at that point. */
export type Token = number | { c: Command; by: Who } | { sum: string };
/** Ticks between sums. */
const EVERY = 100;

/** Whole numbers that soon differ if anything important does. Positions are left out: browsers may round those differently without harm. */
export function sumOf(w: World): string {
  let held = 0, done = 0, going = 0, foes = 0;
  for (const b of w.buildings) { held = (held * 31 + b.id * 7 + Object.values(b.ore).reduce((a, n, k) => a + Math.round(n) * (k + 1), 0)) % 1e9; if (b.done) done++; }
  for (const b of w.belts) for (const i of b.items) going += i.res.length + 1;
  for (const e of w.enemies) foes = (foes * 31 + e.id) % 1e9;
  return [w.tick, w.nextId, w.wave, w.kills, w.research.length, w.drones.length, w.belts.length, w.buildings.length, held, done, going, foes, Math.round(w.siege?.cash ?? 0)].join();
}

/** What the host has to pass on. */
export class Feed {
  private out: Token[] = [];
  stepped(w: World) {
    const last = this.out.length - 1;
    if (typeof this.out[last] === 'number') (this.out[last] as number)++; else this.out.push(1);
    if (w.tick % EVERY === 0) this.out.push({ sum: sumOf(w) });
  }
  ordered(c: Command, by: Who) { this.out.push({ c, by }); }
  take(): Token[] { const o = this.out; this.out = []; return o; }
}

/** The guest's end of the feed. */
export class Follow {
  private queue: Token[] = [];
  /** Steps that have arrived and not been taken. */
  steps = 0;
  /** The copies differ, so a fresh one is needed. */
  astray = false;
  add(tokens: Token[]) { for (const t of tokens) { this.queue.push(t); if (typeof t === 'number') this.steps += t; } }
  clear() { this.queue = []; this.steps = 0; this.astray = false; }
  /** Carries out the orders that come before the next step. */
  orders(w: World, on: (events: GameEvent[], by: Who) => void) {
    while (this.queue.length && typeof this.queue[0] !== 'number') {
      const t = this.queue.shift() as Exclude<Token, number>;
      if ('sum' in t) { if (t.sum !== sumOf(w)) this.astray = true; } else on(command(w, t.c), t.by);
    }
  }
  /** Takes one step, if there is one. */
  next(w: World, before: () => void, on: (events: GameEvent[], by?: Who) => void): boolean {
    this.orders(w, on);
    if (!this.queue.length) return false;
    before();
    on(step(w));
    this.steps--;
    if (--(this.queue[0] as number) < 1) this.queue.shift();
    this.orders(w, on);
    return true;
  }
}
