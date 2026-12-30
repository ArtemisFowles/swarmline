import { describe, expect, it } from 'vitest';
import { beltAt, beltCost, beltKey, deckAt, destination, wholeLine } from '../src/sim/belts';
import { BELT, TICKS_PER_SECOND, amounts, type BuildingType, type Res } from '../src/sim/data';
import { canPlace, command, getCore, step } from '../src/sim/sim';
import { createWorld, makeBuilding, type World } from '../src/sim/world';
import { Trace } from '../src/view/trace';

const N = 64, at = (x: number, y: number) => y * N + x;
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };
function empty(): World {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0);
  w.nextWave = 1e9;
  w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts({ blue: 100 });
  return w;
}
function add(w: World, type: BuildingType, x: number, y: number, ore: Partial<Record<Res, number>> = {}, holds: Res = 'blue') {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, holds, ore: amounts(ore) });
  w.buildings.push(b);
  return b;
}
function trace(w: World, bridge: boolean, ...points: [number, number][]) {
  const t = new Trace(w, at(...points[0]), bridge);
  points.slice(1).forEach((p) => t.to(at(...p)));
  return t;
}
const lay = (w: World, ...points: [number, number][]) => command(w, { type: 'lay-belt', belts: trace(w, true, ...points).belts() });
/** Plates run down between two depots, `lanes` lines side by side, and cyrium runs across them. */
function crossing(lanes = 1) {
  const w = empty(), from = [], to = [];
  for (let k = 0; k < lanes; k++) {
    from.push(add(w, 'depot', 15 + k * 2, 4, { plate: 60 }, 'plate'));
    to.push(add(w, 'depot', 15 + k * 2, 16, {}, 'plate'));
    lay(w, [15 + k * 2, 5], [15 + k * 2, 16]);
  }
  const a = add(w, 'depot', 6, 10, { blue: 60 }), b = add(w, 'depot', 24, 10);
  return { w, from, to, a, b };
}
const total = (w: World, r: Res) => w.buildings.reduce((n, b) => n + b.ore[r], 0) + w.belts.reduce((n, b) => n + b.items.filter((i) => i.res === r).length, 0);

