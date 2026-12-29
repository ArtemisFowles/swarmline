import { describe, expect, it } from 'vitest';
import { BUILDINGS, TICKS_PER_SECOND, amounts, type Amounts, type BuildingType, type Res } from '../src/sim/data';
import { canPlace, command, getCore, step } from '../src/sim/sim';
import { openings } from '../src/sim/belts';
import { between, isUp, planShield, shields } from '../src/sim/shields';
import { createWorld, makeBuilding, type World } from '../src/sim/world';
import { Trace } from '../src/view/trace';

const N = 64, at = (x: number, y: number) => y * N + x;
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };
function empty(): World {
  const w = createWorld(1);
  w.rocks.fill(0); w.ore.fill(0); w.oreMax.fill(0); w.red.fill(0);
  w.nextWave = 1e9;
  w.autoLoad = w.autoRepair = false;
  getCore(w).ore = amounts({ blue: 150 });
  return w;
}
function add(w: World, type: BuildingType, x: number, y: number, ore: Partial<Amounts> = {}, holds: Res = 'blue') {
  const b = makeBuilding(w.nextId++, type, x, y);
  Object.assign(b, { done: true, holds, ore: amounts(ore) });
  w.buildings.push(b);
  return b;
}
function lay(w: World, ...points: [number, number][]) {
  const t = new Trace(w, at(...points[0]));
  points.slice(1).forEach((p) => t.to(at(...p)));
  return command(w, { type: 'lay-belt', belts: t.belts() });
}
const bug = (w: World, x: number, y: number, hp = 1e6) => { w.enemies.push({ id: w.nextId++, x, y, hp, timer: 0 }); return w.enemies.at(-1)!; };
const order = (w: World, drones: number[], id: number) => command(w, { type: 'order', drones, target: { kind: 'building', id } });

describe('machines', () => {
  it('follow their recipe exactly and stop when the output is full', () => {
    const w = empty(), s = add(w, 'smelter', 10, 10, { blue: 9 });
    run(w, 2.05);
    expect(s.ore).toEqual(amounts({ blue: 5, plate: 1 }));
    run(w, 20);
    expect(s.ore).toEqual(amounts({ blue: 1, plate: 4 }));
    const f = add(w, 'factory', 20, 10, { plate: 12, ammo: 16 });
    run(w, 30);
    expect(f.ore).toEqual(amounts({ plate: 10, ammo: 20 }));
    expect(w.made).toBe(4);
  });
  it('a full belt line turns stored ore into loaded turrets', () => {
    const w = empty();
    add(w, 'depot', 3, 10, { blue: 100 });
    add(w, 'depot', 3, 6, { blue: 100 });
    const s = add(w, 'smelter', 16, 10), f = add(w, 'factory', 22, 10), d = add(w, 'depot', 30, 10, {}, 'ammo'), t = add(w, 'turret', 38, 10);
    lay(w, [4, 10], [16, 10]);
    lay(w, [4, 7], [8, 7], [8, 10]);
    lay(w, [17, 10], [22, 10]);
    lay(w, [24, 10], [30, 10]);
    lay(w, [31, 10], [38, 10]);
    run(w, 90);
    expect(t.good).toBe(BUILDINGS.turret.turret!.maxShots);
    expect(d.ore.ammo).toBeGreaterThan(20);
    expect(d.ore.blue + d.ore.plate).toBe(0);
    // Nothing raw leaks past a machine.
    expect(w.belts.filter((b) => b.tile % N > 24).every((b) => b.items.every((i) => i.res === 'ammo'))).toBe(true);
    expect(s.ore.plate + f.ore.ammo).toBeLessThanOrEqual(36);
  });
  it('drones can run the whole chain without belts', () => {
    const w = empty(), s = add(w, 'smelter', 36, 30), f = add(w, 'factory', 36, 34);
    order(w, [w.drones[0].id], s.id);
    order(w, [w.drones[1].id], f.id);
    run(w, 90);
    expect(w.made).toBeGreaterThan(10);
  });
  it('miners never drop ore into a machine by accident', () => {
    const w = empty(), s = add(w, 'smelter', 40, 31);
    getCore(w).ore.blue = 0;
    for (let x = 43; x < 46; x++) w.ore[at(x, 32)] = w.oreMax[at(x, 32)] = 50;
    command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'ore', tile: at(44, 32) } });
    run(w, 40);
    expect(s.ore.blue).toBe(0);
    expect(getCore(w).ore.blue).toBeGreaterThan(0);
  });
});

