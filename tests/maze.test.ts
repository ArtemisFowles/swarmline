import { describe, expect, it } from 'vitest';
import { BASIN, SIEGE, SPOTS, WALL, type Aim, type BuildingType } from '../src/sim/data';
import { MAZE, cellAt, middleOf, route, routeLength, wallAt, whyNot } from '../src/sim/maze';
import { reach, shotDamage, shotTicks } from '../src/sim/research';
import { canBuildTower, createSiege, onPad } from '../src/sim/siege';
import { makeEnemy } from '../src/sim/combat';
import { command, step } from '../src/sim/sim';
import { centre, migrate, type World } from '../src/sim/world';
import { playMaze } from './siegeRobot';

const MIX: BuildingType[] = ['turret', 'turret', 'turret', 'heavy', 'frost', 'heavy', 'venom', 'arc', 'mortar', 'heavy', 'beacon', 'arc', 'laser', 'heavy', 'flame', 'arc', 'laser', 'venom'];
const N = MAZE.side;
const basin = (seed = 11) => { const w = createSiege('maze', seed); w.siege!.cash = 10000; return w; };
const build = (w: World, building: BuildingType, cell: number) => { const ev = command(w, { type: 'place', building, ...onPad(building, middleOf(cell)), drones: [] }); return { ev, b: wallAt(w, cell) }; };
const free = (w: World) => Array.from({ length: N * N }, (_, c) => c).filter((c) => { const at = onPad('turret', middleOf(c)); return canBuildTower(w, 'turret', at.x, at.y); });

describe('the basin', () => {
  it('is different every time, and always has a way through', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 150; seed++) {
      const w = createSiege('maze', seed), m = w.siege!.maze!, a = middleOf(m.start), b = middleOf(m.end);
      expect(m.rocks.length).toBeGreaterThanOrEqual(50);
      expect(m.rocks.length).toBeLessThanOrEqual(60);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(MAZE.apart * MAZE.cell - 0.01);
      expect(centre(w.buildings[0])).toEqual(b);
      expect(m.spots.length).toBe(MAZE.spots);
      for (const s of m.spots) expect(m.rocks.includes(s.cell) || s.cell === m.start || s.cell === m.end).toBe(false);
      const way = route(w);
      expect([way[0], way[way.length - 1]]).toEqual([m.start, m.end]);
      expect(way.some((c) => m.rocks.includes(c))).toBe(false);
      seen.add(`${m.start},${m.end}`);
    }
    expect(seen.size).toBeGreaterThan(100);
  });

  it('lets walls make the way longer, but never closes it', () => {
    const w = basin(), before = routeLength(w), start = w.siege!.maze!.start;
    let refused = 0;
    // Wall off whatever square the way goes through, over and over.
    for (let k = 0; k < 300; k++) {
      const way = route(w), cell = way.slice(1, -1).find((c) => !whyNot(w, 'block', onPad('block', middleOf(c)).x, onPad('block', middleOf(c)).y));
      if (cell === undefined) { refused++; break; }
      build(w, 'block', cell);
      expect(route(w).length).toBeGreaterThan(0);
    }
    expect(refused).toBe(1);
    expect(routeLength(w)).toBeGreaterThan(before * 1.3);
    const shut = route(w)[1], at = onPad('block', middleOf(shut)), cash = w.siege!.cash;
    expect(whyNot(w, 'block', at.x, at.y)).toMatch(/close the last way/);
    expect(build(w, 'block', shut).ev).toEqual([{ type: 'notice', text: 'That would close the last way to the Core' }]);
    expect(build(w, 'block', start).b).toBeUndefined();
    expect(w.siege!.cash).toBe(cash);
  });

  it('sells walls cheaply, and lets a turret take the place of one', () => {
    const w = basin(), cell = free(w)[40], cash = w.siege!.cash;
    build(w, 'block', cell);
    expect(w.siege!.cash).toBe(cash - WALL.cost);
    const way = route(w);
    expect(build(w, 'mortar', cell).b!.type).toBe('mortar');
    // The wall is taken back at its full price.
    expect(w.siege!.cash).toBe(cash - 150);
    expect(route(w)).toEqual(way);
    expect(build(w, 'turret', cell).b!.type).toBe('mortar');
    command(w, { type: 'demolish', id: wallAt(w, cell)!.id });
    expect(wallAt(w, cell)).toBeUndefined();
  });

  it('makes turrets better on special squares', () => {
    const w = basin(), plain = build(w, 'turret', free(w).find((c) => !w.siege!.maze!.spots.some((s) => s.cell === c))!).b!;
    const on = Object.fromEntries((['range', 'power', 'rate', 'learn'] as const).map((k) => [k, build(w, 'turret', w.siege!.maze!.spots.find((s) => s.kind === k)!.cell).b!]));
    expect(reach(w, on.range) / reach(w, plain)).toBeCloseTo(1 + SPOTS.range.gain);
    expect(shotDamage(w, on.power) / shotDamage(w, plain)).toBeCloseTo(1 + SPOTS.power.gain);
    expect(shotTicks(w, plain) / shotTicks(w, on.rate)).toBeCloseTo(1 + SPOTS.rate.gain);
    const c = centre(on.learn), e = makeEnemy(w, 'crawler', c.x + 2, c.y);
    Object.assign(e, { hp: 1, max: 1, wave: 1, side: 0 });
    w.enemies = [e];
    w.nextWave = 1e9;
    w.buildings = w.buildings.filter((b) => b.type === 'core' || b === on.learn);
    for (let k = 0; k < 40 && !w.kills; k++) step(w);
    expect([w.kills, on.learn.kills]).toEqual([1, 2]);
  });

  it('keeps creatures out of walls and rocks, even when the way changes under them', () => {
    const w = basin(33), m = w.siege!.maze!;
    w.siege!.lives = 1e6;
    w.nextWave = 1;
    let built = 0;
    for (let k = 0; k < 6000; k++) {
      step(w);
      // Every so often something is built in the way, or sold.
      if (k < 2000 && k % 20 === 0) for (const c of route(w).slice(2)) if (canBuildTower(w, 'block', onPad('block', middleOf(c)).x, onPad('block', middleOf(c)).y)) { build(w, 'block', c); built++; break; }
      if (k % 170 === 0) { const b = w.buildings.find((o) => o.type === 'block'); if (b) command(w, { type: 'demolish', id: b.id }); }
      for (const e of w.enemies) { const c = cellAt(e.x, e.y); expect(m.rocks.includes(c) || !!wallAt(w, c), `tick ${k}`).toBe(false); }
    }
    expect(built).toBeGreaterThan(50);
    expect(1e6 - w.siege!.lives).toBeGreaterThan(5);
  });

  it('survives being saved and loaded', () => {
    const { w } = playMaze(33, MIX, { waves: 5 }), copy = migrate(JSON.parse(JSON.stringify(w)))!;
    for (let k = 0; k < 400; k++) { step(w); step(copy); }
    expect([copy.kills, copy.siege!.cash, copy.enemies.map((e) => [e.x, e.y])]).toEqual([w.kills, w.siege!.cash, w.enemies.map((e) => [e.x, e.y])]);
  });

  it('gives time to build first, and takes a good maze to win', () => {
    expect(createSiege('maze', 5).nextWave).toBe(BASIN.firstSeconds * 20);
    const good = playMaze(33, MIX, { relic: 'overdrive' }).w, none = playMaze(33, MIX, { rows: 0, relic: 'overdrive' }).w;
    expect([good.cleared, good.lost]).toEqual([SIEGE.waves, false]);
    expect(none.lost).toBe(true);
  }, 20000);
});

