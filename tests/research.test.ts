import { describe, expect, it } from 'vitest';
import { BUILDINGS, DRONE_REPAIR, TICKS_PER_SECOND, amounts, type Amounts, type BuildingType, type Res } from '../src/sim/data';
import { BRANCHES, LAB, TIERS, UPGRADES, beltRate, blocked, bonus, maxShots, rates, unlocked } from '../src/sim/research';
import { command, getCore, step } from '../src/sim/sim';
import { createWorld, makeBuilding, migrate, WORLD_VERSION, type World } from '../src/sim/world';
import { Trace } from '../src/view/trace';

const N = 64, at = (x: number, y: number) => y * N + x;
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };
function empty(): World {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0);
  w.nextWave = 1e9;
  w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts({ blue: 150 });
  return w;
}
function add(w: World, type: BuildingType, x: number, y: number, ore: Partial<Amounts> = {}, holds: Res = 'blue') {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, holds, ore: amounts(ore) });
  w.buildings.push(b);
  return b;
}
function lay(w: World, ...points: [number, number][]) {
  const t = new Trace(w, at(...points[0]));
  points.slice(1).forEach((p) => t.to(at(...p)));
  command(w, { type: 'lay-belt', belts: t.belts() });
}

describe('labs', () => {
  it('eat what a belt brings, but only the item they are set to', () => {
    const w = empty(), l = add(w, 'lab', 40, 31);
    getCore(w).ore = amounts({ blue: 60, red: 20, plate: 20 });
    lay(w, [33, 32], [40, 32]);
    getCore(w).ore.blue = 60;
    run(w, 90);
    expect(w.studied).toEqual(amounts({ blue: 60 }));
    expect(w.points).toBe(60);
    command(w, { type: 'assign-depot', id: l.id, holds: 'plate' });
    run(w, 40);
    expect(w.studied).toEqual(amounts({ blue: 60, plate: 20 }));
    expect(w.points).toBe(60 + 20 * LAB.points.plate);
    expect(getCore(w).ore.red).toBe(20);
  });
  it('do not jam the belt when switched while it is full', () => {
    const w = empty(), l = add(w, 'lab', 45, 31);
    getCore(w).ore = amounts({ blue: 140, plate: 30 });
    lay(w, [33, 32], [45, 32]);
    run(w, 25);
    command(w, { type: 'assign-depot', id: l.id, holds: 'plate' });
    run(w, 100);
    expect(w.studied.plate).toBe(30);
  });
  it('can be fed by a drone', () => {
    const w = empty(), l = add(w, 'lab', 38, 31);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: l.id } });
    run(w, 60);
    expect(w.points).toBeGreaterThan(25);
  });
});

describe('upgrades', () => {
  const buy = (w: World, id: string) => command(w, { type: 'research', id });
  it('cost points, go in order, and open by tier', () => {
    const w = empty();
    expect(buy(w, 'drills')).toEqual([]);
    w.points = 1000;
    buy(w, 'holds');
    expect(w.research).toEqual([]);
    buy(w, 'drills'); buy(w, 'drills');
    expect([w.research, w.points]).toEqual([['drills'], 1000 - TIERS[1].cost]);
    expect(blocked(w, UPGRADES.find((u) => u.id === 'holds')!)).toBe('tier');
    w.studied.plate = 20;
    buy(w, 'rapid'); // its first step is missing
    buy(w, 'holds');
    expect(w.research).toEqual(['drills', 'holds']);
  });
  it('every one changes something, and names are unique', () => {
    expect(new Set(UPGRADES.map((u) => u.id)).size).toBe(BRANCHES.length * 3);
    const w = empty();
    for (const u of UPGRADES) { const now = () => JSON.stringify([bonus(w), u.unlocks && unlocked(w, u.unlocks)]), old = now(); w.research.push(u.id); expect(now(), u.id).not.toBe(old); }
  });
  it('take effect in the game', () => {
    const test = (research: string[], f: (w: World) => number) => { const w = empty(); w.research = research; return f(w); };
    const ratio = (ids: string[], f: (w: World) => number) => test(ids, f) / test([], f);
    const belt = (w: World) => {
      const a = add(w, 'depot', 10, 10, { blue: 100 }), b = add(w, 'depot', 20, 10);
      lay(w, [11, 10], [20, 10]);
      a.ore.blue = 100; run(w, 6); const s = b.ore.blue; run(w, 8);
      return b.ore.blue - s;
    };
    expect(ratio(['belts1'], belt)).toBeGreaterThan(1.35);
    expect(ratio(['belts1', 'belts2'], belt)).toBeGreaterThan(1.75);
    const mine = (w: World) => { w.ore[at(36, 32)] = 1000; command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'ore', tile: at(36, 32) } }); getCore(w).ore.blue = 0; run(w, 60); return w.mined.blue; };
    expect(ratio(['drills'], mine)).toBeGreaterThan(1.2);
    expect(ratio(['holds'], mine)).toBeGreaterThan(1.05);
    expect(ratio(['engines'], mine)).toBeGreaterThan(1.05);
    const smelt = (w: World) => { const s = add(w, 'smelter', 10, 10, { blue: 12 }); run(w, 8.1); return s.ore.plate; };
    expect(ratio(['furnaces'], smelt)).toBeGreaterThanOrEqual(1.25);
    const shots = (w: World) => { const t = add(w, 'turret', 38, 32); t.ammo = 64; w.enemies.push({ id: 999, x: 42.5, y: 32.5, hp: 1e6, timer: 0 }); run(w, 2); return 64 - t.ammo; };
    expect(ratio(['rapid'], shots)).toBeGreaterThan(1.4);
    const hurt = (w: World) => { const t = add(w, 'turret', 38, 32); t.ammo = 5; const e = { id: 999, x: 42.5, y: 32.5, hp: 1e6, timer: 0 }; w.enemies.push(e); run(w, 2); return 1e6 - e.hp; };
    expect(ratio(['damage1'], hurt)).toBeCloseTo(1.25);
    expect(ratio(['damage2'], hurt)).toBeCloseTo(1.6);
    const fill = (w: World) => { const t = add(w, 'turret', 38, 32); w.autoLoad = true; run(w, 40); return t.ammo; };
    expect(test(['magazines', 'drums'], fill)).toBeGreaterThan(100);
    expect(test(['magazines'], (w) => maxShots(w, add(w, 'heavy', 5, 5)))).toBe(75);
  });
  it('shown rates match what happens', () => {
    for (const research of [[], ['furnaces', 'rapid', 'belts1']]) {
      const w = empty();
      w.research = research;
      const s = add(w, 'smelter', 10, 10), r = rates(w, s);
      let used = 0, made = 0;
      for (let i = 0; i < 60 * TICKS_PER_SECOND; i++) { s.ore.blue = 12; s.ore.plate = 0; step(w); used += 12 - s.ore.blue; made += s.ore.plate; }
      expect(Math.abs(used / 60 - r.uses[0].perSecond)).toBeLessThan(0.05);
      expect(Math.abs(made / 60 - r.makes!.perSecond)).toBeLessThan(0.05);
    }
    const w = empty();
    expect([rates(w, add(w, 'smelter', 1, 1)), rates(w, add(w, 'factory', 5, 5))]).toEqual([
      { uses: [{ res: 'blue', perSecond: 1 }], makes: { res: 'plate', perSecond: 0.5 } },
      { uses: [{ res: 'plate', perSecond: 0.5 }], makes: { res: 'ammo', perSecond: 1 } }]);
    expect(beltRate(w)).toBe(4);
  });
});

