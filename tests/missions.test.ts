import { describe, expect, it } from 'vitest';
import { loadProgress, onClock, record, starsOf, weekSeed } from '../src/progress';
import { PARTS } from '../src/sim/data';
import { MISSIONS, missionOf, startMission } from '../src/sim/missions';
import { ORDER, goalsOf } from '../src/sim/objectives';
import { UPGRADES, partOf, stateOf, unlocked } from '../src/sim/research';
import { canPlace, command, getCore, step } from '../src/sim/sim';
import { createWorld, makeBuilding, type World } from '../src/sim/world';
import { playMission } from './robot';

const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * 20; i++) step(w); };
const add = (w: World, type: Parameters<typeof makeBuilding>[1], x: number, y: number) => { const b = makeBuilding(w.nextId++, type, x, y); b.done = true; w.buildings.push(b); return b; };
const calm = (w: World) => { w.nextWave = 1e9; return w; };

describe('story missions', () => {
  // Minutes the robot may take. A person reading along will need a little longer.
  const span = { touchdown: [6, 12], seam: [9, 15], fire: [8, 18], trail: [11, 20], quiet: [12, 24], landing: [18, 38] };
  for (const m of MISSIONS) {
    it(`${m.name}: can be won, in about the planned time`, () => {
      // The robot plays the last missions on a knife's edge, where a tick more or less decides it. Winnable means that one of a few tries wins.
      let { w, log, minutes } = playMission(m.id);
      for (let late = 7; late <= 35 && w.finishedTick === null; late += 7) ({ w, log, minutes } = playMission(m.id, { late }));
      expect(w.finishedTick, log.join('\n')).not.toBeNull();
      expect(minutes, log.join('\n')).toBeGreaterThan(span[m.id][0]);
      expect(minutes, log.join('\n')).toBeLessThan(span[m.id][1]);
    }, 100000);
    it(`${m.name}: is lost by doing nothing`, () => {
      const w = startMission(m.id);
      for (let s = 0; s < 1500 && !w.lost; s++) run(w, 1);
      expect(w.lost).toBe(true);
    }, 30000);
  }
  it('play out the same from a saved game', () => {
    const a = startMission('landing');
    run(a, 200);
    const b = JSON.parse(JSON.stringify(a)) as World;
    run(a, 200);
    run(b, 200);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
  it('need two drones to lift the supply pod, which holds two more', () => {
    const w = calm(startMission('touchdown')), item = w.mission!.items[0], [a, b] = w.drones;
    command(w, { type: 'order', drones: [a.id], target: { kind: 'item', id: item.id } });
    run(w, 40);
    expect([item.x, item.y]).toEqual([50, 15]);
    command(w, { type: 'order', drones: [b.id], target: { kind: 'item', id: item.id } });
    run(w, 80);
    expect(w.mission!.items.length).toBe(0);
    expect(w.drones.length).toBe(4);
  });
  it('make the special part in the workshop, and keep its place free', () => {
    const w = calm(startMission('fire')), at = missionOf(w)!.spots!.drill!;
    expect(canPlace(w, 'depot', at.x, at.y)).toBe(false);
    const shop = add(w, 'workshop', 20, 38);
    for (const [r, n] of PARTS.drill.needs) shop.ore[r] = n;
    run(w, PARTS.drill.seconds + 2);
    expect(w.mission!.items.map((i) => i.what)).toEqual(['drill']);
    command(w, { type: 'order', drones: w.drones.slice(0, 4).map((d) => d.id), target: { kind: 'item', id: w.mission!.items[0].id } });
    run(w, 60);
    expect(w.buildings.find((b) => b.type === 'drill')).toMatchObject({ x: at.x, y: at.y, done: true });
    expect(w.mission!.ran).toBeGreaterThan(0);
  });
  it('stop the resonator while something is mined near it', () => {
    const w = calm(startMission('quiet')), at = missionOf(w)!.spots!.resonator!;
    add(w, 'resonator', at.x, at.y);
    w.mission!.flags.resonator = 1;
    run(w, 5);
    const before = w.mission!.ran, tile = w.ore.findIndex((o, i) => o > 0 && Math.hypot((i % 64) - at.x, Math.floor(i / 64) - at.y) < 10);
    expect(before).toBeGreaterThan(90);
    const d = w.drones[0];
    d.x = (tile % 64) + 0.5; d.y = Math.floor(tile / 64) + 0.5;
    command(w, { type: 'order', drones: [d.id], target: { kind: 'ore', tile } });
    run(w, 1.5);
    const quietTicks = w.mission!.ran - before;
    expect(quietTicks).toBeLessThan(20);
  });
  it('let belts run past crystals near the resonator', () => {
    const w = calm(startMission('quiet')), at = missionOf(w)!.spots!.resonator!;
    const tile = w.ore.findIndex((o, i) => o > 0 && !w.red[i] && w.ore[i + 1] > 0 && Math.hypot((i % 64) - at.x, Math.floor(i / 64) - at.y) < 11);
    w.belts = [0, 1].map((k) => ({ tile: tile + k, dir: 0, items: [] }));
    w.beltRev++;
    add(w, 'turret', (tile % 64) + 2, Math.floor(tile / 64)).ammo = 0;
    add(w, 'resonator', at.x, at.y);
    w.mission!.flags.resonator = 1;
    w.drones = [];
    run(w, 10);
    expect(w.mission!.ran).toBeGreaterThan(195);
  });
  it('all start with the same tree, with nothing done and the first column open', () => {
    for (const w of [...MISSIONS.map((m) => startMission(m.id)), createWorld(1), createWorld(1, 'weekly')]) {
      expect([w.queue, w.research]).toEqual([[], []]);
      expect(UPGRADES.filter((u) => stateOf(w, u) === 'open').map((u) => u.id)).toEqual(['drills', 'belts1', 'shield', 'magazines', 'damage1']);
    }
  });
  it('have verdanite for the whole tree in the last one, and in every other game', () => {
    const shut = (w: World) => UPGRADES.filter((u) => partOf(w, u) && stateOf(w, u) === 'never').length;
    expect([shut(startMission('landing')), shut(createWorld(1)), shut(createWorld(1, 'endless'))]).toEqual([0, 0, 0]);
    expect(shut(startMission('trail'))).toBeGreaterThan(3);
  });
  it('give a finished technology for each survey station', () => {
    const w = calm(startMission('trail'));
    add(w, 'lab', 34, 50);
    command(w, { type: 'research', id: 'rapid' });
    add(w, 'depot', 12, 28); add(w, 'turret', 12, 25);
    run(w, 1);
    expect([w.research, w.queue]).toEqual([['magazines'], ['rapid']]);
  });
  it('open up buildings step by step', () => {
    expect(unlocked(startMission('touchdown'), 'smelter')).toBe(false);
    expect(unlocked(startMission('touchdown'), 'turret')).toBe(true);
    expect(unlocked(startMission('fire'), 'workshop')).toBe(true);
    expect(unlocked(createWorld(1), 'workshop')).toBe(false);
  });
});

describe('scored games', () => {
  it('are won or lost by their own rules', () => {
    const order = calm(createWorld(3, 'order'));
    order.tally!.cell = ORDER.count;
    step(order);
    expect(order.finishedTick).not.toBeNull();
    const rush = calm(createWorld(3, 'rush'));
    rush.cleared = 10;
    step(rush);
    expect(rush.finishedTick).not.toBeNull();
    const endless = calm(createWorld(3, 'endless'));
    endless.cleared = 30;
    step(endless);
    expect(endless.finishedTick).toBeNull();
    expect(goalsOf(endless)[endless.objective].goal).toBe(35);
  });
  it('do not allow choosing or calling up creatures', () => {
    const w = createWorld(3, 'weekly');
    command(w, { type: 'send-enemy', enemy: 'crawler' });
    command(w, { type: 'use-enemy', enemy: 'runner', on: false });
    expect(w.enemies.length + w.leftOut.length).toBe(0);
  });
  it('keep the best score, counting up or down as fits', () => {
    const p = loadProgress(), w = (mode: 'endless' | 'rush', cleared: number, finishedTick: number | null) => ({ ...createWorld(1, mode), cleared, finishedTick });
    expect(record(p, w('endless', 8, null))).toBe(true);
    expect(record(p, w('endless', 5, null))).toBe(false);
    expect(p.best.endless!.score).toBe(8);
    expect(record(p, w('rush', 4, null))).toBe(false);
    expect(record(p, w('rush', 10, 9000))).toBe(true);
    expect(record(p, w('rush', 10, 8000))).toBe(true);
    expect(p.best.rush!.score).toBe(8000);
    expect([onClock('rush'), onClock('weekly')]).toEqual([true, false]);
  });
  it('change the weekly map on Mondays', () => {
    const sunday = Date.UTC(2027, 0, 3, 23, 59), monday = Date.UTC(2027, 0, 4);
    expect(weekSeed(monday)).toBe(weekSeed(sunday) + 1);
    expect(weekSeed(monday + 6.9 * 864e5)).toBe(weekSeed(monday));
  });
  it('remember the stars from every attempt', () => {
    const p = loadProgress(), w = startMission('touchdown');
    w.finishedTick = 9000;
    w.mission!.losses = 1;
    w.mission!.flags.pod = 100;
    record(p, w);
    expect(starsOf(p, 'touchdown')).toBe(2);
    w.mission!.losses = 0;
    w.mission!.flags.pod = 99999;
    record(p, w);
    expect(starsOf(p, 'touchdown')).toBe(3);
    expect(getCore(w).hp).toBeGreaterThan(0);
  });
});
