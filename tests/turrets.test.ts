import { describe, expect, it } from 'vitest';
import { BUILDINGS, EFFECTS, RECIPES, RESOURCES, TICKS_PER_SECOND, amounts, type Amounts, type BuildingType, type Res } from '../src/sim/data';
import { UPGRADES, options, rates, recipeOf } from '../src/sim/research';
import { canPlace, command, getCore, step } from '../src/sim/sim';
import { createWorld, makeBuilding, migrate, type Enemy, type World } from '../src/sim/world';
import { Trace } from '../src/view/trace';

const N = 64, at = (x: number, y: number) => y * N + x;
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };
function empty(core: Partial<Amounts> = {}): World {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0);
  w.nextWave = 1e9;
  w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts(core);
  return w;
}
function add(w: World, type: BuildingType, x: number, y: number, holds: Res = 'blue', ore: Partial<Amounts> = {}) {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, holds, ore: amounts(ore), ammo: 0 });
  w.buildings.push(b);
  return b;
}
const armed = (w: World, type: BuildingType, x: number, y: number) => { const b = add(w, type, x, y); b.ammo = BUILDINGS[type].turret!.maxShots; return b; };
const bug = (w: World, x: number, y: number, hp = 1e6): Enemy => { const e: Enemy = { id: w.nextId++, x, y, hp, timer: 0 }; w.enemies.push(e); return e; };
function lay(w: World, ...points: [number, number][]) {
  const t = new Trace(w, at(...points[0]));
  points.slice(1).forEach((p) => t.to(at(...p)));
  const before = getCore(w).ore.blue;
  getCore(w).ore.blue = 150;
  command(w, { type: 'lay-belt', belts: t.belts() });
  getCore(w).ore.blue = before;
}
const lost = (e: Enemy, from = 1e6) => from - e.hp;

