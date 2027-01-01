import { describe, expect, it } from 'vitest';
import { ENEMIES, NEST, RAIL, RAIL_MAP, TICKS_PER_SECOND, WAVES } from '../src/sim/data';
import { command, getCore, step } from '../src/sim/sim';
import { stateOf, partOf, upgrade } from '../src/sim/research';
import { nestsOf, waveAngles, waveMix } from '../src/sim/combat';
import { goalsOf } from '../src/sim/objectives';
import { planRail } from '../src/sim/trains';
import { createRail, createWide, guarded, makeBuilding, migrate, type World } from '../src/sim/world';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
interface Patch { kind: number; tiles: number[]; x: number; y: number; far: number; rich: number }
/** Patches of ore: tiles of one kind that touch. */
function patches(w: World): Patch[] {
  const n = w.size, seen = new Set<number>(), out: Patch[] = [];
  w.oreMax.forEach((o, i) => {
    if (!o || seen.has(i)) return;
    const tiles = [i];
    seen.add(i);
    for (const t of tiles) for (const j of [t + 1, t - 1, t + n, t - n]) if (w.oreMax[j] && w.red[j] === w.red[i] && !seen.has(j)) { seen.add(j); tiles.push(j); }
    const x = tiles.reduce((s, t) => s + (t % n) + 0.5, 0) / tiles.length, y = tiles.reduce((s, t) => s + Math.floor(t / n) + 0.5, 0) / tiles.length;
    out.push({ kind: w.red[i], tiles, x, y, far: Math.hypot(x - n / 2, y - n / 2), rich: tiles.reduce((s, t) => s + w.oreMax[t], 0) / tiles.length });
  });
  return out;
}
/** How many steps each tile is from a start, without crossing rock, chasms or hills. */
function steps(w: World, from: number): Int32Array {
  const n = w.size, d = new Int32Array(n * n).fill(-1), todo = [from];
  d[from] = 0;
  for (const i of todo) for (const j of [i + 1, i - 1, i + n, i - n]) if (j >= 0 && j < n * n && Math.abs((j % n) - (i % n)) <= 1 && d[j] < 0 && !w.rocks[j] && !w.high![j]) { d[j] = d[i] + 1; todo.push(j); }
  return d;
}

