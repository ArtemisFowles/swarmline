// Every sound effect, made in code as plain samples. No browser features are used here, so tests can check them.
// A file of the same name in assets/sound replaces any of these.

export const RATE = 32000;
type Wave = Float32Array;
const TAU = Math.PI * 2;

/** The same noise every time, so a sound never changes between visits. */
function noise(seed: number) { let s = seed | 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2147483648 - 1; }; }
/** Fills a sound from a function of time in seconds. */
const make = (seconds: number, f: (t: number, i: number) => number): Wave => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => f(i / RATE, i));
/** Quick rise, then dying away. `half` is the time to fall by half. */
const fall = (t: number, half: number, rise = 0.002) => (t < 0 ? 0 : Math.min(1, t / rise) * 2 ** (-t / half));
/** A tone whose pitch moves from one note to another. */
function sweep(from: number, to: number, seconds: number, shape: (p: number) => number = Math.sin) {
  let p = 0;
  return (t: number) => { p += (TAU * (to + (from - to) * 2 ** ((-t / seconds) * 4))) / RATE; return shape(p); };
}
const soft = (p: number) => Math.sin(p) + 0.3 * Math.sin(2 * p) + 0.12 * Math.sin(3 * p);
const buzz = (p: number) => Math.tanh(3 * Math.sin(p));
/** Noise through a filter that keeps what lies around a pitch, which may move. */
function band(seed: number, pitch: (t: number) => number, width: number) {
  const n = noise(seed);
  let low = 0, mid = 0;
  return (t: number) => {
    const f = Math.min(1.2, 2 * Math.sin((Math.PI * pitch(t)) / RATE));
    low += f * mid;
    mid += f * (n() - low - width * mid);
    return mid * width;
  };
}
/** Evens out the loudness, and closes the end so that it never clicks. */
function finish(w: Wave, peak: number, loop = false): Wave {
  let top = 1e-6, mean = 0;
  for (const v of w) mean += v / w.length;
  for (let i = 0; i < w.length; i++) { w[i] -= mean; top = Math.max(top, Math.abs(w[i])); }
  const tail = Math.min(w.length, Math.round(RATE * 0.02));
  for (let i = 0; i < w.length; i++) w[i] *= (peak / top) * (loop ? 1 : Math.min(1, (w.length - 1 - i) / tail));
  return w;
}
/** Joins the end to the start by fading one into the other. */
function loop(seconds: number, f: (t: number, i: number) => number, peak: number): Wave {
  const over = Math.round(RATE * 0.25), long = make(seconds + 0.25, f), n = long.length - over, out = long.slice(0, n);
  for (let i = 0; i < over; i++) { const k = i / over; out[i] = long[i] * Math.sqrt(k) + long[n + i] * Math.sqrt(1 - k); }
  return finish(out, peak, true);
}
/** Several struck notes, one after another. */
const notes = (list: [at: number, pitch: number, loud?: number][], half: number, seconds: number, tone = [1, 0.35, 0.12]) =>
  make(seconds, (t) => list.reduce((s, [at, pitch, loud = 1]) => s + (t < at ? 0 : loud * tone.reduce((q, a, k) => q + a * Math.sin(TAU * pitch * (k + 1) * (t - at)) * fall(t - at, half / (1 + k * 0.7), 0.004), 0)), 0));
/** A piece of metal being struck. */
const clank = (t: number, pitch: number, half: number) => [1, 2.76, 5.4, 8.93].reduce((s, m, k) => s + Math.sin(TAU * pitch * m * t) * fall(t, half / (1 + k)) / (1 + k), 0);

