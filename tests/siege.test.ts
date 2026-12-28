import { describe, expect, it } from 'vitest';
import { FOES, GOODS, MATCH, RANKS, SIEGE, TOWERS, TOWER_TYPES, upgradesFor, type BuildingType } from '../src/sim/data';
import { makeEnemy, waveMix } from '../src/sim/combat';
import { reach, shotDamage, shotTicks } from '../src/sim/research';
import { CHOKE, SIEGE_MAPS, canRank, createSiege, goodPrice, groundOf, isHigh, laneLength, sellPrice, squeeze } from '../src/sim/siege';
import { canPlace, command, step } from '../src/sim/sim';
import { migrate, type World } from '../src/sim/world';
import { playSiege, spot } from './siegeRobot';

const MIX: BuildingType[] = ['turret', 'turret', 'turret', 'heavy', 'frost', 'heavy', 'venom', 'arc', 'mortar', 'heavy', 'beacon', 'arc', 'laser', 'heavy', 'flame', 'arc', 'laser', 'venom'];
const rich = (id: 'switchback' | 'fork' | 'crossfire' = 'switchback') => { const w = createSiege(id); w.siege!.cash = 10000; return w; };
const buy = (w: World, building: BuildingType) => { command(w, { type: 'place', building, ...spot(w, building)!, drones: [] }); return w.buildings[w.buildings.length - 1]; };