describe('Rail World', () => {
  it('is the open game on a bigger map, the same every time', () => {
    const w = createRail(5);
    expect(JSON.stringify(createRail(5))).toBe(JSON.stringify(w));
    expect(w.size).toBe(RAIL_MAP);
    expect(w.zones).toBe(true);
    expect(partOf(w, upgrade('gate')!) && partOf(w, upgrade('train')!)).toBe(true);
    expect(stateOf(w, upgrade('gate')!)).not.toBe('never');
  });
  it.each(SEEDS)('seed %i has half as many far patches as the open map, twice as rich', (seed) => {
    const w = createRail(seed), out = patches(w).filter((p) => p.kind !== 2 && p.far > 45), old = patches(createWide(seed)).filter((p) => p.kind !== 2 && p.far > 33);
    for (const [kind, lot] of [[0, RAIL.patches.blue], [1, RAIL.patches.red]] as const) {
      const mine = out.filter((p) => p.kind === kind), other = old.filter((p) => p.kind === kind), rich = (l: Patch[]) => l.reduce((s, p) => s + p.rich, 0) / l.length;
      expect(mine.length).toBe(lot.count);
      expect(rich(mine) / rich(other)).toBeGreaterThan(1.9);
      for (const p of mine) expect(p.tiles.length).toBe(lot.tiles);
    }
    // Spread out, and clear of the nests.
    for (const p of out) {
      expect(p.tiles.some((t) => guarded(w, t))).toBe(false);
      for (const e of nestsOf(w)) expect(Math.hypot(e.x - p.x, e.y - p.y)).toBeGreaterThan(NEST.wakes + 3);
      for (const o of out) if (o !== p) expect(Math.hypot(o.x - p.x, o.y - p.y)).toBeGreaterThan(15);
    }
  });
  it.each(SEEDS)('seed %i gives as good a start as the open map', (seed) => {
    const w = createRail(seed), old = createWide(seed), near = (o: World, kind: number, r: number) => o.ore.reduce((s, v, i) => s + (o.red[i] === kind && Math.hypot((i % o.size) + 0.5 - o.size / 2, Math.floor(i / o.size) + 0.5 - o.size / 2) < r ? v : 0), 0);
    expect(near(w, 0, 20) / near(old, 0, 20)).toBeGreaterThan(0.9);
    expect(near(w, 0, 33) / near(old, 0, 33)).toBeGreaterThan(0.9);
    expect(near(w, 1, 33) / near(old, 1, 33)).toBeGreaterThan(0.8);
  });
  it.each(SEEDS)('seed %i can be walked everywhere it matters, and has verdanite at every nest', (seed) => {
    const w = createRail(seed), n = w.size, d = steps(w, (n / 2) * n + n / 2), at = (x: number, y: number) => d[Math.floor(y) * n + Math.floor(x)];
    for (const e of nestsOf(w)) {
      expect(at(e.x, e.y)).toBeGreaterThan(0);
      expect(w.oreMax.some((o, i) => o > 0 && w.red[i] === 2 && guarded(w, i) && Math.hypot((i % n) - e.x, Math.floor(i / n) - e.y) < 12)).toBe(true);
    }
    for (const p of patches(w).filter((o) => o.far > 45)) expect(p.tiles.some((t) => d[t] > 0), `patch at ${p.x.toFixed()},${p.y.toFixed()}`).toBe(true);
    w.rocks.forEach((r, i) => { if (r) expect(w.oreMax[i]).toBe(0); });
    expect(w.vents!.length).toBeGreaterThan(8);
    expect(nestsOf(w)).toHaveLength(NEST.count);
  });
  it.each(SEEDS)('seed %i has something to go for in every corner and along every edge', (seed) => {
    const w = createRail(seed), n = w.size, out = patches(w).filter((p) => p.far > 45), rich = out.filter((p) => p.kind !== 2);
    // The deposits in the corners are the richest of their kind.
    for (const [x, y] of [[0, 0], [n, 0], [0, n], [n, n]]) {
      const p = rich.reduce((a, b) => (Math.hypot(a.x - x, a.y - y) < Math.hypot(b.x - x, b.y - y) ? a : b));
      expect(Math.hypot(p.x - x, p.y - y)).toBeLessThan(40);
      expect(p.rich).toBeGreaterThan(Math.max(...rich.filter((o) => o.kind === p.kind && Math.min(o.x, n - o.x) + Math.min(o.y, n - o.y) > 60).map((o) => o.rich)) * 1.25);
    }
    for (const e of nestsOf(w)) expect(Math.min(e.x, e.y, n - e.x, n - e.y)).toBeLessThan(20);
    // Nowhere out there is it far to the next deposit or nest.
    for (let y = 6; y < n; y += 12) for (let x = 6; x < n; x += 12) expect(Math.min(...out.map((p) => Math.hypot(p.x - x, p.y - y)), ...nestsOf(w).map((e) => Math.hypot(e.x - x, e.y - y)), Math.hypot(x - n / 2, y - n / 2) - 33), `${x},${y}`).toBeLessThan(44);
  });
  it('lets track go far shorter ways than belts', () => {
    const saved: number[] = [];
    for (const seed of SEEDS.slice(0, 4)) {
      const w = createRail(seed), n = w.size, d = steps(w, (n / 2 + 3) * n + n / 2);
      for (const p of patches(w).filter((o) => o.far > 45 && o.kind !== 2)) {
        const belt = Math.min(...p.tiles.filter((t) => d[t] > 0).map((t) => d[t]));
        // A station beside the Core and one beside the patch, on whatever spot is free.
        const spot = (x: number, y: number) => { for (let r = 3; r < 14; r++) for (let a = 0; a < 24; a++) { const sx = Math.round(x + Math.cos(a) * r), sy = Math.round(y + Math.sin(a) * r), b = makeBuilding(w.nextId++, 'stop', sx, sy); let ok = true; for (let v = sy - 2; v < sy + 6; v++) for (let u = sx - 2; u < sx + 5; u++) ok &&= u > 0 && v > 0 && u < n && v < n && !w.rocks[v * n + u] && !w.high![v * n + u] && !w.buildings.some((o) => Math.abs(o.x - u) < 4 && Math.abs(o.y - v) < 4); if (ok) { b.done = true; return b; } } return null; };
        const a = spot(n / 2, n / 2 + 8), z = spot(p.x, p.y);
        if (!a || !z) continue;
        w.buildings.push(a, z);
        w.research.push('train');
        const plan = planRail(w, [(a.y + 1) * n + a.x + 1, (z.y + 1) * n + z.x + 1]);
        expect(plan.ok, `seed ${seed} to ${p.x.toFixed()},${p.y.toFixed()}: ${JSON.stringify({ ...plan, tiles: plan.tiles.length })}`).toBe(true);
        saved.push(plan.tiles.length / belt);
        w.buildings.splice(-2);
      }
    }
    expect(saved.length).toBeGreaterThan(30);
    expect(saved.reduce((s, v) => s + v, 0) / saved.length).toBeLessThan(0.9);
  }, 60000);
  it('has waves find their way to the Core', () => {
    const w = createRail(2), core = getCore(w), hp = core.hp;
    w.nextWave = w.tick + 1;
    w.drones = [];
    for (let k = 0; k < 150 * TICKS_PER_SECOND && core.hp === hp; k++) step(w);
    expect(core.hp).toBeLessThan(hp);
  }, 30000);
  it('keeps up with real time in a big fight', () => {
    const w = createRail(3);
    w.wave = 30;
    w.nextWave = w.tick + 1;
    const from = performance.now();
    for (let k = 0; k < 30 * TICKS_PER_SECOND; k++) step(w);
    expect((performance.now() - from) / 30).toBeLessThan(500);
  }, 30000);
  it('brings ore home from an outpost by train', () => {
    const w = createRail(1), n = w.size, core = getCore(w);
    w.nextWave = Infinity;
    w.drones = [];
    w.research.push('train');
    const p = patches(w).filter((o) => o.kind === 0 && o.far > 45).sort((a, b) => b.far - a.far)[0];
    const put = (type: 'stop' | 'depot', x: number, y: number) => { const b = makeBuilding(w.nextId++, type, x, y); b.done = true; w.buildings.push(b); return b; };
    const fits = (x: number, y: number) => { for (let v = y - 2; v < y + 6; v++) for (let u = x - 2; u < x + 5; u++) if (w.rocks[v * n + u] || w.high![v * n + u] || w.oreMax[v * n + u]) return false; return true; };
    const find = (x: number, y: number, from: number) => { for (let r = from; r < 20; r++) for (let a = 0; a < 6.28; a += 0.2) { const u = Math.round(x + Math.cos(a) * r), v = Math.round(y + Math.sin(a) * r); if (fits(u, v)) return [u, v]; } throw new Error('no room'); };
    const a = put('stop', ...(find(core.x, core.y, 8) as [number, number])), z = put('stop', ...(find(p.x, p.y, 5) as [number, number]));
    z.sends = ['blue'];
    z.ore.blue = 150;
    const d = put('depot', core.x + 4, core.y + 3);
    d.holds = 'plate';
    d.ore.plate = 100;
    command(w, { type: 'lay-rail', points: [(a.y + 1) * n + a.x + 1, (z.y + 1) * n + z.x + 1] });
    expect(w.lines).toHaveLength(1);
    let k = 0;
    while (a.ore.blue < 140 && k < 90 * TICKS_PER_SECOND) { step(w); k++; }
    expect(a.ore.blue).toBeGreaterThanOrEqual(140);
    // A belt would still be on its way: it needs half a second a tile.
    expect(k / TICKS_PER_SECOND).toBeLessThan(w.lines![0].tiles.length / 2);
  });
  it('has half as many waves, twice as strong, and as many creatures over time', () => {
    /** When each wave comes, and who is in it. */
    const waves = (ordinary: boolean, minutes: number) => {
      const w = createRail(4), out: { at: number; mix: Record<string, number> }[] = [];
      if (ordinary) { delete w.pack; w.nextWave = WAVES.firstSeconds * TICKS_PER_SECOND; }
      w.drones = [];
      while (w.nextWave <= minutes * 60 * TICKS_PER_SECOND) {
        w.tick = w.nextWave;
        const mix = Object.fromEntries(waveMix(w, w.wave + 1).map((m) => [m.type, m.count]));
        step(w);
        w.enemies = w.enemies.filter((e) => e.type === 'nest');
        // The step itself took a tick.
        w.nextWave -= 1;
        w.tick -= 1;
        out.push({ at: w.tick, mix });
      }
      return out;
    };
    const rail = waves(false, 100), plain = waves(true, 100);
    expect(rail.length).toBe(Math.floor(plain.length / 2));
    expect(rail.length).toBeGreaterThan(20);
    rail.forEach((v, k) => {
      const two = plain.slice(2 * k, 2 * k + 2), sum: Record<string, number> = {};
      for (const o of two) for (const [t, n] of Object.entries(o.mix)) sum[t] = (sum[t] ?? 0) + n;
      // The same creatures, all at the time of the second. Only the first waves are smaller.
      if (k + 1 >= RAIL.ease.full) expect(v.mix).toEqual(sum);
      expect(Math.abs(v.at - two[1].at)).toBeLessThan(20);
    });
  });
  it('starts with smaller waves from one side, which never shrink from one to the next', () => {
    const w = createRail(4), plain = createRail(4);
    delete plain.pack;
    const weight = (mix: ReturnType<typeof waveMix>) => mix.reduce((n, m) => n + m.count * ENEMIES[m.type].worth, 0);
    const size = (k: number) => weight(waveMix(w, k)), full = (k: number) => weight([...waveMix(plain, 2 * k - 1), ...waveMix(plain, 2 * k)]);
    for (let k = 1; k <= 4; k++) { expect(size(k) / full(k)).toBeLessThan(0.62); expect(waveAngles(w, k)).toHaveLength(1); }
    for (let k = 2; k <= 15; k++) expect(size(k)).toBeGreaterThan(size(k - 1));
    for (let k = 9; k <= 15; k++) expect(size(k)).toBeCloseTo(full(k));
    expect(waveAngles(w, 5)).toHaveLength(2);
  });
  it('turns the waves of games from before that into pairs', () => {
    const w = createRail(4);
    delete w.pack;
    w.wave = 17; w.cleared = 16; w.iron = 20; w.tick = 5000; w.nextWave = 6000;
    const now = migrate(JSON.parse(JSON.stringify(w)))!;
    expect([now.pack, now.wave, now.cleared, now.iron, now.nextWave]).toEqual([2, 8, 8, 10, 6000]);
    expect(migrate(JSON.parse(JSON.stringify(now)))).toEqual(now);
    expect(migrate(JSON.parse(JSON.stringify(createWide(4))))!.pack).toBeUndefined();
    expect(createRail(4).pack).toBe(2);
  });
  it('announces ironbacks by its own count of waves', () => {
    const w = createRail(4), said: string[] = [];
    w.drones = [];
    while (w.wave < 11) {
      w.nextWave = w.tick;
      for (const e of step(w)) if (e.type === 'notice' && e.text.includes('Ironbacks')) said.push(`${w.wave}: ${e.text}`);
      w.enemies = w.enemies.filter((e) => e.type === 'nest');
      expect(waveMix(w, w.wave + 1).some((m) => m.type === 'ironback')).toBe(w.wave + 1 >= 10);
    }
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('7: Ironbacks come from wave 10');
    expect(goalsOf(w).some((g) => g.title === 'Survive 5 waves')).toBe(true);
  });
  it('keeps up with real time in a huge late wave', () => {
    const w = createRail(3);
    w.wave = 29;
    w.nextWave = w.tick + 1;
    const from = performance.now();
    for (let k = 0; k < 30 * TICKS_PER_SECOND; k++) step(w);
    expect(w.enemies.length).toBeGreaterThan(200);
    expect((performance.now() - from) / 30).toBeLessThan(500);
  }, 30000);
});