const gun = (k: number) => () => {
  const zip = sweep(1150 + k * 90, 210, 0.07), hiss = band(11 + k, () => 2600 + k * 200, 0.8), thump = sweep(240, 90, 0.05);
  return finish(make(0.16, (t) => zip(t) * fall(t, 0.022) * 0.7 + hiss(t) * fall(t, 0.012) * 1.6 + thump(t) * fall(t, 0.03) * 0.8), 0.55);
};
const bite = (k: number) => () => {
  const crunch = band(60 + k, (t) => 1500 - t * 5000 + k * 160, 0.5), knock = sweep(300 + k * 30, 110, 0.05);
  return finish(make(0.2, (t) => crunch(t) * (fall(t, 0.018) + fall(t - 0.055, 0.022)) * 2 + knock(t) * fall(t, 0.035) * 0.8 + clank(t, 410 + k * 37, 0.03) * 0.3), 0.55);
};
const splat = (k: number) => () => {
  const wet = band(90 + k, (t) => 900 * 2 ** (-t * 9) + 220 + 160 * Math.sin(t * 160), 0.35), pop = sweep(520 - k * 60, 120, 0.09);
  return finish(make(0.24, (t) => wet(t) * fall(t, 0.04) * 1.7 + pop(t) * fall(t, 0.03) * 0.6), 0.5);
};
const boom = (seconds: number, deep: number, seed: number) => {
  const roar = band(seed, (t) => 1500 * 2 ** (-t * 5) + 130, 0.9), body = sweep(deep * 3, deep, 0.25), bits = band(seed + 1, () => 3200, 0.6), r = noise(seed + 2);
  let bit = 0;
  return make(seconds, (t) => {
    if (r() > 0.9994 - t * 0.0002) bit = 1;
    bit *= 0.9985;
    return roar(t) * fall(t, seconds * 0.14, 0.004) * 2.2 + body(t) * fall(t, seconds * 0.13, 0.004) * 1.1 + bits(t) * bit * fall(t, seconds * 0.3) * 1.1;
  });
};

