import { MISSIONS, missionOf, type MissionId } from './sim/missions';
import type { ModeId, World } from './sim/world';

// What is kept on this device besides the saved games: finished missions and best scores.

const KEY = 'swarmline-progress';
export interface Progress {
  /** `got`: which optional goals have ever been met. `time`: fastest finish, in ticks. */
  missions: Partial<Record<MissionId, { got: boolean[]; time: number }>>;
  /** Waves beaten, or ticks for the games against the clock. Weekly scores belong to one week's map. */
  best: Partial<Record<ModeId, { score: number; seed?: number }>>;
}

/** Whole weeks, starting on Mondays at midnight UTC, so that everyone changes map together. */
export const weekSeed = (now: number) => 70000 + Math.floor((now / 86400000 + 3) / 7);
export const onClock = (mode: ModeId) => mode === 'rush' || mode === 'order';

export function loadProgress(): Progress {
  const none: Progress = { missions: {}, best: {} };
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Progress> | null;
    return { missions: p?.missions ?? {}, best: p?.best ?? {} };
  } catch { return none; }
}
function keep(p: Progress) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } }

/** Notes how a game went. Returns whether it was a new best. Safe to call more than once for the same game. */
export function record(p: Progress, w: World): boolean {
  const m = missionOf(w);
  let better = false;
  if (m && w.finishedTick !== null) {
    const old = p.missions[m.id], got = m.bonus.map((b, k) => b.test(w) || !!old?.got[k]);
    better = !old || w.finishedTick < old.time;
    p.missions[m.id] = { got, time: Math.min(old?.time ?? Infinity, w.finishedTick) };
  } else if (w.mode) {
    const clock = onClock(w.mode), score = clock ? w.finishedTick : w.cleared, old = p.best[w.mode];
    // A weekly game finished after its week is over does not replace the new week's score.
    const same = w.mode !== 'weekly' || old?.seed === w.seed, later = w.mode === 'weekly' && !!old && old.seed! > w.seed;
    if (score === null || (!clock && !score) || later) return false;
    better = !old || !same || (clock ? score < old.score : score > old.score);
    if (better) p.best[w.mode] = w.mode === 'weekly' ? { score, seed: w.seed } : { score };
  }
  keep(p);
  return better;
}
export const starsOf = (p: Progress, id: MissionId) => { const d = p.missions[id]; return d ? 1 + d.got.filter(Boolean).length : 0; };
export const nextMission = (p: Progress) => MISSIONS.find((m) => !p.missions[m.id]);