describe('production', () => {
  it('every recipe has one machine that makes it', () => {
    const makers = Object.values(BUILDINGS).flatMap((b) => b.makes ?? []);
    expect([...makers].sort()).toEqual(Object.keys(RECIPES).sort());
    for (const b of Object.values(BUILDINGS)) for (const r of b.turret?.feeds ?? []) expect(r === 'blue' || makers.includes(r)).toBe(true);
  });
  it('one belt with both ingredients never jams an assembler', () => {
    for (const product of BUILDINGS.assembler.makes!) {
      const needs = RECIPES[product]!.needs, w = empty(Object.fromEntries(needs.map(([r, n], i) => [r, i ? 20 + 30 * n : 30 * n])));
      const a = add(w, 'assembler', 42, 31, product), d = add(w, 'depot', 50, 31, product);
      lay(w, [33, 32], [42, 32]);
      lay(w, [44, 32], [50, 32]);
      run(w, 42 * RECIPES[product]!.seconds);
      expect(d.ore[product], product).toBe(30 * RECIPES[product]!.toCount);
      expect(a.type).toBe('assembler');
    }
  });
  it('a drone brings an assembler both ingredients', () => {
    const w = empty({ plate: 30, screw: 30 }), a = add(w, 'assembler', 38, 31, 'sprocket');
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: a.id } });
    run(w, 60);
    expect(a.ore.sprocket).toBeGreaterThan(8);
  });
  it('a machine set to something else starts again empty, with everything in it moved to the Core', () => {
    const w = empty({ blue: 60, red: 30 }), s = add(w, 'smelter', 42, 31), core = getCore(w).ore;
    lay(w, [33, 32], [42, 32]);
    run(w, 12);
    const plates = s.ore.plate, inside = s.ore.blue + (s.timer ? 2 : 0), blue = core.blue, moving = w.belts.reduce((n, b) => n + b.items.length, 0);
    expect(plates).toBeGreaterThan(0);
    command(w, { type: 'assign-depot', id: s.id, holds: 'flux' });
    expect([s.timer, ...Object.values(s.ore)].every((n) => n === 0)).toBe(true);
    expect([core.plate, core.blue]).toEqual([plates, blue + inside]);
    // Cyrium still on the belt goes on to the Core too, so it never blocks the emberite.
    run(w, 40);
    expect(s.ore.flux).toBeGreaterThan(10);
    expect([s.ore.blue, core.blue]).toEqual([0, blue + inside + moving]);
    command(w, { type: 'assign-depot', id: s.id, holds: 'cell' });
    expect(recipeOf(s)!.to).toBe('flux');
  });
  it('from raw ore to laser power, all by belt', () => {
    const w = empty();
    const src = (x: number, y: number, r: Res) => add(w, 'depot', x, y, r, { [r]: 100 });
    // Three smelters, then sprockets and coils, then power cells.
    src(2, 2, 'blue'); add(w, 'smelter', 8, 2, 'plate'); lay(w, [3, 2], [8, 2]);
    src(2, 8, 'blue'); add(w, 'smelter', 8, 8, 'screw'); lay(w, [3, 8], [8, 8]);
    src(2, 14, 'red'); add(w, 'smelter', 8, 14, 'flux'); lay(w, [3, 14], [8, 14]);
    add(w, 'assembler', 16, 4, 'sprocket'); add(w, 'assembler', 16, 11, 'coil');
    lay(w, [9, 2], [17, 2], [17, 4]);
    lay(w, [9, 8], [13, 8], [13, 5], [16, 5]);
    // The screw line splits to feed both.
    { const t = new Trace(w, at(13, 8)); for (const p of [[14, 8], [14, 12], [16, 12]] as const) t.to(at(p[0], p[1])); getCore(w).ore.blue = 100; command(w, { type: 'lay-belt', belts: t.belts() }); getCore(w).ore.blue = 0; }
    lay(w, [9, 14], [17, 14], [17, 13]);
    add(w, 'assembler', 26, 8, 'cell');
    lay(w, [18, 5], [27, 5], [27, 8]);
    lay(w, [18, 12], [27, 12], [27, 10]);
    const l = add(w, 'laser', 36, 8);
    lay(w, [28, 9], [36, 9]);
    run(w, 150);
    expect(l.ammo).toBe(BUILDINGS.laser.turret!.maxShots);
  });
  it('one belt with three ingredients never jams a fabricator', () => {
    for (const product of BUILDINGS.fabricator.makes!) {
      const needs = RECIPES[product]!.needs, w = empty(Object.fromEntries(needs.map(([r]) => [r, 50])));
      add(w, 'fabricator', 42, 31, product);
      const d = add(w, 'depot', 52, 31, product);
      lay(w, [33, 32], [42, 32]);
      lay(w, [45, 32], [52, 32]);
      run(w, 170);
      expect(d.ore[product], product).toBeGreaterThan(10);
    }
  });
  it('a mining rig digs whatever lies around it onto a belt, and then the next ore', () => {
    const w = empty();
    expect(canPlace(w, 'rig', 10, 10)).toBe(false);
    w.ore[at(11, 11)] = 20; w.ore[at(13, 13)] = 15; w.red[at(13, 13)] = 2; w.ore[at(15, 15)] = 99;
    expect(canPlace(w, 'rig', 10, 10)).toBe(true);
    expect(canPlace(w, 'depot', 10, 10)).toBe(false);
    const d = add(w, 'depot', 20, 10, 'blue'), g = add(w, 'depot', 20, 14, 'green');
    add(w, 'rig', 10, 10, 'blue');
    lay(w, [12, 11], [20, 11]);
    lay(w, [12, 12], [14, 12], [14, 14], [20, 14]);
    run(w, 60);
    expect([d.ore.blue, g.ore.green, w.ore[at(15, 15)], w.mined.green]).toEqual([20, 15, 99, 15]);
  });
  it('a railgun goes through everything in a line', () => {
    const w = empty(), t = add(w, 'rail', 20, 20);
    t.ammo = 4;
    const far = [28, 32, 36].map((x) => { return bug(w, x, 21); });
    step(w);
    expect(far.map((e) => Math.round(1e6 - e.hp))).toEqual([150, 150, 150]);
  });
  it('advanced items are offered once there is a use for them', () => {
    const w = empty();
    expect(options(w, 'depot').length).toBe(4);
    add(w, 'assembler', 5, 5);
    expect(options(w, 'depot')).toEqual(RESOURCES.filter((r) => !['green', 'alloy', 'circuit', 'frame', 'processor', 'warhead', 'module'].includes(r)));
    expect(options(w, 'assembler')).not.toContain('circuit');
    w.research = UPGRADES.map((u) => u.id);
    w.red[0] = 2;
    expect(options(w, 'depot')).toEqual(RESOURCES);
    expect(rates(w, w.buildings[1]).uses.length).toBe(2);
  });
});

