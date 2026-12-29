import { describe, expect, it } from 'vitest';
import { TRAIN, amounts, type BuildingType, type Res } from '../src/sim/data';
import { command, getCore, step, totalOre, type GameEvent } from '../src/sim/sim';
import { INSIDE, linesOf, planRail } from '../src/sim/trains';
import { createWide, createWorld, makeBuilding, migrate, type Building, type World } from '../src/sim/world';

/** A bare, wide field with a Core and no swarm. */
function field(): World {
  const w = createWide(5);
  delete w.zones; // tests/zones.test.ts has those
  w.rocks = w.rocks.map(() => 0);
  if (w.high) w.high = w.high.map(() => 0);
  w.ore = w.ore.map(() => 0);
  w.enemies = [];
  w.drones = [];
  w.nextWave = 1e9;
  w.research.push('train');
  getCore(w).ore.plate = 0;
  return w;
}
const run = (w: World, seconds: number) => { const ev: GameEvent[] = []; for (let i = 0; i < seconds * 20; i++) ev.push(...step(w)); return ev; };
function put(w: World, type: BuildingType, x: number, y: number, sends?: Res[]): Building {
  const b = makeBuilding(w.nextId++, type, x, y);
  b.done = true;
  if (sends) b.sends = sends;
  w.buildings.push(b);
  return b;
}
const tile = (w: World, x: number, y: number) => y * w.size + x;
const middle = (w: World, b: Building) => tile(w, b.x + 1, b.y + 1);
function pair(w: World, a: Res[] = ['blue'], b: Res[] = []) {
  const p = put(w, 'stop', 10, 10, a), q = put(w, 'stop', 40, 16, b), d = put(w, 'depot', 10, 30);
  d.holds = 'plate';
  d.ore.plate = 100;
  command(w, { type: 'lay-rail', points: [middle(w, p), middle(w, q)] });
  return { p, q, d };
}

describe('track', () => {
  it('joins two stations, costs plates, and comes with a train', () => {
    const w = field(), { d } = pair(w), l = linesOf(w)[0];
    expect(linesOf(w)).toHaveLength(1);
    expect(d.ore.plate).toBe(100 - (l.tiles.length - 2 * INSIDE) * TRAIN.track);
    for (let i = 1; i < l.tiles.length; i++) expect([1, w.size]).toContain(Math.abs(l.tiles[i] - l.tiles[i - 1]));
  });
  it('costs more over a chasm, and goes around rocks', () => {
    const w = field(), { p, q } = pair(w);
    w.lines = [];
    const plain = planRail(w, [middle(w, p), middle(w, q)]).cost;
    for (let y = 0; y < w.size; y++) w.rocks[tile(w, 25, y)] = 2;
    expect(planRail(w, [middle(w, p), middle(w, q)]).cost).toBe(plain + TRAIN.bridge - TRAIN.track);
    for (let y = 0; y < w.size; y++) w.rocks[tile(w, 25, y)] = y === 50 ? 0 : 1;
    expect(planRail(w, [middle(w, p), middle(w, q)]).tiles).toContain(tile(w, 25, 50));
    w.rocks[tile(w, 25, 50)] = 1;
    expect(planRail(w, [middle(w, p), middle(w, q)]).ok).toBe(false);
  });
  it('passes through the points picked on the way', () => {
    const w = field(), { p, q } = pair(w);
    w.lines = [];
    const plan = planRail(w, [middle(w, p), tile(w, 20, 40), middle(w, q)]);
    expect(plan.ok).toBe(true);
    expect(plan.tiles).toContain(tile(w, 20, 40));
    expect(new Set(plan.tiles).size).toBe(plan.tiles.length);
  });
  it('crosses other track straight on only, and never runs along it', () => {
    const w = field();
    pair(w);
    const a = put(w, 'stop', 24, 2), b = put(w, 'stop', 24, 34);
    const plan = planRail(w, [middle(w, a), middle(w, b)]), old = linesOf(w)[0].tiles;
    expect(plan.ok).toBe(true);
    const shared = plan.tiles.filter((t) => old.includes(t));
    expect(shared).toHaveLength(1);
    const i = plan.tiles.indexOf(shared[0]), j = old.indexOf(shared[0]);
    expect(Math.abs(plan.tiles[i + 1] - plan.tiles[i - 1])).not.toBe(Math.abs(old[j + 1] - old[j - 1]));
    expect(Math.abs(plan.tiles[i + 1] - plan.tiles[i - 1]) % (2 * w.size) === 0 || Math.abs(plan.tiles[i + 1] - plan.tiles[i - 1]) === 2).toBe(true);
  });
  it('needs research, plates, distance and a second station', () => {
    const w = field(), p = put(w, 'stop', 10, 10), q = put(w, 'stop', 40, 16), near = put(w, 'stop', 15, 10);
    const lay = (...points: number[]) => command(w, { type: 'lay-rail', points });
    expect(lay(middle(w, p), middle(w, q))[0]).toMatchObject({ type: 'notice' });
    const d = put(w, 'depot', 10, 30);
    d.holds = 'plate';
    d.ore.plate = 100;
    lay(middle(w, p), middle(w, near));
    lay(middle(w, p), tile(w, 30, 30));
    lay(tile(w, 30, 30), middle(w, q));
    w.research = [];
    lay(middle(w, p), middle(w, q));
    expect(linesOf(w)).toHaveLength(0);
    expect(d.ore.plate).toBe(100);
  });
  it('keeps buildings off it, but not belts', () => {
    const w = field();
    pair(w);
    const t = linesOf(w)[0].tiles[10], x = t % w.size, y = Math.floor(t / w.size);
    getCore(w).ore.blue = 150;
    command(w, { type: 'place', building: 'turret', x, y, drones: [], holds: 'blue' });
    expect(w.buildings.some((b) => b.type === 'turret')).toBe(false);
    command(w, { type: 'lay-belt', belts: [{ tile: t, dir: 1 }] });
    expect(w.belts).toHaveLength(1);
  });
  it('is only there on wide maps', () => {
    const w = createWorld(3);
    w.research.push('train');
    command(w, { type: 'research', id: 'train' });
    expect(w.queue).not.toContain('train');
  });
});

