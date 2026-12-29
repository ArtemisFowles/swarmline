import { describe, expect, it } from 'vitest';
import { spawnPoint, waveAngles } from '../src/sim/combat';
import { BUILDINGS, TICKS_PER_SECOND, WAVES } from '../src/sim/data';
import { canPlace, command, getCore, step, totalOre } from '../src/sim/sim';
import { centre, createWorld, makeBuilding, type World } from '../src/sim/world';

const TURRET = BUILDINGS.turret.turret!;
const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };

function spot(w: World, type: 'depot' | 'bay' | 'turret' | 'heavy', x: number, y: number) {
  let best = { x: 0, y: 0 }, bd = Infinity;
  for (let ty = 0; ty < w.size; ty++) for (let tx = 0; tx < w.size; tx++) {
    const dist = Math.hypot(tx + BUILDINGS[type].w / 2 - x, ty + BUILDINGS[type].h / 2 - y);
    if (dist < bd && canPlace(w, type, tx, ty)) { bd = dist; best = { x: tx, y: ty }; }
  }
  return best;
}
/** Adds a finished turret at the given spot. */
function turret(w: World, x: number, y: number, ammo: number) {
  const p = spot(w, 'turret', x, y), b = makeBuilding(w.nextId++, 'turret', p.x, p.y);
  Object.assign(b, { done: true, ammo });
  w.buildings.push(b);
  return b;
}

describe('waves', () => {
  it('arrive on schedule, from the announced side, at the announced size', () => {
    const w = createWorld(5), p = spawnPoint(w, waveAngles(w, 1)[0]);
    run(w, WAVES.firstSeconds - 1);
    expect(w.enemies.length).toBe(0);
    run(w, 1.1);
    expect(w.enemies.length).toBe(WAVES.size(1));
    for (const e of w.enemies) expect(Math.hypot(e.x - p.x, e.y - p.y)).toBeLessThan(5);
  });
  it('reach the base on every map, and destroy a Core that has no defense', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const w = createWorld(seed);
      for (let s = 0; s < 600 && !w.lost; s++) run(w, 1);
      expect(w.lost, `seed ${seed}`).toBe(true);
      expect(w.tick / TICKS_PER_SECOND).toBeGreaterThan(WAVES.firstSeconds + 30);
      const t = w.tick;
      run(w, 5);
      expect(w.tick).toBe(t);
    }
  });
  it('never walk through rocks', () => {
    const w = createWorld(4);
    w.nextWave = 1;
    for (let i = 0; i < 1500 && !w.lost; i++) {
      step(w);
      for (const e of w.enemies) expect(w.rocks[Math.floor(e.y) * w.size + Math.floor(e.x)]).toBe(0);
    }
  });
});

/** Automatic loading off, to test one thing at a time. */
const quiet = () => Object.assign(createWorld(5), { autoLoad: false });

describe('turrets', () => {
  it('kill what comes into range, spending one shot per hit', () => {
    const w = quiet(), c = centre(getCore(w));
    const b = turret(w, c.x + 3, c.y, 32);
    w.enemies.push({ id: 999, x: c.x + 7, y: c.y, hp: 30, timer: 0 });
    run(w, 4);
    expect(w.kills).toBe(1);
    expect(b.ammo).toBe(32 - 30 / TURRET.damage);
  });
  it('do nothing without ammo', () => {
    const w = quiet(), c = centre(getCore(w));
    turret(w, c.x + 3, c.y, 0);
    w.enemies.push({ id: 999, x: c.x + 6, y: c.y, hp: 30, timer: 0 });
    run(w, 5);
    expect(w.kills).toBe(0);
  });
  it('one supply drone fills a cluster, and no ore is lost', () => {
    const w = quiet(), c = centre(getCore(w));
    getCore(w).ore.blue = 100;
    const a = turret(w, c.x + 4, c.y, 0), b = turret(w, c.x + 4, c.y + 3, 0);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: a.id } });
    run(w, 90);
    expect([a.ammo, b.ammo]).toEqual([TURRET.maxShots, TURRET.maxShots]);
    expect(totalOre(w, 'blue') + w.drones[0].cargo).toBe(100 - (2 * TURRET.maxShots) / TURRET.shotsPerOre);
    expect(w.drones[0].status).toBe('standing-by');
  });
});

