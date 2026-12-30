import { describe, expect, it } from 'vitest';
import { BUILDINGS, DRONE_REPAIR, RECIPES, RESOURCES, TICKS_PER_SECOND, amounts, type Amounts, type BuildingType, type Res } from '../src/sim/data';
import { UPGRADES, bayCap, asksFor, beltRate, bonus, known, maxShots, pathTo, rates, stateOf, stepOf, unlocked, upgrade } from '../src/sim/research';
import { command, droneCap, getCore, step } from '../src/sim/sim';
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

const pick = (w: World, id: string, first?: boolean) => command(w, { type: 'research', id, first });
/** What can be made or dug up once these are done. */
const canMake = (done: string[]) => {
  const w = createWorld(1);
  w.research = done;
  const have = new Set<Res>(['blue', 'red', 'green']);
  for (let k = 0; k < 8; k++) for (const [type, d] of Object.entries(BUILDINGS)) if (d.makes && unlocked(w, type as BuildingType)) {
    for (const r of d.makes) if (known(w, r) && RECIPES[r]!.needs.every(([n]) => have.has(n))) have.add(r);
  }
  return have;
};

describe('the research tree', () => {
  it('is a tree: known names, nothing before itself, no two on one spot, and lines that only skip what they must', () => {
    expect(new Set(UPGRADES.map((u) => u.id)).size).toBe(UPGRADES.length);
    for (const u of UPGRADES) for (const id of u.after) expect(upgrade(id), `${u.id} after ${id}`).toBeDefined();
    const spots = UPGRADES.map((u) => [stepOf(u), u.row]);
    spots.forEach(([c, r], i) => spots.slice(i + 1).forEach(([c2, r2]) => expect(c !== c2 || Math.abs(r - r2) >= 0.95, `${c} ${r} ${r2}`).toBe(true)));
    // Nobody has to look for a line that says nothing new.
    for (const u of UPGRADES) for (const id of u.after) expect(u.after.some((o) => o !== id && pathTo(createWorld(1), o).includes(id)), `${u.id} after ${id}`).toBe(false);
  });
  it('never draws a line behind something it does not lead to', () => {
    for (const u of UPGRADES) for (const id of u.after) {
      const from = upgrade(id)!;
      for (const o of UPGRADES) if (stepOf(o) > stepOf(from) && stepOf(o) < stepOf(u)) expect(Math.abs(o.row - from.row), `${id} to ${u.id} behind ${o.id}`).toBeGreaterThan(0.47);
    }
  });
  // The Gate only waits for a nest to fall.
  it('brings branches together on the way up', () => {
    for (const u of UPGRADES.filter((o) => stepOf(o) >= 5 && !o.task && o.id !== 'gate')) expect(u.after.length, u.id).toBeGreaterThan(1);
  });
  it('only asks for what can be made by then, and for better things the further it goes', () => {
    for (const u of UPGRADES) {
      const have = canMake(pathTo(createWorld(1), u.id).slice(0, -1));
      for (const r of asksFor(u)) expect(have.has(r), `${u.id} needs ${r}`).toBe(true);
      if (stepOf(u)) expect(u.cost.blue ?? u.cost.red, u.id).toBeUndefined();
      if (u.task) expect(asksFor(u), u.id).toEqual([]);
      else if (u.id !== 'gate' && (stepOf(u) === 5 || stepOf(u) === 6)) expect(asksFor(u), u.id).toEqual(['frame', 'processor']);
    }
  });
  it('unlocks every item and building that is held back', () => {
    const all = canMake(UPGRADES.map((u) => u.id));
    expect(RESOURCES.filter((r) => !all.has(r))).toEqual([]);
  });
});

describe('labs', () => {
  const set = (id: string, stock: Partial<Amounts>) => { const w = empty(), l = add(w, 'lab', 40, 31); getCore(w).ore = amounts(stock); pick(w, id); return { w, l }; };
  it('do nothing until something is chosen', () => {
    const w = empty(), l = add(w, 'lab', 40, 31);
    getCore(w).ore.blue = 100;
    lay(w, [33, 32], [40, 32]);
    const had = getCore(w).ore.blue;
    run(w, 20);
    expect([getCore(w).ore.blue, l.ore.blue]).toEqual([had, 0]);
  });
  it('take exactly what a technology asks for from a mixed store, and finish it', () => {
    const { w } = set('drills', { blue: 100, red: 20, plate: 50, screw: 50 });
    lay(w, [33, 32], [40, 32]);
    getCore(w).ore.blue = 100;
    pick(w, 'holds');
    run(w, 130);
    expect(w.research).toEqual(['drills', 'holds']);
    expect(w.studied).toEqual(amounts({ blue: 40, plate: 20, screw: 20 }));
    // Whatever came too many goes back.
    const left = getCore(w).ore, onBelt = (r: Res) => w.belts.reduce((n, b) => n + b.items.filter((i) => i.res === r).length, 0);
    for (const [r, n] of [['blue', 60], ['red', 20], ['plate', 30], ['screw', 30]] as const) expect(left[r] + onBelt(r), r).toBe(n);
  });
  it('can be fed by drones, and by several labs at once without taking too much', () => {
    const { w } = set('drills', { blue: 100 });
    add(w, 'lab', 40, 35); add(w, 'lab', 36, 36);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: w.buildings[1].id } });
    command(w, { type: 'order', drones: [w.drones[1].id], target: { kind: 'building', id: w.buildings[2].id } });
    run(w, 90);
    expect(w.research).toEqual(['drills']);
    expect(getCore(w).ore.blue + w.drones.reduce((n, d) => n + d.cargo, 0) + w.buildings.slice(1).reduce((n, b) => n + b.ore.blue, 0)).toBe(60);
  });
  it('keep what was handed in when something else goes first', () => {
    const { w, l } = set('drills', { blue: 100 });
    l.ore.blue = 10;
    run(w, 12);
    expect(w.given.drills).toEqual({ blue: 10 });
    pick(w, 'belts1', true);
    expect(w.queue).toEqual(['belts1', 'drills']);
    l.ore.blue = 5;
    run(w, 7);
    expect(w.given).toEqual({ drills: { blue: 10 }, belts1: { blue: 5 } });
  });
  it('do not jam a belt when they switch while it is full', () => {
    const { w } = set('drills', { blue: 145, plate: 30, ammo: 30 });
    lay(w, [33, 32], [40, 32]);
    run(w, 25);
    w.research.push('magazines');
    pick(w, 'rapid', true);
    run(w, 90);
    expect(w.research).toContain('rapid');
  });
});

