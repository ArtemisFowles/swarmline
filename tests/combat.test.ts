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

describe('turrets', () => {
  it('kill what comes into range, spending one shot per hit', () => {
    const w = createWorld(5), c = centre(getCore(w));
    const b = turret(w, c.x + 3, c.y, 40);
    w.enemies.push({ id: 999, x: c.x + 7, y: c.y, hp: 30, timer: 0 });
    run(w, 4);
    expect(w.kills).toBe(1);
    expect(b.ammo).toBe(37);
  });
  it('do nothing without ammo', () => {
    const w = createWorld(5), c = centre(getCore(w));
    turret(w, c.x + 3, c.y, 0);
    w.enemies.push({ id: 999, x: c.x + 6, y: c.y, hp: 30, timer: 0 });
    run(w, 5);
    expect(w.kills).toBe(0);
  });
  it('one supply drone fills a cluster, and no ore is lost', () => {
    const w = createWorld(5), c = centre(getCore(w));
    getCore(w).ore.blue = 100;
    const a = turret(w, c.x + 4, c.y, 0), b = turret(w, c.x + 4, c.y + 3, 0);
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: a.id } });
    run(w, 90);
    expect([a.ammo, b.ammo]).toEqual([TURRET.maxShots, TURRET.maxShots]);
    expect(totalOre(w, 'blue') + w.drones[0].cargo).toBe(100 - (2 * TURRET.maxShots) / TURRET.shotsPerOre);
    expect(w.drones[0].status).toBe('standing-by');
  });
});

describe('damage', () => {
  it('destroys buildings, frees their drones, and mends once left alone', () => {
    const w = createWorld(5), c = centre(getCore(w));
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
  const w = createWorld(seed), c = centre(getCore(w));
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
        put(core.ore.red >= 20 ? 'heavy' : 'turret', c.x + Math.cos(a) * 5, c.y + Math.sin(a) * 5);
      } else if (!count('bay') && core.ore.red >= 10) put('bay', c.x, c.y - 4);
      else if (count('depot') < 2 && w.drones.length >= 6) put('depot', t % w.size, t / w.size);
    }
    const bay = w.buildings.some((b) => b.type === 'bay' && b.done);
    if (!core.queue && core.ore.blue >= 20 && w.drones.length < (bay ? 8 : 4)) command(w, { type: 'queue-drone' });
    const post = w.buildings.find((b) => b.done && BUILDINGS[b.type].turret);
    const suppliers = w.drones.filter((d) => d.job?.kind === 'supply').length;
    if (supply && post && suppliers < (w.drones.length > 5 ? 2 : 1)) send(w.drones[suppliers].id, { kind: 'building', id: post.id });
    const full = w.buildings.find((b) => b.type === 'depot' && b.holds === 'blue' && b.ore.blue >= 20);
    const ferry = w.drones.find((d) => d.job?.kind === 'ferry');
    if (full && core.ore.blue < 30 && !ferry) send(w.drones[2].id, { kind: 'building', id: full.id });
    else if (ferry && !full) ferry.job = null;
    const onRed = w.drones.find((d) => d.job?.kind === 'mine' && w.red[d.job.tile]);
    if (!onRed && w.cleared >= 1 && core.ore.red < 40) send(w.drones[w.drones.length - 1].id, { kind: 'ore', tile: oreNear(c.x, c.y, 1) });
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
    const ws = seeds.map((s) => play(s, 1));
    sum('steady', ws);
    expect(wins(ws)).toBeGreaterThanOrEqual(7);
  });
  it('a player who builds few turrets usually loses', () => {
    const ws = seeds.map((s) => play(s, 0.2));
    sum('few turrets', ws);
    expect(wins(ws)).toBeLessThanOrEqual(3);
  });
  it('turrets that are never loaded do not save you', () => {
    expect(wins(seeds.map((s) => play(s, 1, false)))).toBe(0);
  });
});