describe('what a turret goes for', () => {
  it('can be chosen', () => {
    const w = basin(), cell = free(w).find((c) => !w.siege!.maze!.spots.some((s) => s.cell === c) && c % N > 5 && c % N < 14)!, gun = build(w, 'heavy', cell).b!, c = centre(gun);
    w.nextWave = 1e9;
    const at = (type: 'crawler' | 'runner' | 'brute', dx: number, hp: number) => Object.assign(makeEnemy(w, type, c.x + dx, c.y), { hp, max: 1e6, wave: 1, side: 0 });
    // Three beside the turret, all in reach: how far along they are only depends on where they stand.
    const slow = at('brute', 2.2, 900), quick = at('runner', -2.2, 500), tough = at('crawler', 0.1, 5000);
    const all = [slow, quick, tough];
    const left = (e: (typeof all)[number]) => { const m = middleOf(w.siege!.maze!.end); return Math.hypot(e.x - m.x, e.y - m.y); };
    const first = (aim?: Aim) => {
      if (aim) command(w, { type: 'aim', id: gun.id, aim });
      const copy = JSON.parse(JSON.stringify(w)) as World;
      for (let k = 0; k < 30; k++) { const shot = step(copy).find((o) => o.type === 'shot'); if (shot?.type === 'shot') return shot.enemy; }
      return undefined;
    };
    w.buildings = w.buildings.filter((b) => b.type === 'core' || b === gun);
    // Off the turret's own square, so that nobody stands inside it.
    tough.x = c.x + 2.4; tough.y = c.y - 0.6;
    w.enemies = all;
    expect(first('strong')).toBe(tough.id);
    expect(first('weak')).toBe(quick.id);
    expect(first('fast')).toBe(quick.id);
    expect(first('slow')).toBe(slow.id);
    const ahead = first('first'), behind = first('last');
    expect(ahead).not.toBe(behind);
    expect(left(all.find((e) => e.id === ahead)!)).toBeLessThan(left(all.find((e) => e.id === behind)!));
  });
});