/** Each entry is one or more versions of a sound. */
export const SOUNDS = {
  // Turrets
  gun: [gun(0), gun(1), gun(2)],
  heavy: [0, 1].map((k) => () => { const a = sweep(420 + k * 40, 62, 0.12, soft), h = band(21 + k, (t) => 1900 - t * 6000, 0.8); return finish(make(0.36, (t) => a(t) * fall(t, 0.06) + h(t) * fall(t, 0.025) * 1.8), 0.7); }),
  cannon: [() => { const a = sweep(150, 28, 0.35, soft), h = band(37, () => 300, 0.5); return finish(make(1.4, (t) => a(t) * fall(t, 0.3) + h(t) * fall(t, 0.18, 0.01) * 1.4), 0.8); }],
  boom: [() => { const a = sweep(90, 22, 0.6, soft), h = band(41, (t) => 900 * Math.exp(-t * 3) + 120, 0.4); return finish(make(2.4, (t) => a(t) * fall(t, 0.6) * 1.2 + h(t) * fall(t, 0.5, 0.01) * 1.6), 0.85); }],
  mortar: [() => { const a = sweep(210, 52, 0.12, soft), h = band(31, () => 520, 0.6); return finish(make(0.45, (t) => a(t) * fall(t, 0.08) + h(t) * fall(t, 0.06, 0.01) * 1.3), 0.7); }],
  shell: [() => finish(boom(0.9, 48, 41), 0.75)],
  flame: [0, 1].map((k) => () => { const a = band(51 + k, (t) => 500 + 900 * Math.exp(-t * 7), 0.9), l = band(57 + k, () => 170, 0.7); return finish(make(0.45, (t) => (a(t) + l(t)) * Math.min(1, t / 0.05) * Math.max(0, 1 - t / 0.45)), 0.45); }),
  venom: [() => { const a = band(71, (t) => 1400 * 2 ** (-t * 6) + 300 + 250 * Math.sin(t * 110), 0.3); return finish(make(0.3, (t) => a(t) * fall(t, 0.07, 0.01)), 0.45); }],
  frost: [() => finish(make(0.7, (t) => [1976, 2637, 3322, 4186].reduce((s, p, k) => s + Math.sin(TAU * p * t) * fall(t - k * 0.035, 0.09) * 0.4, 0)), 0.28)],
  ping: [() => finish(notes([[0, 880], [0.09, 1319, 0.6]], 0.08, 0.4), 0.3)],
  arc: [0, 1].map((k) => () => { const r = noise(81 + k), b = sweep(150, 95, 0.2, buzz), h = band(83 + k, () => 3800, 0.7); let on = 1; return finish(make(0.32, (t, i) => { if (i % 160 === 0) on = r() > -0.2 ? 1 : 0.15; return (h(t) * 1.8 + b(t) * 0.45) * on * fall(t, 0.07); }), 0.5); }),
  rail: [() => { const a = sweep(2600, 90, 0.18, buzz), h = band(301, () => 3300, 0.6), b = sweep(120, 38, 0.2, soft); return finish(make(0.8, (t) => a(t) * fall(t, 0.07) * 0.6 + h(t) * fall(t, 0.05) * 1.6 + b(t) * fall(t, 0.2)), 0.7); }],
  laser: [() => { const a = sweep(1500, 620, 0.2, soft), b = sweep(1512, 632, 0.2, soft); return finish(make(0.28, (t) => (a(t) + b(t)) * fall(t, 0.08, 0.006)), 0.38); }],
  // Fighting
  bite: [bite(0), bite(1), bite(2)],
  shield: [0, 1].map((k) => () => { const h = band(101 + k, () => 2300 + k * 300, 0.25); return finish(make(0.42, (t) => (Math.sin(TAU * (640 + k * 70) * t + 5 * Math.sin(TAU * 97 * t) * fall(t, 0.1)) * 0.8 + h(t) * 1.2) * fall(t, 0.075)), 0.45); }),
  hit: [0, 1, 2].map((k) => () => { const h = band(65 + k, () => 1300 + k * 350, 0.6), a = sweep(420 + k * 60, 160, 0.03); return finish(make(0.07, (t) => h(t) * fall(t, 0.008) * 1.6 + a(t) * fall(t, 0.012)), 0.4); }),
  splat: [splat(0), splat(1), splat(2)],
  spit: [() => { const a = band(111, (t) => 700 + t * 3000, 0.4); return finish(make(0.26, (t) => a(t) * Math.sin(Math.PI * Math.min(1, t / 0.26))), 0.4); }],
  // A quick whoosh that ends higher than it began.
  portal: [0, 1].map((k) => () => { const a = band(115 + k, (t) => 500 + t * 7000, 0.3), b = sweep(260 + k * 40, 900, 0.3, soft); return finish(make(0.34, (t) => (a(t) * 1.2 + b(t) * 0.4) * Math.sin(Math.PI * Math.min(1, t / 0.34))), 0.3); }),
  // A low chord on two horns, then the rush of a train getting going.
  train: [() => { const h = band(201, (t) => 300 + t * 500, 0.6), a = [233, 294, 349].map((p) => sweep(p * 0.985, p, 0.12, buzz)); return finish(make(1.5, (t) => a.reduce((s, f) => s + f(t), 0) * 0.22 * Math.min(1, t / 0.05) * Math.max(0, Math.min(1, (0.62 - t) / 0.2)) + h(t) * 1.1 * Math.sin(Math.PI * Math.min(1, t / 1.5)) * (0.7 + 0.3 * Math.sin(TAU * (3 + t * 5) * t))), 0.45); }],
  snap: [() => { const h = band(121, () => 2800, 0.7), a = sweep(700, 140, 0.05); return finish(make(0.22, (t) => h(t) * fall(t, 0.012) * 2 + a(t) * fall(t, 0.03) + clank(t, 520, 0.03) * 0.5), 0.5); }],
  destroyed: [0, 1].map((k) => () => finish(boom(1.5, 40 + k * 5, 131 + k * 7), 0.9)),
  broken: [() => { const a = sweep(330, 55, 0.7, soft), h = band(141, () => 900, 0.5); return finish(make(1, (t) => a(t) * fall(t, 0.28, 0.01) * (0.75 + 0.25 * Math.sin(TAU * 13 * t)) + h(t) * fall(t, 0.05)), 0.6); }],
  // News
  warn: [() => finish(notes([[0, 587], [0.22, 587]], 0.09, 0.6, [1, 0.5, 0.3]), 0.35)],
  wave: [() => finish(make(1.9, (t) => {
    // Two long horn calls, the second one higher.
    const call = (at: number, long: number, p: number) => { const q = t - at; if (q < 0 || q > long) return 0; const e = Math.min(1, q / 0.09) * Math.min(1, (long - q) / 0.25), b = TAU * p * q + 0.06 * Math.sin(TAU * 5 * q); return e * (Math.sin(b) + 0.55 * Math.sin(2 * b) * e + 0.4 * Math.sin(3 * b) * e + 0.2 * Math.sin(5 * b) * e + 0.5 * Math.sin(b * 1.004)); };
    return call(0, 0.75, 147) + call(0.62, 1.25, 220);
  }), 0.6)],
  drone: [() => finish(make(0.75, (t) => { const s = Math.min(2, Math.floor(t / 0.12)), p = [659, 880, 1319][s], q = t - s * 0.12; return (Math.sin(TAU * p * t) + 0.3 * Math.sin(TAU * p * 2 * t)) * fall(q, s === 2 ? 0.13 : 0.06, 0.006) + 0.12 * Math.sin(TAU * 96 * t) * Math.min(1, t * 4) * Math.max(0, 1 - t / 0.75); }), 0.4)],
  built: [() => { const h = band(151, () => 1200, 0.7); return finish(make(0.6, (t) => clank(t, 330, 0.07) * 0.6 + h(t) * fall(t, 0.015) + Math.sin(TAU * 784 * t) * fall(t - 0.08, 0.1, 0.005) * 0.7 + Math.sin(TAU * 1175 * t) * fall(t - 0.16, 0.12, 0.005) * 0.6), 0.42); }],
  goal: [() => finish(notes([[0, 523], [0.1, 659], [0.2, 784], [0.32, 1047]], 0.16, 1.1), 0.42)],
  won: [() => finish(notes([[0, 392], [0, 523, 0.7], [0.2, 523], [0.4, 659], [0.6, 784], [0.6, 523, 0.7], [0.95, 1047], [0.95, 784, 0.7]], 0.35, 2.6), 0.55)],
  lost: [() => { const b = boom(2.6, 34, 161); return finish(notes([[0.1, 294], [0.5, 233], [0.95, 175], [0.95, 87]], 0.5, 2.6).map((v, i) => v * 0.7 + b[i] * 0.8), 0.8); }],
  click: [() => { const h = band(171, () => 1900, 0.8); return finish(make(0.05, (t) => Math.sin(TAU * 1100 * t) * fall(t, 0.007) + h(t) * fall(t, 0.004)), 0.16); }],
  // Repeating
  droneLoop: [() => { const h = band(181, () => 1500, 0.6); return loop(2, (t) => { const w = 0.65 + 0.35 * Math.sin(TAU * 19 * t); return (Math.sin(TAU * 118 * t) + 0.6 * Math.sin(TAU * 177.5 * t) + 0.35 * Math.sin(TAU * 236 * t + Math.sin(TAU * 3 * t)) + h(t) * 0.7) * w; }, 0.4); }],
  smeltLoop: [() => { const l = band(191, () => 130, 0.5), h = band(193, () => 1700, 0.6), r = noise(195); let c = 0; return loop(3, (t) => { if (r() > 0.9996) c = 1; c *= 0.996; return l(t) * 2.4 + h(t) * (0.12 + c); }, 0.5); }],
  // Heavy digging: a slow grind with stones in it.
  rigLoop: [() => { const l = band(311, () => 210, 0.5), h = band(313, () => 950, 0.6), r = noise(315); let c = 0; return loop(2.4, (t) => { if (r() > 0.9993) c = 1; c *= 0.994; return l(t) * (1.4 + 0.8 * Math.sin(TAU * 2.5 * t)) + h(t) * (0.25 + 1.2 * c) + 0.5 * Math.sin(TAU * 62 * t + 1.5 * Math.sin(TAU * 5 * t)); }, 0.45); }],
  // A clean hum with a slow sweep over it, and small precise ticks.
  fabLoop: [() => { const h = band(321, () => 5200, 0.7); return loop(3, (t) => { const q = (t / 0.25) % 1; return Math.sin(TAU * 98 * t) * 0.7 + Math.sin(TAU * 196 * t + 2 * Math.sin((TAU * t) / 1.5)) * 0.35 + h(t) * fall(q * 0.25, 0.012) * 1.4 + Math.sin(TAU * 880 * t) * 0.12 * (0.5 + 0.5 * Math.sin((TAU * t) / 3)); }, 0.35); }],
  // Four beats of a press: a thud, a hiss, a clank.
  pressLoop: [() => { const h = band(201, () => 3000, 0.6), th = [0, 0.5, 1, 1.5].map(() => sweep(150, 55, 0.08)); return finish(make(2, (t) => { const k = Math.floor(t / 0.5), q = t - k * 0.5; return th[k](q) * fall(q, 0.04) + h(t) * (fall(q - 0.16, 0.03, 0.01) * 0.55) + (k % 2 ? clank(q - 0.3 < 0 ? 0 : q - 0.3, 360, 0.03) * 0.35 : 0) + Math.sin(TAU * 60 * t) * 0.1; }), 0.5, true); }],
  // A robot line: two servos whirring to new places, a ratchet, and a puff of air.
  assembleLoop: [() => { const air = band(241, () => 4200, 0.8); let p = 0; return loop(2.4, (t) => { const k = Math.floor(t / 0.4) % 6, q = (t / 0.4) % 1, note = [330, 494, 392, 587, 440, 294][k]; p += (TAU * (note * (1 + 0.5 * Math.min(1, q * 2.2)))) / RATE; const move = q < 0.55 ? Math.sin((Math.PI * q) / 0.55) : 0, tick = ((t * 15) % 1) / 15; return (soft(p) * 0.45 + buzz(p / 4) * 0.12) * move + (k % 3 === 1 ? clank(tick, 1250, 0.006) * 0.4 : 0) + (k % 3 === 2 && q > 0.6 ? air(t) * fall((q - 0.6) * 0.4, 0.035, 0.008) * 1.6 : 0); }, 0.42); }],
  // Heavy work by hand: a hammer on an anvil, and a welder that crackles in between.
  workshopLoop: [() => { const arc = band(251, () => 2600, 0.5), r = noise(253); let on = 0; return loop(3.2, (t, i) => { const hit = [0, 0.42, 0.84].reduce((s, at) => s + (t >= at ? clank(t - at, 620, 0.09) + Math.sin(TAU * 90 * (t - at)) * fall(t - at, 0.04) : 0), 0); if (i % 220 === 0) on = r() > -0.1 ? 1 : 0.1; const weld = t > 1.45 && t < 2.8 ? Math.min(1, (t - 1.45) * 12, (2.8 - t) * 12) : 0; return hit * 0.8 + weld * on * (arc(t) * 1.5 + buzz(TAU * 100 * t) * 0.22); }, 0.5); }],
  // The Core putting a drone together: a rising scale of soft tones over a low motor.
  coreLoop: [() => loop(2, (t) => { const k = Math.floor(t / 0.25) % 8, q = t % 0.25; return Math.sin(TAU * [523, 587, 659, 784, 880, 784, 659, 587][k] * t) * fall(q, 0.06, 0.008) * 0.5 + soft(TAU * 74 * t) * 0.3 * (0.7 + 0.3 * Math.sin(TAU * 4 * t)); }, 0.35)],
  // A mast calling: pairs of radio pips over a carrier tone.
  mastLoop: [() => { const h = band(261, () => 2100, 0.3); return loop(3, (t) => [0, 0.16, 0.9, 1.06, 1.22, 2].reduce((s, at) => s + (t >= at && t < at + 0.1 ? Math.sin(TAU * (at < 0.5 ? 1175 : 988) * t) * Math.sin((Math.PI * (t - at)) / 0.1) * 0.6 : 0), 0) + h(t) * 0.25 + Math.sin(TAU * 55 * t) * 0.2, 0.36); }],
  // Glass that sings: high tones drifting in and out.
  lensLoop: [() => loop(4, (t) => [1047, 1319, 1568, 2093].reduce((s, p, k) => s + Math.sin(TAU * p * t) * Math.max(0, Math.sin(TAU * (0.25 * t + k / 4))) ** 2 * 0.5, 0) + Math.sin(TAU * 131 * t) * 0.25, 0.3)],
  // A slow double heartbeat.
  heartLoop: [() => { const a = [0, 0.3, 1.25, 1.55].map((at) => [at, sweep(120, 42, 0.16)] as const); return loop(2.5, (t) => a.reduce((s, [at, f], k) => s + (t >= at ? f(t) * fall(t - at, 0.09, 0.008) * (k % 2 ? 0.7 : 1) : 0), 0) + Math.sin(TAU * 220 * t) * 0.08 * (1 + Math.sin(TAU * 0.8 * t)), 0.55); }],
  // Machines switched off and on by hand.
  powerOff: [() => { let p = 0; return finish(make(0.8, (t) => { p += (TAU * (70 + 330 * 2 ** (-t * 5))) / RATE; return (soft(p) * 0.8 + buzz(p / 2) * 0.15) * fall(t, 0.2, 0.01) + clank(t, 240, 0.02) * 0.5; }), 0.45); }],
  powerOn: [() => { let p = 0; return finish(make(0.8, (t) => { p += (TAU * (90 + 340 * (1 - 2 ** (-t * 6)))) / RATE; return (soft(p) * 0.8 + buzz(p / 2) * 0.15) * Math.min(1, t / 0.15) * Math.min(1, (0.8 - t) / 0.35) + clank(t, 520, 0.02) * 0.5; }), 0.4); }],
  labLoop: [() => { const r = noise(211); let at = -1, p = 500; return loop(3, (t) => { if (r() > 0.99955) { at = t; p = 420 + 300 * Math.abs(r()); } const q = t - at; return (at < 0 ? 0 : Math.sin(TAU * p * q * (1 + q * 4)) * fall(q, 0.03, 0.004)) + Math.sin(TAU * 110 * t) * 0.12; }, 0.35); }],
  drillLoop: [() => { const g = band(221, (t) => 700 + 250 * Math.sin(TAU * 7 * t), 0.5); return loop(2, (t) => g(t) * 1.6 + buzz(TAU * 46 * t) * 0.45 + Math.sin(TAU * 92 * t) * 0.5 * (0.7 + 0.3 * Math.sin(TAU * 23 * t)), 0.6); }],
  gateLoop: [() => loop(4, (t) => [55, 82.5, 110, 165, 247.5].reduce((s, p, k) => s + Math.sin(TAU * p * t) * (0.55 + 0.45 * Math.sin(TAU * (0.5 + k * 0.25) * t + k * 2)) / (1 + k * 0.5), 0), 0.5)],
  humLoop: [() => loop(4, (t) => [110, 164.8, 220, 277.2, 329.6].reduce((s, p, k) => s + Math.sin(TAU * p * t) * (0.6 + 0.4 * Math.sin(TAU * (0.25 + k * 0.25) * t + k)) / (1 + k * 0.4), 0), 0.45)],
} satisfies Record<string, (() => Wave)[]>;
export type SoundName = keyof typeof SOUNDS;