describe('belt bridges', () => {
  it('take a belt over another, and neither line gets anything of the other', () => {
    const { w, to, a, b } = crossing();
    const plates = total(w, 'plate'), cost = beltCost(w, trace(w, true, [7, 10], [24, 10]).belts()), before = total(w, 'blue');
    lay(w, [7, 10], [24, 10]);
    expect(cost).toBe(15 * BELT.cost + BELT.bridge);
    expect(total(w, 'blue')).toBe(before - cost);
    expect(deckAt(w, at(15, 10))).toMatchObject({ dir: 0, up: true });
    expect(beltAt(w, at(15, 10))).toMatchObject({ dir: 1 });
    expect(beltAt(w, at(15, 10))!.split).toBeUndefined();
    const sent = a.ore.blue;
    expect(sent).toBeGreaterThan(20);
    run(w, 40);
    expect(b.ore).toEqual(amounts({ blue: sent }));
    expect(to[0].ore).toEqual(amounts({ plate: 60 }));
    expect(total(w, 'plate')).toBe(plates);
  });
  it('go over several belts side by side in one go, and down and up again between two that are apart', () => {
    const w = empty();
    for (const x of [14, 15, 18]) command(w, { type: 'lay-belt', belts: [5, 6, 7, 8, 9, 10, 11, 12, 13].map((y) => ({ tile: at(x, y), dir: 1 as const })) });
    const b = add(w, 'depot', 24, 10); const a = add(w, 'depot', 6, 10);
    getCore(w).ore.blue = 100;
    lay(w, [7, 10], [24, 10]);
    expect(w.belts.filter((o) => o.up).map((o) => o.tile % N)).toEqual([14, 15, 18]);
    a.ore.blue = 30;
    run(w, 30);
    expect(b.ore.blue).toBe(30);
  });
  it('never stack: along a bridge nothing new is built, and across one there is only the ground', () => {
    const { w } = crossing();
    lay(w, [7, 10], [24, 10]);
    const n = w.belts.length;
    lay(w, [7, 10], [24, 10]);
    command(w, { type: 'lay-belt', belts: [{ tile: at(15, 10), dir: 1, up: true }] });
    expect(w.belts.length).toBe(n);
    expect(w.belts.filter((o) => o.tile === at(15, 10)).length).toBe(2);
    expect(deckAt(w, at(15, 10))!.dir).toBe(0);
  });
  it('need plain belts to cross, and free ground on both sides', () => {
    const { w } = crossing();
    add(w, 'turret', 16, 10);
    const t = trace(w, true, [7, 10], [16, 10]);
    expect(t.blocked).toBe(true);
    const n = w.belts.length;
    command(w, { type: 'lay-belt', belts: t.belts() });
    expect(w.belts.length).toBe(n);
    // A ramp is no place to cross either.
    const c = crossing();
    lay(c.w, [7, 10], [24, 10]);
    expect(trace(c.w, true, [14, 6], [14, 13]).blocked).toBe(true);
    expect(trace(c.w, true, [12, 6], [12, 13]).blocked).toBe(false);
  });
  it('are only for drawing straight across: into a belt still merges, off one still splits, and switched off it splits', () => {
    const { w } = crossing();
    expect(trace(w, true, [7, 10], [15, 10]).belts().some((p) => p.up || p.split)).toBe(false);
    expect(trace(w, true, [15, 10], [20, 10]).belts()[0]).toMatchObject({ split: true });
    expect(trace(w, false, [7, 10], [24, 10]).belts().some((p) => p.split)).toBe(true);
    expect(trace(w, false, [7, 10], [24, 10]).belts().some((p) => p.up)).toBe(false);
  });
  it('keep buildings off themselves and their ramps', () => {
    const { w } = crossing();
    expect(canPlace(w, 'turret', 13, 10)).toBe(true);
    lay(w, [7, 10], [24, 10]);
    for (const x of [14, 15, 16]) expect(canPlace(w, 'turret', x, 10), `${x}`).toBe(false);
    expect(canPlace(w, 'turret', 12, 10)).toBe(true);
  });
  it('come down whole, so that nothing runs into the belt underneath, and give back what they cost', () => {
    const { w, to } = crossing();
    const before = total(w, 'blue');
    lay(w, [7, 10], [24, 10]);
    run(w, 6);
    command(w, { type: 'remove-area', x0: 15, y0: 10, x1: 15, y1: 10 });
    expect(deckAt(w, at(15, 10))).toBeUndefined();
    expect(beltAt(w, at(14, 10))).toBeUndefined();
    expect(beltAt(w, at(15, 10))).toBeDefined();
    run(w, 40);
    expect(to[0].ore).toEqual(amounts({ plate: 60 }));
    command(w, { type: 'remove-belts', tiles: w.belts.filter((b) => b.dir === 0).map((b) => b.tile) });
    expect(total(w, 'blue')).toBe(before);
  });
  it('belong to their own line only', () => {
    const { w, to, b } = crossing();
    lay(w, [7, 10], [24, 10]);
    const deck = deckAt(w, at(15, 10))!, line = wholeLine(w, deck);
    expect(destination(w, deck)).toBe(b);
    expect(line).toContain(beltKey(w, deck));
    expect(line).not.toContain(at(15, 10));
    command(w, { type: 'remove-belts', tiles: line, exact: true });
    expect(w.belts.every((o) => o.dir === 1)).toBe(true);
    run(w, 40);
    expect(to[0].ore.plate).toBe(60);
  });
  it('can carry on a belt that ran into the other one until now', () => {
    const { w, to } = crossing();
    lay(w, [7, 10], [15, 10]);
    expect(deckAt(w, at(15, 10))).toBeUndefined();
    const t = trace(w, true, [14, 10], [24, 10]);
    expect(t.blocked).toBe(false);
    command(w, { type: 'lay-belt', belts: t.belts() });
    expect(deckAt(w, at(15, 10))).toBeDefined();
    run(w, 40);
    expect(to[0].ore.blue).toBe(0);
    expect(w.buildings.find((b) => b.x === 24)!.ore.blue).toBeGreaterThan(10);
  });
  it('are saved with the game', () => {
    const { w } = crossing();
    lay(w, [7, 10], [24, 10]);
    run(w, 5);
    const copy = JSON.parse(JSON.stringify(w)) as World;
    run(w, 10); run(copy, 10);
    expect(JSON.stringify(copy)).toBe(JSON.stringify(w));
  });
});
