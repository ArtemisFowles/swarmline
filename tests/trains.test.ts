import { describe, expect, it } from 'vitest';
import { TRAIN, amounts, footprint, type BuildingType, type Res } from '../src/sim/data';
import { buildingAt, canPlace, command, getCore, step, totalOre, type GameEvent } from '../src/sim/sim';
import { CLIMB, DOCK, INSIDE, RAILS, layLine, linesOf, lostStation, planRail, railHeights, tracksOf } from '../src/sim/trains';
import { centre, createWide, createWorld, makeBuilding, migrate, type Building, type Line, type World } from '../src/sim/world';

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
function put(w: World, type: BuildingType, x: number, y: number, sends?: Res[], turned = false): Building {
  const b = makeBuilding(w.nextId++, type, x, y);
  if (turned) b.turned = true;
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
    expect(d.ore.plate).toBe(100 - Math.ceil((l.tiles.length - 2 * INSIDE) * TRAIN.track));
    for (let i = 1; i < l.tiles.length; i++) expect([1, w.size]).toContain(Math.abs(l.tiles[i] - l.tiles[i - 1]));
  });
  it('costs more over a chasm, and goes around rocks', () => {
    const w = field(), { p, q } = pair(w);
    w.lines = [];
    for (let y = 0; y < w.size; y++) w.rocks[tile(w, 25, y)] = 2;
    const over = planRail(w, [middle(w, p), middle(w, q)]);
    expect(over.cost).toBe(Math.ceil((over.tiles.length - 2 * INSIDE - 1) * TRAIN.track + TRAIN.bridge));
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
    const w = field(), p = put(w, 'stop', 10, 10), q = put(w, 'stop', 40, 16), near = put(w, 'stop', 10, 17);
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
    p.ore.blue = 300;
    q.ore.blue = 150;
    run(w, 60);
    expect(q.ore.blue).toBe(300);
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

describe('crossings', () => {
  /** Whether part of a train of 8.7 tiles is on a tile. */
  const on = (l: Line, t: number) => l.tiles.includes(t) && Math.abs(l.tiles.indexOf(t) - l.at) < 4.35;
  const line = (w: World, a: Building, z: Building, ...via: number[]) => { const plates = put(w, 'depot', 100, 100); plates.holds = 'plate'; plates.ore.plate = 100; command(w, { type: 'lay-rail', points: [middle(w, a), ...via, middle(w, z)] }); return linesOf(w)[linesOf(w).length - 1]; };
  function check(w: World, seconds: number, waits = true) {
    let waited = 0;
    for (let i = 0; i < seconds * 20; i++) {
      step(w);
      const lines = linesOf(w), shared = new Set(lines.flatMap((l) => l.tiles.filter((t) => lines.some((o) => o !== l && o.tiles.includes(t)))));
      for (const t of shared) expect(lines.filter((l) => on(l, t)).length).toBeLessThan(2);
      waited += lines.filter((l) => !l.wait && !l.speed).length;
    }
    if (waits) expect(waited).toBeGreaterThan(0);
  }
  it('one train waits while another goes through, and both arrive', () => {
    const w = field(), a = put(w, 'stop', 10, 40, ['blue'], true), b = put(w, 'stop', 50, 40, [], true), c = put(w, 'stop', 30, 20, ['red']), d = put(w, 'stop', 30, 60);
    line(w, a, b); line(w, c, d);
    // Both start equally far from where they meet.
    for (const l of linesOf(w)) { const o = linesOf(w).find((k) => k !== l)!; l.at = l.tiles.findIndex((t) => o.tiles.includes(t)) - 9; l.wait = 0; l.load = { [l === linesOf(w)[0] ? 'blue' : 'red']: 50 }; }
    expect(linesOf(w)).toHaveLength(2);
    check(w, 30);
    expect(b.ore.blue).toBe(50);
    expect(d.ore.red).toBe(50);
  });
  it('lines that cross again and again never jam', () => {
    const w = field(), goods: Res[] = ['blue', 'red', 'ammo', 'plate'], from: Building[] = [], to: Building[] = [];
    // Two lines across and two down, close together, so that every train blocks two others.
    for (const [k, [x, y, x2, y2]] of [[10, 38, 52, 38], [10, 42, 52, 42], [28, 18, 28, 62], [32, 18, 32, 62]].entries()) { from.push(put(w, 'stop', x, y, [goods[k]], k < 2)); to.push(put(w, 'stop', x2, y2, [], k < 2)); line(w, from[k], to[k]); }
    expect(linesOf(w)).toHaveLength(4);
    for (let round = 0; round < 4; round++) {
      from.forEach((b, k) => { b.ore[goods[k]] = 200; });
      to.forEach((b) => { b.ore = amounts(); });
      check(w, 90, false);
      to.forEach((b, k) => expect(b.ore[goods[k]]).toBeGreaterThan(150));
    }
  });
  it('are kept away from the ends of a line, where trains stand', () => {
    const w = field(), a = put(w, 'stop', 10, 40, [], true), b = put(w, 'stop', 50, 40, [], true);
    line(w, a, b);
    const c = put(w, 'stop', 13, 20), d = put(w, 'stop', 13, 60), plan = planRail(w, [middle(w, c), middle(w, d)]);
    const i = linesOf(w)[0].tiles.findIndex((t) => plan.tiles.includes(t));
    if (plan.ok) expect(i === -1 || (i >= 7 && i < linesOf(w)[0].tiles.length - 7)).toBe(true);
    expect(plan.ok).toBe(true);
  });
});

describe('a station', () => {
  const inside = (w: World, b: Building, t: number) => { const { w: wide, h } = footprint(b), x = (t % w.size) - b.x, y = Math.floor(t / w.size) - b.y; return x >= 0 && y >= 0 && x < wide && y < h; };
  it('is as long as a carriage with a folded locomotive, and track runs all the way through it, turned or not', () => {
    // From the plough of the folded locomotive to the back of the carriage.
    expect(TRAIN.folded + TRAIN.plough + TRAIN.gap + TRAIN.carriage).toBeLessThanOrEqual(INSIDE);
    expect(DOCK + TRAIN.carriage / 2 + 0.5).toBeLessThanOrEqual(INSIDE);
    for (const [ta, tb] of [[false, false], [true, false], [false, true], [true, true]]) {
      const w = field(), a = put(w, 'stop', 10, 10, [], ta), b = put(w, 'stop', 40, 30, [], tb), { tiles, ok } = planRail(w, [middle(w, a), middle(w, b)]);
      expect(ok).toBe(true);
      expect(new Set(tiles).size).toBe(tiles.length);
      expect(tiles.map((t) => inside(w, a, t))).toEqual(tiles.map((_, i) => i < INSIDE));
      expect(tiles.map((t) => inside(w, b, t))).toEqual(tiles.map((_, i) => i >= tiles.length - INSIDE));
      for (let i = 1; i < tiles.length; i++) expect([1, w.size]).toContain(Math.abs(tiles[i] - tiles[i - 1]));
      // Straight through, along the longer side.
      expect(Math.abs(tiles[INSIDE] - tiles[0])).toBe(INSIDE * (ta ? 1 : w.size));
    }
  });
  it('has room for one line', () => {
    const w = field(), { p } = pair(w), other = put(w, 'stop', 40, 50);
    expect(planRail(w, [middle(w, p), middle(w, other)])).toMatchObject({ ok: false, why: expect.stringContaining('one train') });
    expect(planRail(w, [middle(w, other), middle(w, p)]).ok).toBe(false);
  });
  it('can only replace a lost one in the same place, turned the same way', () => {
    const w = field(), { q } = pair(w);
    w.buildings.splice(w.buildings.indexOf(q), 1);
    w.nextId++;
    expect(lostStation(w, q.x + 2, q.y + 2)).toEqual({ x: q.x, y: q.y, turned: false });
    expect(lostStation(w, q.x + 9, q.y + 2)).toBeUndefined();
    expect(canPlace(w, 'stop', q.x, q.y)).toBe(true);
    expect(canPlace(w, 'stop', q.x, q.y, true)).toBe(false);
    expect(canPlace(w, 'stop', q.x, q.y + 1)).toBe(false);
  });
  it('from an older save goes back to the Core, with the trains and all they carry', () => {
    const w = field(), { p } = pair(w), core = getCore(w);
    p.ore.blue = 70;
    linesOf(w)[0].load = { red: 9 };
    const blue = core.ore.blue, o = migrate({ ...JSON.parse(JSON.stringify(w)), version: 11 })!;
    expect(o.buildings.some((b) => b.type === 'stop')).toBe(false);
    expect(linesOf(o)).toHaveLength(0);
    expect(getCore(o).ore).toMatchObject({ blue: blue + 80 + 70, red: core.ore.red + 9, sprocket: 20 });
    run(o, 5);
  });
});

describe('turning', () => {
  it('lays a building that is longer one way on its side', () => {
    const w = field();
    getCore(w).ore = amounts({ blue: 150, red: 50, plate: 50 });
    command(w, { type: 'place', building: 'factory', x: 20, y: 20, turned: true, drones: [] });
    const b = w.buildings.find((o) => o.type === 'factory')!;
    expect(b.turned).toBe(true);
    expect(buildingAt(w, 21, 22)).toBe(b);
    expect(buildingAt(w, 22, 21)).toBeUndefined();
    expect(centre(b)).toEqual({ x: 21, y: 21.5 });
    // Something else fits right beside it now.
    expect(canPlace(w, 'depot', 22, 20)).toBe(true);
    expect(canPlace(w, 'depot', 20, 22)).toBe(false);
  });
  it('makes no difference to square ones', () => {
    const w = field();
    getCore(w).ore.blue = 150;
    command(w, { type: 'place', building: 'depot', x: 20, y: 20, turned: true, drones: [] });
    expect(w.buildings.find((o) => o.type === 'depot')!.turned).toBeUndefined();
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

describe('better trains', () => {
  const run = (...research: string[]) => {
    const w = field(), a = put(w, 'stop', 10, 40, ['blue'], true), b = put(w, 'stop', 60, 40, [], true), plates = put(w, 'depot', 100, 100);
    plates.holds = 'plate'; plates.ore.plate = 100;
    w.research.push(...research);
    command(w, { type: 'lay-rail', points: [middle(w, a), middle(w, b)] });
    a.ore.blue = 300;
    let top = 0, ticks = 0;
    while (!b.ore.blue && ticks++ < 2000) { step(w); top = Math.max(top, linesOf(w)[0].speed); }
    return { top, ticks, first: b.ore.blue };
  };
  it('carry twice as much with one technology, and go 50% faster with the other', () => {
    const plain = run(), big = run('freight'), fast = run('express');
    expect([plain.first, big.first, fast.first]).toEqual([150, 300, 150]);
    expect([plain.top, big.top, fast.top]).toEqual([8, 8, 12]);
    expect(fast.ticks).toBeLessThan(plain.ticks);
  });
});

describe('unfinished track', () => {
  const setup = () => {
    const w = field(), p = put(w, 'stop', 10, 40, ['blue'], true), q = put(w, 'stop', 60, 40, [], true), d = put(w, 'depot', 100, 100);
    d.holds = 'plate'; d.ore.plate = 100;
    const lay = (part: boolean, ...points: number[]) => command(w, { type: 'lay-rail', points, ...(part ? { part } : {}) });
    return { w, p, q, d, lay };
  };
  it('can be laid, gone on with and finished, for the same price in the end', () => {
    const { w, p, q, d, lay } = setup();
    lay(true, middle(w, p), tile(w, 30, 41));
    expect(tracksOf(w)).toHaveLength(1);
    expect(linesOf(w)).toHaveLength(0);
    expect(d.ore.plate).toBeLessThan(100);
    // From its loose end, and then from the station it starts in.
    lay(true, tile(w, 30, 41), tile(w, 40, 41));
    expect(tracksOf(w)).toHaveLength(1);
    expect(tracksOf(w)[0].tiles.at(-1)).toBe(tile(w, 40, 41));
    run(w, 1);
    lay(false, middle(w, p), middle(w, q));
    expect(tracksOf(w)).toHaveLength(0);
    expect(linesOf(w)).toHaveLength(1);
    const l = linesOf(w)[0];
    expect(new Set(l.tiles).size).toBe(l.tiles.length);
    for (let i = 1; i < l.tiles.length; i++) expect([1, w.size]).toContain(Math.abs(l.tiles[i] - l.tiles[i - 1]));
    expect(d.ore.plate).toBe(100 - Math.ceil((l.tiles.length - 2 * INSIDE) * TRAIN.track));
    p.ore.blue = 60;
    run(w, 40);
    expect(q.ore.blue).toBe(60);
  });
  it('can be laid from both ends and joined in the middle', () => {
    const { w, p, q, lay } = setup();
    lay(true, middle(w, p), tile(w, 30, 41));
    lay(true, middle(w, q), tile(w, 45, 45));
    expect(tracksOf(w)).toHaveLength(2);
    lay(false, tile(w, 30, 41), tile(w, 45, 45));
    expect(tracksOf(w)).toHaveLength(0);
    const l = linesOf(w)[0];
    expect(new Set(l.tiles).size).toBe(l.tiles.length);
    for (let i = 1; i < l.tiles.length; i++) expect([1, w.size]).toContain(Math.abs(l.tiles[i] - l.tiles[i - 1]));
    p.ore.blue = 60;
    run(w, 40);
    expect(q.ore.blue).toBe(60);
  });
  it('needs the plates, keeps buildings off, is saved, and gives everything back', () => {
    const { w, p, d, lay } = setup();
    d.ore.plate = 3;
    lay(true, middle(w, p), tile(w, 30, 41));
    expect(tracksOf(w)).toHaveLength(0);
    d.ore.plate = 100;
    lay(true, middle(w, p), tile(w, 30, 41));
    expect(canPlace(w, 'depot', 25, 41)).toBe(false);
    const o = migrate(JSON.parse(JSON.stringify(w)))!;
    expect(tracksOf(o)).toEqual(tracksOf(w));
    command(w, { type: 'demolish', id: p.id });
    expect(tracksOf(w)).toHaveLength(0);
    expect(totalOre(w, 'plate')).toBeGreaterThanOrEqual(100);
    command(o, { type: 'remove-area', x0: 25, y0: 41, x1: 25, y1: 41 });
    expect(tracksOf(o)).toHaveLength(0);
  });
});

describe('climbing', () => {
  const belts = (w: World, x: number) => { for (let y = 30; y < 55; y++) w.belts.push({ tile: tile(w, x, y), dir: 1, items: [] }); w.beltRev++; };
  const setup = (x: number, wall = false) => {
    const w = field(), p = put(w, 'stop', 10, 40, [], true), q = put(w, 'stop', 60, 40, [], true);
    belts(w, x);
    // Nowhere to go but straight.
    if (wall) for (let k = 14; k < 60; k++) w.rocks[tile(w, k, 40)] = w.rocks[tile(w, k, 42)] = 1;
    for (let k = 0; k < w.size; k++) if (wall) w.rocks[tile(w, 9, k)] = w.rocks[tile(w, 64, k)] = 1;
    return { w, p, q, plan: planRail(w, [middle(w, p), middle(w, q)]) };
  };
  it('track clears a belt completely, never gets too steep, and is level in the stations', () => {
    const { w, plan } = setup(30);
    expect(plan.ok).toBe(true);
    const h = railHeights(w, [{ id: 1, tiles: plan.tiles, at: 0 } as unknown as Line])[0], i = plan.tiles.findIndex((t) => t % w.size === 30);
    for (const k of [i - 1, i, i + 1]) expect(h[k]).toBeCloseTo(RAILS.over);
    for (let k = 1; k < h.length; k++) expect(Math.abs(h[k] - h[k - 1])).toBeLessThanOrEqual(RAILS.slope + 1e-9);
    expect([...h.slice(0, INSIDE), ...h.slice(-INSIDE)].every((y) => y === 0)).toBe(true);
  });
  it('a belt needs some free tiles between it and a station, whichever came first', () => {
    // The station ends at 13.
    expect(setup(14 + CLIMB, true).plan.ok).toBe(true);
    const near = setup(14 + CLIMB - 1, true).plan;
    expect(near).toMatchObject({ ok: false, why: expect.stringContaining('climb') });
    const w = field(), p = put(w, 'stop', 10, 40, [], true), q = put(w, 'stop', 60, 40, [], true);
    layLine(w, planRail(w, [middle(w, p), middle(w, q)]).tiles);
    const y = Math.floor(linesOf(w)[0].tiles[INSIDE] / w.size), lay = (x: number) => { command(w, { type: 'lay-belt', belts: [{ tile: tile(w, x, y), dir: 1 }] }); return w.belts.length; };
    getCore(w).ore.blue = 50;
    expect(lay(14)).toBe(0);
    expect(lay(14 + CLIMB - 1)).toBe(0);
    expect(lay(14 + CLIMB)).toBe(1);
  });
  it('track goes around a belt beside a station if it can', () => {
    const w = field(), p = put(w, 'stop', 10, 40, [], true), q = put(w, 'stop', 60, 40, [], true);
    w.belts.push({ tile: tile(w, 15, 41), dir: 1, items: [] });
    w.beltRev++;
    const plan = planRail(w, [middle(w, p), middle(w, q)]);
    expect(plan.ok).toBe(true);
    expect(plan.tiles).not.toContain(tile(w, 15, 41));
  });
  it('is up before it reaches high ground, whose edges stick out', () => {
    const w = field(), p = put(w, 'stop', 10, 40, [], true), q = put(w, 'stop', 60, 40, [], true);
    for (let y = 30; y < 55; y++) for (let x = 30; x < 35; x++) w.high![tile(w, x, y)] = 1;
    const tiles = planRail(w, [middle(w, p), middle(w, q)]).tiles, h = railHeights(w, [{ id: 1, tiles }])[0];
    tiles.forEach((t, i) => { if (t % w.size >= 29 && t % w.size <= 35 && t >= 30 * w.size && t < 55 * w.size) expect(h[i]).toBeGreaterThanOrEqual(RAILS.high); });
  });
  it('crossing lines are equally high where they meet', () => {
    const w = field(), a = put(w, 'stop', 10, 40, [], true), b = put(w, 'stop', 60, 40, [], true), c = put(w, 'stop', 34, 15), d = put(w, 'stop', 34, 65);
    layLine(w, planRail(w, [middle(w, a), middle(w, b)]).tiles);
    layLine(w, planRail(w, [middle(w, c), middle(w, d)]).tiles);
    const [l, o] = linesOf(w), t = l.tiles.find((k) => o.tiles.includes(k))!;
    w.belts.push({ tile: l.tiles[l.tiles.indexOf(t) - 2], dir: 1, items: [] });
    const [h, g] = railHeights(w, [l, o]);
    expect(h[l.tiles.indexOf(t)]).toBeGreaterThan(0.5);
    expect(g[o.tiles.indexOf(t)]).toBeCloseTo(h[l.tiles.indexOf(t)]);
  });
});