describe('trains', () => {
  it('carry goods both ways, and lose nothing', () => {
    const w = field(), { p, q } = pair(w, ['blue'], ['ammo']);
    p.ore.blue = 200;
    q.ore.ammo = 90;
    const ev = run(w, 60);
    expect(q.ore.blue).toBe(200);
    expect(p.ore.ammo).toBe(90);
    expect(p.ore.blue + q.ore.ammo).toBe(0);
    expect(ev.filter((e) => e.type === 'train').length).toBeGreaterThan(3);
  });
  it('wait for a good load, but not forever, and stay put with nothing to do', () => {
    const w = field(), { p, q } = pair(w);
    run(w, 30);
    expect(linesOf(w)[0].wait).toBe(1);
    p.ore.blue = 5;
    run(w, 5);
    expect(q.ore.blue).toBe(0);
    run(w, 25);
    expect(q.ore.blue).toBe(5);
  });
  it('take no more than there is room for', () => {
    const w = field(), { p, q } = pair(w);
    p.ore.blue = 200;
    q.ore.blue = 150;
    run(w, 60);
    expect(q.ore.blue).toBe(200);
    expect(p.ore.blue).toBe(150);
  });
  it('wait while a station is gone, and go on once it is back', () => {
    const w = field(), { p, q } = pair(w);
    p.ore.blue = 100;
    w.buildings.splice(w.buildings.indexOf(q), 1);
    w.nextId++;
    run(w, 30);
    expect(p.ore.blue + (linesOf(w)[0].load.blue ?? 0)).toBe(100);
    getCore(w).ore = amounts({ blue: 150 });
    command(w, { type: 'place', building: 'stop', x: q.x, y: q.y, drones: [], holds: 'blue' });
    const again = w.buildings.find((b) => b.type === 'stop' && b !== p)!;
    expect(again).toBeTruthy();
    again.done = true;
    again.sends = [];
    run(w, 30);
    expect(again.ore.blue).toBe(100);
  });
  it('run over what stands on the track, but not a nest', () => {
    const w = field(), { p } = pair(w), l = linesOf(w)[0], t = l.tiles[16];
    p.ore.blue = 100;
    const base = { x: (t % w.size) + 0.5, y: Math.floor(t / w.size) + 0.5, cooldown: 0 };
    w.enemies.push({ ...base, id: w.nextId++, hp: 30, type: 'nest', wave: 0, target: null } as unknown as World['enemies'][number]);
    run(w, 8);
    expect(w.enemies.find((e) => e.type === 'nest')!.hp).toBe(30);
    w.enemies = [{ ...base, id: w.nextId++, hp: 30, wave: 0, target: null } as unknown as World['enemies'][number]];
    l.way = 1; l.at = 6; l.wait = 0; l.speed = 8;
    const ev: GameEvent[] = [];
    for (let i = 0; i < 40; i++) { for (const e of w.enemies) { e.x = base.x; e.y = base.y; } ev.push(...step(w)); }
    expect(w.enemies).toHaveLength(0);
  });
  it('come through a save, and play on the same', () => {
    const w = field(), { p } = pair(w);
    p.ore.blue = 200;
    run(w, 7);
    const o = migrate(JSON.parse(JSON.stringify(w)))!;
    run(w, 20);
    run(o, 20);
    expect(JSON.stringify(o)).toBe(JSON.stringify(w));
  });
  it('and track give back plates and cargo when taken up', () => {
    const w = field(), { p } = pair(w), before = totalOre(w, 'plate');
    p.ore.blue = 100;
    put(w, 'depot', 60, 60).holds = 'blue';
    run(w, 5);
    const got = linesOf(w)[0].load.blue ?? 0;
    expect(got).toBeGreaterThan(0);
    const blue = w.buildings.reduce((n, b) => n + b.ore.blue, 0);
    command(w, { type: 'remove-area', x0: 25, y0: 0, x1: 25, y1: w.size - 1 });
    expect(linesOf(w)).toHaveLength(0);
    expect(totalOre(w, 'plate')).toBeGreaterThan(before);
    expect(w.buildings.reduce((n, b) => n + b.ore.blue, 0)).toBe(blue + got);
  });
  it('go when a station is removed', () => {
    const w = field(), { q } = pair(w);
    command(w, { type: 'demolish', id: q.id });
    expect(linesOf(w)).toHaveLength(0);
  });
});

