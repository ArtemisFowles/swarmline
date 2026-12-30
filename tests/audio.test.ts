import { describe, expect, it } from 'vitest';
import { RATE, SOUNDS } from '../src/audio/synth';
import CALLS from '../src/audio/calls.json';
import { callsOf, recordingOf, type Call } from '../src/audio/voice';
import { WORK } from '../src/audio/sound';
import { BUILDINGS, type BuildingType } from '../src/sim/data';
import { PIECES } from '../src/audio/music';
import type { Speaker } from '../src/sim/missions';
import script from '../src/sim/missions.ts?raw';

describe('sound', () => {
  for (const [name, list] of Object.entries(SOUNDS)) it(`${name} is clean: audible, never too loud, no clicks`, () => {
    for (const f of list) {
      const w = f(), top = w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(w.every(Number.isFinite)).toBe(true);
      expect(top).toBeGreaterThan(0.1);
      expect(top).toBeLessThanOrEqual(0.95);
      expect(w.length / RATE).toBeLessThan(5);
      // The end is silent, or for loops, runs on into the start.
      expect(Math.abs(w[w.length - 1] - (name.endsWith('Loop') ? w[0] : 0))).toBeLessThan(0.12);
      expect(Math.abs(w[0])).toBeLessThan(name.endsWith('Loop') ? 1 : 0.2);
    }
  });
  it('every building that works has a sound of its own', () => {
    const makers = (Object.keys(BUILDINGS) as BuildingType[]).filter((t) => BUILDINGS[t].makes || BUILDINGS[t].lab || BUILDINGS[t].device || t === 'workshop' || t === 'core'), names = makers.map((t) => WORK[t]?.[0]);
    expect(names).not.toContain(undefined);
    expect(new Set(names).size).toBe(names.length);
  });
  it('there is music for every mood', () => {
    for (const m of ['menu', 'calm', 'fight'] as const) expect(PIECES(m).length).toBeGreaterThan(0);
  });
  it('every line of the story is recorded', () => {
    const lines = [...script.matchAll(/\b(tarr|quill|roe)\('([^']*)'\)/g)].map((m) => ({ who: m[1] as Speaker, text: m[2] }));
    expect(lines.length).toBeGreaterThan(70);
    expect(lines.filter((l) => !recordingOf(l))).toEqual([]);
  });
  it('every call of the announcer is recorded', () => {
    expect((Object.keys(CALLS) as Call[]).flatMap(callsOf).filter((l) => !recordingOf(l))).toEqual([]);
  });
});
