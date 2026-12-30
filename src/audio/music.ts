// The music behind the game: one slow piece at a time, each fading into the next.
// Only the pieces being heard are kept unpacked, since a few minutes of sound take a lot of memory.

export type Mood = 'menu' | 'calm' | 'fight';
const FILES = import.meta.glob<string>('../../assets/music/*.mp3', { eager: true, query: '?inline', import: 'default' });
/** The pieces for each mood, played in turn. */
export const PIECES = (m: Mood) => Object.keys(FILES).filter((f) => f.split('/').pop()!.startsWith(m)).sort().map((f) => FILES[f]);

/** Seconds over which one piece gives way to another. */
const FADE: Record<Mood, number> = { menu: 5, calm: 7, fight: 3 };
/** A fight has to be over for this long before the calm returns, so that the music does not jump about. */
const REST = 18;

interface Playing { mood: Mood; gain: GainNode; source?: AudioBufferSourceNode; ends: number }

export class Music {
  private now?: Playing;
  private turn: Record<Mood, number> = { menu: 0, calm: Math.floor(Math.random() * 2), fight: 0 };
  private fought = -99;
  constructor(private ctx: AudioContext, private out: AudioNode, private unpack: (file: string) => Promise<AudioBuffer>) {}

  /** Once per picture: what the moment calls for, or null for silence. */
  want(mood: Mood | null) {
    const t = this.ctx.currentTime;
    if (this.ctx.state !== 'running') return;
    if (mood === 'fight') this.fought = t;
    else if (mood === 'calm' && this.now?.mood === 'fight' && t - this.fought < REST) mood = 'fight';
    if (!mood) { this.drop(1.5); return; }
    if (this.now?.mood === mood && t < this.now.ends) return;
    this.drop(FADE[mood]);
    this.start(mood);
  }
  /** What is playing, for the tests. */
  get playing() { return this.now?.source ? this.now.mood : null; }

  private drop(fade: number) {
    const p = this.now, t = this.ctx.currentTime;
    if (!p) return;
    this.now = undefined;
    p.gain.gain.cancelScheduledValues(t);
    p.gain.gain.setTargetAtTime(0, t, fade / 4);
    // One that is still being unpacked never starts.
    if (p.source) p.source.stop(t + fade * 1.5); else p.gain.disconnect();
  }
  private start(mood: Mood) {
    const list = PIECES(mood), ctx = this.ctx, gain = ctx.createGain(), p: Playing = this.now = { mood, gain, ends: Infinity };
    if (!list.length) return;
    gain.gain.value = 0;
    gain.connect(this.out);
    this.unpack(list[this.turn[mood]++ % list.length]).then((b) => {
      if (this.now !== p) return;
      const s = p.source = ctx.createBufferSource(), t = ctx.currentTime;
      s.buffer = b;
      s.connect(gain);
      s.onended = () => { s.disconnect(); gain.disconnect(); };
      s.start();
      gain.gain.setTargetAtTime(1, t, FADE[mood] / 4);
      p.ends = t + b.duration - FADE[mood] * 1.2;
    }, () => { /* a piece that cannot be read stays silent */ });
  }
}