describe('real ammo', () => {
  it('is preferred by auto-load, and kills with half the shots', () => {
    const kills = (res: Res) => {
      const w = empty(), t = add(w, 'turret', 38, 32);
      getCore(w).ore = amounts({ blue: 100, [res]: 50 });
      w.autoLoad = true;
      run(w, 25);
      if (res === 'ammo') expect(t.good).toBe(t.ammo);
      w.autoLoad = false;
      const before = t.ammo;
      for (let i = 0; i < 3; i++) bug(w, 44.5, 30.5 + i * 2, 30);
      run(w, 4);
      expect(w.kills).toBe(3);
      return before - t.ammo;
    };
    expect(kills('blue')).toBe(30);
    expect(kills('ammo')).toBe(15);
  });
  it('carries spare damage from a heavy shot into the next enemy', () => {
    const w = empty(), h = add(w, 'heavy', 38, 32);
    Object.assign(h, { ammo: 2, good: 1 });
    for (let i = 0; i < 4; i++) bug(w, 44 + i * 0.7, 32.5, 10);
    run(w, 0.1);
    expect(w.kills).toBe(2);
    run(w, 0.4);
    expect(w.kills).toBe(3);
  });
});

const wall = (w: World, ...pts: [number, number][]) => {
  let from: number | null = null;
  for (const p of pts) {
    const plan = planShield(w, from, at(...p));
    expect(plan.ok, `to ${p}`).toBe(true);
    command(w, { type: 'place-shield', points: plan.points, drones: w.drones.map((d) => d.id) });
    from = plan.points.at(-1)!;
  }
};

