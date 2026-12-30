import { BUILDINGS, type BuildingType } from '../sim/data';
import type { Line } from '../sim/missions';
import type { GameEvent } from '../sim/sim';
import { centre, type World } from '../sim/world';
import type { Renderer } from '../view/renderer';
import { RATE, SOUNDS, type SoundName } from './synth';
import { Music, type Mood } from './music';
import { callsOf, recordingOf, type Call } from './voice';

// Plays everything you hear. The rules know nothing about it: it listens to the same events as the graphics,
// and looks at the world for things that go on for a while.

const KEY = 'swarmline-sound';
/** Files in assets/sound take the place of the sounds made in code. */
const FILES = import.meta.glob<string>('../../assets/sound/*.{mp3,ogg,wav,m4a}', { eager: true, query: '?inline', import: 'default' });

/** How loud each sound is, and how many seconds must pass before the same one starts again. */
const MIX: Partial<Record<SoundName, [loud: number, gap: number]>> = {
  rail: [0.7, 0.1], cannon: [0.8, 0.3], boom: [0.85, 0.3], gun: [0.55, 0.05], heavy: [0.7, 0.08], hit: [0.16, 0.05], mortar: [0.6, 0.1], shell: [0.6, 0.12], flame: [0.28, 0.14], venom: [0.45, 0.12], frost: [0.4, 0.4], ping: [0.35, 0.8], arc: [0.42, 0.1], laser: [0.35, 0.12],
  bite: [0.42, 0.09], shield: [0.5, 0.13], splat: [0.14, 0.12], spit: [0.35, 0.15], snap: [0.5, 0.3], destroyed: [0.85, 0.15], broken: [0.7, 0.5],
  warn: [0.6, 3], wave: [0.6, 2], drone: [0.55, 0.4], built: [0.5, 0.25], train: [0.4, 0.6], goal: [0.6, 0.5], won: [0.8, 1], lost: [0.9, 1], click: [0.8, 0.04], powerOff: [0.5, 0.1], powerOn: [0.5, 0.1],
};
const KIND: Record<string, SoundName> = { gun: 'gun', mortar: 'mortar', flame: 'flame', venom: 'venom', frost: 'frost', beacon: 'ping', arc: 'arc', laser: 'laser', rail: 'rail', cannon: 'cannon' };
/** The sound of a building at work, and how loud it is next to the others. */
export const WORK: Partial<Record<BuildingType, [SoundName, number]>> = {
  smelter: ['smeltLoop', 0.34], factory: ['pressLoop', 0.3], assembler: ['assembleLoop', 0.3], workshop: ['workshopLoop', 0.45], core: ['coreLoop', 0.22], lab: ['labLoop', 0.3],
  fabricator: ['fabLoop', 0.32], rig: ['rigLoop', 0.32], drill: ['drillLoop', 0.6], resonator: ['humLoop', 0.6], mast: ['mastLoop', 0.28], gate: ['gateLoop', 0.7], lens: ['lensLoop', 0.28], heart: ['heartLoop', 0.4],
};
const RAPID: SoundName[] = ['gun', 'heavy', 'hit', 'laser'];
const LOOPS: SoundName[] = ['droneLoop', ...Object.values(WORK).map(([n]) => n)];

/** How much each call matters, the seconds before it is repeated, and what plays instead when it cannot be spoken. */
const CALL: Record<Call, [matters: number, rest: number, instead?: SoundName]> = {
  core: [5, 15], warn: [4, 4, 'warn'], broken: [4, 5], turretLost: [3, 10], attack: [3, 25], lost: [2, 10], empty: [2, 25],
  belt: [1, 20], drone: [1, 3, 'drone'], upgrade: [1, 1, 'goal'], limit: [1, 8], ore: [0, 25],
};