describe('special turrets', () => {
  it('need research first', () => {
    const w = empty();
    for (const u of UPGRADES.filter((o) => o.unlocks && o.unlocks !== 'rig')) {
      const build = () => command(w, { type: 'place', building: u.unlocks!, x: 5, y: 5, drones: [] });
      build();
      expect(w.buildings.length).toBe(1);
      w.research.push(u.id);
      build();
      expect(w.buildings.length).toBe(2);
      w.buildings.pop();
    }
  });
  it('are kept loaded by drones, each with its own supplies, next to ordinary ones', () => {
    const w = empty({ blue: 60, shell: 20, chem: 20, coil: 20, cell: 20 });
    w.autoLoad = true;
    const all = (['turret', 'mortar', 'flame', 'venom', 'frost', 'arc', 'laser', 'beacon'] as BuildingType[]).map((t, i) => add(w, t, 36 + (i % 4) * 3, 28 + Math.floor(i / 4) * 4));
    run(w, 90);
    for (const t of all) expect(t.ammo / BUILDINGS[t.type].turret!.maxShots, t.type).toBeGreaterThanOrEqual(0.75);
  });
  it('one posted drone serves a mixed group', () => {
    const w = empty({ blue: 60, chem: 20 }), a = add(w, 'turret', 38, 31), b = add(w, 'venom', 38, 34);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: a.id } });
    run(w, 60);
    expect(Math.min(a.ammo / 64, b.ammo / 24)).toBeGreaterThan(0.8);
  });
  it('missing supplies for one do not stop repairs or loading of others', () => {
    const w = empty({ blue: 100 }), p = add(w, 'pylon', 38, 32);
    add(w, 'laser', 40, 36);
    const t = add(w, 'turret', 36, 36);
    p.hp = 50; p.hurt = 1e9;
    w.autoLoad = w.autoRepair = true;
    run(w, 60);
    expect(t.ammo).toBeGreaterThan(48);
    expect(p.hp).toBeGreaterThan(300);
  });
  it('mortar hits a crowd but nothing up close', () => {
    const w = empty(), m = armed(w, 'mortar', 20, 20), close = bug(w, 23, 21);
    step(w);
    expect(m.ammo).toBe(12);
    close.x = 30; close.y = 21;
    const friend = bug(w, 30.8, 21), away = bug(w, 36, 21);
    run(w, 1.2);
    expect([lost(close), lost(friend), lost(away)]).toEqual([20, 20, 0]);
  });
  it('fire keeps burning, spreads to the ground, and melts ice', () => {
    const w = empty(), f = armed(w, 'flame', 20, 20), e = bug(w, 23, 20.5);
    e.chill = 100;
    step(w);
    expect([!!e.chill, e.burn! > 50, w.fires.length]).toEqual([false, true, 1]);
    f.ammo = 0;
    const late = bug(w, 23.2, 20.5);
    step(w);
    expect(late.burn).toBeGreaterThan(50);
    run(w, 8);
    expect([w.fires.length, e.burn]).toEqual([0, 0]);
    expect(lost(e)).toBeGreaterThan(18);
  });
  it('poison jumps on when its victim dies, and fire sets it off', () => {
    const w = empty(), v = armed(w, 'venom', 20, 20), a = bug(w, 25, 20.5, 10);
    step(w);
    v.ammo = 0;
    const b = bug(w, 26.2, 20.5);
    for (let i = 0; i < 150 && a.hp > 0; i++) { a.x = 25; a.y = 20.5; b.x = 26.2; b.y = 20.5; step(w); }
    expect(a.hp).toBe(0);
    expect(b.poison).toBeGreaterThan(0);
    const before = b.hp;
    armed(w, 'flame', 24, 22);
    const ev = step(w);
    expect(ev.some((o) => o.type === 'blast' && o.kind === 'toxic')).toBe(true);
    expect(before - b.hp).toBeGreaterThan(EFFECTS.toxicBlast.damage);
    expect(b.poison).toBe(0);
  });
  it('cold halves walking and biting', () => {
    const go = (cold: boolean) => {
      const w = empty(), e = bug(w, 10.5, 32.5);
      let walked = 0;
      for (let i = 0; i < 100; i++) { if (cold) e.chill = 9; const x = e.x; step(w); walked += e.x - x; }
      e.x = 30.4;
      const hp = getCore(w).hp;
      for (let i = 0; i < 400; i++) { if (cold) e.chill = 9; step(w); }
      return [walked, hp - getCore(w).hp];
    };
    const [warm, cold] = [go(false), go(true)];
    expect(cold[0] / warm[0]).toBeCloseTo(0.5, 1);
    expect(cold[1] / warm[1]).toBeCloseTo(0.5, 1);
  });
  it('lightning jumps along a line, and hits chilled creatures twice as hard', () => {
    const zap = (cold: boolean) => {
      const w = empty(); armed(w, 'arc', 20, 20);
      const row = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => bug(w, 23 + i * 2, 20.5));
      if (cold) for (const e of row) e.chill = 50;
      step(w);
      return row.map((e) => lost(e));
    };
    const plain = zap(false);
    expect(plain.filter((n) => n > 0).length).toBe(1 + EFFECTS.arc.jumps);
    expect(plain[1]).toBeLessThan(plain[0]);
    expect(zap(true)[0]).toBeCloseTo(plain[0] * 2);
  });
  it('a laser goes through everything in line, and a mark adds half to any damage', () => {
    const w = empty(); armed(w, 'laser', 20, 20);
    const row = [24, 27, 30].map((x) => bug(w, x, 21)), beside = bug(w, 27, 24);
    row[1].mark = 50;
    step(w);
    expect([...row, beside].map((e) => lost(e))).toEqual([3, 4.5, 3, 0]);
    const v = empty(), b = armed(v, 'beacon', 20, 20), e = bug(v, 25, 20.5);
    step(v);
    expect([b.ammo, e.mark! > 50, e.hp]).toEqual([19, true, 1e6]);
  });
  it('fire rates come out right even when they do not fit the clock', () => {
    const w = empty(), t = armed(w, 'heavy', 20, 20);
    t.ammo = 1000;
    bug(w, 26, 21);
    for (let i = 0; i < 200; i++) { w.enemies[0].x = 26; w.enemies[0].y = 21; step(w); }
    expect(1000 - t.ammo).toBe(60);
  });
});

it('a version 6 save keeps its stock, its loaded guns and its goal', () => {
  const old: any = JSON.parse(JSON.stringify(createWorld(4))), four = { blue: 7, red: 1, plate: 2, ammo: 3 };
  Object.assign(old, { version: 6, objective: 12, studied: four, mined: four });
  delete old.shells; delete old.fires;
  Object.assign(old.buildings[0], { ore: four, delivered: four });
  for (const [type, ammo] of [['turret', 32], ['heavy', 12], ['factory', 0]] as const) old.buildings.push({ ...makeBuilding(50 + ammo, type, 5 + ammo / 4, 5), done: true, ammo, good: ammo / 2, ore: four, delivered: four });
  const m = migrate(old)!;
  run(m, 1);
  expect(m.objective).toBe(14);
  expect(m.buildings.slice(1).map((b) => [b.ammo, b.good])).toEqual([[64, 32], [48, 24], [0, 0]]);
  expect([getCore(m).ore.cell, m.studied.coil, recipeOf(m.buildings[3])!.to]).toEqual([0, 0, 'ammo']);
});