describe('shield walls', () => {
  const finish = (w: World) => w.buildings.forEach((b) => { b.done = true; b.hp = BUILDINGS[b.type].hp; });
  const posts = (w: World) => w.buildings.filter((b) => b.type === 'pylon');
  const ring: [number, number][] = [[27, 27], [38, 27], [38, 38], [27, 38], [27, 27]];

  it('close a polygon corner by corner, adding pylons on long sides, and drones build it', () => {
    const w = empty();
    wall(w, ...ring);
    expect(posts(w).length).toBe(8); // four corners and one extra per side
    expect(shields(w).length).toBe(8);
    expect(shields(w).some((s) => isUp(w, s))).toBe(false);
    run(w, 120);
    expect(shields(w).every((s) => isUp(w, s))).toBe(true);
    expect(getCore(w).ore.blue).toBe(150 - 8 * BUILDINGS.pylon.cost.blue);
  });
  it('refuse to pass through buildings or to span too far', () => {
    const w = empty();
    expect(planShield(w, at(28, 32), at(36, 32)).ok).toBe(false); // the Core is in between
    expect(command(w, { type: 'place-shield', points: [at(5, 5), at(12, 12)], drones: [] })[0].type).toBe('notice');
  });
  it('stand at any angle without gaps, the same from either end', () => {
    const w = empty();
    for (let dx = -8; dx <= 8; dx++) for (let dy = -8; dy <= 8; dy++) {
      if (!dx && !dy) continue;
      const a = at(20, 20), b = at(20 + dx, 20 + dy), path = [a, ...(a < b ? between(w, a, b) : between(w, a, b).reverse()), b];
      expect(between(w, a, b)).toEqual(between(w, b, a));
      path.slice(1).forEach((t, i) => expect(Math.abs((t % N) - (path[i] % N)) + Math.abs(Math.floor(t / N) - Math.floor(path[i] / N))).toBe(1));
    }
    for (const to of [at(50, 7), at(3, 60), at(21, 21)]) {
      const plan = planShield(w, at(20, 20), to);
      expect(plan.ok).toBe(true);
      expect([plan.points[0], plan.points.at(-1)]).toEqual([at(20, 20), to]);
    }
  });
  it('a slanted ring keeps a crowd out until a pylon falls', () => {
    const w = empty();
    wall(w, [32, 22], [42, 30], [37, 42], [25, 41], [22, 29], [32, 22]);
    finish(w);
    const before = shields(w).length;
    for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; bug(w, 32.5 + Math.cos(a) * 16, 32.5 + Math.sin(a) * 16); }
    // Which tiles are inside: flood out from the Core.
    const wallTiles = new Set([...shields(w).flatMap((s) => s.tiles), ...posts(w).map((p) => at(p.x, p.y))]);
    const inside = new Set([at(32, 32)]);
    for (const t of inside) for (const o of [t + 1, t - 1, t + N, t - N]) if (!wallTiles.has(o)) inside.add(o);
    expect(inside.size).toBeLessThan(400);
    let bites = 0;
    while (shields(w).length === before && bites++ < 6000) {
      step(w);
      if (shields(w).length === before) for (const e of w.enemies) expect(inside.has(at(Math.floor(e.x), Math.floor(e.y)))).toBe(false);
    }
    expect(shields(w).length).toBeLessThan(before);
    run(w, 40);
    expect(getCore(w).hp).toBeLessThan(600);
  });
  it('pass each hit on to both pylons, and fall when one is lost', () => {
    const w = empty();
    wall(w, ...ring);
    finish(w);
    const e = bug(w, 45.5, 35.5);
    let steps = 0;
    while (posts(w).length === 8 && steps++ < 20000) {
      step(w);
      if (shields(w).length === 8) expect(e.x).toBeGreaterThan(38);
    }
    const lost = steps / TICKS_PER_SECOND;
    // Half of 3 damage a second against 350 health, on two pylons at once.
    expect(lost).toBeGreaterThan(230);
    // Both wore down equally, so both go, and take their other shields with them.
    expect(posts(w).length).toBe(6);
    expect(shields(w).length).toBe(5);
    run(w, 30);
    expect(getCore(w).hp).toBeLessThan(600);
  });
  it('send the swarm around through an opening', () => {
    const w = empty();
    wall(w, ...ring.slice(1)); // top side open
    finish(w);
    bug(w, 45.5, 32.5);
    let hit: string | undefined;
    for (let i = 0; i < 60 * TICKS_PER_SECOND && !hit; i++) for (const e of step(w)) if (e.type === 'attacked') hit = w.buildings.find((b) => b.id === e.id)!.type;
    expect(hit).toBe('core');
  });
  it('let turret fire and belts through, and cannot be built over', () => {
    const w = empty();
    lay(w, [33, 31], [44, 31]);
    wall(w, ...ring);
    finish(w);
    expect(canPlace(w, 'turret', 38, 30)).toBe(false);
    const d = add(w, 'depot', 45, 31);
    lay(w, [44, 31], [45, 31]);
    run(w, 10);
    expect(d.ore.blue).toBeGreaterThan(0);
    add(w, 'turret', 36, 35).ammo = 32;
    for (let i = 0; i < 3; i++) bug(w, 42, 34 + i, 30);
    run(w, 5);
    expect(w.kills).toBe(3);
  });
  it('drop when a pylon is removed', () => {
    const w = empty();
    wall(w, [10, 10], [15, 10]);
    finish(w);
    command(w, { type: 'demolish', id: posts(w)[0].id });
    expect(shields(w)).toEqual([]);
  });
});

