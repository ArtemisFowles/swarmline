import { describe, expect, it } from 'vitest';
import { BASIN, MEDALS, SPOTS, WALL, type Aim, type BuildingType } from '../src/sim/data';
import { locked, MAZE, cellAt, fromEdge, leftToGo, middleOf, portalAt, route, routeLength, stretches, wallAt, whyNot } from '../src/sim/maze';
import { reach, shotDamage, shotTicks } from '../src/sim/research';
import { won } from '../src/sim/objectives';
import { scoreOf, siegeMix, canBuildTower, createSiege, onPad } from '../src/sim/siege';
import { makeEnemy } from '../src/sim/combat';
import { command, step } from '../src/sim/sim';
import { centre, migrate, type World } from '../src/sim/world';
import { readSeed, record, type Progress } from '../src/progress';
import { playMaze } from './siegeRobot';

const MIX: BuildingType[] = ['turret', 'turret', 'turret', 'heavy', 'frost', 'heavy', 'venom', 'arc', 'mortar', 'heavy', 'beacon', 'arc', 'laser', 'heavy', 'flame', 'arc', 'laser', 'venom'];
const N = MAZE.side;
const basin = (seed = 11) => { const w = createSiege('maze', seed); w.siege!.cash = 10000; return w; };
const build = (w: World, building: BuildingType, cell: number) => { const ev = command(w, { type: 'place', building, ...onPad(building, middleOf(cell)), drones: [] }); return { ev, b: wallAt(w, cell) }; };
const free = (w: World) => Array.from({ length: N * N }, (_, c) => c).filter((c) => { const at = onPad('turret', middleOf(c)); return canBuildTower(w, 'turret', at.x, at.y); });

