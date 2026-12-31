import { describe, expect, it } from 'vitest';
import { BUILDINGS, ENEMIES, LAND, MARKS, NEST, TICKS_PER_SECOND, WIDE_MAP, GATE, RECIPES, amounts, type Amounts, type BuildingType, type Res } from '../src/sim/data';
import { attackers, nestsOf, origins, waveMix } from '../src/sim/combat';
import { beltAt } from '../src/sim/belts';
import { UPGRADES, bonus, craftTicks, current, digTicks, nextMark, pathTo, reach, stateOf, stepOf, unlocked, upgrade } from '../src/sim/research';
import { canPlace, command, getCore, step, totalOre } from '../src/sim/sim';
import { planShield } from '../src/sim/shields';
import { createWide, createWorld, guarded, migrate, type Building, type World } from '../src/sim/world';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 11, 42, 77, 1234];
function put(w: World, type: BuildingType, x: number, y: number, more: Partial<Building> = {}): Building {
  const b = { id: w.nextId++, type, x, y, done: true, delivered: amounts(), ore: amounts(), holds: 'plate', ammo: 0, good: 0, timer: 0, hp: BUILDINGS[type].hp, hurt: -9999, ...more } as Building;
  w.buildings.push(b);
  return b;
}
const run = (w: World, seconds: number) => { const ev = []; for (let t = 0; t < seconds * TICKS_PER_SECOND; t++) ev.push(...step(w)); return ev; };
const free = (w: World, type: BuildingType, ok: (x: number, y: number) => boolean = () => true) => {
  const m = w.size / 2, spots: [number, number][] = [];
  for (let y = 0; y < w.size; y++) for (let x = 0; x < w.size; x++) if (ok(x, y) && canPlace(w, type, x, y)) spots.push([x, y]);
  return spots.sort((a, b) => Math.hypot(a[0] - m, a[1] - m) - Math.hypot(b[0] - m, b[1] - m))[0];
};
/** Without waves, and without drone networks: tests/zones.test.ts has those. */
const calm = (w: World) => { w.nextWave = Infinity; delete w.zones; return w; };

describe('machine upgrades', () => {
  const ready = (research = ['furnaces']) => {
    const w = calm(createWorld(1));
    w.research = research;
    const [x, y] = free(w, 'smelter')!, b = put(w, 'smelter', x, y);
    return { w, b, core: getCore(w) };
  };
  it('needs research first', () => {
    const { w, b } = ready([]);
    command(w, { type: 'raise', id: b.id });
    expect(b.raise).toBeUndefined();
  });
  it('is paid for in parts that drones bring, and doubles the speed', () => {
    const { w, b, core } = ready(), before = craftTicks(w, b);
    core.ore.screw = 12;
    core.ore.sprocket = 5;
    command(w, { type: 'raise', id: b.id });
    const ev = run(w, 60);
    expect(b.mark).toBe(2);
    expect(b.raise).toBeUndefined();
    expect(ev.filter((e) => e.type === 'raised')).toHaveLength(1);
    expect(totalOre(w, 'screw')).toBe(2);
    expect(totalOre(w, 'sprocket')).toBe(0);
    expect(craftTicks(w, b)).toBe(Math.round(before / 2));
    // The drones are free again, and Mark 3 has not been researched.
    expect(w.drones.every((d) => d.job?.kind !== 'build' && !d.cargo)).toBe(true);
    expect(nextMark(w, b)).toBeUndefined();
  });
  it('waits for parts without holding on to drones', () => {
    const { w, b, core } = ready();
    command(w, { type: 'raise', id: b.id });
    run(w, 5);
    expect(w.drones.some((d) => d.job)).toBe(false);
    core.ore.screw = 10;
    run(w, 40);
    expect(b.raise!.screw).toBe(10);
    expect(w.drones.some((d) => d.job)).toBe(false);
    core.ore.sprocket = 5;
    run(w, 40);
    expect(b.mark).toBe(2);
  });
  it('works on through the upgrade, and miners go back to work after it', () => {
    const { w, b, core } = ready();
    const tile = w.ore.findIndex((o, i) => o > 0 && w.red[i] === 0);
    command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'ore', tile } });
    b.ore.blue = 6;
    core.ore.screw = 10; core.ore.sprocket = 5;
    command(w, { type: 'raise', id: b.id });
    run(w, 20);
    expect(b.ore.plate).toBeGreaterThan(0);
    run(w, 60);
    expect(b.mark).toBe(2);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
  });
  it('gives everything back when called off, and half of it when the machine goes', () => {
    const { w, b, core } = ready();
    command(w, { type: 'raise', id: b.id });
    b.raise!.screw = 7;
    command(w, { type: 'raise', id: b.id });
    expect(b.raise).toBeUndefined();
    expect(core.ore.screw).toBe(7);
    b.mark = 2;
    command(w, { type: 'demolish', id: b.id });
    expect(core.ore.screw).toBe(7 + 5);
    expect(core.ore.sprocket).toBe(2);
  });
  it('can be ordered for every machine of a kind at once', () => {
    const { w, b } = ready(), [x, y] = free(w, 'smelter')!, other = put(w, 'smelter', x, y), [fx, fy] = free(w, 'factory')!, factory = put(w, 'factory', fx, fy);
    command(w, { type: 'raise', id: b.id, all: true });
    expect(!!other.raise && !!b.raise).toBe(true);
    expect(factory.raise).toBeUndefined();
  });
  it('goes on to Mark 3, on rigs too', () => {
    const w = calm(createWorld(1));
    w.research = ['furnaces', 'plasma', 'drills'];
    const rig = put(w, 'rig', 5, 5), one = digTicks(w, rig);
    rig.mark = 3;
    expect(digTicks(w, rig)).toBe(Math.round(one / 3));
    for (const [type, costs] of Object.entries(MARKS.cost)) expect(costs, type).toHaveLength(2);
  });
  it('turns the research of old saves into upgraded machines', () => {
    const { w, b } = ready();
    const old = { ...JSON.parse(JSON.stringify(w)), version: 9, objective: 13 };
    const now = migrate(old)!;
    expect(now.version).toBe(12);
    expect(now.buildings.find((o) => o.id === b.id)!.mark).toBe(2);
    expect(now.buildings[0].mark).toBeUndefined();
    expect(now.objective).toBe(14);
  });
});

