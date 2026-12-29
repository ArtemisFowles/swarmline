import { describe, expect, it } from 'vitest';
import { BUILDINGS, ENEMIES, GATE, TICKS_PER_SECOND, WAVES, amounts, type BuildingType } from '../src/sim/data';
import { nestsOf, sizeOf } from '../src/sim/combat';
import { goalsOf, won } from '../src/sim/objectives';
import { DX, DY } from '../src/sim/belts';
import { bonus, craftTicks, partOf, unlocked, upgrade } from '../src/sim/research';
import { canCharge, canPlace, command, getCore, inArea, step, type GameEvent } from '../src/sim/sim';
import { createWide, createWorld, migrate, type Building, type Dir, type World } from '../src/sim/world';

function put(w: World, type: BuildingType, x: number, y: number, more: Partial<Building> = {}): Building {
  const b = { id: w.nextId++, type, x, y, done: true, delivered: amounts(), ore: amounts(), holds: 'plate', ammo: 0, good: 0, timer: 0, queue: 0, hp: BUILDINGS[type].hp, hurt: -9999, ...more } as Building;
  w.buildings.push(b);
  return b;
}
const run = (w: World, seconds: number) => { const ev: GameEvent[] = []; for (let t = 0; t < seconds * TICKS_PER_SECOND; t++) ev.push(...step(w)); return ev; };
const near = (w: World, type: BuildingType, cx: number, cy: number, ok: (x: number, y: number) => boolean = () => true) => {
  let best: [number, number] | undefined, d = Infinity;
  for (let y = 0; y < w.size; y++) for (let x = 0; x < w.size; x++) { const k = Math.hypot(x - cx, y - cy); if (k < d && ok(x, y) && canPlace(w, type, x, y)) { d = k; best = [x, y]; } }
  return best!;
};
/** Without waves, and without drone networks: tests/zones.test.ts has those. */
const calm = (w: World) => { w.nextWave = Infinity; delete w.zones; return w; };
const withGate = (seed = 3) => { const w = calm(createWide(seed)), [x, y] = near(w, 'gate', 64, 64); return { w, g: put(w, 'gate', x, y) }; };
const fill = (g: Building) => { for (const [r, n] of GATE.stages[g.stage ?? 0].needs) g.ore[r] = n; };

describe('siege cannon', () => {
  const setup = (seed = 3) => {
    const w = calm(createWide(seed)), e = nestsOf(w)[0], [x, y] = near(w, 'cannon', 64 + (e.x - 64) * 0.4, 64 + (e.y - 64) * 0.4);
    return { w, e, b: put(w, 'cannon', x, y, { ammo: 4 }) };
  };
  it('destroys a nest from far away without waking it', () => {
    const { w, e, b } = setup();
    expect(Math.hypot(e.x - b.x, e.y - b.y)).toBeGreaterThan(20);
    let guards = 0, used = 0;
    for (let s = 0; s < 90 && e.hp > 0; s++) { if (b.ammo < 2) { b.ammo += 2; } const had = b.ammo; run(w, 1); used += had - b.ammo; guards = Math.max(guards, w.enemies.filter((o) => o.home === e.id).length); }
    expect(e.hp).toBeLessThanOrEqual(0);
    expect(used).toBeGreaterThanOrEqual(Math.ceil(ENEMIES.nest.hp / BUILDINGS.cannon.turret!.damage));
    expect(used).toBeLessThanOrEqual(8);
    // Guards hatch while it is under fire, but they stay at home.
    expect(guards).toBeLessThanOrEqual(8);
  });
  it('never wastes a warhead on anything else, or while it is switched off', () => {
    const { w, b, e } = setup();
    w.enemies = [{ id: w.nextId++, x: b.x + 6, y: b.y + 1, hp: 1e6, timer: 0 }];
    run(w, 20);
    expect(b.ammo).toBe(4);
    w.enemies = [e];
    command(w, { type: 'switch', id: b.id, on: false });
    run(w, 20);
    expect(b.ammo).toBe(4);
  });
  it('is loaded by drones with warheads', () => {
    const { w, b } = setup();
    w.enemies = [];
    b.ammo = 0;
    getCore(w).ore.warhead = 6;
    run(w, 90);
    expect(b.ammo).toBe(4);
  });
  it('is only there where there are nests', () => {
    expect(partOf(createWide(1), upgrade('cannon')!)).toBe(true);
    expect(partOf(createWide(1, 'endless'), upgrade('cannon')!)).toBe(true);
    expect(partOf(createWorld(1), upgrade('cannon')!)).toBe(false);
  });
});

