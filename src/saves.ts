import { migrate, type World } from './sim/world';
import type { Slot } from './view/menu';

// Saved games besides the one under way of each kind: those the player saved, and maps set aside for a new one.

export interface Kept {
  id: number;
  slot: Slot;
  name: string;
  /** When it was saved, in milliseconds. */
  at: number;
  tick: number;
  seed: number;
  wave: number;
  /** Played by two together. */
  coop?: true;
  /** Put here by itself when another game took its place. It moves back when it is loaded. */
  aside?: true;
}

const LIST = 'swarmline-kept', keyOf = (id: number) => `${LIST}-${id}`;
/** This much storage stays free, in characters, for the game under way to go on saving itself. */
const SPARE = 700_000;

/** A game as text. Maps are mostly long runs of the same number, which are written as "number*count". */
export function pack(w: World): string {
  return JSON.stringify(w, (_, v) => {
    if (!Array.isArray(v) || v.length < 1000 || typeof v[0] !== 'number') return v;
    const out: string[] = [];
    for (let i = 0, k; i < v.length; i = k) {
      for (k = i + 1; k < v.length && v[k] === v[i]; k++);
      out.push(k - i > 1 ? `${v[i]}*${k - i}` : `${v[i]}`);
    }
    return { runs: out.join() };
  });
}
/** Reads that again, and also games from before they were packed. */
export function unpack(text: string | null): unknown {
  return JSON.parse(text ?? 'null', (_, v) => {
    if (typeof v?.runs !== 'string') return v;
    const out: number[] = [];
    for (const r of (v.runs as string).split(',')) { const [n, count = '1'] = r.split('*'); for (let i = +count; i > 0; i--) out.push(+n); }
    return out;
  });
}

/** All of them, latest first. */
export function keptGames(): Kept[] {
  try {
    const all = JSON.parse(localStorage.getItem(LIST) ?? '[]') as Kept[];
    return all.filter((k) => localStorage.getItem(keyOf(k.id)) !== null).sort((a, b) => b.at - a.at || b.id - a.id);
  } catch { return []; }
}
const write = (all: Kept[]) => localStorage.setItem(LIST, JSON.stringify(all));

/** Saves a game beside the others. Returns null, and changes nothing, if there is no room for it. */
export function keepGame(w: World, slot: Slot, name: string, more: { coop?: true; aside?: true } = {}, at = Date.now()): Kept | null {
  const all = keptGames(), id = all.reduce((n, k) => Math.max(n, k.id), 0) + 1, k: Kept = { id, slot, name, at, tick: w.tick, seed: w.seed, wave: w.wave, ...more };
  try {
    localStorage.setItem(keyOf(id), pack(w));
    localStorage.setItem('swarmline-spare', ' '.repeat(SPARE));
    localStorage.removeItem('swarmline-spare');
    write([...all, k]);
    return k;
  } catch {
    try { localStorage.removeItem('swarmline-spare'); localStorage.removeItem(keyOf(id)); } catch { /* storage unavailable */ }
    return null;
  }
}
export function readGame(id: number): World | null {
  try { return migrate(unpack(localStorage.getItem(keyOf(id)))); } catch { return null; }
}
export function renameGame(id: number, name: string) {
  try { write(keptGames().map((k) => (k.id === id ? { ...k, name } : k))); } catch { /* storage unavailable */ }
}
export function dropGame(id: number) {
  try { write(keptGames().filter((k) => k.id !== id)); localStorage.removeItem(keyOf(id)); } catch { /* storage unavailable */ }
}