describe('wide maps', () => {
  it('are the same every time, and leave the smaller ones alone', () => {
    expect(JSON.stringify(createWide(5))).toBe(JSON.stringify(createWide(5)));
    expect(createWide(5).size).toBe(WIDE_MAP);
    const small = createWorld(5);
    expect(small.size).toBe(64);
    expect(small.high ?? small.vents ?? small.nests).toBeUndefined();
  });
  it.each(SEEDS)('seed %i has everything, in reach', (seed) => {
    const w = calm(createWide(seed)), n = w.size, mid = n / 2, far = (i: number) => Math.hypot((i % n) + 0.5 - mid, Math.floor(i / n) + 0.5 - mid);
    expect(nestsOf(w)).toHaveLength(NEST.count);
    const high = w.high!.flatMap((h, i) => (h ? [i] : []));
    expect(high.length).toBeGreaterThan(120);
    expect(Math.min(...high.map(far))).toBeLessThan(16);
    expect(w.vents!.length).toBeGreaterThanOrEqual(6);
    expect(Math.min(...w.vents!.map(far))).toBeLessThan(12);
    expect(w.rocks.filter((r) => r === 2).length).toBeGreaterThan(80);
    // Nothing lies on top of something else.
    w.high!.forEach((h, i) => { if (h) expect(w.rocks[i] || w.oreMax[i]).toBe(0); });
    w.rocks.forEach((r, i) => { if (r) expect(w.oreMax[i]).toBe(0); });
    for (const t of w.vents!) expect(canPlace(w, 'smelter', (t % n) - 1, Math.floor(t / n) - 1)).toBe(true);
    // Every nest has a way in, and verdanite next to it.
    const seen = new Uint8Array(n * n), todo = [mid * n + mid];
    for (let i = todo.pop(); i !== undefined; i = todo.pop()) for (const j of [i + 1, i - 1, i + n, i - n]) if (j >= 0 && j < n * n && Math.abs((j % n) - (i % n)) <= 1 && !seen[j] && !w.rocks[j]) { seen[j] = 1; todo.push(j); }
    for (const e of nestsOf(w)) {
      expect(seen[Math.floor(e.y) * n + Math.floor(e.x)]).toBe(1);
      expect(w.oreMax.some((o, i) => o > 0 && w.red[i] === 2 && Math.hypot((i % n) - e.x, Math.floor(i / n) - e.y) < 12)).toBe(true);
    }
    const total = (k: number) => w.ore.reduce((s, o, i) => s + (w.red[i] === k ? o : 0), 0);
    expect(total(0)).toBeGreaterThan(30000);
    expect(total(1)).toBeGreaterThan(3000);
    expect(total(2)).toBeGreaterThan(3000);
    // No crack in the ground right where a base begins.
    w.rocks.forEach((r, i) => { if (r === 2) expect(far(i)).toBeGreaterThan(8); });
  });

  const cliff = (w: World) => w.high!.findIndex((h, i) => h && !w.high![i - 1] && !w.rocks[i - 1] && w.high![i + 1] && !w.oreMax[i - 1] && !w.oreMax[i - 2] && !w.rocks[i - 2] && !w.high![i - 2]);
  it('high ground: nothing can be built on it, not even partly, and turrets on it from before reach no farther', () => {
    const w = calm(createWide(3)), n = w.size, t = cliff(w), x = t % n, y = Math.floor(t / n);
    for (const type of Object.keys(BUILDINGS) as BuildingType[]) for (const turned of [false, true]) expect(canPlace(w, type, x, y, turned), type).toBe(false);
    expect(canPlace(w, 'heavy', x - 1, y)).toBe(false);
    expect(canPlace(w, 'turret', x - 1, y)).toBe(true);
    expect(planShield(w, y * n + x - 1, y * n + x + 8).ok).toBe(false);
    getCore(w).ore.blue = 100;
    command(w, { type: 'lay-belt', belts: [{ tile: t, dir: 0 }] });
    expect(beltAt(w, t)).toBeUndefined();
    const before = w.buildings.length;
    command(w, { type: 'place', building: 'turret', x, y, turned: false, holds: 'blue', drones: [] });
    expect(w.buildings).toHaveLength(before);
    expect(reach(w, put(w, 'turret', x, y))).toBe(reach(w, { type: 'turret', x: x - 1, y }));
  });
  it('a vent speeds up a machine built over it', () => {
    const w = calm(createWide(3)), t = w.vents![0], b = put(w, 'smelter', (t % w.size) - 1, Math.floor(t / w.size)), [x, y] = free(w, 'smelter')!, plain = put(w, 'smelter', x, y);
    expect(craftTicks(w, plain) / craftTicks(w, b)).toBeCloseTo(LAND.vent, 1);
  });
  it('waves come out of nests, reach the base, and shrink as nests go', () => {
    const w = createWide(3), nests = nestsOf(w);
    expect(nests.some((e) => e.x === origins(w, 1)[0].x && e.y === origins(w, 1)[0].y)).toBe(true);
    const full = waveMix(w, 12).reduce((s, m) => s + m.count * ENEMIES[m.type].worth, 0);
    expect(attackers(w)).toHaveLength(0);
    w.nextWave = w.tick + 1;
    let ticks = 0;
    for (; ticks < 150 * TICKS_PER_SECOND && getCore(w).hp === BUILDINGS.core.hp && w.buildings.length === 1; ticks++) step(w);
    expect(ticks / TICKS_PER_SECOND).toBeLessThan(120);
    for (const e of nests.slice(0, 3)) e.hp = 0;
    w.enemies = w.enemies.filter((e) => e.hp > 0);
    const less = waveMix(w, 12).reduce((s, m) => s + m.count * ENEMIES[m.type].worth, 0);
    expect(less / full).toBeLessThan(0.75);
    w.enemies = [];
    expect(origins(w, 13).length).toBeGreaterThan(0);
  });
  it('later waves also come from the edge, and clearing the nests leaves fewer sides to defend', () => {
    const w = createWide(3), nests = nestsOf(w), isNest = (o: { x: number; y: number }) => nests.some((e) => e.x === o.x && e.y === o.y);
    const some = Array.from({ length: 12 }, (_, k) => origins(w, 20 + k));
    for (const o of some) expect(o.map(isNest)).toEqual([true, false]);
    expect(new Set(some.map((o) => `${o[1].x},${o[1].y}`)).size).toBeGreaterThan(6);
    expect(origins(w, 2).map(isNest)).toEqual([true]);
    w.enemies = [];
    for (let k = 0; k < 12; k++) expect(origins(w, 20 + k)).toHaveLength(1);
  });
  it('a wave is beaten although nests still stand', () => {
    const w = createWide(3);
    w.nextWave = w.tick + 1;
    run(w, 1);
    expect(w.cleared).toBe(0);
    for (const e of attackers(w)) e.hp = 0;
    run(w, 1);
    expect(w.cleared).toBe(1);
  });
  it('a nest hatches a limited guard while something stands near it, and turrets can kill it', () => {
    const w = calm(createWide(3)), e = nestsOf(w)[0];
    run(w, 20);
    expect(w.enemies).toHaveLength(NEST.count);
    const [x, y] = free(w, 'heavy', (a, b) => Math.hypot(a - e.x, b - e.y) > 6 && Math.hypot(a - e.x, b - e.y) < 7.5)!, guns: Building[] = [];
    guns.push(put(w, 'heavy', x, y));
    for (let k = 0; k < 9; k++) { const s = free(w, 'heavy', (a, b) => Math.hypot(a - e.x, b - e.y) > 5 && Math.hypot(a - e.x, b - e.y) < 8.5); if (s) guns.push(put(w, 'heavy', s[0], s[1])); }
    run(w, 3);
    expect(w.enemies.filter((o) => o.home === e.id).length).toBeGreaterThan(0);
    let most = 0;
    const ev = [];
    for (let t = 0; t < 180 * TICKS_PER_SECOND && w.enemies.includes(e); t++) {
      for (const g of guns) { g.ammo = 20; g.good = 20; g.hp = BUILDINGS.heavy.hp; }
      ev.push(...step(w));
      most = Math.max(most, w.enemies.filter((o) => o.home === e.id).length);
    }
    expect(w.enemies.includes(e)).toBe(false);
    expect(most).toBeLessThanOrEqual(NEST.guards);
    expect(ev.some((o) => o.type === 'notice' && /Nest destroyed/.test(o.text))).toBe(true);
    expect(w.enemies.every((o) => o.home !== e.id)).toBe(true);
  });
  /** Flat ground with nothing on it but the Core, a hill in the west, and creatures only where they are put. */
  const flat = () => {
    const w = calm(createWide(3)), n = w.size, m = n / 2;
    for (const a of [w.rocks, w.ore, w.oreMax, w.red, w.high!]) a.fill(0);
    w.enemies = []; w.drones = []; w.nests = 0;
    const hill = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) w.high![y * n + x] = 1; };
    const bug = (x: number, y: number, more = {}) => { const e = { id: w.nextId++, x: x + 0.5, y: y + 0.5, hp: 1e6, timer: 0, ...more }; w.enemies.push(e); return e; };
    const up = () => w.enemies.filter((e) => w.high![Math.floor(e.y) * n + Math.floor(e.x)]).length;
    return { w, n, m, hill, bug, up };
  };
  it('the swarm never climbs high ground: it goes around, or has to break the wall that ends at it', () => {
    const { w, n, m, hill, bug, up } = flat();
    // Hills from the north and the south edge of the map, with a gap of 9 tiles in between.
    hill(m - 20, 0, m - 14, m - 5); hill(m - 20, m + 5, m - 14, n - 1);
    for (let k = 0; k < 40; k++) bug(m - 30 - (k % 4), m - 26 + k);
    // One pylon right against each hill. The swarm bites the shield, and nobody gets past while it stands.
    const a = put(w, 'pylon', m - 17, m - 4), b = put(w, 'pylon', m - 17, m + 4);
    w.links.push([a.id, b.id]);
    let climbed = 0, passed = 0;
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) { a.hp = b.hp = 350; step(w); climbed += up(); passed = Math.max(passed, ...w.enemies.map((e) => e.x)); }
    expect([climbed, passed < m - 15]).toEqual([0, true]);
    expect(a.hp + b.hp).toBeLessThan(700);
    // Without the wall they all come through the gap.
    w.buildings = w.buildings.filter((o) => o !== a && o !== b); w.links = []; w.beltRev++;
    getCore(w).hp = 1e9;
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) { step(w); climbed += up(); }
    expect(climbed).toBe(0);
    expect(w.enemies.every((e) => e.x > m - 14)).toBe(true);
  });
  it('comes down from high ground when it is on it', () => {
    const { w, m, hill, bug, up } = flat();
    hill(m - 26, m - 6, m - 14, m + 6);
    for (let k = 0; k < 10; k++) bug(m - 24 + k, m - 4 + k);
    expect(up()).toBe(10);
    getCore(w).hp = 1e9;
    run(w, 30);
    expect(up()).toBe(0);
  });
  it('leaves turrets on high ground alone unless they stand at the edge, and carries on to the base', () => {
    const { w, m, hill, bug } = flat(), core = getCore(w);
    hill(m - 26, m - 6, m - 14, m + 6);
    const inner = put(w, 'turret', m - 20, m, { ammo: 60 }), edge = put(w, 'turret', m - 26, m + 3), before = inner.hp;
    core.hp = 1e9;
    for (let k = 0; k < 12; k++) bug(m - 30, m - 6 + k);
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) { inner.ammo = 60; step(w); }
    expect(w.buildings).not.toContain(edge);
    expect(inner.hp).toBe(before);
    expect(core.hp).toBeLessThan(1e9);
    // Spitters still can.
    w.enemies = [];
    bug(m - 28, m, { type: 'spitter' });
    run(w, 5);
    expect(inner.hp).toBeLessThan(before);
  });
  it('guards of a nest that is shot at from high ground go for the base', () => {
    const { w, m, hill, bug } = flat(), core = getCore(w);
    hill(m - 26, m - 6, m - 14, m + 6);
    const gun = put(w, 'heavy', m - 20, m, { ammo: 50 });
    core.hp = 1e9; w.nests = 1;
    const nest = bug(m - 29, m, { type: 'nest', hp: 6000 });
    // A tough one, as the turret makes short work of the others.
    bug(m - 28, m, { home: nest.id });
    for (let t = 0; t < 60 * TICKS_PER_SECOND; t++) { gun.ammo = 50; step(w); }
    expect(nest.hp).toBeLessThan(6000);
    expect(gun.hp).toBe(BUILDINGS.heavy.hp);
    expect(core.hp).toBeLessThan(1e9);
  });
  it('every nest has a way to the base on level ground', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const w = createWide(seed), n = w.size, seen = new Uint8Array(n * n), todo = [(n / 2) * n + n / 2];
      seen[todo[0]] = 1;
      for (let i = todo.pop(); i !== undefined; i = todo.pop()) for (const j of [i % n < n - 1 ? i + 1 : i, i % n ? i - 1 : i, i + n, i - n]) if (j >= 0 && j < n * n && !seen[j] && !w.rocks[j] && !w.high![j]) { seen[j] = 1; todo.push(j); }
      for (const e of nestsOf(w)) expect(seen[Math.floor(e.y) * n + Math.floor(e.x)], `seed ${seed}`).toBe(1);
    }
  });
  it.each([2, 4, 7, 42])('seed %i: nobody gets stuck on the way in', (seed) => {
    const w = createWide(seed), core = getCore(w);
    w.wave = 11;
    w.nextWave = w.tick + 1;
    for (let t = 0; t < 130 * TICKS_PER_SECOND; t++) { core.hp = 1e6; if (t === 40) w.nextWave = Infinity; step(w); }
    const all = attackers(w), lost = all.filter((e) => Math.hypot(e.x - w.size / 2, e.y - w.size / 2) > 9 && !['spitter', 'brood'].includes(e.type ?? 'crawler'));
    expect(all.length).toBeGreaterThan(10);
    expect(lost.map((e) => `${e.type} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`)).toEqual([]);
  });
  it('keeps up with real time in a big fight', () => {
    const w = createWide(3);
    w.wave = 14;
    w.nextWave = w.tick + 1;
    const from = performance.now();
    run(w, 30);
    expect((performance.now() - from) / 30).toBeLessThan(400);
  });
});

