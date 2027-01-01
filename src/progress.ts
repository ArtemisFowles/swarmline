import type { Hard } from './sim/data';
import { MISSIONS, hardOf, missionOf, type MissionId } from './sim/missions';
import { scoreOf } from './sim/siege';
import { isRail, type ModeId, type World } from './sim/world';

// What is kept on this device besides the saved games: finished missions and best scores.

const KEY = 'swarmline-progress';
/** Finished missions, by difficulty. What was won before there were difficulties counts as the beginner's game. */
type DoneKey = MissionId | `${MissionId}:${Exclude<Hard, 'beginner'>}`;
export const doneKey = (id: MissionId, hard: Hard): DoneKey => (hard === 'beginner' ? id : `${id}:${hard}`);
export interface Progress {
  /** `got`: which optional goals have ever been met. `time`: fastest finish, in ticks. */
  missions: Partial<Record<DoneKey, { got: boolean[]; time: number }>>;
  /** Waves beaten, or ticks for the games against the clock. Weekly scores belong to one week's map. */
  best: Partial<Record<ModeId, { score: number; seed?: number; /** The rules a score in the basin was made under, `TRIAL` for today's. */ trial?: number | boolean }>>;
  /** The open game: the least time it took to open the Gate, in ticks. */
  gate?: number;
  /** The same in Rail World. */
  rail?: number;
  /** The best score in each basin, by its seed. */
  runs?: Record<number, number>;
  /** The same from when creatures there were half as fast. Nothing uses these any more. */
  basins?: Record<number, number>;
}

/** Seeds go from 1 to this. The same seed always makes the same basin with the same waves. */
export const LAST_SEED = 1e6;
/** Finds a seed in whatever was typed or pasted, which may be a whole message from a friend. */
export function readSeed(typed: string): number | null {
  const digits = /seed\D{0,3}(\d+)/i.exec(typed)?.[1] ?? /^\D{0,3}(\d+)\D*$/.exec(typed.trim())?.[1], n = Number(digits);
  return digits && n >= 1 && n <= LAST_SEED ? n : null;
}

/** Counts up when scores in the basin can no longer be compared with older ones. */
export const TRIAL = 2;

/** Whole weeks, starting on Mondays at midnight UTC, so that everyone changes map together. */
export const weekSeed = (now: number) => 70000 + Math.floor((now / 86400000 + 3) / 7);
export const onClock = (mode: ModeId) => mode === 'rush' || mode === 'order';

export function loadProgress(): Progress {
  const none: Progress = { missions: {}, best: {} };
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Progress> | null;
    return { missions: p?.missions ?? {}, best: p?.best ?? {}, basins: p?.basins, runs: p?.runs ?? {}, gate: p?.gate, rail: p?.rail };
  } catch { return none; }
}
function keep(p: Progress) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } }

/** Notes how a game went. Returns whether it was a new best. Safe to call more than once for the same game. */
export function record(p: Progress, w: World): boolean {
  const m = missionOf(w);
  let better = false;
  if (m && w.finishedTick !== null) {
    const key = doneKey(m.id, hardOf(w)), old = p.missions[key], got = m.bonus.map((b, k) => b.test(w) || !!old?.got[k]);
    better = !old || w.finishedTick < old.time;
    p.missions[key] = { got, time: Math.min(old?.time ?? Infinity, w.finishedTick) };
  } else if (w.mode) {
    const clock = onClock(w.mode), score = clock ? w.finishedTick : w.siege?.maze ? scoreOf(w) : w.cleared, kept = p.best[w.mode], old = w.siege?.maze && kept?.trial !== TRIAL ? undefined : kept;
    // A weekly game finished after its week is over does not replace the new week's score.
    const same = w.mode !== 'weekly' || old?.seed === w.seed, later = w.mode === 'weekly' && !!old && old.seed! > w.seed;
    if (score === null || (!clock && !score) || later) return false;
    if (w.siege?.maze) (p.runs ??= {})[w.seed] = Math.max(p.runs[w.seed] ?? 0, score);
    better = !old || !same || (clock ? score < old.score : score > old.score);
    if (better) p.best[w.mode] = w.mode === 'weekly' ? { score, seed: w.seed } : w.siege?.maze ? { score, trial: TRIAL } : { score };
  } else if (w.gate && w.finishedTick !== null) {
    const key = isRail(w) ? 'rail' : 'gate', old = p[key];
    better = old === undefined || w.finishedTick < old;
    if (better) p[key] = w.finishedTick;
  }
  keep(p);
  return better;
}
export const starsOf = (p: Progress, id: MissionId, hard: Hard = 'beginner') => { const d = p.missions[doneKey(id, hard)]; return d ? 1 + d.got.filter(Boolean).length : 0; };
export const nextMission = (p: Progress, hard: Hard = 'beginner') => MISSIONS.find((m) => !p.missions[doneKey(m.id, hard)]);
