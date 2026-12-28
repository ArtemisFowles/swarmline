import { describe, expect, it } from 'vitest';
import { COLD, RELICS, type RelicId, FOES, GOODS, MATCH, RANKS, SIEGE, TOWERS, TOWER_TYPES, upgradesFor, type BuildingType } from '../src/sim/data';
import { makeEnemy, waveMix } from '../src/sim/combat';
import { chillOf, reach, shotDamage, shotTicks } from '../src/sim/research';
import { SIDE, CHOKE, PAD, SIEGE_MAPS, factsOf, foeFacts, offered, onPad, canRank, createSiege, goodPrice, groundOf, isHigh, laneLength, sellPrice, squeeze } from '../src/sim/siege';
import { buildingAt, canPlace, command, step } from '../src/sim/sim';
import { centre, makeBuilding, migrate, type World } from '../src/sim/world';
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
    expect(RANKS.kills).toEqual([50, 200, 500, 1000]);
    expect(RANKS.kills.map((_, k) => upgradesFor('heavy', k).map((u) => u.text).join())).toEqual([10, 20, 30, 40].map((n) => `Damage +${n}%,Fire rate +${n}%,Range +${n / 2}%`));
    b.kills = 999;
    expect(canRank(b)).toBe(false);
    b.kills = 1000;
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
    const cold = buy(w, 'frost'), c = centre(cold);
    // The pad next door.
    const pad = groundOf(SIEGE_MAPS[0], w.size).pads.map((p) => onPad('turret', p)).filter((p) => canPlace(w, 'turret', p.x, p.y)).sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0];
    command(w, { type: 'place', building: 'turret', ...pad, drones: [] });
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

  it('has blocks of at most 3 by 3 pads that touch and fill them to the corners, each for one turret of any size', () => {
    for (const m of SIEGE_MAPS) {
      const w = createSiege(m.id), { pads, high } = groundOf(m, w.size);
      expect(pads.length).toBeGreaterThan(35);
      for (const [x, y, bw, bh] of m.high) expect(pads.filter((p) => p.x > x && p.x < x + bw && p.y > y && p.y < y + bh).length).toBeLessThanOrEqual(SIDE * SIDE);
      expect(high.reduce((n, t) => n + t, 0)).toBe(pads.length * PAD * PAD);
      pads.forEach((p, k) => {
        expect(high[Math.floor(p.y) * w.size + Math.floor(p.x)]).toBe(1);
        for (const o of pads.slice(k + 1)) expect(Math.max(Math.abs(o.x - p.x), Math.abs(o.y - p.y))).toBeGreaterThanOrEqual(PAD);
        for (const type of ['turret', 'laser'] as const) { const at = onPad(type, p); expect(canPlace(w, type, at.x, at.y)).toBe(true); }
      });
    }
    const w = rich(), b = buy(w, 'turret'), at = onPad('mortar', centre(b));
    expect([canPlace(w, 'mortar', at.x, at.y), canPlace(w, 'turret', b.x + 1, b.y)]).toEqual([false, false]);
    // Clicking anywhere on the pad finds it, and removing an area takes it.
    expect(buildingAt(w, Math.floor(b.x) - 1, Math.floor(b.y) + 1)).toBe(b);
  });

  it('moves turrets in games saved when the pads were elsewhere, and buys back those that no longer fit', () => {
    const w = rich(), kept = buy(w, 'turret'), old = makeBuilding(w.nextId++, 'heavy', kept.x + 1, kept.y), cash = w.siege!.cash;
    Object.assign(old, { done: true, kills: 70 });
    w.buildings.push(old);
    delete w.siege!.pads;
    step(w);
    const all = groundOf(SIEGE_MAPS[0], w.size).pads, on = (b: World['buildings'][number]) => all.some((p) => Math.hypot(p.x - centre(b).x, p.y - centre(b).y) < 0.01);
    expect(w.buildings.map((b) => b.type)).toEqual(['core', 'turret', 'heavy']);
    expect([on(old), old.kills, w.siege!.cash]).toEqual([true, 70, cash]);
    // More turrets than pads: the ones without kills are paid back.
    for (let k = w.buildings.length - 1; k < all.length + 2; k++) w.buildings.push(Object.assign(makeBuilding(w.nextId++, 'heavy', 3, 3), { done: true }));
    delete w.siege!.pads;
    step(w);
    expect(w.buildings.length).toBe(all.length + 1);
    expect(w.buildings.slice(1).every(on)).toBe(true);
    expect(w.siege!.cash).toBe(cash + 2 * TOWERS.heavy!.cost);
  });

  it('slows for four seconds of every six, however many cryo turrets there are', () => {
    const w = rich(), pads = groundOf(SIEGE_MAPS[0], w.size).pads.slice(0, 5), l = groundOf(SIEGE_MAPS[0], w.size).lanes[0];
    for (const p of pads) command(w, { type: 'place', building: 'frost', ...onPad('frost', p), drones: [] });
    expect(shotTicks(w, w.buildings[1])).toBeCloseTo(COLD.every * 20);
    w.nextWave = 1e9;
    const e = makeEnemy(w, 'crawler', 0, 0), c = centre(w.buildings[1]), near = l.reduce((m, p, i) => (Math.hypot(p.x - c.x, p.y - c.y) < Math.hypot(l[m].x - c.x, l[m].y - c.y) ? i : m), 0);
    let cold = 0;
    Object.assign(e, { lane: 0, side: 0, wave: 1, hp: 1e6, max: 1e6 });
    for (let k = 0; k < 1200; k++) { e.gone = near * 0.25; step(w); if (e.chill) cold++; }
    expect(cold / 1200).toBeGreaterThan(0.4);
    expect(cold / 1200).toBeLessThan(0.7);
  });

  it('puts what a turret does in numbers', () => {
    const w = rich(), of = (type: BuildingType, ups?: ('power' | 'rate' | 'range')[]) => Object.fromEntries(factsOf(w, { type, ups }).map((f) => [f.name, f.value]));
    expect(of('heavy')).toMatchObject({ Damage: '10 a hit', 'Fire rate': '6 a second', Total: '60 a second', Range: '11 tiles' });
    expect(of('heavy', ['power']).Damage).toBe('11 a hit');
    expect(of('frost')).toMatchObject({ 'Slows by': '50% for 4 seconds', Pulses: 'every 6 seconds' });
    expect(of('flame')).toMatchObject({ Strong: 'bloaters: 1.7 times', Total: '16 a second to each' });
    expect(of('beacon')['Marked take']).toBe('50% more damage');
    w.siege!.goods.damage = 1;
    expect(of('heavy').Total).toBe('66 a second');
    for (const type of TOWER_TYPES) for (const u of upgradesFor(type)) expect(of(type, [u.id])).not.toEqual(of(type));
  });

  it('sends a warden with wave 15, again and again until it is killed for the swarm heart', () => {
    const w = rich(), run = (n: number) => { const ev = []; for (let k = 0; k < n; k++) ev.push(...step(w)); return ev.filter((e) => e.type === 'heart').length; };
    const wardens = (n: number) => waveMix(w, n).filter((m) => m.type === 'warden').length;
    expect([wardens(14), wardens(15)]).toEqual([0, 1]);
    w.wave = w.cleared = 14; w.nextWave = 0;
    step(w);
    w.nextWave = 1e9;
    run(400);
    const boss = w.enemies.find((e) => e.type === 'warden')!;
    // While it is about there is no second one. After it gets through there is.
    expect(wardens(16)).toBe(0);
    w.enemies = [boss]; w.siege!.queue = [];
    boss.gone = 1e6;
    step(w);
    expect([w.siege!.lives, w.siege!.hearts, wardens(16)]).toEqual([SIEGE.lives - 6, 0, 1]);
    const again = makeEnemy(w, 'warden', 0, 0), gun = buy(w, 'heavy'), at = centre(gun);
    Object.assign(again, { lane: 0, side: 0, wave: 16, hp: 1, gone: groundOf(SIEGE_MAPS[0], w.size).lanes[0].reduce((m, p, i, l) => (Math.hypot(p.x - at.x, p.y - at.y) < Math.hypot(l[m].x - at.x, l[m].y - at.y) ? i : m), 0) * 0.25 });
    expect([run(100), w.siege!.hearts, wardens(17)]).toEqual([1, 1, 0]);
    const pick = offered(w)[0];
    command(w, { type: 'relic', relic: pick });
    expect([run(20), w.siege!.hearts, w.siege!.relic]).toEqual([0, 0, pick]);
  });

  it('shares a kill among all who hurt the creature, down to the quake a mortar left', () => {
    const w = rich(), one = buy(w, 'heavy'), two = buy(w, 'mortar'), l = groundOf(SIEGE_MAPS[0], w.size).lanes[0], e = makeEnemy(w, 'crawler', 0, 0);
    w.nextWave = 1e9;
    const at = l.reduce((m, p, i) => (Math.hypot(p.x - one.x, p.y - one.y) < Math.hypot(l[m].x - one.x, l[m].y - one.y) ? i : m), 0);
    Object.assign(e, { lane: 0, side: 0, wave: 1, hp: 500, max: 500, gone: at * 0.25 });
    w.quakes = [{ x: l[at].x, y: l[at].y, left: 60, id: two.id, perSecond: 4 }];
    e.chill = 40;
    step(w);
    step(w);
    // Quaking ground gets along with ice, and is no fire.
    expect([!!e.burn, !!e.chill]).toEqual([false, true]);
    for (let k = 0; k < 400 && w.enemies.length; k++) step(w);
    expect([w.kills, one.kills, two.kills]).toEqual([1, 1, 1]);
  });

  it('holds wave 31 back until wave 30 is gone, then goes on by the timer', () => {
    const w = rich();
    w.siege!.given = true;
    w.wave = w.cleared = 29; w.nextWave = 0;
    step(w);
    expect(w.wave).toBe(30);
    // One tough straggler keeps the game going, however long it takes, and no wave can be called.
    w.siege!.queue = [];
    const e = makeEnemy(w, 'crawler', 0, 0), cash = w.siege!.cash;
    w.enemies = [Object.assign(e, { lane: 0, side: 0, gone: 0, wave: 30, hp: 1e9, max: 1e9 })];
    for (let k = 0; k < SIEGE.everySeconds * 40; k++) step(w);
    command(w, { type: 'call-wave' });
    step(w);
    expect([w.wave, w.cleared, w.finishedTick, w.siege!.cash]).toEqual([30, 29, null, cash]);
    e.gone = 1e6;
    step(w);
    expect([w.cleared, w.enemies.length, w.finishedTick]).toEqual([30, 0, w.finishedTick]);
    expect(w.finishedTick).not.toBeNull();
    // Playing on: a full pause, then waves overlap as before.
    for (let k = 0; k < SIEGE.everySeconds * 20 - 5; k++) step(w);
    expect(w.wave).toBe(30);
    for (let k = 0; k < 10; k++) step(w);
    expect(w.wave).toBe(31);
    for (const o of w.enemies) o.hp = o.max = 1e9;
    for (let k = 0; k < SIEGE.everySeconds * 20; k++) step(w);
    expect(w.wave).toBe(32);
  });

  it('offers four different big changes out of ten, drawn anew for each game', () => {
    const all = new Set<RelicId>(), sets = new Set<string>();
    for (let luck = 1; luck < 60; luck++) {
      const four = offered(createSiege('fork', luck * 7919));
      expect(new Set(four).size).toBe(4);
      four.forEach((r) => all.add(r));
      sets.add([...four].sort().join());
    }
    expect([all.size, Object.keys(RELICS).length]).toEqual([10, 10]);
    expect(sets.size).toBeGreaterThan(30);
    // One that is not on offer cannot be had.
    const w = rich();
    w.siege!.hearts = 1;
    command(w, { type: 'relic', relic: 'march' });
    expect([w.siege!.relic, w.siege!.hearts]).toEqual([undefined, 1]);
  });

  it('tells what a creature is weak to', () => {
    const w = rich(), of = (type: 'beetle' | 'crawler') => Object.fromEntries(foeFacts(w, makeEnemy(w, type, 0, 0)).map((f) => [f.name, f.value]));
    expect(of('beetle')['Weak to']).toContain('venom turret');
    expect(of('beetle').Resists).toContain('heavy turret');
    expect(of('crawler')['Weak to']).toBe('nothing special');
  });

  it('never lets cryo upgrades bring a lane to a stop', () => {
    expect(chillOf({})).toBe(0.5);
    expect(chillOf({ ups: ['power', 'power', 'power', 'power'] })).toBeCloseTo(0.64);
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
    expect([shotDamage(w, light), shotDamage(w, big)]).toEqual([0, 17 * 2.2]);
    command(w, { type: 'relic', relic: 'longshot' });
    expect(w.siege!.relic).toBe('overdrive');
    const v = rich();
    v.siege!.hearts = 1;
    command(v, { type: 'relic', relic: 'longshot' });
    expect(reach(v, light)).toBe(far * 2);
    expect(shotDamage(v, light)).toBe(2.25);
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
      const { w, log } = playSiege(m.id, MIX, { relic: 'overdrive' });
      expect(w.finishedTick, log.join(' ')).not.toBeNull();
      expect(w.siege!.relic).toBe('overdrive');
    });
    it(`${m.name}: a few turrets are not enough`, () => { expect(playSiege(m.id, MIX, { most: 4 }).w.lost).toBe(true); });
  }
});
