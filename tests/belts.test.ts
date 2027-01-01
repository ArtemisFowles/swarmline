import { describe, expect, it } from 'vitest';
import { beltAt, destination, merges, wholeLine } from '../src/sim/belts';
import { BELT, BUILDINGS, TICKS_PER_SECOND, type BuildingType, type Res, amounts } from '../src/sim/data';
import { command, getCore, step } from '../src/sim/sim';
import { createWorld, makeBuilding, migrate, WORLD_VERSION, type Dir, type World } from '../src/sim/world';
import { Trace } from '../src/view/trace';

const N = 64, at = (x: number, y: number) => y * N + x;
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };

/** An empty map with only the Core (31..33) and no waves. */
function empty(): World {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0);
  w.nextWave = 1e9;
  w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts({ blue: 100, red: 20 });
  return w;
}
function add(w: World, type: BuildingType, x: number, y: number, ore: Partial<Record<Res, number>> = {}, holds: Res = 'blue') {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, holds, ore: amounts(ore) });
  w.buildings.push(b);
  return b;
}
function trace(w: World, ...points: [number, number][]) {
  const t = new Trace(w, at(...points[0]));
  points.slice(1).forEach((p) => t.to(at(...p)));
  return t;
}
const lay = (w: World, ...points: [number, number][]) => command(w, { type: 'lay-belt', belts: trace(w, ...points).belts() });
const onBelts = (w: World, r: Res) => w.belts.reduce((n, b) => n + b.items.filter((i) => i.res === r).length, 0);

describe('tracing', () => {
  it('runs from building to building with corners, using only tiles between them', () => {
    const w = empty();
    add(w, 'depot', 10, 10); add(w, 'depot', 20, 15);
    const t = trace(w, [10, 10], [15, 10], [15, 15], [20, 15]);
    expect(t.belts()[0]).toEqual({ tile: at(12, 10), dir: 0 });
    expect(t.belts().find((b) => b.tile === at(15, 10))!.dir).toBe(1);
    expect(t.belts().at(-1)).toEqual({ tile: at(19, 15), dir: 0 });
    expect(t.end).toBe(at(20, 15));
  });
  it('turns a belt around when drawn along it backwards, also under a turret', () => {
    const w = empty();
    const a = add(w, 'depot', 10, 10), b = add(w, 'depot', 20, 10);
    lay(w, [10, 10], [20, 10]);
    const gun = add(w, 'turret', 15, 10), n = w.belts.length, blue = getCore(w).ore.blue;
    a.ore.blue = 40;
    for (let i = 0; i < 100; i++) step(w);
    const moving = onBelts(w, 'blue');
    expect(moving).toBeGreaterThan(0);
    lay(w, [20, 10], [10, 10]);
    expect(w.belts.length).toBe(n);
    expect(w.belts.every((o) => o.dir === 2 && !o.split)).toBe(true);
    expect(onBelts(w, 'blue')).toBe(moving);
    expect(getCore(w).ore.blue).toBe(blue);
    a.ore.blue = 0; b.ore.blue = 30; gun.ammo = 0;
    for (let i = 0; i < 400; i++) step(w);
    expect(a.ore.blue).toBeGreaterThan(5);
    expect(gun.ammo).toBeGreaterThan(0);
  });
  it('turns around only the part drawn over, corners included, and keeps side branches', () => {
    const w = empty();
    add(w, 'depot', 10, 10); add(w, 'depot', 20, 15); add(w, 'depot', 13, 4);
    lay(w, [10, 10], [15, 10], [15, 15], [20, 15]);
    lay(w, [13, 10], [13, 5]);
    // From the last belt tile to the first, touching neither building.
    lay(w, [19, 15], [15, 15], [15, 10], [12, 10]);
    const dirOf = (x: number, y: number) => w.belts.find((o) => o.tile === at(x, y))!;
    expect(dirOf(19, 15).dir).toBe(2);
    expect(dirOf(15, 15).dir).toBe(3);
    expect(dirOf(15, 10).dir).toBe(2);
    expect(dirOf(12, 10).dir).toBe(2);
    expect([dirOf(13, 10).dir, dirOf(13, 10).split]).toEqual([2, [3]]);
    expect(dirOf(13, 8).dir).toBe(3);
  });
  it('a new belt that just meets one coming the other way leaves it alone', () => {
    const w = empty();
    add(w, 'depot', 20, 10);
    lay(w, [20, 10], [15, 10]);
    const before = JSON.stringify(w.belts), t = trace(w, [12, 10], [15, 10]);
    expect(t.belts().map((p) => p.tile)).toEqual([at(12, 10), at(13, 10), at(14, 10)]);
    expect(t.turns).toBe(false);
    expect(JSON.stringify(w.belts)).toBe(before);
  });
  it('undoes itself when traced backwards, right into the starting building', () => {
    const w = empty();
    add(w, 'depot', 10, 10);
    const t = trace(w, [11, 10], [18, 10]);
    t.to(at(14, 10));
    expect(t.tiles).toEqual([12, 13, 14].map((x) => at(x, 10)));
    t.to(at(11, 10));
    expect(t.tiles).toEqual([]);
  });
  it('fills in fast mouse movement with connected steps, and goes around rocks', () => {
    const w = empty();
    for (let y = 8; y < 13; y++) w.rocks[at(15, y)] = 1;
    const t = trace(w, [10, 10], [20, 10]);
    expect(t.tiles.at(-1)).toBe(at(20, 10));
    t.tiles.forEach((a, i) => {
      expect(w.rocks[a]).toBe(0);
      const b = t.tiles[i + 1];
      if (b) expect(Math.abs((a % N) - (b % N)) + Math.abs(Math.floor(a / N) - Math.floor(b / N))).toBe(1);
    });
  });
  it('continues an existing belt, and joins one it runs into', () => {
    const w = empty();
    lay(w, [5, 5], [10, 5]);
    lay(w, [10, 5], [10, 9]);
    expect(beltAt(w, at(10, 5))!.dir).toBe(1);
    const t = trace(w, [7, 9], [7, 5]);
    expect(t.end).toBe(at(7, 5));
    expect(beltAt(w, at(7, 5))!.dir).toBe(0);
  });
});