describe('removing an area', () => {
  it('clears buildings, belts and shields inside it, keeps the Core, and returns the materials', () => {
    const w = empty();
    const d = add(w, 'depot', 40, 32, { blue: 20 }), far = add(w, 'depot', 50, 50);
    lay(w, [33, 32], [40, 32]);
    wall(w, [36, 28], [36, 36]);
    getCore(w).ore.blue = 50;
    command(w, { type: 'remove-area', x0: 41, y0: 40, x1: 30, y1: 26 });
    expect(w.buildings.map((b) => b.id)).toEqual([getCore(w).id, far.id]);
    expect(w.belts).toEqual([]);
    expect(w.links).toEqual([]);
    expect(getCore(w).ore.blue + far.ore.blue).toBe(50 + 6 + 20 + BUILDINGS.depot.cost.blue / 2);
    expect(w.buildings).not.toContain(d);
  });
});

describe('belts through buildings', () => {
  const full = (type: 'turret' | 'heavy') => BUILDINGS[type].turret!.maxShots;
  it('one line fills a whole row of turrets, and refills each as it fires', () => {
    const w = empty(), row = [38, 41, 44].map((x) => add(w, 'turret', x, 32)), big = add(w, 'heavy', 47, 32);
    lay(w, [33, 32], [47, 32]);
    expect(w.belts.length).toBe(13); // 34 to 46, under the three small turrets
    run(w, 40);
    expect(row.map((t) => t.ammo)).toEqual([full('turret'), full('turret'), full('turret')]);
    expect(big.ammo).toBe(full('heavy'));
    row[0].ammo = row[2].ammo = 0;
    run(w, 10);
    expect(row.every((t) => t.ammo === full('turret'))).toBe(true);
  });
  it('can be continued from the last turret, even a big one grabbed off centre', () => {
    const w = empty(), a = add(w, 'heavy', 38, 32), b = add(w, 'turret', 44, 33);
    lay(w, [33, 32], [38, 32]);
    lay(w, [39, 33], [44, 33]);
    run(w, 30);
    expect([a.ammo, b.ammo]).toEqual([full('heavy'), full('turret')]);
  });
  it('turrets and pylons can be placed on a belt that is already running', () => {
    const w = empty();
    lay(w, [33, 32], [45, 32]);
    expect(['turret', 'heavy', 'pylon'].every((t) => canPlace(w, t as BuildingType, 40, 32))).toBe(true);
    expect(canPlace(w, 'depot', 40, 32)).toBe(false);
    const t = add(w, 'turret', 40, 32);
    run(w, 20);
    expect(t.ammo).toBe(full('turret'));
    expect(openings(w, t.id)).toEqual(new Set([`${at(40, 32)}:0`, `${at(40, 32)}:2`]));
    command(w, { type: 'remove-belts', tiles: w.belts.map((b) => b.tile) });
    expect(openings(w, t.id).size).toBe(0);
  });
  it('dragged through machines, one stroke builds the whole ammo chain', () => {
    const w = empty(), src = add(w, 'depot', 5, 10, { blue: 100 });
    add(w, 'smelter', 12, 10); add(w, 'factory', 18, 10);
    const t = add(w, 'turret', 25, 10), u = add(w, 'turret', 28, 10);
    lay(w, [6, 10], [28, 10]);
    src.ore.blue = 100;
    run(w, 90);
    expect([t.good, u.good]).toEqual([full('turret'), full('turret')]);
  });
  it('do not jam: a line past turrets into a red depot carries only red', () => {
    const w = empty(), t = add(w, 'turret', 38, 32), d = add(w, 'depot', 42, 32, {}, 'red');
    getCore(w).ore.red = 30;
    lay(w, [33, 32], [42, 32]);
    run(w, 30);
    expect(d.ore.red).toBe(30);
    expect(t.ammo).toBe(0);
  });
});