describe('the list of what comes next', () => {
  it('takes everything needed first along, and drops what depends on something taken off', () => {
    const w = empty();
    pick(w, 'arc');
    expect(w.queue).toEqual(['belts1', 'furnaces', 'shield', 'frost', 'arc']);
    pick(w, 'rapid');
    pick(w, 'shield');
    expect(w.queue).toEqual(['belts1', 'furnaces', 'magazines', 'rapid']);
    pick(w, 'rapid', true);
    expect(w.queue).toEqual(['magazines', 'rapid', 'belts1', 'furnaces']);
    expect(stateOf(w, upgrade('magazines')!)).toBe('now');
  });
  it('refuses what is done, and what needs verdanite where there is none', () => {
    const w = empty();
    w.research = ['drills'];
    pick(w, 'drills'); pick(w, 'rail');
    expect(w.queue).toEqual([]);
    expect(stateOf(w, upgrade('rail')!)).toBe('never');
  });
});

describe('upgrades', () => {
  it('every one changes something', () => {
    const w = empty();
    for (const u of UPGRADES.filter((o) => !o.task)) { const now = () => JSON.stringify([bonus(w), u.unlocks && unlocked(w, u.unlocks), u.teaches?.map((r) => known(w, r))]), old = now(); w.research.push(u.id); expect(now(), u.id).not.toBe(old); }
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
    // On its own this one changes nothing: machines have to be upgraded one by one (see wide.test.ts).
    expect(ratio(['furnaces'], smelt)).toBe(1);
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
  expect(m).toMatchObject({ version: WORLD_VERSION, queue: [], given: {}, research: [], autoRepair: true, objective: 14 });
});

it('a version 8 save swaps its points for the new tree, and gets verdanite', () => {
  const old: any = JSON.parse(JSON.stringify(createWorld(4))), five = ['green', 'alloy', 'circuit', 'frame', 'processor'];
  old.red.forEach((r: number, i: number) => { if (r === 2) old.red[i] = old.ore[i] = old.oreMax[i] = 0; });
  for (const o of [old.mined, old.studied, old.tally, old.buildings[0].ore, old.buildings[0].delivered]) for (const r of five) delete o[r];
  delete old.queue; delete old.given;
  Object.assign(old, { version: 8, points: 90, research: ['damage1', 'laser'] });
  const m = migrate(old)!;
  run(m, 2);
  expect(m).toMatchObject({ version: WORLD_VERSION, queue: [], given: {}, research: ['damage1', 'laser'] });
  expect('points' in m).toBe(false);
  expect([m.red.filter((r) => r === 2).length, getCore(m).ore.frame]).toEqual([42, 0]);
});

describe('the Gate', () => {
  it('can be researched as soon as a nest has fallen, without the technologies beside it', () => {
    const path = pathTo(createWorld(1), 'gate');
    expect(upgrade('gate')!.after).toEqual(['spoils']);
    for (const id of ['network', 'fortress', 'plasma']) expect(path).not.toContain(id);
  });
});

describe('drone bays', () => {
  it('are limited to 4 at first, and research allows more, with more drones each', () => {
    const w = createWorld(3), c = w.buildings[0], had = droneCap(w);
    const caps = [[], ['holds'], ['holds', 'engines']].map((r) => { w.research = r; return bayCap(w); });
    expect(caps).toEqual([4, 6, 8]);
    for (let k = 0; k < 3; k++) { const b = makeBuilding(w.nextId++, 'bay', c.x + 6, c.y + k * 3); b.done = true; w.buildings.push(b); }
    expect(droneCap(w)).toBe(had + 12);
    w.research = ['network'];
    expect(droneCap(w)).toBe(had + 18);
  });
  it('one too many is refused, and old bays stay', () => {
    const w = createWorld(3), c = w.buildings[0];
    w.rocks.fill(0); w.ore.fill(0); w.high?.fill(0);
    const put = (k: number) => command(w, { type: 'place', building: 'bay', x: c.x - 8 + k * 3, y: c.y + 6, drones: [] });
    for (let k = 0; k < 4; k++) put(k);
    const said = put(4);
    expect(w.buildings.filter((b) => b.type === 'bay').length).toBe(4);
    expect(JSON.stringify(said)).toMatch(/only have 4 drone bays. Research Bigger holds/);
    w.research = ['drills', 'holds'];
    put(4);
    expect(w.buildings.filter((b) => b.type === 'bay').length).toBe(5);
  });
});
