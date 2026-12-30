import { describe, expect, it } from 'vitest';
import { TICKS_PER_SECOND, amounts, type BuildingType, type Res } from '../src/sim/data';
import { command, getCore, step } from '../src/sim/sim';
import { centre, createWorld, makeBuilding, type Building, type World } from '../src/sim/world';

function add(w: World, type: BuildingType, x: number, y: number, ore: Partial<Record<Res, number>> = {}, holds: Res = 'plate'): Building {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, holds, ore: amounts(ore) });
  w.buildings.push(b);
  return b;
}
function setup() {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0); w.high?.fill(0);
  w.nextWave = 1e9; w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts({ plate: 50 });
  return w;
}
/** Runs while a depot flickers: one item every two seconds, gone again half a second later. Counts sharp turns in midair. */
function flicker(w: World, near: Building, seconds: number, res: Res = 'plate') {
  const d = w.drones[0], c = [near, ...w.buildings];
  let turns = 0, old = { x: 0, y: 0 };
  for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) {
    if (i % 40 === 0) near.ore[res] = 1; else if (i % 40 === 10) near.ore[res] = 0;
    const x = d.x, y = d.y;
    step(w);
    const go = { x: d.x - x, y: d.y - y };
    if (go.x * old.x + go.y * old.y < 0 && c.every((b) => Math.hypot(centre(b).x - x, centre(b).y - y) > 2)) turns++;
    if (go.x || go.y) old = go;
  }
  return turns;
}

describe('fetching', () => {
  it('a builder sticks with where it is going while a closer store fills and empties', () => {
    const w = setup(), c = getCore(w);
    w.drones = [w.drones[0]];
    const near = add(w, 'depot', c.x + 20, c.y + 4);
    command(w, { type: 'place', building: 'smelter', x: c.x + 20, y: c.y, drones: [w.drones[0].id] });
    command(w, { type: 'place', building: 'assembler', x: c.x + 24, y: c.y, drones: [w.drones[0].id] });
    const site = w.buildings.at(-1)!;
    site.delivered.blue = 50;
    expect(flicker(w, near, 90)).toBeLessThanOrEqual(1);
    expect(site.done).toBe(true);
  });
  it('so does a drone that feeds a machine', () => {
    const w = setup(), c = getCore(w);
    w.drones = [w.drones[0]];
    const near = add(w, 'depot', c.x + 20, c.y + 4), f = add(w, 'factory', c.x + 20, c.y);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: f.id } });
    expect(flicker(w, near, 60)).toBeLessThanOrEqual(1);
    expect(f.ore.ammo).toBeGreaterThan(0);
  });
  it('drones do not all go for the same last few items', () => {
    const w = setup(), c = getCore(w);
    const near = add(w, 'depot', c.x + 14, c.y + 4, { plate: 4 }), f = add(w, 'factory', c.x + 14, c.y);
    w.drones.forEach((d) => { d.x = c.x + 12; d.y = c.y; });
    expect(w.drones.length).toBeGreaterThan(1);
    command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'building', id: f.id } });
    step(w);
    expect(w.drones.filter((d) => d.src?.id === near.id).length).toBe(1);
  });
  it('waits at its source when nothing is left anywhere', () => {
    const w = setup(), c = getCore(w);
    w.drones = [w.drones[0]];
    c.ore.plate = 0;
    const near = add(w, 'depot', c.x + 14, c.y + 6, { plate: 4 }), f = add(w, 'factory', c.x + 14, c.y), d = w.drones[0];
    command(w, { type: 'order', drones: [d.id], target: { kind: 'building', id: f.id } });
    for (let i = 0; i < 60 * TICKS_PER_SECOND; i++) step(w);
    expect(Math.hypot(d.x - centre(near).x, d.y - centre(near).y)).toBeLessThan(1);
  });
  it('only as many builders set out as it takes to carry what a site needs', () => {
    const w = setup(), c = getCore(w), one = w.drones[0];
    c.ore.blue = 100;
    w.drones = Array.from({ length: 12 }, (_, k) => ({ ...one, id: 5000 + k }));
    const depot = add(w, 'depot', c.x + 14, c.y + 4, { plate: 100 });
    c.ore.plate = 0;
    command(w, { type: 'place', building: 'assembler', x: c.x + 6, y: c.y, drones: w.drones.map((d) => d.id) });
    const site = w.buildings.at(-1)!;
    site.delivered.blue = 50;
    step(w);
    // 10 plates, 4 at a time.
    expect(w.drones.filter((d) => d.src?.id === depot.id && d.job).length).toBe(3);
    expect(w.drones.filter((d) => !d.job).length).toBe(9);
    for (let i = 0; i < 30 * TICKS_PER_SECOND; i++) step(w);
    expect(site.done).toBe(true);
    expect(depot.ore.plate).toBe(90);
  });
  it('shares the drones out over everything a site needs', () => {
    const w = setup(), c = getCore(w), one = w.drones[0];
    c.ore.blue = 100;
    w.drones = Array.from({ length: 20 }, (_, k) => ({ ...one, id: 5000 + k }));
    command(w, { type: 'place', building: 'assembler', x: c.x + 6, y: c.y, drones: w.drones.map((d) => d.id) });
    const site = w.buildings.at(-1)!;
    step(w);
    for (let i = 0; i < 20 * TICKS_PER_SECOND; i++) step(w);
    expect(site.done).toBe(true);
    // 13 loads of cyrium and 3 of plates in a single round, and nothing too much.
    expect([c.ore.blue, c.ore.plate, w.drones.reduce((n, d) => n + d.cargo, 0)]).toEqual([50, 40, 0]);
  });
});
