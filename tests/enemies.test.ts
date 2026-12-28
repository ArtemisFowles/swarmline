import { describe, expect, it } from 'vitest';
import { makeEnemy, waveMix } from '../src/sim/combat';
import { BUILDINGS, ENEMIES, ENEMY, ENEMY_TYPES, TICKS_PER_SECOND, WAVES, amounts, type BuildingType, type EnemyType } from '../src/sim/data';
import { command, getCore, step, type GameEvent } from '../src/sim/sim';
import { createWorld, makeBuilding, migrate, WORLD_VERSION, type World } from '../src/sim/world';

const N = 64;
const run = (w: World, seconds: number) => { const ev: GameEvent[] = []; for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) ev.push(...step(w)); return ev; };
function empty(): World {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0);
  w.nextWave = 1e9;
  w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts();
  return w;
}
function add(w: World, type: BuildingType, x: number, y: number, ammo = 0) {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, ammo });
  w.buildings.push(b);
  return b;
}
/** A wall across the whole map at x = 44. */
function wall(w: World) {
  const posts: ReturnType<typeof add>[] = [];
  for (let y = 0; y < N; y += 7) posts.push(add(w, 'pylon', 44, y));
  posts.slice(1).forEach((p, i) => w.links.push([posts[i].id, p.id]));
  w.beltRev++;
  return posts;
}

describe('waves', () => {
  it('bring in one new kind after another, never leave out the crawlers, and stay in proportion', () => {
    for (let seed = 1; seed < 30; seed++) {
      const w = createWorld(seed);
      for (let n = 1; n < 25; n++) {
        const mix = waveMix(w, n), worth = mix.reduce((s, m) => s + m.count * ENEMIES[m.type].worth, 0);
        expect(mix[0].type).toBe('crawler');
        expect(mix.length).toBeLessThanOrEqual(1 + WAVES.kinds);
        expect(mix.every((m) => ENEMIES[m.type].from! <= n && m.count > 0)).toBe(true);
        expect(Math.abs(worth - WAVES.size(n))).toBeLessThanOrEqual(4);
        if (ENEMY_TYPES.some((t) => t !== 'crawler' && ENEMIES[t].from === n)) expect(mix.some((m) => ENEMIES[m.type].from === n)).toBe(true);
      }
    }
  });
  it('what is shown is what comes, and anything switched off stays away', () => {
    const w = empty();
    for (const t of ENEMY_TYPES) command(w, { type: 'use-enemy', enemy: t, on: t === 'raider' });
    w.wave = 11;
    const mix = waveMix(w, 12);
    expect(mix.map((m) => m.type)).toEqual(['crawler', 'raider']);
    w.nextWave = w.tick + 1;
    step(w);
    expect(w.enemies.filter((e) => e.type === 'raider').length).toBe(mix[1].count);
    expect(w.enemies.length).toBe(mix[0].count + mix[1].count);
    command(w, { type: 'use-enemy', enemy: 'brute', on: true });
    expect(w.leftOut).not.toContain('brute');
    expect(w.leftOut).not.toContain('crawler');
  });
  it('every kind can be sent on demand, reaches the base, and dies to a strong defense', () => {
    for (const enemy of ENEMY_TYPES) {
      const w = empty();
      for (const [x, y] of [[29, 28], [35, 28], [29, 35], [35, 35], [32, 27], [32, 36]]) add(w, 'heavy', x, y);
      command(w, { type: 'send-enemy', enemy });
      expect(w.enemies.length, enemy).toBeGreaterThan(0);
      for (let i = 0; i < 100 * 20 && (w.enemies.length || !i); i++) { for (const b of w.buildings) if (BUILDINGS[b.type].turret) b.ammo = 50; step(w); }
      expect(w.enemies.length, enemy).toBe(0);
      expect(w.lost, enemy).toBe(false);
    }
  });
});

it('a wave counts as beaten when its own creatures are dead, whatever else is around', () => {
  const w = empty(), late = makeEnemy(w, 'brute', 2.5, 2.5), early = makeEnemy(w, 'brute', 3.5, 2.5);
  makeEnemy(w, 'runner', 60, 60);
  w.wave = 4; late.wave = 4; early.wave = 3;
  step(w);
  expect(w.cleared).toBe(2);
  early.hp = 0;
  step(w);
  expect(w.cleared).toBe(3);
});