describe('swarm targets', () => {
  /** Open ground, no waves, finished buildings at the given spots. */
  function field(...list: [string, number, number, number?][]) {
    const w = quiet();
    w.rocks.fill(0); w.ore.fill(0);
    w.nextWave = 1e9;
    const made = list.map(([type, x, y, ammo]) => {
      const b = makeBuilding(w.nextId++, type as any, x, y);
      Object.assign(b, { done: true, ammo: ammo ?? 0 });
      w.buildings.push(b);
      return b;
    });
    return { w, made };
  }
  const bug = (w: World, x: number, y: number, hp = 1e6) => { const e = { id: w.nextId++, x, y, hp, timer: 0 }; w.enemies.push(e); return e as (typeof w.enemies)[number]; };
  const firstHit = (w: World, seconds = 60) => {
    for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) for (const ev of step(w)) if (ev.type === 'attacked') return ev.id;
    return null;
  };
  it('walk past a nearer depot to reach a turret', () => {
    const { w, made: [, turret] } = field(['depot', 46, 31], ['turret', 40, 32]);
    bug(w, 52.5, 32.5);
    expect(firstHit(w)).toBe(turret.id);
  });
  it('but not across the whole map: a far decoy does not protect the base', () => {
    const { w, made: [depot] } = field(['depot', 46, 31], ['turret', 5, 5]);
    bug(w, 52.5, 32.5);
    expect(firstHit(w)).toBe(depot.id);
  });
  it('are not fooled by an unfinished turret', () => {
    const { w, made: [site, depot] } = field(['turret', 44, 32], ['depot', 40, 38]);
    site.done = false;
    bug(w, 50.5, 35.5);
    expect(firstHit(w)).toBe(depot.id);
  });
  it('leave the Core until last', () => {
    const { w } = field(['depot', 46, 40], ['bay', 40, 34], ['turret', 40, 40]);
    bug(w, 50.5, 32.5);
    const order: string[] = [];
    for (let i = 0; i < 400000 && !w.lost; i++) for (const ev of step(w)) if (ev.type === 'destroyed') order.push(ev.building);
    expect(order).toEqual(['turret', 'bay', 'depot']);
    expect(w.lost).toBe(true);
  });
  it('turn together on the turret that shoots them, even past a closer empty one', () => {
    const { w, made: [empty, gun] } = field(['turret', 49, 26], ['turret', 46, 38, 32]);
    const near = bug(w, 50.5, 33.5), friend = bug(w, 51.5, 33.5), far = bug(w, 50.5, 12.5);
    run(w, 1);
    expect([near.target, friend.target, far.target]).toEqual([gun.id, gun.id, undefined]);
    far.x = 5.5;
    expect(firstHit(w)).toBe(gun.id);
    expect(empty.hp).toBe(BUILDINGS.turret.hp);
  });
  it('cut belts, but only when nothing better is near', () => {
    const { w } = field();
    const belts = Array.from({ length: 26 }, (_, i) => ({ tile: 32 * w.size + 34 + i, dir: 0 as const }));
    getCore(w).ore.blue = 100;
    command(w, { type: 'lay-belt', belts });
    const e = bug(w, 58.5, 28.5);
    let cuts = 0;
    for (let i = 0; i < 15 * TICKS_PER_SECOND; i++) cuts += step(w).filter((v) => v.type === 'belt-cut').length;
    expect(cuts).toBeGreaterThan(0);
    // Close to the Core it walks over the belt and leaves it alone.
    e.x = 38.5;
    e.y = 32.5;
    const left = w.belts.length;
    expect(firstHit(w, 20)).toBe(getCore(w).id);
    expect(w.belts.length).toBe(left);
  });
  it('go back to the list once that turret is gone', () => {
    const { w, made: [gun] } = field(['turret', 46, 38, 1]);
    const e = bug(w, 48.5, 38.5);
    run(w, 1);
    expect(e.target).toBe(gun.id);
    gun.hp = 1;
    run(w, 3);
    expect(w.buildings).not.toContain(gun);
    expect(e.target).toBeUndefined();
  });
  it('go around buildings, and break through only when walled off', () => {
    const wall: [string, number, number][] = [30, 32, 34].map((y) => ['depot', 45, y]);
    const open = field(['turret', 41, 32], ...wall);
    bug(open.w, 50.5, 33);
    expect(firstHit(open.w)).toBe(open.made[0].id);
    const ring: [string, number, number][] = [];
    for (let i = 0; i < 5; i++) ring.push(['depot', 38 + i * 2, 14], ['depot', 38 + i * 2, 22]);
    for (let i = 1; i < 4; i++) ring.push(['depot', 38, 14 + i * 2], ['depot', 46, 14 + i * 2]);
    const shut = field(['turret', 42, 19], ...ring);
    bug(shut.w, 55.5, 19.5);
    const first = firstHit(shut.w);
    expect(shut.w.buildings.find((b) => b.id === first)!.type).toBe('depot');
  });
});

describe('damage', () => {
  it('destroys buildings, frees their drones, and mends once left alone', () => {
    const w = quiet(), c = centre(getCore(w));
    const b = turret(w, c.x + 6, c.y, 0);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: b.id } });
    b.hp = 3;
    w.enemies.push({ id: 999, x: b.x + 1.3, y: b.y + 0.5, hp: 30, timer: 0 });
    run(w, 4);
    expect(w.buildings).not.toContain(b);
    expect(w.drones[0].job).toBeNull();
    w.enemies = [];
    getCore(w).hp = 500;
    run(w, 60);
    expect(getCore(w).hp).toBe(600);
  });
});