describe('the Gate', () => {
  it('belongs to the open game, once researched, and there is only one', () => {
    expect(partOf(createWide(1, 'endless'), upgrade('gate')!)).toBe(false);
    const w = calm(createWide(1));
    expect(unlocked(w, 'gate')).toBe(false);
    w.research = ['gate'];
    expect(unlocked(w, 'gate')).toBe(true);
    const [x, y] = near(w, 'gate', 64, 64);
    put(w, 'gate', x, y);
    expect(near(w, 'gate', 64, 64)).toBeUndefined();
  });
  it('collects by drone and by belt, and only what the stage needs', () => {
    const { w, g } = withGate(), core = getCore(w);
    core.ore.plate = 50;
    core.ore.coil = 20;
    command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'building', id: g.id } });
    run(w, 60);
    expect(g.ore.plate).toBeGreaterThan(20);
    expect(g.ore.coil).toBe(0);
    const [x, y] = near(w, 'depot', g.x, g.y - 6, (dx, dy) => dx === g.x + 1 && dy < g.y - 3 && [1, 2, 3, 4, 5].every((k) => { const t = (g.y - k) * w.size + dx; return dy + 2 > g.y - k || (!w.rocks[t] && !w.ore[t] && !w.high![t]); })) ?? [];
    expect(x).toBeDefined();
    put(w, 'depot', x, y, { holds: 'alloy', ore: amounts({ alloy: 100 }) });
    const down = DY.indexOf(1) as Dir, tiles: { tile: number; dir: Dir }[] = [];
    expect(DX[down]).toBe(0);
    for (let t = y + 2; t < g.y; t++) tiles.push({ tile: t * w.size + x, dir: down });
    core.ore.blue = 100;
    command(w, { type: 'lay-belt', belts: tiles });
    run(w, 90);
    expect(g.ore.alloy).toBeGreaterThan(50);
  });
  it('goes through its stages, and opening it wins', () => {
    const { w, g } = withGate();
    w.wave = 12;
    const drones = bonus(w).drones, pace = bonus(w).pace, damage = bonus(w).damage;
    for (let k = 1; k <= GATE.stages.length; k++) {
      expect(canCharge(g)).toBe(false);
      command(w, { type: 'charge', id: g.id });
      expect(g.stage ?? 0).toBe(k - 1);
      fill(g);
      const ev = command(w, { type: 'charge', id: g.id });
      expect(ev.some((e) => e.type === 'charging')).toBe(true);
      const sent = w.enemies.filter((e) => e.target === g.id);
      expect(sent.length).toBeGreaterThan(15);
      expect(Object.values(g.ore).every((n) => n === 0)).toBe(true);
      w.enemies = w.enemies.filter((e) => e.type === 'nest');
      const done = run(w, GATE.seconds);
      expect(done.filter((e) => e.type === 'stage')).toHaveLength(1);
      expect(w.gate).toBe(k);
      expect(won(w)).toBe(k === GATE.stages.length);
    }
    expect(bonus(w).drones).toBe(drones + 6);
    expect(bonus(w).pace).toBeCloseTo(pace * 1.25);
    expect(bonus(w).damage).toBeCloseTo(damage * 1.25);
    expect(w.finishedTick).not.toBeNull();
    expect(w.objective).toBe(goalsOf(w).length);
  });
  it('speeds up machines after its second stage', () => {
    const { w } = withGate(), [x, y] = near(w, 'smelter', 60, 60, (sx, sy) => !w.vents!.length || sx + sy > 0), b = put(w, 'smelter', x, y), before = craftTicks(w, b);
    w.gate = 2;
    expect(craftTicks(w, b)).toBe(Math.round(before / 1.25));
  });
  it('breaks down instead of being lost, and waits for repairs', () => {
    const { w, g } = withGate();
    fill(g);
    command(w, { type: 'charge', id: g.id });
    w.enemies = w.enemies.filter((e) => e.type === 'nest');
    g.hp = 1;
    w.enemies.push({ id: w.nextId++, x: g.x - 0.3, y: g.y + 2.5, hp: 1e6, timer: 0, target: g.id });
    run(w, 3);
    expect(g.off).toBe(true);
    const left = g.timer;
    run(w, 5);
    expect(g.timer).toBe(left);
    w.enemies = w.enemies.filter((e) => e.type === 'nest');
    g.hp = BUILDINGS.gate.hp;
    run(w, 5);
    expect(g.timer).toBeLessThan(left);
  });
  it('can be taken down before its first stage, but not after', () => {
    const { w, g } = withGate();
    expect(inArea(w, g.x, g.y, g.x, g.y)).toContain(g);
    g.stage = 1;
    command(w, { type: 'demolish', id: g.id });
    command(w, { type: 'remove-area', x0: g.x, y0: g.y, x1: g.x + 4, y1: g.y + 4 });
    expect(w.buildings).toContain(g);
    delete g.stage;
    command(w, { type: 'demolish', id: g.id });
    expect(w.buildings).not.toContain(g);
  });
});

describe('the long open game', () => {
  it('has waves that grow evenly after the tenth, while scored games keep their own', () => {
    const w = createWide(1), hard = createWide(1, 'endless');
    expect(sizeOf(w, 10)).toBe(WAVES.size(10));
    expect(sizeOf(w, 60)).toBe(WAVES.size(10) + 50 * WAVES.later.more);
    expect(sizeOf(hard, 60)).toBe(WAVES.size(60));
  });
  it('is not over after ten waves, but the ten-wave race is', () => {
    const w = createWide(1), race = createWide(1, 'rush');
    w.cleared = race.cleared = 10;
    expect(won(w)).toBe(false);
    expect(won(race)).toBe(true);
  });
  it('carries on with games saved before the Gate', () => {
    const w = createWide(5), old = JSON.parse(JSON.stringify(w));
    old.version = 10;
    old.finishedTick = 500;
    old.objective = 15;
    for (const b of old.buildings) { delete b.ore.module; delete b.ore.warhead; }
    const now = migrate(old)!;
    expect(now.finishedTick).toBeNull();
    expect(getCore(now).ore.module).toBe(0);
    run(now, 2);
    expect(goalsOf(now)[now.objective].title).toBe('Destroy a nest');
  });
});