describe('creatures', () => {
  const far = (w: World, type: EnemyType, x: number, y = 32.5) => makeEnemy(w, type, x, y);
  it('a splitter leaves three that share its health', () => {
    const w = empty(), s = far(w, 'splitter', 58);
    s.hp = 0.01; s.burn = 5;
    step(w); step(w);
    expect(w.enemies.map((e) => e.type)).toEqual(['splitling', 'splitling', 'splitling']);
    expect(3 * ENEMIES.splitling.hp).toBe(ENEMIES.splitter.hp);
  });
  it('armour stops small bullets, not big ones, fire or lasers', () => {
    const dealt = (type: BuildingType) => {
      const w = empty(), hp = [0, 1].map((k) => { const v = k ? empty() : w; add(v, type, 40, 32, 50); const e = makeEnemy(v, k ? 'beetle' : 'crawler', 43.5, 32.9); e.hp = 1e6; step(v); return 1e6 - e.hp; });
      return hp[1] / hp[0];
    };
    expect(dealt('turret')).toBeCloseTo(0.2);
    expect(dealt('heavy')).toBeCloseTo(0.6);
    expect(dealt('laser')).toBeCloseTo(1);
  });
  it('a spitter hits a turret from where the turret cannot answer', () => {
    const w = empty(), t = add(w, 'turret', 40, 32, 64);
    far(w, 'spitter', 56);
    const ev = run(w, 14);
    expect(ev.some((e) => e.type === 'spit')).toBe(true);
    expect(t.hp).toBeLessThan(BUILDINGS.turret.hp);
    expect(t.ammo).toBe(64);
    // Out of acid, it comes close and can be shot.
    run(w, 15);
    expect(w.kills).toBe(1);
  });
  it('a pylon breaker runs past a turret to a pylon, and is not drawn away', () => {
    const w = empty(), t = add(w, 'turret', 46, 30, 8), p = add(w, 'pylon', 38, 40);
    far(w, 'breaker', 56);
    const ev = run(w, 15);
    expect(ev.find((e) => e.type === 'attacked')).toMatchObject({ id: p.id });
    expect(t.hp).toBe(BUILDINGS.turret.hp);
  });
  it('a belt raider eats items first, then the belt; without belts it attacks like the others', () => {
    const w = empty();
    for (let x = 45; x < 55; x++) w.belts.push({ tile: 20 * N + x, dir: 0, items: [{ res: 'blue', at: 0.4, from: 2 }], dig: 0 });
    w.beltRev++;
    far(w, 'raider', 58, 20.5);
    run(w, 6);
    expect(w.belts.length).toBe(10);
    expect(w.belts.reduce((n, b) => n + b.items.length, 0)).toBeLessThan(10);
    run(w, 60);
    expect(w.belts.length).toBeLessThan(10);
    const v = empty();
    far(v, 'raider', 50);
    run(v, 20);
    expect(getCore(v).hp).toBeLessThan(600);
  });
  it('a bloater leaves goo that slows turrets, for a while', () => {
    const shots = (goo: boolean) => {
      const w = empty(), t = add(w, 'heavy', 40, 32, 1000), e = makeEnemy(w, 'crawler', 47, 33);
      e.hp = 1e6;
      if (goo) { const b = far(w, 'bloater', 42.5, 33); b.hp = 0.01; b.burn = 5; }
      step(w);
      const before = t.ammo;
      for (let i = 0; i < 100; i++) { e.x = 47; e.y = 33; step(w); }
      return [before - t.ammo, w.goo.length];
    };
    const [clean, gooey] = [shots(false), shots(true)];
    expect(gooey[1]).toBe(1);
    expect(gooey[0] / clean[0]).toBeCloseTo(0.5, 1);
    const w = empty();
    w.goo.push({ x: 5, y: 5, left: ENEMY.goo.seconds * TICKS_PER_SECOND });
    run(w, ENEMY.goo.seconds + 0.1);
    expect(w.goo.length).toBe(0);
  });
  it('a burrower goes under a shield that stops the others, and cannot be hit down there', () => {
    const cross = (type: EnemyType) => {
      const w = empty(), posts = wall(w), e = far(w, type, 52, 31.5);
      let under = 0;
      for (let i = 0; i < 20 * 20; i++) { if (e.under) under++; step(w); }
      return { x: e.x, under, harmed: posts.some((p) => p.hp < BUILDINGS.pylon.hp), core: getCore(w).hp };
    };
    const b = cross('burrower'), c = cross('crawler');
    expect(b.under).toBeGreaterThan(20);
    expect([b.harmed, b.core < 600]).toEqual([false, true]);
    const w = empty(), t = add(w, 'heavy', 50, 31, 50), e = far(w, 'burrower', 56);
    for (let i = 0; i < 20; i++) { e.under = 5; step(w); }
    expect([t.ammo, e.hp]).toEqual([50, ENEMIES.burrower.hp]);
    e.under = 0;
    step(w);
    expect(t.ammo).toBe(49);
    expect([c.harmed, c.x > 44]).toEqual([true, true]);
  });
  it('a brood mother waits, lays a limited number of young, then comes in', () => {
    const w = empty(), m = far(w, 'brood', 60);
    let most = 0, near = Infinity;
    for (let i = 0; i < 38 * 20; i++) { step(w); most = Math.max(most, m.count ?? 0); if ((m.count ?? 0) < ENEMY.brood.young) near = Math.min(near, m.x); }
    expect(most).toBe(ENEMY.brood.young);
    expect(near).toBeGreaterThan(44);
    run(w, 30);
    expect(m.x).toBeLessThan(37);
  });
});

it('a version 7 save goes on, creatures and all', () => {
  const w = createWorld(3);
  makeEnemy(w, 'crawler', 5.5, 5.5);
  const old: any = JSON.parse(JSON.stringify(w));
  delete old.goo; delete old.leftOut;
  old.version = 7;
  const m = migrate(old)!;
  run(m, 1);
  expect([m.version, m.enemies.length, m.leftOut]).toEqual([WORLD_VERSION, 1, []]);
});
