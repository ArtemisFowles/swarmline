import type { Line } from '../sim/missions';
import CALLS from './calls.json';

// Recordings of the story's dialogue. tools/voices.py makes them, and names each one after what is said.

const FILES = import.meta.glob<string>('../../assets/voice/*.mp3', { eager: true, query: '?inline', import: 'default' });

type Spoken = Line | { who: 'core'; text: string };
export function keyOf(l: Spoken): string {
  let h = 2166136261;
  for (const c of `${l.who}|${l.text}`) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0;
  return `${l.who}-${h.toString(16).padStart(8, '0')}`;
}
/** The recording of a line, as a data address, or undefined if it has none. */
export const recordingOf = (l: Spoken): string | undefined => FILES[`../../assets/voice/${keyOf(l)}.mp3`];

/** The short things the Core's announcer calls out during play. */
export type Call = keyof typeof CALLS;
export const callsOf = (c: Call) => CALLS[c].map((text) => ({ who: 'core' as const, text }));