describe('the basin', () => {
  it('is different every time, and always has a way through', () => {
    const seen = new Set<string>(), pairs = new Set<number>();
    for (let seed = 1; seed <= 150; seed++) {
      const w = createSiege('maze', seed), m = w.siege!.maze!, a = middleOf(m.start), b = middleOf(m.end);
      expect(m.rocks.length).toBeGreaterThanOrEqual(50);
      expect(m.rocks.length).toBeLessThanOrEqual(60);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(MAZE.apart * MAZE.cell - 0.01);
      expect(centre(w.buildings[0])).toEqual(b);
      expect(m.spots.length).toBe(MAZE.spots);
      for (const s of m.spots) expect(m.rocks.includes(s.cell) || s.cell === m.start || s.cell === m.end).toBe(false);
      // Nothing to put a turret on along the edge.
      for (const s of m.spots) expect(fromEdge(s.cell)).toBeGreaterThanOrEqual(2);
      const doors = m.portals!.flat(), taken = [m.start, m.end, ...m.rocks, ...m.spots.map((s) => s.cell)];
      pairs.add(m.portals!.length);
      expect(new Set(doors).size).toBe(doors.length);
      expect(doors.some((c) => taken.includes(c))).toBe(false);
      const way = route(w);
      expect([way[0], way[way.length - 1]]).toEqual([m.start, m.end]);
      expect(way.some((c) => m.rocks.includes(c))).toBe(false);
      seen.add(`${m.start},${m.end}`);
    }
    expect(seen.size).toBeGreaterThan(100);
    expect([...pairs].sort()).toEqual([1, 2, 3]);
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

  it('keeps creatures out of walls and rocks', () => {
    const { w } = playMaze(33, MIX, { waves: 3 }), m = w.siege!.maze!;
    const seen = new Set<number>();
    w.buildings = w.buildings.filter((b) => b.type === 'core' || b.type === 'block');
    m.rev++;
    w.nextWave = w.tick;
    for (let k = 0; k < 5000; k++) {
      step(w);
      for (const e of w.enemies) { seen.add(e.id); const c = cellAt(e.x, e.y); expect(m.rocks.includes(c) || !!wallAt(w, c), `tick ${k}`).toBe(false); }
    }
    // They all get through.
    expect(seen.size - w.enemies.length).toBeGreaterThan(5);
  });

  it('sends creatures through each portal once, and then lets them walk over it', () => {
    const w = basin(33), m = w.siege!.maze!;
    m.portals = [];
    m.rev++;
    // One portal right on the way, close to the Core, and the other close to the start.
    const way = route(w), near = way[3], late = way[way.length - 5], plain = routeLength(w);
    m.spots = [];
    m.portals = [[late, near]];
    m.rev++;
    // It first meets the one near the start, is thrown forward, and never sees the start again.
    expect(stretches(w).length).toBe(2);
    expect(routeLength(w)).toBeLessThan(plain);
    // With the first one out of the way it is thrown back, and then walks over both as if they were not there.
    const back = free(w).find((c) => !way.includes(c) && Math.abs((c % N) - (near % N)) <= 3 && Math.abs(Math.floor(c / N) - Math.floor(near / N)) <= 3)!;
    m.portals = [[late, back]];
    m.rev++;
    const e = Object.assign(makeEnemy(w, 'runner', middleOf(m.start).x, middleOf(m.start).y), { hp: 1e9, max: 1e9, wave: 1, side: 0 });
    w.enemies = [e];
    w.nextWave = 1e9;
    const planned = routeLength(w), before = leftToGo(w, e);
    expect(before).toBeCloseTo(planned, 0);
    const went: number[] = [];
    let walked = 0, last = before;
    for (let k = 0; k < 4000 && w.enemies.length; k++) {
      const x = e.x, y = e.y, ev = step(w), hop = ev.find((o) => o.type === 'ported');
      if (hop?.type === 'ported') { went.push(cellAt(hop.x, hop.y)); expect([hop.toX, hop.toY]).toEqual([e.x, e.y]); }
      else walked += Math.hypot(e.x - x, e.y - y);
      if (w.enemies.length) { const now = leftToGo(w, e); expect(now, `tick ${k}`).toBeLessThanOrEqual(last + 1e-6); last = now; }
    }
    expect(w.enemies.length).toBe(0);
    expect(new Set(went).size).toBe(went.length);
    expect(went.length).toBe(stretches(w).length - 1);
    expect(went).toContain(late);
    expect(walked).toBeGreaterThan(planned * 0.8);
  });

  it('never lets anything be built on a portal, or seal one off', () => {
    for (let seed = 1; seed < 12; seed++) {
      const w = basin(seed), m = w.siege!.maze!, door = m.portals![0][0], at = onPad('block', middleOf(door));
      expect(whyNot(w, 'block', at.x, at.y)).toBe('A portal is here');
      expect(build(w, 'turret', door).b).toBeUndefined();
      let sealed = '';
      for (const c of [door - N, door + N, door - 1, door + 1, door - N - 1, door - N + 1, door + N - 1, door + N + 1]) { const p = onPad('block', middleOf(c)); sealed ||= /seal|close/.exec(whyNot(w, 'block', p.x, p.y) ?? '')?.[0] ?? ''; build(w, 'block', c); }
      expect(sealed).not.toBe('');
      expect(portalAt(m, door)!.exit).toBe(m.portals![0][1]);
      expect(route(w).length).toBeGreaterThan(0);
    }
  });

  it('takes walls but buys none back while a wave is out, and only then counts down to the next', () => {
    const w = basin(), cells = free(w), on = cells[40], open = cells[60];
    build(w, 'block', on);
    w.nextWave = w.tick;
    step(w); step(w);
    expect([w.wave, locked(w)]).toEqual([1, true]);
    expect(build(w, 'block', open).b!.type).toBe('block');
    // The usual rules still hold: never where a creature stands.
    const at = cells.find((c) => c !== on && c !== open)!, foe = makeEnemy(w, 'crawler', middleOf(at).x, middleOf(at).y);
    w.enemies.push(foe);
    expect(whyNot(w, 'block', middleOf(at).x - 0.5, middleOf(at).y - 0.5)).not.toBeNull();
    w.enemies.pop();
    const cash = w.siege!.cash;
    command(w, { type: 'demolish', id: wallAt(w, on)!.id });
    command(w, { type: 'call-wave' });
    expect([wallAt(w, on)!.type, w.siege!.cash]).toEqual(['block', cash]);
    // A turret in place of a wall changes nothing about the way.
    expect(build(w, 'heavy', on).b!.type).toBe('heavy');
    // One that never dies keeps the next wave away.
    w.siege!.queue = [];
    w.enemies = [Object.assign(makeEnemy(w, 'crawler', middleOf(w.siege!.maze!.start).x, middleOf(w.siege!.maze!.start).y), { hp: 1e9, max: 1e9, wave: 1, side: 0 })];
    for (let k = 0; k < 60; k++) step(w);
    expect(w.wave).toBe(1);
    w.enemies = [];
    for (let k = 0; k < BASIN.pause * 20 - 3; k++) step(w);
    expect([w.wave, locked(w)]).toEqual([1, false]);
    command(w, { type: 'demolish', id: wallAt(w, open)!.id });
    expect(wallAt(w, open)).toBeUndefined();
    for (let k = 0; k < 6; k++) step(w);
    expect(w.wave).toBe(2);
  });

  it('survives being saved and loaded', () => {
    const { w } = playMaze(33, MIX, { waves: 5 }), copy = migrate(JSON.parse(JSON.stringify(w)))!;
    for (let k = 0; k < 400; k++) { step(w); step(copy); }
    expect([copy.kills, copy.siege!.cash, copy.enemies.map((e) => [e.x, e.y])]).toEqual([w.kills, w.siege!.cash, w.enemies.map((e) => [e.x, e.y])]);
  });

  it('brings whatever is killed straight back, and counts the damage', () => {
    const w = basin(), cell = free(w).find((c) => c % N > 5 && c % N < 14)!, gun = build(w, 'heavy', cell).b!, c = centre(gun);
    w.nextWave = 1e9;
    const cash = w.siege!.cash, bug = Object.assign(makeEnemy(w, 'splitter', c.x + 2.4, c.y), { hp: 20, max: 20, wave: 1, side: 0 });
    let pops = 0, was = { x: bug.x, y: bug.y };
    for (let k = 0; k < 20 && !pops; k++) {
      for (const e of step(w)) if (e.type === 'killed') { pops++; expect([e.id, e.back]).toEqual([bug.id, true]); }
      // It never jumps, and it never splits.
      expect(Math.hypot(bug.x - was.x, bug.y - was.y)).toBeLessThan(0.6);
      was = { x: bug.x, y: bug.y };
    }
    expect([pops, bug.hp, w.enemies.length, w.kills]).toEqual([1, 20, 1, 1]);
    expect(w.siege!.cash).toBeGreaterThan(cash);
    expect(scoreOf(w)).toBe(20 + BASIN.kill);
  });

  it('makes the same game from the same seed, and keeps a best score for each', () => {
    const play = () => playMaze(4711, MIX, { waves: 3 }).w, a = play();
    expect(JSON.stringify(play())).toBe(JSON.stringify(a));
    const p: Progress = { missions: {}, best: {} };
    record(p, a);
    expect(p.basins).toEqual({ 4711: scoreOf(a) });
    a.siege!.dealt = 0; a.kills = 1;
    record(p, a);
    expect(p.basins![4711]).toBeGreaterThan(scoreOf(a));
  });

  it('finds a seed in what somebody pastes', () => {
    for (const t of ['482913', ' 482913 ', '#482913', 'Seed: 482913', 'I got 420,762 points in Swarmline, The Basin, seed 482913. Can you beat that?', 'I got 1.25 million points in Swarmline, The Basin, seed 482913.']) expect(readSeed(t), t).toBe(482913);
    for (const t of ['', 'hello', '0', '1000001', '12 34']) expect(readSeed(t), t).toBeNull();
  });

  it('has no warden and no swarm heart, not even in a game from when it did', () => {
    const w = basin();
    for (let wave = 1; wave <= BASIN.waves; wave++) expect(siegeMix(w, wave).some((m) => m.type === 'warden'), `${wave}`).toBe(false);
    const old = basin(), s = old.siege!;
    s.offer = ['march', 'toxic', 'bonds', 'freeze'];
    s.hearts = 1;
    s.relic = 'march';
    old.nextWave = 1e9;
    old.enemies.push(makeEnemy(old, 'warden', 10, 10));
    step(old);
    expect([s.hearts, s.relic, old.enemies.length]).toEqual([0, undefined, 0]);
    s.hearts = 1;
    command(old, { type: 'relic', relic: 'longshot' });
    expect(s.relic).toBeUndefined();
  });

  it('is a trial of twenty waves that nobody can lose, and rewards the better maze', () => {
    expect(createSiege('maze', 5).nextWave).toBe(BASIN.firstSeconds * 20);
    const good = playMaze(5, MIX, { rows: 0, think: true }).w, none = playMaze(5, MIX, { rows: 0 }).w, idle = createSiege('maze', 5);
    for (const w of [good, none]) expect([w.cleared, w.lost, won(w)]).toEqual([BASIN.waves, false, true]);
    expect(scoreOf(good)).toBeGreaterThan(scoreOf(none) * 2);
    expect(scoreOf(good)).toBeGreaterThan(MEDALS[0].score);
    // Without a single turret it still runs its course, and then stops.
    while (idle.cleared < BASIN.waves && idle.tick < 1e5) step(idle);
    for (let k = 0; k < 2000; k++) step(idle);
    expect([idle.wave, idle.lost, scoreOf(idle), idle.enemies.length]).toEqual([BASIN.waves, false, 0, 0]);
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