const bytes = (address: string) => Uint8Array.from(atob(address.slice(address.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;

export class Sound {
  /** Kept between visits. 0 to 1. */
  effects = 0.7;
  voices = 1;
  music = 0.6;
  muted = false;

  private ctx?: AudioContext;
  private out?: { effects: GainNode; voices: GainNode; music: GainNode };
  private band?: Music;
  private buffers = new Map<SoundName, AudioBuffer[]>();
  private loops = new Map<SoundName, { gain: GainNode; pan: StereoPannerNode; source: AudioBufferSourceNode }>();
  private last = new Map<SoundName, number>();
  private playing = 0;
  private health = new Map<number, number>();
  /** Which buildings were switched off a moment ago. */
  private halted = new Map<number, boolean>();
  private warned = 0;

  constructor(private r: Renderer, private world: () => World) {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      for (const k of ['effects', 'voices', 'music'] as const) if (Number.isFinite(s[k])) this[k] = Math.min(1, Math.max(0, s[k]));
      this.muted = s.muted === true;
    } catch { /* storage unavailable */ }
    // Browsers only allow sound after the first press.
    for (const e of ['pointerdown', 'pointerup', 'keydown']) addEventListener(e, () => this.wake(), true);
    addEventListener('click', (e) => { if ((e.target as Element).closest?.('button')) this.play('click'); }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx?.suspend(); else void this.ctx?.resume(); });
  }

  /** Applies and keeps the settings. */
  set(change: Partial<Pick<Sound, 'effects' | 'voices' | 'music' | 'muted'>>) {
    Object.assign(this, change);
    this.level();
    try { localStorage.setItem(KEY, JSON.stringify({ effects: this.effects, voices: this.voices, music: this.music, muted: this.muted })); } catch { /* storage unavailable */ }
  }
  private level() {
    if (!this.ctx || !this.out) return;
    // Everything else steps back while somebody talks.
    const duck = this.speaking ? 0.45 : 1, t = this.ctx.currentTime;
    this.out.effects.gain.setTargetAtTime(this.muted ? 0 : this.effects ** 2 * 3 * duck, t, 0.08);
    this.out.music.gain.setTargetAtTime(this.muted ? 0 : this.music ** 2 * 1.6 * duck, t, 0.25);
    this.out.voices.gain.setTargetAtTime(this.muted ? 0 : this.voices ** 2, t, 0.03);
  }

  private wake() {
    if (this.ctx) { if (this.ctx.state !== 'running' && !document.hidden) void this.ctx.resume(); return; }
    if (typeof AudioContext === 'undefined') return;
    const ctx = this.ctx = new AudioContext(), guard = ctx.createDynamicsCompressor(), effects = ctx.createGain(), voices = ctx.createGain(), music = ctx.createGain();
    // Holds the level down in a big fight.
    guard.threshold.value = -14;
    guard.ratio.value = 6;
    guard.attack.value = 0.004;
    guard.release.value = 0.18;
    effects.gain.value = voices.gain.value = music.gain.value = 0;
    effects.connect(guard).connect(ctx.destination);
    voices.connect(ctx.destination);
    music.connect(ctx.destination);
    this.out = { effects, voices, music };
    this.band = new Music(ctx, music, (f) => ctx.decodeAudioData(bytes(f)));
    this.level();
    // Made one at a time, so that the game does not stall. The most needed ones come first.
    const names = (Object.keys(SOUNDS) as SoundName[]).sort((a, b) => +(b === 'click') - +(a === 'click'));
    const next = () => {
      const name = names.shift();
      if (!name) return;
      void this.prepare(name).catch(() => { /* a file that cannot be read stays silent */ }).then(() => setTimeout(next, 0));
    };
    next();
  }
  private async prepare(name: SoundName) {
    const ctx = this.ctx!, own = Object.entries(FILES).filter(([f]) => f.split('/').pop()!.replace(/(-\d+)?\.\w+$/, '') === name);
    // Files that this browser cannot read are left out, and if none can be read, the sound made in code steps in.
    let list = (await Promise.all(own.map(([, a]) => ctx.decodeAudioData(bytes(a)).catch(() => null)))).filter((b): b is AudioBuffer => !!b && b.duration > 0.03);
    if (!list.length) list = SOUNDS[name].map((f) => {
      const samples = f(), b = ctx.createBuffer(1, samples.length, RATE);
      b.getChannelData(0).set(samples);
      return b;
    });
    this.buffers.set(name, list);
    if (!LOOPS.includes(name)) return;
    const gain = ctx.createGain(), pan = ctx.createStereoPanner(), source = ctx.createBufferSource();
    gain.gain.value = 0;
    source.buffer = list[0];
    source.loop = true;
    source.connect(gain).connect(pan).connect(this.out!.effects);
    source.start();
    this.loops.set(name, { gain, pan, source });
  }

  /** How well a place on the map is heard: 1 in the middle of the view, less farther away or zoomed out. */
  private near(x: number, y: number) {
    const v = this.r.toView(x - this.r.target.x, y - this.r.target.y), d = Math.hypot(v.x, v.y) / 17;
    return { loud: (1 / (1 + d * d * d)) * Math.min(1.1, 34 / this.r.distance) ** 0.7, pan: Math.max(-0.7, Math.min(0.7, v.x / 26)) };
  }
  /** Plays a sound, at a place on the map or everywhere. */
  play(name: SoundName, at?: { x: number; y: number }, loud = 1) {
    const ctx = this.ctx, list = this.buffers.get(name);
    if (!ctx || !list || this.muted || !this.effects || ctx.state !== 'running') return;
    const [mix, gap] = MIX[name] ?? [0.5, 0.1], from = at ? this.near(at.x, at.y) : { loud: 1, pan: 0 }, now = ctx.currentTime;
    if (from.loud * loud < 0.04 || this.playing > 40) return;
    // Shots of the same moment follow each other closely, so that fast fire is heard as fast fire. Too many are skipped.
    const when = Math.max(now, (this.last.get(name) ?? -9) + gap);
    if (when > now + (RAPID.includes(name) ? 0.15 : 0)) return;
    this.last.set(name, when);
    const source = ctx.createBufferSource(), gain = ctx.createGain(), pan = ctx.createStereoPanner();
    source.buffer = list[Math.floor(Math.random() * list.length)];
    // No two shots sound quite the same.
    if (at) source.playbackRate.value = 0.94 + Math.random() * 0.12;
    gain.gain.value = mix * from.loud * loud;
    pan.pan.value = from.pan;
    source.connect(gain).connect(pan).connect(this.out!.effects);
    this.playing++;
    source.onended = () => { this.playing--; pan.disconnect(); };
    source.start(when);
  }

  events(events: GameEvent[]) {
    const w = this.world();
    for (const e of events) {
      if (e.type === 'shot') {
        const b = w.buildings.find((o) => o.id === e.turret);
        if (b) this.play(b.type === 'heavy' ? 'heavy' : KIND[BUILDINGS[b.type].turret!.kind], centre(b));
      // The great cannon is felt across the whole map.
      } else if (e.type === 'blast' && e.kind === 'warhead') { const far = this.near(e.x, e.y).loud < 0.3; this.play('boom', far ? undefined : e, far ? 0.3 : 1); }
      else if (e.type === 'blast') this.play(e.kind === 'shell' ? 'shell' : 'splat', e);
      // Deaths are heard when the last bullet lands: the renderer says when.
      else if (e.type === 'spit') this.play('spit', { x: e.fromX, y: e.fromY });
      else if (e.type === 'belt-cut') { this.play('snap', e); this.call('belt'); }
      else if (e.type === 'attacked') this.call(w.buildings.find((b) => b.id === e.id)?.type === 'core' ? 'core' : 'attack');
      else if (e.type === 'notice') { if (/^Drone limit/.test(e.text)) this.call('limit'); if (/^Ore ran out/.test(e.text)) this.call('ore'); }
      // Losing a building is always heard, wherever you are looking.
      else if (e.type === 'destroyed') { this.call(BUILDINGS[e.building].turret ? 'turretLost' : 'lost'); this.play('destroyed', this.near(e.x, e.y).loud > 0.35 ? e : undefined, this.near(e.x, e.y).loud > 0.35 ? 1 : 0.35); }
      else if (e.type === 'broken') { this.play('broken'); this.call('broken'); }
      else if (e.type === 'bought') { const b = w.buildings.find((o) => o.id === e.id); if (b) this.play('built', centre(b)); }
      else if (e.type === 'ranked' || e.type === 'heart' || e.type === 'stage') this.play('goal');
      else if (e.type === 'leak') { this.play('bite'); this.call('core'); }
      else if (e.type === 'wave' || e.type === 'charging') this.play('wave');
      else if (e.type === 'train') { if (e.leaves) this.play('train', e); }
      else if (e.type === 'ported') this.play('portal', e);
      else if (e.type === 'drone-built') this.call('drone');
      else if (e.type === 'built' || e.type === 'raised') { const b = w.buildings.find((o) => o.id === e.id); if (b) this.play('built', centre(b)); }
      else if (e.type === 'objective') this.play('goal');
      else if (e.type === 'won' || e.type === 'lost') this.play(e.type);
    }
  }

  /** Sets the music. While playing, it listens for trouble near the base. */
  mood(m: Mood | null) { this.band?.want(this.muted || !this.music ? null : m); }
  get tune() { return this.band?.playing ?? null; }
  private looked = 0;
  private trouble = false;
  private listen(w: World) {
    // Looked up twice a second: that is quick enough for music.
    if (performance.now() - this.looked > 500) {
      this.looked = performance.now();
      this.trouble = !w.lost && w.enemies.some((e) => w.buildings.some((b) => Math.hypot(e.x - b.x, e.y - b.y) < 13));
    }
    this.mood(this.trouble ? 'fight' : 'calm');
  }

  /** Forgets the old world, so that loading another one makes no noise. */
  private studied = 0;
  reset() { this.stopCall(); this.next = undefined; this.said.clear(); this.studied = this.world().research.length; this.health.clear(); this.halted.clear(); this.warned = this.world().wave + (this.world().nextWave - this.world().tick < 200 ? 1 : 0); }

  /** Once per picture. `running`: whether time is passing in the game. `behind`: the main menu hides it. */
  update(running: boolean, behind = false) {
    const w = this.world(), ctx = this.ctx;
    const covered = !!document.querySelector('dialog[open]');
    if (running) {
      // Bites are seen in the health they cost.
      for (const b of w.buildings) {
        const old = this.health.get(b.id);
        if (old !== undefined && b.hp < old - 0.01) this.play(b.type === 'pylon' ? 'shield' : 'bite', centre(b));
        this.health.set(b.id, b.hp);
        const was = this.halted.get(b.id);
        if (was !== undefined && was !== !!b.paused) this.play(b.paused ? 'powerOff' : 'powerOn', centre(b));
        this.halted.set(b.id, !!b.paused);
      }
      if (w.nextWave - w.tick < 200 && this.warned <= w.wave && !w.lost) { this.warned = w.wave + 1; this.call('warn'); }
      if (w.enemies.length && w.buildings.some((b) => BUILDINGS[b.type].turret && b.done && !b.ammo && w.enemies.some((e) => Math.hypot(e.x - b.x, e.y - b.y) < 12))) this.call('empty');
    }
    // Upgrades are bought on a screen that stops the game, so they are called out once it is closed.
    if (!covered) {
      if (w.research.length > this.studied) this.call('upgrade');
      this.studied = w.research.length;
    }
    if (!ctx) return;
    if (!behind) this.listen(w);
    if (covered) this.stopCall();
    else if (this.next && !this.calling && ctx.currentTime > this.hush) { const c = this.next; this.next = undefined; if (ctx.currentTime - c.at < 4) this.speak(c.name); }
    const sum = new Map<SoundName, { loud: number; pan: number }>(), add = (n: SoundName, x: number, y: number, k: number) => {
      const q = this.near(x, y), s = sum.get(n) ?? { loud: 0, pan: 0 };
      s.loud += (q.loud * k) ** 2;
      s.pan += q.pan * (q.loud * k) ** 2;
      sum.set(n, s);
    };
    if (running) {
      for (const b of w.buildings) { const k = WORK[b.type]; if (k && b.done && b.timer > 0) add(k[0], centre(b).x, centre(b).y, k[1]); }
      for (const d of w.drones) if (d.job && !['mining', 'building', 'standing-by', 'storage-full', 'no-ore', 'idle'].includes(d.status)) add('droneLoop', d.x, d.y, 0.13);
    }
    for (const [name, l] of this.loops) {
      const s = sum.get(name);
      // Many at once add up, but never without limit.
      l.gain.gain.setTargetAtTime(s ? Math.min(0.28, 0.55 * Math.sqrt(s.loud)) : 0, ctx.currentTime, 0.12);
      if (s) l.pan.pan.setTargetAtTime(s.pan / s.loud, ctx.currentTime, 0.2);
    }
    // A line pauses while a screen covers the game, unless that screen is the one talking.
    if (this.line && !this.line.screen) { if (covered) this.hold(); else if (!this.line.source) this.go(); }
  }

  // ---- Calls ----

  private said = new Map<Call, number>();
  private next?: { name: Call; at: number };
  private calling?: { source?: AudioBufferSourceNode };
  /** Nothing is called out before this moment, so that calls never run into each other. */
  private hush = 0;
  /** Has the announcer say something. The story always goes first, and of several calls the one that matters most. */
  private call(name: Call) {
    const [matters, rest, instead] = CALL[name], ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.muted) return;
    const now = ctx.currentTime;
    if (!this.voices || this.line) { if (instead) this.play(instead); return; }
    if (now - (this.said.get(name) ?? -99) < rest) { if (instead && name !== 'warn') this.play(instead); return; }
    if (!this.next || CALL[this.next.name][0] < matters) this.next = { name, at: now };
    else if (instead) this.play(instead);
  }
  private speak(name: Call) {
    const list = callsOf(name), ctx = this.ctx!, file = recordingOf(list[Math.floor(Math.random() * list.length)]);
    if (!file || this.line) return;
    this.said.set(name, ctx.currentTime);
    const c: NonNullable<Sound['calling']> = this.calling = {};
    const over = () => { if (this.calling === c) { this.calling = undefined; this.hush = ctx.currentTime + 0.6; } };
    ctx.decodeAudioData(bytes(file)).then((b) => {
      if (this.calling !== c) return;
      const s = c.source = ctx.createBufferSource(), gain = ctx.createGain();
      s.buffer = b;
      gain.gain.value = 0.7;
      s.connect(gain).connect(this.out!.voices);
      s.onended = over;
      s.start();
    }, over);
  }
  private stopCall() { const c = this.calling; this.calling = undefined; c?.source?.stop(); }

  // ---- Voices ----

  private line?: { buffer?: AudioBuffer; source?: AudioBufferSourceNode; began: number; done: number; screen: boolean; end: () => void };
  get speaking() { return !!this.line?.source; }
  /** Says a line. Returns false if it cannot be heard, so that the caller shows it for a reading time instead. */
  say(l: Line, screen: boolean, end: () => void): boolean {
    this.quiet();
    const file = recordingOf(l), ctx = this.ctx;
    if (!file || !ctx || this.muted || !this.voices) return false;
    this.stopCall();
    const line = this.line = { began: 0, done: 0, screen, end } as NonNullable<Sound['line']>;
    ctx.decodeAudioData(bytes(file)).then((b) => { if (this.line === line) { line.buffer = b; this.go(); } }, () => { if (this.line === line) { this.line = undefined; end(); } });
    return true;
  }
  private go() {
    const l = this.line, ctx = this.ctx;
    if (!l?.buffer || !ctx || l.source) return;
    const s = l.source = ctx.createBufferSource();
    s.buffer = l.buffer;
    s.connect(this.out!.voices);
    s.onended = () => { if (l.source !== s) return; this.line = undefined; this.level(); l.end(); };
    l.began = ctx.currentTime;
    s.start(0, l.done);
    this.level();
  }
  private hold() {
    const l = this.line;
    if (!l?.source) return;
    const s = l.source;
    l.done += this.ctx!.currentTime - l.began;
    l.source = undefined;
    s.stop();
    this.level();
  }
  /** Stops whoever is talking. A line of the game itself then counts as finished, so that the next one can come. */
  quiet(onlyScreen = false) {
    const l = this.line;
    if (!l || (onlyScreen && !l.screen)) return;
    this.hold();
    this.line = undefined;
    if (!l.screen) l.end();
  }
}