describe('building sites', () => {
  it('are flimsy until finished', () => {
    const w = empty();
    command(w, { type: 'place', building: 'turret', x: 20, y: 20, drones: [] });
    expect(w.buildings[1].hp).toBeLessThan(BUILDINGS.turret.hp / 4);
    run(w, 60);
    expect(w.buildings[1]).toMatchObject({ done: true, hp: BUILDINGS.turret.hp });
  });
});

describe('switching machines off', () => {
  it('stops them using anything, by belt or by drone, until they are switched on again', () => {
    const w = empty(), store = add(w, 'depot', 10, 10, { blue: 100 }), m = add(w, 'smelter', 16, 10, {}, 'plate'), core = getCore(w);
    lay(w, [12, 10], [16, 10]);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: m.id } });
    run(w, 20);
    expect(m.ore.plate).toBeGreaterThan(0);
    command(w, { type: 'switch', id: m.id, on: false });
    run(w, 15);
    const all = () => [store.ore.blue, m.ore.blue, m.ore.plate, core.ore.blue], before = all();
    run(w, 30);
    expect(all()).toEqual(before);
    expect(m.timer).toBe(0);
    expect(w.drones[0]).toMatchObject({ cargo: 0, status: 'standing-by' });
    command(w, { type: 'switch', id: m.id, on: true });
    run(w, 10);
    expect(m.timer + m.ore.plate).toBeGreaterThan(before[2]);
    expect(w.drones[0].job?.kind).toBe('feed');
  });
  it('lets a splitter send everything the other way', () => {
    const w = empty();
    add(w, 'depot', 10, 10, { blue: 100 });
    const a = add(w, 'smelter', 18, 10, {}, 'plate'), b = add(w, 'smelter', 14, 14, {}, 'plate');
    lay(w, [12, 10], [18, 10]);
    lay(w, [15, 10], [15, 14]);
    command(w, { type: 'switch', id: a.id, on: false });
    run(w, 40);
    expect(a.ore.blue + a.ore.plate).toBe(0);
    expect(b.ore.plate).toBeGreaterThan(5);
  });
  it('works for labs, but not for turrets or storage', () => {
    const w = empty(), lab = add(w, 'lab', 10, 10, { blue: 10 }), gun = add(w, 'turret', 20, 20);
    command(w, { type: 'research', id: 'drills' });
    for (const id of [lab.id, gun.id, getCore(w).id]) command(w, { type: 'switch', id, on: false });
    run(w, 10);
    expect([w.studied.blue, lab.ore.blue, gun.paused, getCore(w).paused]).toEqual([0, 10, undefined, undefined]);
  });
});

describe('small ingredient buffers', () => {
  it('hold three crafts of each ingredient, whoever brings them', () => {
    for (const [type, holds, res, most] of [['smelter', 'plate', 'blue', 6], ['smelter', 'screw', 'blue', 3], ['factory', 'ammo', 'plate', 3]] as [BuildingType, Res, Res, number][]) {
      for (const belt of [true, false]) {
        const w = empty(), m = add(w, type, 16, 10, {}, holds);
        add(w, 'depot', 10, 10, { [res]: 100 }, res);
        if (belt) lay(w, [12, 10], [16, 10]);
        else command(w, { type: 'order', drones: w.drones.map((d) => d.id), target: { kind: 'building', id: m.id } });
        let top = 0;
        for (let i = 0; i < 40 * TICKS_PER_SECOND; i++) { step(w); top = Math.max(top, m.ore[res]); }
        expect(top, `${type} ${holds} ${belt}`).toBe(most);
      }
    }
  });
  it('do not block a belt that carries two ingredients, nor hoard one that comes alone', () => {
    const w = empty(), m = add(w, 'assembler', 18, 9, {}, 'sprocket'), a = add(w, 'depot', 8, 10, { plate: 100 }, 'plate'), b = add(w, 'depot', 10, 14, {}, 'screw');
    lay(w, [10, 10], [18, 10]);
    lay(w, [11, 13], [11, 10]);
    run(w, 40);
    expect(a.ore.plate).toBe(97);
    b.ore.screw = 100;
    let made = 0;
    for (let i = 0; i < 100 * TICKS_PER_SECOND; i++) { step(w); made += m.ore.sprocket; m.ore.sprocket = 0; }
    expect(made).toBeGreaterThan(44);
  });
});