describe('stations', () => {
  it('belts fill with what they send and empty of what arrived', () => {
    const w = field(), { p, q } = pair(w);
    const from = put(w, 'depot', 2, 10), to = put(w, 'depot', 50, 16);
    from.ore.blue = 100;
    getCore(w).ore.blue = 150;
    const row = (x0: number, x1: number, y: number) => Array.from({ length: x1 - x0 + 1 }, (_, k) => ({ tile: tile(w, x0 + k, y), dir: 0 as const }));
    command(w, { type: 'lay-belt', belts: row(4, 9, 10) });
    command(w, { type: 'lay-belt', belts: row(43, 49, 16) });
    run(w, 120);
    expect(from.ore.blue).toBe(0);
    const moving = (linesOf(w)[0].load.blue ?? 0) + w.belts.reduce((n, b) => n + b.items.length, 0);
    expect(to.ore.blue + q.ore.blue + p.ore.blue + moving).toBe(100 - w.belts.length);
    expect(to.ore.blue).toBeGreaterThan(50);
  });
  it('take what is mined beside them, and count what arrives as stock', () => {
    const w = field(), { p } = pair(w);
    const stock = totalOre(w, 'blue');
    p.ore.blue = 20;
    expect(totalOre(w, 'blue')).toBe(stock);
    p.ore.ammo = 30;
    expect(totalOre(w, 'ammo')).toBe(30);
    command(w, { type: 'ship', id: p.id, res: 'blue', on: false });
    expect(p.sends).toEqual([]);
    expect(totalOre(w, 'blue')).toBe(stock + 20);
  });
});