describe('moving ore', () => {
  it('empties one depot into another around corners, losing nothing', () => {
    const w = empty(), a = add(w, 'depot', 10, 10, { blue: 60 }), b = add(w, 'depot', 20, 16);
    lay(w, [11, 10], [15, 10], [15, 16], [20, 16]);
    expect(getCore(w).ore.blue + a.ore.blue).toBe(160 - w.belts.length * BELT.cost);
    const start = a.ore.blue;
    run(w, 6);
    expect(a.ore.blue + b.ore.blue + onBelts(w, 'blue')).toBe(start);
    run(w, 40);
    expect(b.ore.blue).toBe(start);
    expect(w.belted).toBe(start);
  });
  it('carries about speed / gap ore per second when full', () => {
    const w = empty(), a = add(w, 'depot', 10, 10, { blue: 100 }), b = add(w, 'depot', 20, 10);
    lay(w, [11, 10], [20, 10]);
    a.ore.blue = 100;
    run(w, 8);
    const before = b.ore.blue;
    run(w, 10);
    expect((b.ore.blue - before) / 10).toBeGreaterThan(3.2);
    expect((b.ore.blue - before) / 10).toBeLessThanOrEqual(4.1);
  });
  it('backs up without losing ore when the destination is full, then resumes', () => {
    const w = empty(), a = add(w, 'depot', 10, 10, { blue: 60 }), b = add(w, 'depot', 20, 10, { blue: 95 });
    lay(w, [11, 10], [20, 10]);
    const all = a.ore.blue + b.ore.blue;
    run(w, 30);
    expect(b.ore.blue).toBe(100);
    expect(a.ore.blue + b.ore.blue + onBelts(w, 'blue')).toBe(all);
    b.ore.blue = 0;
    run(w, 30);
    expect(b.ore.blue).toBeGreaterThan(40);
  });
  it('only picks up what the destination can hold', () => {
    const w = empty(), red = add(w, 'depot', 40, 31, {}, 'red'), t = add(w, 'turret', 32, 40);
    lay(w, [33, 31], [40, 31]);
    lay(w, [32, 33], [32, 40]);
    run(w, 20);
    expect(red.ore.red).toBeGreaterThan(0);
    expect(red.ore.blue).toBe(0);
    expect(t.ammo).toBe(BUILDINGS.turret.turret!.maxShots);
    expect(onBelts(w, 'red')).toBe(0);
  });
  it('never mines: it carries only what drones have brought to storage', () => {
    const w = empty();
    for (let x = 20; x < 28; x++) for (let y = 31; y < 34; y++) w.ore[at(x, y)] = w.oreMax[at(x, y)] = 10;
    add(w, 'turret', 28, 28);
    lay(w, [22, 32], [31, 32]);
    lay(w, [22, 31], [22, 28], [28, 28]);
    run(w, 60);
    expect(w.mined).toEqual(amounts());
    expect(w.belts.every((b) => !b.items.length)).toBe(true);
    // With a depot beside the patch and a drone to fill it, the ore gets home.
    const d = add(w, 'depot', 26, 34);
    lay(w, [28, 35], [31, 35], [31, 33]);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'ore', tile: at(26, 33) } });
    w.drones[0].x = 26; w.drones[0].y = 33;
    run(w, 60);
    expect(w.belted).toBeGreaterThan(10);
    expect(d.ore.blue).toBeLessThan(5);
  });
  it('merges two belts into one', () => {
    const w = empty(), a = add(w, 'depot', 10, 10, { blue: 30 }), b = add(w, 'depot', 14, 5, { blue: 30 }), c = add(w, 'depot', 25, 10);
    lay(w, [11, 10], [25, 10]);
    lay(w, [14, 6], [14, 10]);
    const all = a.ore.blue + b.ore.blue;
    run(w, 60);
    expect(c.ore.blue).toBe(all);
  });
  it('merging lines take turns, even when the first one is full', () => {
    const w = empty(), main = add(w, 'depot', 10, 10, {}, 'red'), side = add(w, 'depot', 15, 5), core = getCore(w);
    core.x = 24; core.y = 9;
    lay(w, [11, 10], [24, 10]);
    lay(w, [15, 6], [15, 10]);
    expect(merges(w, beltAt(w, at(15, 10))!)).toBe(true);
    const took = [0, 0];
    for (let i = 0; i < 60; i++) {
      main.ore.red = side.ore.blue = 100;
      core.ore = amounts();
      run(w, 1);
      took[0] += 100 - main.ore.red; took[1] += 100 - side.ore.blue;
    }
    expect(Math.abs(took[0] - took[1])).toBeLessThan(6);
    // Together they still fill the belt: 4 a second.
    expect(took[0] + took[1]).toBeGreaterThan(230);
  });
  it('drawn a tile too far into a belt, a line still joins it, also when started beside the depot', () => {
    for (const from of [6, 7]) for (const to of [10, 11]) {
      const w = empty(), core = getCore(w), side = add(w, 'depot', 15, 5, { blue: 50 });
      add(w, 'depot', 10, 10, {}, 'red');
      core.x = 24; core.y = 9;
      lay(w, [11, 10], [24, 10]);
      side.ore.blue = 50;
      lay(w, [15, from], [15, to]);
      expect([beltAt(w, at(15, 8))!.dir, beltAt(w, at(15, 10))!.split, beltAt(w, at(15, 11))]).toEqual([1, undefined, undefined]);
      side.ore.blue = 50;
      run(w, 30);
      expect(side.ore.blue).toBeLessThan(5);
    }
  });
  it('a belt that leads nowhere takes nothing, and a loop does not hang', () => {
    const w = empty(), a = add(w, 'depot', 10, 10, { blue: 50 });
    lay(w, [11, 10], [18, 10]);
    const before = a.ore.blue;
    run(w, 5);
    expect(a.ore.blue).toBe(before);
    const ring: [number, number, Dir][] = [[40, 50, 0], [41, 50, 1], [41, 51, 2], [40, 51, 3]];
    command(w, { type: 'lay-belt', belts: ring.map(([x, y, dir]) => ({ tile: at(x, y), dir })) });
    run(w, 2);
    expect(destination(w, beltAt(w, at(40, 50))!)).toBeUndefined();
  });
});

