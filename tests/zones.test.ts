import { describe, expect, it } from 'vitest';
import { NETWORK, amounts, type BuildingType, type Res } from '../src/sim/data';
import { canPlace, command, getCore, step, type GameEvent, type Target } from '../src/sim/sim';
import { NOWHERE, homeOf, zoneAt, zones } from '../src/sim/zones';
import { createWide, createWorld, makeBuilding, migrate, type Building, type World } from '../src/sim/world';

/** A bare, wide field with a Core and no swarm. */
function field(drones = 4): World {
  const w = createWide(5), d = w.drones[0];
  w.rocks = w.rocks.map(() => 0);
  if (w.high) w.high = w.high.map(() => 0);
  w.ore = w.ore.map(() => 0);
  w.enemies = [];
  w.nextWave = 1e9;
  w.drones = Array.from({ length: drones }, () => ({ ...d, id: w.nextId++ }));
  return w;
}
const run = (w: World, seconds: number) => { const ev: GameEvent[] = []; for (let i = 0; i < seconds * 20; i++) ev.push(...step(w)); return ev; };
function put(w: World, type: BuildingType, x: number, y: number, more: Partial<Building> = {}): Building {
  const b = Object.assign(makeBuilding(w.nextId++, type, x, y), { done: true }, more);
  w.buildings.push(b);
  return b;
}
const depot = (w: World, x: number, y: number, holds: Res, n = 0) => put(w, 'depot', x, y, { holds, ore: amounts({ [holds]: n }) });
const all = (w: World) => w.drones.map((d) => d.id);
const order = (w: World, drones: number[], target: Target) => command(w, { type: 'order', drones, target });
const patch = (w: World, x: number, y: number, kind = 0) => { for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const t = (y + j) * w.size + x + i; w.ore[t] = 50; w.red[t] = kind; } return y * w.size + x; };
/** The Core stands in the middle, at 64, 64. A mast 45 tiles to its right. */
const outpost = (w: World) => put(w, 'net', 108, 63);