/** A simple scripted player: grows, adds a turret facing each coming wave, keeps drones on supply. */
function play(seed: number, turretsPerWave: number, supply = true): World {
  const w = createWorld(seed, 'rush'), c = centre(getCore(w));
  w.autoLoad = supply;
  const oreNear = (x: number, y: number, red = 0) => {
    let best = 0, bd = Infinity;
    w.ore.forEach((o, i) => {
      const d = Math.hypot((i % w.size) - x, Math.floor(i / w.size) - y);
      if (o > 0 && w.red[i] === red && d < bd) { bd = d; best = i; }
    });
    return best;
  };
  for (let s = 0; s < 1200 && !w.lost && w.finishedTick === null; s++) {
    const count = (...t: string[]) => w.buildings.filter((b) => t.includes(b.type)).length, core = getCore(w);
    const crew = w.drones.slice(-2).map((d) => d.id);
    const put = (type: 'depot' | 'bay' | 'turret' | 'heavy', x: number, y: number) =>
      command(w, { type: 'place', building: type, ...spot(w, type, x, y), drones: crew });
    const send = (id: number, target: any) => command(w, { type: 'order', drones: [id], target });
    if (w.buildings.every((b) => b.done) && w.drones.length >= 3) {
      const t = oreNear(c.x, c.y), next = waveAngles(w, w.wave + 1), have = count('turret', 'heavy');
      if (have < Math.min(10, Math.ceil((w.wave + 1) * turretsPerWave))) {
        const a = next[have % next.length];
        put(core.ore.red >= 30 ? 'heavy' : 'turret', c.x + Math.cos(a) * 5, c.y + Math.sin(a) * 5);
      } else if (!count('bay') && core.ore.red >= 10) put('bay', c.x, c.y - 4);
      else if (count('depot') < 2 && w.drones.length >= 6) put('depot', t % w.size, t / w.size);
    }
    const bay = w.buildings.some((b) => b.type === 'bay' && b.done);
    if (!core.queue && core.ore.blue >= 20 && w.drones.length < (bay ? 8 : 4)) command(w, { type: 'queue-drone' });
    const full = w.buildings.find((b) => b.type === 'depot' && b.holds === 'blue' && b.ore.blue >= 20);
    const ferry = w.drones.find((d) => d.job?.kind === 'ferry');
    if (full && core.ore.blue < 30 && !ferry) send(w.drones[2].id, { kind: 'building', id: full.id });
    else if (ferry && !full) ferry.job = null;
    const onRed = w.drones.find((d) => d.job?.kind === 'mine' && w.red[d.job.tile]);
    if (!onRed && w.cleared >= 1 && core.ore.red < 45) send(w.drones[w.drones.length - 1].id, { kind: 'ore', tile: oreNear(c.x, c.y, 1) });
    // Enough red for now: back to blue, as any player would do.
    if (onRed && core.ore.red >= 45) onRed.job = null;
    for (const d of w.drones) if (!d.job) send(d.id, { kind: 'ore', tile: oreNear(c.x, c.y) });
    run(w, 1);
  }
  return w;
}

describe('balance', () => {
  const sum = (name: string, ws: World[]) => console.log(name + '\n' + ws.map((w) =>
    `${w.finishedTick ? 'won' : w.lost ? 'lost' : 'stuck'} wave ${w.wave}, core ${Math.round(getCore(w).hp)}, ` +
    `${w.buildings.filter((b) => b.type === 'turret').length}+${w.buildings.filter((b) => b.type === 'heavy').length} turrets, ` +
    `${w.drones.length} drones, mined ${w.mined.blue}/${w.mined.red}, at ${(w.tick / 1200).toFixed(1)} min`).join('\n'));
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], wins = (ws: World[]) => ws.filter((w) => w.finishedTick !== null).length;
  it('a steady player usually wins', () => {
    // About 7 in 10 over many maps. Ten maps vary too much by luck, so use twenty.
    const ws = [...seeds, ...seeds.map((s) => s + 10)].map((s) => play(s, 1));
    sum('steady', ws);
    expect(wins(ws)).toBeGreaterThanOrEqual(11);
  }, 30000);
  it('a player who builds few turrets usually loses', () => {
    const ws = seeds.map((s) => play(s, 0.2));
    sum('few turrets', ws);
    expect(wins(ws)).toBeLessThanOrEqual(3);
  }, 30000);
  it('turrets that are never loaded do not save you', () => {
    expect(wins(seeds.map((s) => play(s, 1, false)))).toBe(0);
  });
});