describe('tower defense', () => {
  for (const m of SIEGE_MAPS) it(`${m.name}: every lane leads to the Core, and every turret fits beside it`, () => {
    const w = rich(m.id), g = groundOf(m, w.size);
    g.lanes.forEach((l, k) => {
      expect(laneLength(w, k)).toBeGreaterThan(80);
      expect(Math.hypot(l[l.length - 1].x - m.core.x, l[l.length - 1].y - m.core.y)).toBeLessThan(3);
      for (const p of l.slice(0, -8)) { const t = Math.floor(p.y) * w.size + Math.floor(p.x); expect(isHigh(w, t) || !!w.rocks[t]).toBe(false); }
    });
    for (const c of m.chokes) expect(squeeze(m, c.x, c.y)).toBe(CHOKE.width);
    for (const t of TOWER_TYPES) expect(buy(w, t).type).toBe(t);
  });

  it('builds at once, for credits, and only on free high ground', () => {
    const w = createSiege('switchback'), at = spot(w, 'turret')!, cash = w.siege!.cash;
    const ev = command(w, { type: 'place', building: 'turret', x: 20, y: 13, drones: [] });
    expect([ev[0].type, w.buildings.length]).toEqual(['notice', 1]);
    command(w, { type: 'place', building: 'turret', ...at, drones: [] });
    expect([w.buildings[1].done, w.siege!.cash]).toEqual([true, cash - TOWERS.turret!.cost]);
    command(w, { type: 'place', building: 'turret', ...at, drones: [] });
    command(w, { type: 'place', building: 'laser', ...spot(w, 'laser')!, drones: [] });
    expect(w.buildings.length).toBe(2);
    command(w, { type: 'demolish', id: w.buildings[1].id });
    expect(w.siege!.cash).toBe(cash - TOWERS.turret!.cost + sellPrice('turret'));
    expect(sellPrice('heavy')).toBe(90);
    command(w, { type: 'demolish', id: w.buildings[0].id });
    expect(w.buildings.length).toBe(1);
  });

  it('pays for kills, and takes lives for whatever gets through', () => {
    const w = createSiege('switchback');
    buy(w, 'turret');
    const cash = w.siege!.cash;
    w.nextWave = 0;
    for (let k = 0; k < 800; k++) step(w);
    expect(w.kills).toBeGreaterThan(0);
    expect(w.siege!.cash).toBeGreaterThan(cash);
    const idle = playSiege('switchback', MIX, { most: 0 }).w;
    expect([idle.lost, idle.siege!.lives]).toEqual([true, 0]);
  });

  it('pays for calling a wave early, once', () => {
    const w = createSiege('fork'), cash = w.siege!.cash;
    command(w, { type: 'call-wave' });
    command(w, { type: 'call-wave' });
    expect(w.siege!.cash).toBe(cash + SIEGE.firstSeconds);
    step(w);
    expect(w.wave).toBe(1);
  });

  it('gives a choice of upgrade after enough kills', () => {
    const w = rich(), b = buy(w, 'heavy'), before = [shotDamage(w, b), shotTicks(w, b), reach(w, b)];
    command(w, { type: 'upgrade', id: b.id, pick: 'power' });
    expect(b.ups).toBeUndefined();
    b.kills = RANKS.kills[1];
    for (const pick of ['power', 'range', 'rate'] as const) command(w, { type: 'upgrade', id: b.id, pick });
    // Enough kills for two ranks, not three.
    expect(b.ups).toEqual(['power', 'range']);
    expect(canRank(b)).toBe(false);
    b.kills = RANKS.kills[2];
    command(w, { type: 'upgrade', id: b.id, pick: 'rate' });
    expect(shotDamage(w, b)).toBeCloseTo(before[0] * 1.1);
    expect(shotTicks(w, b)).toBeCloseTo(before[1] / 1.3);
    expect(reach(w, b)).toBeCloseTo(before[2] * 1.1);
    // Ranks take ever more kills and give ever more. What each one gave stays with it.
    expect(RANKS.kills).toEqual([10, 40, 100, 250]);
    expect(RANKS.kills.map((_, k) => upgradesFor('heavy', k).map((u) => u.text).join())).toEqual([10, 20, 30, 40].map((n) => `Damage +${n}%,Fire rate +${n}%,Range +${n / 2}%`));
    b.kills = 249;
    expect(canRank(b)).toBe(false);
    b.kills = 250;
    command(w, { type: 'upgrade', id: b.id, pick: 'power' });
    expect(shotDamage(w, b)).toBeCloseTo(before[0] * 1.1 * 1.4);
    b.kills = 9999;
    expect(canRank(b)).toBe(false);
    // A cryo turret gains nothing from firing faster, so that is not offered.
    const f = buy(w, 'frost');
    f.kills = 99;
    command(w, { type: 'upgrade', id: f.id, pick: 'rate' });
    expect(f.ups).toBeUndefined();
  });

  it('counts kills for the turret that made them, and for the ones that helped', () => {
    const w = rich();
    const cold = buy(w, 'frost'), at = Array.from({ length: 49 }, (_, i) => ({ x: cold.x - 3 + (i % 7), y: cold.y - 3 + Math.floor(i / 7) })).find((o) => canPlace(w, 'turret', o.x, o.y))!;
    command(w, { type: 'place', building: 'turret', ...at, drones: [] });
    const gun = w.buildings[2];
    // Tough enough to walk past both.
    w.wave = w.cleared = 9;
    w.nextWave = 0;
    for (let k = 0; k < 1500; k++) step(w);
    expect(w.kills).toBeGreaterThan(0);
    expect(gun.kills ?? 0).toBeGreaterThan(0);
    expect((gun.kills ?? 0)).toBeLessThanOrEqual(w.kills);
    expect(cold.kills ?? 0).toBeGreaterThan(0);
  });

  it('makes each creature weak to something', () => {
    const lost = (type: 'beetle' | 'crawler', building: BuildingType) => {
      const w = rich(), b = buy(w, building), e = makeEnemy(w, type, 0, 0);
      w.nextWave = 1e9;
      Object.assign(e, { lane: 0, side: 0, wave: 1, hp: 1e6, max: 1e6 });
      // Set it down right beside the turret.
      const l = groundOf(SIEGE_MAPS[0], w.size).lanes[0], near = l.reduce((m, p, i) => (Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(l[m].x - b.x, l[m].y - b.y) ? i : m), 0);
      e.gone = near * 0.25;
      for (let k = 0; k < 40; k++) step(w);
      return 1e6 - e.hp;
    };
    // Not quite the full difference, because armour stops part of the dart itself.
    expect(lost('beetle', 'venom')).toBeGreaterThan(lost('crawler', 'venom') * 1.25);
    expect(MATCH.weak).toBeGreaterThan(1.25);
    expect(lost('beetle', 'turret')).toBeLessThan(lost('crawler', 'turret') * 0.5);
    expect(Object.values(FOES).every((f) => f!.weak)).toBe(true);
  });

  it('sells upgrades for all turrets, each dearer than the last', () => {
    const w = rich(), b = buy(w, 'turret'), before = shotDamage(w, b), price = goodPrice(w, 'damage');
    expect(price).toBe(GOODS.damage.cost);
    command(w, { type: 'buy', good: 'damage' });
    expect(shotDamage(w, b)).toBeCloseTo(before * 1.1);
    expect(goodPrice(w, 'damage')).toBeGreaterThan(price);
    for (let k = 0; k < 9; k++) { w.siege!.cash = 1e5; command(w, { type: 'buy', good: 'damage' }); }
    expect(w.siege!.goods.damage).toBe(5);
  });

  it('gives one swarm heart, for one big change that cannot be undone', () => {
    const w = rich(), light = buy(w, 'turret'), big = buy(w, 'mortar'), far = reach(w, light);
    command(w, { type: 'relic', relic: 'siege' });
    expect(w.siege!.relic).toBeUndefined();
    w.siege!.hearts = 1;
    command(w, { type: 'relic', relic: 'siege' });
    expect([shotDamage(w, light), shotDamage(w, big)]).toEqual([0, 42]);
    command(w, { type: 'relic', relic: 'longshot' });
    expect(w.siege!.relic).toBe('siege');
    const v = rich();
    v.siege!.hearts = 1;
    command(v, { type: 'relic', relic: 'longshot' });
    expect(reach(v, light)).toBe(far * 2);
    expect(shotDamage(v, light)).toBe(1.5);
  });

  it('shows the same wave in advance as the one that comes', () => {
    const w = createSiege('crossfire'), mix = waveMix(w, 1);
    w.nextWave = 0;
    step(w);
    expect(w.siege!.queue.length + w.enemies.length).toBe(mix.reduce((n, m) => n + m.count, 0));
  });

  it('carries on the same after saving and loading', () => {
    const w = playSiege('fork', MIX, { waves: 6 }).w, copy = migrate(JSON.parse(JSON.stringify(w)))!;
    for (let k = 0; k < 400; k++) { step(w); step(copy); }
    expect(JSON.stringify(copy)).toBe(JSON.stringify(w));
  });

  for (const m of SIEGE_MAPS) {
    it(`${m.name}: a good mix wins, and gets the heart`, () => {
      const { w, log } = playSiege(m.id, MIX, { relic: 'siege' });
      expect(w.finishedTick, log.join(' ')).not.toBeNull();
      expect(w.siege!.relic).toBe('siege');
    });
    it(`${m.name}: a few turrets are not enough`, () => { expect(playSiege(m.id, MIX, { most: 4 }).w.lost).toBe(true); });
  }
});