describe('taking from buildings', () => {
  it('needs the belt to point straight out of the building', () => {
    const w = empty(), a = add(w, 'depot', 10, 10, { blue: 50 }), b = add(w, 'depot', 12, 20), c = add(w, 'depot', 20, 10);
    lay(w, [12, 5], [12, 20]); // passes right beside the first depot
    a.ore.blue = 50; // laying it was paid from here
    run(w, 20);
    expect([a.ore.blue, b.ore.blue]).toEqual([50, 0]);
    lay(w, [11, 11], [11, 14], [20, 14], [20, 11]); // straight out of its bottom, crossing the first belt
    expect(c.ore.blue).toBe(0);
    run(w, 20);
    expect(a.ore.blue).toBeLessThan(20);
  });
  it('warns about a stroke that turns at once', () => {
    const w = empty();
    add(w, 'depot', 10, 10); add(w, 'depot', 12, 20);
    expect(trace(w, [11, 10], [12, 10], [12, 20]).turnsAtOnce).toBe(true);
    expect(trace(w, [11, 10], [13, 10], [13, 20]).turnsAtOnce).toBe(false);
  });
});

describe('splitters', () => {
  /** A line from a full depot at the left into one at the right, along row 10. */
  const line = (w: World, ore: Partial<Record<Res, number>> = { blue: 100 }, holds: Res = 'blue') => {
    const from = add(w, 'depot', 8, 10, ore, holds), to = add(w, 'depot', 30, 10);
    lay(w, [9, 10], [30, 10]);
    return { from, to };
  };
  it('drawing off the side of a belt splits it evenly, one item each way in turn', () => {
    const w = empty(), { from, to } = line(w), side = add(w, 'depot', 20, 20);
    lay(w, [20, 10], [20, 20]);
    expect(beltAt(w, at(20, 10))).toMatchObject({ dir: 0, split: [1] });
    from.ore.blue = 100;
    run(w, 12);
    // In turn: items alternate between the two ways out.
    expect(Math.abs(to.ore.blue - side.ore.blue)).toBeLessThanOrEqual(3);
    run(w, 60);
    expect(to.ore.blue + side.ore.blue).toBe(100);
    expect(Math.abs(to.ore.blue - side.ore.blue)).toBeLessThanOrEqual(1);
  });
  it('drawing across the end of a belt sends items left and right', () => {
    const w = empty(), from = add(w, 'depot', 8, 10, { blue: 60 });
    const up = add(w, 'turret', 20, 5), down = add(w, 'turret', 20, 15);
    lay(w, [9, 10], [20, 10]);
    from.ore.blue = 60;
    lay(w, [20, 5], [20, 15]);
    expect(beltAt(w, at(20, 8))!.dir).toBe(3);
    expect(beltAt(w, at(20, 12))!.dir).toBe(1);
    expect(beltAt(w, at(20, 10))!.split!.length + 1).toBe(2);
    run(w, 30);
    expect([up.ammo, down.ammo]).toEqual([64, 64]);
  });
  it('drawing across a running belt keeps it going and adds left and right', () => {
    const w = empty(), { from, to } = line(w), a = add(w, 'depot', 20, 3), b = add(w, 'depot', 20, 17);
    lay(w, [20, 6], [20, 17]); // starts on open ground above the belt
    lay(w, [20, 6], [20, 4]);
    from.ore.blue = 90;
    run(w, 80);
    for (const d of [to, a, b]) expect(Math.abs(d.ore.blue - 30)).toBeLessThanOrEqual(1);
  });
  it('a stroke that starts at a source merges into the belt it crosses, and goes on beyond it', () => {
    const w = empty(), { from, to } = line(w), top = add(w, 'depot', 20, 3, { blue: 40 }), low = add(w, 'depot', 20, 17);
    from.ore.blue = 40; top.ore.blue = 40;
    lay(w, [20, 4], [20, 17]);
    from.ore.blue = 40; top.ore.blue = 40;
    run(w, 60);
    expect([from.ore.blue, top.ore.blue]).toEqual([0, 0]);
    expect(Math.abs(to.ore.blue - low.ore.blue)).toBeLessThanOrEqual(1);
  });
  it('a full or unsuitable branch does not hold up the other', () => {
    const w = empty(), { from, to } = line(w), full = add(w, 'depot', 20, 20, { blue: 100 }), red = add(w, 'depot', 15, 20, {}, 'red');
    lay(w, [20, 10], [20, 20]);
    lay(w, [15, 10], [15, 20]);
    from.ore.blue = 80;
    run(w, 60);
    expect(to.ore.blue + onBelts(w, 'blue')).toBe(80);
    expect(to.ore.blue).toBeGreaterThan(60);
    expect([full.ore.blue, red.ore.blue]).toEqual([100, 0]);
  });
  it('keeps supplying one assembler while the other on the same belt is full', () => {
    const w = empty(), rich = () => { getCore(w).ore.blue = 150; };
    rich();
    const stock = [['plate', 40, 20], ['screw', 20, 10], ['sprocket', 14, 40]].map(([r, x, y]) => add(w, 'depot', x as number, y as number, {}, r as Res));
    const top = add(w, 'assembler', 20, 19, {}, 'sprocket'), low = add(w, 'assembler', 20, 40, {}, 'shell');
    // One belt of plates from the depot. It splits, and the way to the lower one is long, with room for many plates.
    lay(w, [40, 20], [22, 20]); rich(); lay(w, [33, 20], [33, 41], [22, 41]); rich(); lay(w, [20, 10], [20, 19]); lay(w, [14, 41], [20, 41]);
    let made = 0;
    const go = (seconds: number) => { made = 0; for (let t = 0; t < seconds * TICKS_PER_SECOND; t++) { for (const d of stock) d.ore[d.holds] = 100; step(w); made += top.ore.sprocket; top.ore.sprocket = 0; } };
    go(150);
    expect(low.ore.shell).toBe(BUILDINGS.assembler.storage.shell);
    // One every two seconds is as fast as it can go.
    go(100);
    expect(made).toBeGreaterThanOrEqual(49);
    // A game saved while it was starved starts up again.
    top.ore.plate = 0;
    w.belts = w.belts.map((b) => (Math.floor(b.tile / N) === 20 && !b.split ? { ...b, items: [] } : b));
    w.beltRev++;
    go(100);
    expect(made).toBeGreaterThanOrEqual(40);
  });
  // Coils go to an assembler that makes circuits and to Tesla coils further on: one at the end, several that the belt runs on under, or right at the splitter.
  const coils = (arcs: number[], end: number, mixed: boolean) => {
    const w = empty(), rich = () => { getCore(w).ore.blue = 150; };
    w.drones = [];
    const stock = [add(w, 'depot', 50, 10, {}, 'coil'), add(w, 'depot', mixed ? 47 : 10, mixed ? 16 : 25, {}, 'plate')], asm = add(w, 'assembler', 30, 25, {}, 'circuit'), teslas = arcs.map((x) => add(w, 'arc', x, 11));
    rich(); lay(w, [50, 11], [end, 11]); rich(); lay(w, [31, 11], [31, 25]); rich();
    if (mixed) lay(w, [47, 17], [45, 17], [45, 11]); else lay(w, [10, 26], [30, 26]);
    // They fire as fast as they can: four shots, one coil, in 3.2 seconds.
    const go = (seconds: number, fire: boolean) => {
      let made = 0, dry = 0;
      for (let t = 0; t < seconds * TICKS_PER_SECOND; t++) {
        for (const d of stock) d.ore[d.holds] = 100;
        if (fire && t % 64 === 0) for (const a of teslas) { if (a.ammo < 4) dry++; a.ammo = Math.max(0, a.ammo - 4); }
        step(w);
        made += asm.ore.circuit;
        asm.ore.circuit = 0;
      }
      return { made, dry };
    };
    return { w, go, teslas };
  };
  for (const [name, arcs, end] of [['one at the end', [8], 8], ['three the belt runs under', [10, 12, 14], 9], ['one beside the splitter', [29], 29], ['two beside the splitter', [28, 29], 28]] as const) for (const mixed of [false, true]) {
    it(`full Tesla coils do not take the coils from an assembler: ${name}${mixed ? ', with plates on the same belt' : ''}`, () => {
      const { w, go, teslas } = coils([...arcs], end, mixed);
      go(100, false);
      expect(teslas.every((a) => a.ammo >= 21)).toBe(true);
      // One every four seconds is as fast as it can go.
      expect(go(80, false).made).toBeGreaterThanOrEqual(19);
      expect(go(80, true)).toEqual({ made: 20, dry: 0 });
      // A game saved while coils blocked every belt on the way starts up again.
      w.belts = w.belts.map((b) => (Math.floor(b.tile / N) === 11 ? { ...b, items: [{ res: 'coil' as Res, at: 1, from: 0 as Dir }, { res: 'coil' as Res, at: 0.5, from: 0 as Dir }] } : b));
      w.beltRev++;
      go(40, false);
      expect(go(80, false).made).toBeGreaterThanOrEqual(19);
    });
  }
  it('keeps full speed when only one way is open', () => {
    const w = empty(), { from, to } = line(w);
    lay(w, [20, 10], [20, 14]); // leads nowhere
    from.ore.blue = 100;
    run(w, 12);
    const before = to.ore.blue;
    run(w, 8);
    expect((to.ore.blue - before) / 8).toBeGreaterThan(3);
  });
  it('sorts by need: ore to the smelter branch, ammo to the turret branch', () => {
    const w = empty(), core = getCore(w), s = add(w, 'smelter', 45, 36), t = add(w, 'depot', 50, 31, {}, 'ammo');
    core.ore = amounts({ blue: 60, ammo: 30 });
    lay(w, [33, 31], [50, 31]);
    lay(w, [45, 31], [45, 36]);
    run(w, 60);
    expect(t.ore.ammo).toBe(30);
    expect(t.ore.blue).toBe(0);
    expect(s.ore.plate).toBeGreaterThan(5);
  });
  it('becomes a plain belt again when a branch is removed, and survives saving', () => {
    const w = empty();
    line(w); add(w, 'depot', 20, 20);
    lay(w, [20, 10], [20, 20]);
    run(w, 7);
    const copy: World = JSON.parse(JSON.stringify(w));
    run(w, 10); run(copy, 10);
    expect(copy).toEqual(w);
    command(w, { type: 'remove-belts', tiles: Array.from({ length: 9 }, (_, i) => at(20, 11 + i)) });
    expect(beltAt(w, at(20, 10))!.split).toBeUndefined();
    expect(beltAt(w, at(20, 10))!.dir).toBe(0);
  });
});