describe('verdanite and nests', () => {
  const raw = (r: Res): number => r === 'green' ? 1 : RECIPES[r as keyof typeof RECIPES] ? RECIPES[r as keyof typeof RECIPES]!.needs.reduce((n, [k, c]) => n + (raw(k) * c) / RECIPES[r as keyof typeof RECIPES]!.toCount, 0) : 0;
  const green = (c: Partial<Amounts>) => Object.entries(c).reduce((n, [r, k]) => n + raw(r as Res) * k!, 0);
  const tech = (ids: string[]) => ids.reduce((n, id) => n + green(upgrade(id)!.cost), 0);
  const patches = (seed: number) => {
    const w = createWide(seed), nests = nestsOf(w).map(() => 0);
    let open = 0;
    w.ore.forEach((o, i) => {
      if (!o || w.red[i] !== 2) return;
      if (!guarded(w, i)) { open += o; return; }
      const d = nestsOf(w).map((e) => Math.hypot(e.x - (i % w.size) - 0.5, e.y - Math.floor(i / w.size) - 0.5));
      nests[d.indexOf(Math.min(...d))] += o;
    });
    return { open, nests: nests.sort((a, b) => b - a) };
  };
  it('has the Gate cost more than two nests can give, but no more than three', () => {
    const w = createWide(1), least = tech(pathTo(w, 'gate')) + green(BUILDINGS.fabricator.cost) + green(BUILDINGS.gate.cost) + GATE.stages.reduce((n, s) => n + green(Object.fromEntries(s.needs)), 0);
    for (const s of SEEDS) {
      const { open, nests } = patches(s);
      expect(open + nests[0] + nests[1], `seed ${s}`).toBeLessThan(least);
      expect(open + nests[2] + nests[3] + nests[4], `seed ${s}`).toBeGreaterThan(least * 1.1);
    }
  });
  it('leaves plenty in the open for the first cannon and its warheads', () => {
    const first = tech(pathTo(createWide(1), 'cannon')) + green(BUILDINGS.fabricator.cost) + green(BUILDINGS.cannon.cost) + 12 * raw('warhead');
    for (const s of SEEDS) expect(patches(s).open, `seed ${s}`).toBeGreaterThan(first);
  });
  it('has nothing else that takes verdanite before the first nest is gone', () => {
    const w = createWide(1), locked = (id: string) => pathTo(w, id).includes('spoils');
    w.research = [];
    for (const u of UPGRADES) if (!locked(u.id) && !['alloy', 'cannon'].includes(u.id)) expect(green(u.cost), u.id).toBe(0);
    w.research = UPGRADES.filter((u) => u.id !== 'spoils' && !locked(u.id)).map((u) => u.id);
    for (const [type, d] of Object.entries(BUILDINGS)) if (d.buildable && unlocked(w, type as BuildingType)) {
      expect(green(d.cost), type).toBe(0);
      const { mark } = bonus(w), costs = MARKS.cost[type as BuildingType];
      for (let k = 1; k < mark; k++) if (costs) expect(green(costs[k - 1]), `${type} mark ${k + 1}`).toBe(0);
      if (d.turret && type !== 'cannon') for (const r of d.turret.feeds) expect(raw(r), `${type} takes ${r}`).toBe(0);
    }
  });
  it('completes the step in the tree when a nest falls, and lets the rest go ahead', () => {
    const w = calm(createWide(3)), core = getCore(w);
    w.research = pathTo(w, 'fabricator').concat(pathTo(w, 'laser')).filter((id, i, all) => all.indexOf(id) === i);
    command(w, { type: 'research', id: 'spoils' });
    expect(w.queue).toEqual([]);
    command(w, { type: 'research', id: 'plasma' });
    expect(w.queue).toEqual(['plasma']);
    expect([current(w), stateOf(w, upgrade('plasma')!)]).toEqual([undefined, 'queued']);
    // Something that can go ahead does so meanwhile.
    command(w, { type: 'research', id: 'mend' });
    expect(current(w)!.id).toBe(w.queue[1]);
    core.hp = 1e9;
    run(w, 1);
    expect(w.research).not.toContain('spoils');
    w.enemies.find((e) => e.type === 'nest')!.hp = 0;
    run(w, 1);
    expect(w.research).toContain('spoils');
    expect(current(w)!.id).toBe('plasma');
  });
  it('counts a nest that fell earlier, and is left out where there are none', () => {
    const w = calm(createWide(3));
    w.enemies = w.enemies.slice(1);
    run(w, 1);
    expect(w.research).toEqual([]);
    w.research = pathTo(w, 'fabricator');
    run(w, 1);
    expect(w.research).toContain('spoils');
    const small = createWorld(1);
    expect(pathTo(small, 'rail')).not.toContain('spoils');
    expect(pathTo(small, 'rail')).toContain('fabricator');
    expect(stepOf(upgrade('rail')!, small)).toBe(5);
  });
  it('keeps drones and rigs off the verdanite until the nest beside it is gone', () => {
    const w = calm(createWide(3)), e = nestsOf(w)[0], tile = w.ore.findIndex((o, i) => o > 0 && w.red[i] === 2 && Math.hypot(e.x - (i % w.size), e.y - Math.floor(i / w.size)) < 11), d = w.drones[0];
    const send = () => command(w, { type: 'order', drones: [d.id], target: { kind: 'ore', tile } });
    const spots = () => { let n = 0; for (let y = -3; y < 1; y++) for (let x = -3; x < 1; x++) n += +canPlace(w, 'rig', (tile % w.size) + x, Math.floor(tile / w.size) + y); return n; };
    send();
    expect([d.job, spots()]).toEqual([null, 0]);
    d.job = { kind: 'mine', tile };
    run(w, 60);
    expect(w.mined.green).toBe(0);
    w.enemies = w.enemies.filter((o) => o !== e);
    send();
    run(w, 60);
    expect(w.mined.green).toBeGreaterThan(0);
    expect(spots()).toBeGreaterThan(0);
  });
});
