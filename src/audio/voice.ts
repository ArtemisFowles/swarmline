import type { Line } from '../sim/missions';

// Recordings of the story's dialogue. tools/voices.py makes them, and names each one after what is said.

const FILES = import.meta.glob<string>('../../assets/voice/*.mp3', { eager: true, query: '?inline', import: 'default' });

export function keyOf(l: Line): string {
  let h = 2166136261;
  for (const c of `${l.who}|${l.text}`) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0;
  return `${l.who}-${h.toString(16).padStart(8, '0')}`;
}
/** The recording of a line, as a data address, or undefined if it has none. */
export const recordingOf = (l: Line): string | undefined => FILES[`../../assets/voice/${keyOf(l)}.mp3`];
