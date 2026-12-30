import { points } from '../sim/data';
import { scoreOf } from '../sim/siege';
import type { GameEvent } from '../sim/sim';
import type { World } from '../sim/world';
import { Follow, type Token } from './sync';

// Side by side: up to four people each defend their own copy of one map, and see the others' next to theirs.
// Everybody passes on what happens in their own game, and follows the games of the others from that (see sync.ts).

/** How many can play side by side. */
export const SEATS = 4;
/** The colour of each player's map. */
export const COLOURS = ['#4fb8ff', '#ff9a3d', '#5be38a', '#ff74c8'];
/** Tiles between two maps. */
const GAP = 7;
/** Where a map lies, seen from this player's own: two in a row, in the same places for everyone. */
export const placeOf = (seat: number, mine: number, size: number) => ({ x: ((seat % 2) - (mine % 2)) * (size + GAP), y: (Math.floor(seat / 2) - Math.floor(mine / 2)) * (size + GAP) });

export interface Player { seat: number; name: string }
export interface Standing {
  wave: number;
  /** Points in the basin, waves beaten on the other maps. */
  score: number;
  lives: number;
  basin: boolean;
  /** The game is won or lost, and this is the result. */
  done: boolean;
}
export const standing = (w: World): Standing => ({
  wave: w.wave, score: w.siege?.maze ? scoreOf(w) : w.cleared, lives: w.siege?.lives ?? 0, basin: !!w.siege?.maze, done: w.lost || w.finishedTick !== null,
});
export const got = (s: Standing) => (s.basin ? `${points(s.score)} ${s.score === 1 ? 'point' : 'points'}` : `${s.score} ${s.score === 1 ? 'wave' : 'waves'} beaten`);

export interface Entry { name: string; me: boolean; here: boolean; s: Standing | null }
const worth = (e: Entry) => (e.s ? e.s.score * 1000 + (e.s.basin ? 0 : e.s.lives) : -1);
/** The best first. The same number of waves is decided by the lives that are left. */
export const ranked = (all: Entry[]) => [...all].sort((a, b) => worth(b) - worth(a));
/** Whoever has left is not waited for. */
export const allDone = (all: Entry[]) => all.every((e) => !e.here || !!e.s?.done);
export function verdict(all: Entry[]): string {
  if (!allDone(all)) return 'The others are still playing. Close this to watch them.';
  const list = ranked(all), first = list.filter((e) => worth(e) === worth(list[0]));
  if (first.length > 1) return `A draw between ${first.map((e) => (e.me ? 'you' : e.name)).join(' and ')}.`;
  return list[0].me ? 'You win!' : `${list[0].name} wins.`;
}

/** Follows another player's game, a moment behind it. */
export class View {
  world: World | null = null;
  s: Standing | null = null;
  here = true;
  /** How far the picture is between two steps. */
  between = 0;
  private follow = new Follow();
  private asked = -1e9;
  constructor(readonly seat: number, public name: string) {}
  begin(w: World) { this.world = w; this.follow.clear(); this.between = 0; }
  add(f: Token[]) { if (this.world) this.follow.add(f); }
  /** Goes on for `dt` seconds. Returns true if a fresh copy is needed. */
  run(dt: number, before: (w: World) => void, on: (events: GameEvent[]) => void): boolean {
    const w = this.world, q = this.follow;
    if (!w) return false;
    // The more there is waiting, the faster it goes, which settles a quarter of a second behind at any speed of play.
    this.between = Math.min(this.between + Math.min(dt, 0.1) * Math.max(q.steps * 4, 10), 40);
    while (this.between >= 1 && q.next(w, () => before(w), on)) this.between--;
    q.orders(w, on);
    this.between = Math.min(1, this.between);
    const now = performance.now();
    if ((!q.astray && q.steps < 1200) || now - this.asked < 4000) return false;
    q.astray = false;
    this.asked = now;
    return true;
  }
}