describe('one belt with two ingredients, split between machines', () => {
  const feed = (holds: Res, second: BuildingType = 'assembler') => {
    const w = empty(), a = add(w, 'assembler', 24, 10, {}, holds), b = add(w, second, 18, 15, {}, second === 'factory' ? 'ammo' : holds), core = getCore(w);
    Object.assign(core, { x: 8, y: 9 });
    lay(w, [11, 10], [24, 10]);
    lay(w, [19, 10], [19, 15]);
    /** Runs with a full Core, and takes away what is made. */
    const made = (seconds: number) => {
      const got = [0, 0];
      for (let i = 0; i < seconds; i++) {
        core.ore = amounts({ flux: 100, screw: 100, plate: 100 });
        run(w, 1);
        [a, b].forEach((m, k) => { for (const r of ['coil', 'sprocket', 'ammo'] as Res[]) { got[k] += m.ore[r]; m.ore[r] = 0; } });
      }
      return got;
    };
    return { w, a, b, made };
  };
  it('keeps every machine going', () => {
    for (const [holds, second] of [['coil', 'assembler'], ['sprocket', 'assembler'], ['sprocket', 'factory']] as [Res, BuildingType][]) {
      const { made } = feed(holds, second);
      made(20);
      // 60 seconds are 30 crafts.
      for (const n of made(60)) expect(n, `${holds} ${second}`).toBeGreaterThan(24);
    }
  });
  it('still does after one or both of them are set to something else', () => {
    for (const both of [true, false]) {
      const { w, a, b, made } = feed('coil');
      made(30);
      for (const m of both ? [a, b] : [a]) command(w, { type: 'assign-depot', id: m.id, holds: 'sprocket' });
      made(20);
      for (const n of made(60)) expect(n).toBeGreaterThan(20);
      expect(a.ore.flux + a.ore.coil).toBe(0);
    }
  });
  it('works from separate depots, with a different recipe on each branch', () => {
    const w = empty(), core = getCore(w), a = add(w, 'assembler', 24, 10, {}, 'coil'), b = add(w, 'assembler', 18, 15, {}, 'coil');
    const from = [add(w, 'depot', 9, 10, {}, 'flux'), add(w, 'depot', 12, 6, {}, 'screw'), add(w, 'depot', 14, 6, {}, 'plate')];
    lay(w, [10, 10], [24, 10]);
    lay(w, [12, 8], [12, 10]);
    lay(w, [14, 8], [14, 10]);
    lay(w, [19, 10], [19, 15]);
    let got = [0, 0];
    const go = (seconds: number) => {
      got = [0, 0];
      for (let i = 0; i < seconds; i++) {
        for (const d of from) d.ore[d.holds] = 100;
        core.ore = amounts({ blue: 50 });
        run(w, 1);
        [a, b].forEach((m, k) => { got[k] += m.ore[m.holds]; m.ore[m.holds] = 0; });
      }
    };
    for (const holds of ['sprocket', 'coil', 'sprocket'] as Res[]) {
      go(40);
      command(w, { type: 'assign-depot', id: a.id, holds });
      go(30);
      go(100);
      for (const n of got) expect(n, `${holds}: ${got}`).toBeGreaterThan(25);
    }
  });
  it('clears a line that is already jammed with one ingredient', () => {
    const { w, a, b, made } = feed('coil');
    for (const m of [a, b]) m.ore.screw = 20;
    for (const q of w.belts) q.items = [{ res: 'screw', at: 0.5, from: 2 }];
    made(40);
    for (const n of made(60)) expect(n).toBeGreaterThan(24);
  });
});