describe('drone networks', () => {
  it('are there on wide maps only, and old games go on without', () => {
    expect(zones(createWide(1))).toHaveLength(1);
    expect(zones(createWorld(1))).toHaveLength(0);
    const old = JSON.parse(JSON.stringify(createWide(1)));
    delete old.zones;
    const w = migrate(old)!;
    expect(canPlace(w, 'net', 100, 63)).toBe(false);
    expect(zones(w)).toHaveLength(0);
  });
  it('places in several belong to the Core first, or to the nearest mast', () => {
    const w = field(), core = getCore(w), a = outpost(w), b = put(w, 'net', 108, 83);
    expect(zoneAt(w, 64 + NETWORK.core - 1, 64)).toBe(core.id);
    expect(zoneAt(w, 64 + NETWORK.core + 1, 64)).toBe(NOWHERE);
    expect(zoneAt(w, 109, 72)).toBe(a.id);
    expect(zoneAt(w, 109, 76)).toBe(b.id);
  });
  it('nothing is built outside them but masts, and masts keep apart', () => {
    const w = field();
    expect(canPlace(w, 'turret', 80, 64)).toBe(true);
    expect(canPlace(w, 'turret', 100, 64)).toBe(false);
    expect(canPlace(w, 'net', 76, 63)).toBe(false);
    expect(canPlace(w, 'net', 84, 63)).toBe(true);
    expect(canPlace(w, 'net', 108, 63)).toBe(true);
    outpost(w);
    expect(canPlace(w, 'turret', 100, 64)).toBe(true);
    expect(canPlace(w, 'net', 110, 66)).toBe(false);
  });
  it('where two of them overlap, drones of both work', () => {
    // One mast just outside the Core's circle, so that they share a strip between 77 and 90.
    const w = field(), core = getCore(w), m = put(w, 'net', 91, 63), t = patch(w, 82, 60), out = patch(w, 98, 60);
    const two = all(w).slice(0, 2);
    command(w, { type: 'assign-zone', drones: two, zone: m.id });
    run(w, 20);
    expect(order(w, all(w), { kind: 'ore', tile: t })).toHaveLength(0);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
    order(w, all(w), { kind: 'ore', tile: out });
    expect(w.drones.filter((d) => d.job?.kind === 'mine' && d.job.tile === out).length).toBe(1);
    expect([homeOf(w, w.drones[0]), homeOf(w, w.drones[3])]).toEqual([m.id, core.id]);
  });
  it('drones of a mast build beside the next mast, just outside their own circle\'s middle', () => {
    const w = field(), a = outpost(w), b = put(w, 'net', 125, 63);
    getCore(w).ore = amounts({ blue: 0 });
    depot(w, 104, 60, 'blue', 200);
    command(w, { type: 'assign-zone', drones: all(w), zone: a.id });
    run(w, 25);
    // Nearer to the other mast, but within reach of both.
    expect(zoneAt(w, 121, 64)).toBe(b.id);
    const site = put(w, 'depot', 120, 63, { done: false, holds: 'blue' });
    order(w, all(w), { kind: 'building', id: site.id });
    run(w, 60);
    expect(site.done).toBe(true);
    // And load a turret there from their own depot, but only that far.
    const gun = put(w, 'turret', 121, 67), far = put(w, 'turret', 135, 63);
    run(w, 60);
    expect(gun.ammo).toBeGreaterThan(0);
    expect(far.ammo).toBe(0);
  });
  it('a depot in an overlap is only cleared by drones that have room for it', () => {
    const w = field(), m = put(w, 'net', 91, 63), d = depot(w, 82, 60, 'red', 0), to = depot(w, 98, 63, 'blue');
    d.ore.blue = 30;
    getCore(w).ore.blue = 1e6;
    run(w, 60);
    expect(d.ore.blue).toBe(30);
    command(w, { type: 'assign-zone', drones: all(w).slice(0, 1), zone: m.id });
    run(w, 130);
    expect([d.ore.blue, to.ore.blue]).toEqual([0, 30]);
  });
  it('drones refuse work outside their own', () => {
    const w = field(), far = patch(w, 112, 60), near = patch(w, 76, 60);
    expect(order(w, all(w), { kind: 'ore', tile: far })[0]).toMatchObject({ type: 'notice' });
    expect(w.drones.every((d) => !d.job)).toBe(true);
    outpost(w);
    expect(order(w, all(w), { kind: 'ore', tile: far })[0]).toMatchObject({ type: 'notice' });
    expect(order(w, all(w), { kind: 'ground', x: 110, y: 64 })).toHaveLength(1);
    expect(order(w, all(w), { kind: 'ore', tile: near })).toHaveLength(0);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
  });
  it('moved to a mast, drones work there, and deliver there', () => {
    const w = field(), m = outpost(w), t = patch(w, 112, 60), home = depot(w, 68, 60, 'blue'), there = depot(w, 104, 60, 'blue');
    const two = all(w).slice(0, 2);
    order(w, two, { kind: 'building', id: m.id });
    run(w, 30);
    expect(w.drones.filter((d) => homeOf(w, d) === m.id).map((d) => d.id)).toEqual(two);
    expect(w.drones.slice(0, 2).every((d) => Math.hypot(d.x - 109, d.y - 64) < 4)).toBe(true);
    order(w, all(w), { kind: 'ore', tile: t });
    expect(w.drones.map((d) => d.job?.kind)).toEqual(['mine', 'mine', undefined, undefined]);
    run(w, 60);
    expect(there.ore.blue).toBeGreaterThan(10);
    expect(home.ore.blue).toBe(0);
    command(w, { type: 'assign-zone', drones: two, zone: getCore(w).id });
    run(w, 30);
    expect(w.drones.every((d) => d.zone === undefined && zoneAt(w, d.x, d.y) === getCore(w).id)).toBe(true);
  });
  it('drones with nowhere to put things wait at their mast, not at the Core', () => {
    const w = field(1), m = outpost(w), t = patch(w, 112, 60);
    order(w, all(w), { kind: 'building', id: m.id });
    run(w, 20);
    order(w, all(w), { kind: 'ore', tile: t });
    run(w, 60);
    expect(w.drones[0].cargo).toBeGreaterThan(0);
    expect(zoneAt(w, w.drones[0].x, w.drones[0].y)).toBe(m.id);
  });
  it('turrets are only loaded and mended from within', () => {
    const w = field(), m = outpost(w), gun = put(w, 'turret', 112, 70, { hp: 20 }), near = depot(w, 86, 66, 'blue', 100);
    for (let i = 0; i < 1200; i++) { step(w); expect(w.drones.every((d) => !d.job)).toBe(true); }
    expect(gun.ammo).toBe(0);
    expect(near.ore.blue).toBe(100);
    order(w, [w.drones[0].id], { kind: 'building', id: m.id });
    depot(w, 104, 60, 'blue', 50);
    run(w, 90);
    expect(gun.ammo).toBeGreaterThan(0);
    expect(gun.hp).toBeGreaterThan(100);
    expect(near.ore.blue).toBe(100);
  });
  it('machines are only fed from within', () => {
    const w = field(), m = outpost(w), s = put(w, 'smelter', 110, 68), home = depot(w, 86, 66, 'blue', 100);
    command(w, { type: 'assign-zone', drones: all(w), zone: m.id });
    run(w, 20);
    order(w, all(w), { kind: 'building', id: s.id });
    run(w, 30);
    expect(home.ore.blue).toBe(100);
    depot(w, 104, 60, 'blue', 100);
    run(w, 30);
    expect(s.ore.plate).toBeGreaterThan(0);
  });
  it('building is the exception: parts come from anywhere, and builders go home after', () => {
    const w = field(), core = getCore(w);
    depot(w, 70, 60, 'blue', 100);
    core.ore = amounts({ blue: 150, red: 50 });
    command(w, { type: 'place', building: 'net', x: 108, y: 63, drones: [], holds: 'blue' });
    run(w, 200);
    const m = w.buildings.find((b) => b.type === 'net')!;
    expect(m.done).toBe(true);
    core.ore.blue = 100;
    command(w, { type: 'place', building: 'depot', x: 112, y: 63, drones: [], holds: 'blue' });
    run(w, 120);
    expect(w.buildings.filter((b) => b.type === 'depot').pop()!.done).toBe(true);
    expect(w.drones.every((d) => zoneAt(w, d.x, d.y) === core.id)).toBe(true);
  });
  it('when a mast goes, its drones come back to the Core', () => {
    const w = field(), m = outpost(w), t = patch(w, 112, 60);
    command(w, { type: 'assign-zone', drones: all(w), zone: m.id });
    run(w, 20);
    order(w, all(w), { kind: 'ore', tile: t });
    run(w, 5);
    command(w, { type: 'demolish', id: m.id });
    const ev = run(w, 30);
    expect(ev.filter((e) => e.type === 'notice' && /mast/.test(e.text))).toHaveLength(1);
    expect(w.drones.every((d) => d.zone === undefined && zoneAt(w, d.x, d.y) === getCore(w).id)).toBe(true);
  });
  it('ferry drones at an outpost load the station', () => {
    const w = field(1), m = outpost(w), from = depot(w, 104, 60, 'blue', 100), st = put(w, 'stop', 112, 66, { sends: ['blue'] });
    command(w, { type: 'assign-zone', drones: all(w), zone: m.id });
    run(w, 20);
    order(w, all(w), { kind: 'building', id: from.id });
    run(w, 90);
    expect(st.ore.blue).toBeGreaterThan(30);
  });
  it('the Core has enough of both ores around it to begin with, on any map', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const w = createWide(seed), sum = [0, 0, 0], id = getCore(w).id;
      w.ore.forEach((o, i) => { if (o > 0 && zoneAt(w, (i % w.size) + 0.5, Math.floor(i / w.size) + 0.5) === id) sum[w.red[i]] += o; });
      expect(sum[0]).toBeGreaterThan(6000);
      expect(sum[1]).toBeGreaterThan(800);
    }
  });
});