describe('repair', () => {
  it('idle drones mend by themselves, using blue ore, even under attack', () => {
    const w = empty(), p = add(w, 'pylon', 38, 32);
    p.hp = 50; p.hurt = w.tick;
    run(w, 5);
    expect(p.hp).toBe(50);
    command(w, { type: 'auto-repair', on: true });
    run(w, 9);
    expect(p.hp).toBeGreaterThan(150);
    run(w, 25);
    expect(p.hp).toBe(BUILDINGS.pylon.hp);
    const used = 150 - getCore(w).ore.blue - w.drones.reduce((n, d) => n + d.cargo, 0);
    expect(used).toBeGreaterThanOrEqual(Math.floor(200 / DRONE_REPAIR.hpPerOre));
    expect(used).toBeLessThanOrEqual(7);
    expect(w.drones.every((d) => !d.job)).toBe(true);
  });
  it('borrows miners only for bad damage and gives them back; turrets are loaded first', () => {
    const w = empty();
    for (let x = 40; x < 44; x++) w.ore[at(x, 40)] = 500;
    command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'ore', tile: at(41, 40) } });
    const p = add(w, 'pylon', 38, 32);
    w.autoRepair = true;
    p.hp = 300; p.hurt = 1e9;
    run(w, 5);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
    p.hp = 100;
    const t = add(w, 'turret', 30, 28);
    w.autoLoad = true;
    run(w, 0.5);
    expect(w.drones.some((d) => d.job?.kind === 'repair')).toBe(false);
    t.ammo = 64;
    run(w, 0.5);
    expect(w.drones.filter((d) => d.job?.kind === 'repair').length).toBe(1);
    run(w, 60);
    expect(p.hp).toBeGreaterThan(200);
    expect(w.drones.some((d) => d.job?.kind === 'mine')).toBe(true);
  });
  it('a drone sent to a pylon stays and looks after its neighbours', () => {
    const w = empty(), a = add(w, 'pylon', 38, 32), b = add(w, 'pylon', 44, 32), far = add(w, 'pylon', 60, 32);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: a.id } });
    run(w, 10);
    for (const p of [b, far]) { p.hp = 100; p.hurt = 1e9; }
    run(w, 60);
    expect([b.hp, far.hp]).toEqual([350, 100]);
    expect(w.drones[0].job).toMatchObject({ kind: 'repair', post: true });
  });
});

it('a version 5 save gets research and repairs', () => {
  const old: any = JSON.parse(JSON.stringify(createWorld(4)));
  for (const k of ['points', 'studied', 'research', 'autoRepair']) delete old[k];
  Object.assign(old, { version: 5, objective: 11 });
  const m = migrate(old)!;
  run(m, 2);
  expect(m).toMatchObject({ version: WORLD_VERSION, points: 0, research: [], autoRepair: true, objective: 13 });
});