describe('belt upkeep', () => {
  it('refuses a belt it cannot afford, and returns everything on removal', () => {
    const w = empty();
    getCore(w).ore.blue = 5;
    expect(lay(w, [1, 1], [20, 1])[0].type).toBe('notice');
    expect(w.belts.length).toBe(0);
    getCore(w).ore.blue = 50;
    const a = add(w, 'depot', 10, 10, { blue: 40 });
    add(w, 'depot', 20, 10);
    const all = () => w.buildings.reduce((n, b) => n + b.ore.blue, 0) + onBelts(w, 'blue') + w.belts.length * BELT.cost;
    const before = all();
    lay(w, [11, 10], [20, 10]);
    run(w, 3);
    command(w, { type: 'remove-belts', tiles: wholeLine(w, at(15, 10)) });
    expect(w.belts.length).toBe(0);
    expect(all()).toBe(before);
    expect(a.done).toBe(true);
  });
  it('survives save and load, and upgrades a version 2 save', () => {
    const w = empty();
    add(w, 'depot', 10, 10, { blue: 60 }); add(w, 'depot', 20, 10);
    lay(w, [11, 10], [20, 10]);
    run(w, 3);
    const copy: World = JSON.parse(JSON.stringify(w));
    run(w, 10); run(copy, 10);
    expect(copy).toEqual(w);
    const old: any = JSON.parse(JSON.stringify(createWorld(2)));
    for (const k of ['belts', 'beltRev', 'belted', 'autoLoad']) delete old[k];
    delete old.made; delete old.points; delete old.studied; delete old.research; delete old.autoRepair;
    for (const b of old.buildings) { delete b.good; b.ore = { blue: 40, red: 5 }; }
    Object.assign(old, { version: 2, objective: 7 });
    old.buildings.push({ ...makeBuilding(50, 'turret', 5, 5), done: true, ammo: 40 });
    const m = migrate(old)!;
    run(m, 5);
    expect(m).toMatchObject({ version: WORLD_VERSION, objective: 8, autoLoad: true });
    expect(getCore(m).ore).toMatchObject({ red: 5, plate: 0, ammo: 0 });
    expect(m.buildings[1].ammo).toBeLessThanOrEqual(BUILDINGS.turret.turret!.maxShots);
  });
});

describe('automatic loading', () => {
  it('fills turrets with idle drones, borrows miners when low, and sends them back', () => {
    const w = empty(), t = add(w, 'turret', 38, 32), far = add(w, 'turret', 25, 32);
    for (let x = 40; x < 44; x++) w.ore[at(x, 40)] = w.oreMax[at(x, 40)] = 500;
    command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'ore', tile: at(41, 40) } });
    run(w, 30);
    expect(t.ammo + far.ammo).toBe(0);
    command(w, { type: 'auto-load', on: true });
    run(w, 60);
    expect(t.ammo).toBeGreaterThanOrEqual(16);
    expect(far.ammo).toBeGreaterThanOrEqual(16);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'ground', x: 32, y: 36 } });
    run(w, 40);
    expect([t.ammo, far.ammo].every((a) => a >= 25)).toBe(true);
  });
});
