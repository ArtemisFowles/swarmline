import { describe, expect, it } from 'vitest';
import { BUILDINGS, DRONE, TICKS_PER_SECOND, WAVES, amounts } from '../src/sim/data';
import { canPlace, command, craftProgress, getCore, step, totalOre, lostBySwitch, space } from '../src/sim/sim';
import { centre, createWorld, migrate, WORLD_VERSION, type World } from '../src/sim/world';

const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };
const ids = (w: World) => w.drones.map((d) => d.id);
const cargo = (w: World) => w.drones.reduce((n, d) => n + d.cargo, 0);
const inGround = (w: World) => w.ore.reduce((a, o, i) => a + (w.red[i] ? 0 : o), 0);

function nearestOre(w: World, x: number, y: number, red = 0) {
  let best = -1, bd = Infinity;
  w.ore.forEach((o, i) => {
    const dist = Math.hypot((i % w.size) + 0.5 - x, Math.floor(i / w.size) + 0.5 - y);
    if (o > 0 && w.red[i] === red && dist < bd) { bd = dist; best = i; }
  });
  return best;
}
const coreOre = (w: World) => { const c = centre(getCore(w)); return nearestOre(w, c.x, c.y); };
const mine = (w: World, drones = ids(w)) => command(w, { type: 'order', drones, target: { kind: 'ore', tile: coreOre(w) } });

/** The placeable spot nearest to a point. */
function spot(w: World, type: 'depot' | 'bay', x: number, y: number) {
  let best = { x: 0, y: 0 }, bd = Infinity;
  for (let ty = 0; ty < w.size; ty++) for (let tx = 0; tx < w.size; tx++) {
    const dist = Math.hypot(tx + 1 - x, ty + 1 - y);
    if (dist < bd && canPlace(w, type, tx, ty)) { bd = dist; best = { x: tx, y: ty }; }
  }
  return best;
}
const placeNearCore = (w: World, type: 'depot' | 'bay', drones = ids(w)) => {
  const c = centre(getCore(w));
  return command(w, { type: 'place', building: type, ...spot(w, type, c.x, c.y), drones });
};

describe('map', () => {
  it('is the same for the same seed and always has ore near the Core', () => {
    expect(createWorld(7)).toEqual(createWorld(7));
    for (let s = 1; s <= 200; s++) {
      const w = createWorld(s), c = centre(getCore(w)), t = coreOre(w);
      expect(Math.hypot((t % w.size) - c.x, Math.floor(t / w.size) - c.y)).toBeLessThan(13);
      expect(w.rocks.some((r, i) => r && w.ore[i])).toBe(false);
    }
  });
});

describe('mining', () => {
  it('gives each drone its own tile and moves ore without creating or losing any', () => {
    const w = createWorld(1);
    const before = totalOre(w, 'blue') + inGround(w);
    mine(w);
    const tiles = w.drones.map((d) => d.job?.kind === 'mine' && d.job.tile);
    expect(new Set(tiles).size).toBe(2);
    run(w, 60);
    expect(w.mined.blue).toBeGreaterThan(20);
    expect(totalOre(w, 'blue') + cargo(w) + inGround(w)).toBe(before);
  });
  it('goes idle when the patch is empty, with nothing left in hand', () => {
    const w = createWorld(1), t = coreOre(w);
    w.ore = w.ore.map((_, i) => (i === t ? 3 : 0));
    mine(w, [w.drones[0].id]);
    run(w, 40);
    expect(w.drones[0]).toMatchObject({ job: null, cargo: 0 });
    expect(getCore(w).ore.blue).toBe(43);
  });
  it('waits when all storage is full, then resumes', () => {
    const w = createWorld(1);
    getCore(w).ore.blue = BUILDINGS.core.storage.blue;
    mine(w);
    run(w, 30);
    expect(w.drones[0].status).toBe('storage-full');
    // They came all the way in, and wait over the Core instead of stopping on the way.
    const core = getCore(w), c = centre(core), full = w.drones.filter((d) => d.status === 'storage-full');
    expect(full.every((d) => d.holding === core.id && Math.hypot(d.x - c.x, d.y - c.y) < 1)).toBe(true);
    getCore(w).ore.blue = 0;
    run(w, 10);
    expect(getCore(w).ore.blue).toBeGreaterThan(0);
    expect(w.drones.some((d) => d.holding !== undefined)).toBe(false);
  });
});

describe('construction', () => {
  it('uses exactly the cost, then sends drones back to mining', () => {
    const w = createWorld(1);
    mine(w);
    getCore(w).ore.blue = 100;
    const start = 100;
    placeNearCore(w, 'depot');
    run(w, 60);
    const depot = w.buildings.find((b) => b.type === 'depot')!;
    expect(depot).toMatchObject({ done: true, delivered: BUILDINGS.depot.cost });
    expect(totalOre(w, 'blue') + cargo(w)).toBe(start + w.mined.blue - BUILDINGS.depot.cost.blue);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
  });
  it('does not deadlock when storage is empty: miners dig the material themselves', () => {
    const w = createWorld(1);
    mine(w);
    getCore(w).ore.blue = 0;
    placeNearCore(w, 'depot');
    run(w, 150);
    expect(w.buildings.some((b) => b.type === 'depot' && b.done)).toBe(true);
  });
  it('one crew works through several sites', () => {
    const w = createWorld(1);
    getCore(w).ore = amounts({ blue: 150, red: 20 });
    placeNearCore(w, 'depot'); placeNearCore(w, 'bay');
    run(w, 90);
    expect(w.buildings.every((b) => b.done)).toBe(true);
  });
  it('rejects overlaps, rocks, ore and map edges', () => {
    const w = createWorld(1), core = getCore(w), o = coreOre(w), r = w.rocks.indexOf(1);
    expect(canPlace(w, 'depot', core.x, core.y)).toBe(false);
    expect(canPlace(w, 'depot', o % w.size, Math.floor(o / w.size))).toBe(false);
    expect(canPlace(w, 'depot', r % w.size, Math.floor(r / w.size))).toBe(false);
    expect(canPlace(w, 'depot', w.size - 1, 0)).toBe(false);
  });
  it('refunds sites in full and refuses to destroy stored ore', () => {
    const w = createWorld(1);
    placeNearCore(w, 'depot');
    const site = w.buildings[1];
    site.delivered.blue = 12;
    command(w, { type: 'demolish', id: site.id });
    expect(getCore(w).ore.blue).toBe(52);
    placeNearCore(w, 'depot');
    const depot = w.buildings[1];
    Object.assign(depot, { done: true, hp: 160, ore: amounts({ blue: 100, red: 0 }) });
    getCore(w).ore.blue = 100;
    command(w, { type: 'demolish', id: depot.id });
    expect(w.buildings).toContain(depot);
  });
});

describe('drones', () => {
  it('are paid for from the Core and stop at the limit', () => {
    const w = createWorld(1);
    getCore(w).ore.blue = 100;
    for (let i = 0; i < 5; i++) command(w, { type: 'queue-drone' });
    run(w, 40);
    expect(w.drones.length).toBe(4);
    expect(getCore(w).ore.blue).toBe(100 - 2 * DRONE.cost);
  });
  it('report progress on the drone being built', () => {
    const w = createWorld(1), core = getCore(w);
    expect(craftProgress(w, core)).toBeUndefined();
    command(w, { type: 'queue-drone' });
    run(w, DRONE.buildSeconds / 2);
    expect(craftProgress(w, core)).toBeCloseTo(0.5, 1);
    run(w, DRONE.buildSeconds);
    expect(craftProgress(w, core)).toBeUndefined();
  });
  it('ferry ore from a depot to the Core', () => {
    const w = createWorld(1);
    placeNearCore(w, 'depot');
    const depot = w.buildings[1];
    Object.assign(depot, { done: true, hp: 160, ore: amounts({ blue: 40, red: 0 }) });
    command(w, { type: 'order', drones: ids(w), target: { kind: 'building', id: depot.id } });
    run(w, 60);
    expect(depot.ore.blue).toBe(0);
    expect(getCore(w).ore.blue).toBe(80);
  });
});

describe('two ores', () => {
  const redTile = (w: World) => { const c = centre(getCore(w)); return nearestOre(w, c.x, c.y, 1); };
  it('red exists on every map, is reachable, and is much rarer than blue', () => {
    for (let s = 1; s <= 200; s++) {
      const w = createWorld(s), t = redTile(w);
      const red = w.ore.reduce((a, o, i) => a + (w.red[i] === 1 ? o : 0), 0);
      expect(Math.hypot((t % w.size) - 32, Math.floor(t / w.size) - 32), `seed ${s}`).toBeLessThan(20);
      expect(red).toBeGreaterThan(500);
      expect(inGround(w) / red).toBeGreaterThan(5);
    }
  });
  it('depots match the nearest patch, and never mix', () => {
    const w = createWorld(1), t = redTile(w);
    command(w, { type: 'place', building: 'depot', ...spot(w, 'depot', t % w.size, t / w.size), drones: [] });
    const depot = w.buildings[1];
    depot.done = true;
    expect(depot.holds).toBe('red');
    command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'ore', tile: t } });
    mine(w, [w.drones[1].id]);
    getCore(w).ore.blue = 150; // blue has nowhere to go but must still stay out of the red depot
    run(w, 60);
    expect(depot.ore.red).toBeGreaterThan(0);
    expect(depot.ore.blue).toBe(0);
  });
  it('a version 4 save gets the richer ore patches', () => {
    const w = createWorld(3), old: any = JSON.parse(JSON.stringify(w)), t = redTile(w);
    old.version = 4;
    const m = migrate(old)!;
    expect(m).toMatchObject({ version: WORLD_VERSION, nextWave: w.nextWave });
    expect([m.ore[t], m.oreMax[t]]).toEqual([w.ore[t] * 2, w.oreMax[t] * 2]);
  });
  describe('changing a depot that has things in it', () => {
    const setup = (blue: number, core: number) => {
      const w = createWorld(1);
      w.autoLoad = false;
      placeNearCore(w, 'depot', []);
      const d = w.buildings[1];
      Object.assign(d, { done: true, hp: 160, holds: 'blue', ore: amounts({ blue }) });
      getCore(w).ore = amounts({ blue: core });
      return { w, d };
    };
    it('drones move everything out, then go back to what they were doing', () => {
      const { w, d } = setup(60, 0);
      mine(w);
      expect(command(w, { type: 'assign-depot', id: d.id, holds: 'ammo' })).toEqual([]);
      expect(space(d, 'ammo')).toBe(40);
      run(w, 90);
      expect(d).toMatchObject({ holds: 'ammo', ore: amounts() });
      expect(getCore(w).ore.blue + cargo(w)).toBe(60 + w.mined.blue);
      expect(w.drones.every((x) => x.job?.kind === 'mine')).toBe(true);
    });
    it('loses only what has no room elsewhere', () => {
      const { w, d } = setup(60, 130);
      expect(lostBySwitch(w, d, 'red')).toBe(40);
      expect(command(w, { type: 'assign-depot', id: d.id, holds: 'red' })[0]).toMatchObject({ type: 'notice' });
      run(w, 40);
      expect(d.ore.blue).toBe(0);
      expect(getCore(w).ore.blue).toBe(150);
      expect(w.drones.every((x) => !x.job && !x.cargo)).toBe(true);
    });
    it('can be changed straight back without losing anything', () => {
      const { w, d } = setup(60, 50);
      command(w, { type: 'assign-depot', id: d.id, holds: 'red' });
      run(w, 6);
      command(w, { type: 'assign-depot', id: d.id, holds: 'blue' });
      run(w, 30);
      expect(d.ore.blue + getCore(w).ore.blue).toBe(110);
      expect(w.drones.every((x) => !x.job)).toBe(true);
    });
  });
  it('a depot placed as red stays red, even beside blue ore', () => {
    const w = createWorld(1), t = coreOre(w);
    getCore(w).ore.blue = 100;
    mine(w);
    command(w, { type: 'place', building: 'depot', ...spot(w, 'depot', t % w.size, t / w.size), drones: ids(w), holds: 'red' });
    run(w, 90);
    expect(w.buildings[1]).toMatchObject({ done: true, holds: 'red', ore: amounts({ blue: 0, red: 0 }) });
  });
  it('a drone sent from blue to red drops its blue first', () => {
    const w = createWorld(1), d = w.drones[0];
    Object.assign(d, { cargo: 3, cargoType: 'blue' });
    command(w, { type: 'order', drones: [d.id], target: { kind: 'ore', tile: redTile(w) } });
    run(w, 60);
    expect(getCore(w).ore.blue).toBe(43);
    expect(getCore(w).ore.red).toBeGreaterThan(0);
  });
  it('a drone holding leftovers still builds when storage is full', () => {
    const w = createWorld(1), d = w.drones[0];
    getCore(w).ore = amounts({ blue: 150, red: 50 });
    Object.assign(d, { cargo: 4, cargoType: 'red' });
    const before = getCore(w).ore.red + d.cargo;
    placeNearCore(w, 'depot', [d.id]);
    run(w, 40);
    expect(w.buildings[1].done).toBe(true);
    expect(getCore(w).ore.red).toBe(before);
  });
  it('a site short of red does not stop its crew from mining blue', () => {
    const w = createWorld(1);
    getCore(w).ore.blue = 100;
    mine(w);
    placeNearCore(w, 'bay');
    run(w, 90);
    const bay = w.buildings[1], before = w.mined.blue;
    expect(bay.delivered).toEqual(amounts({ blue: 40, red: 0 }));
    run(w, 30);
    expect(w.mined.blue).toBeGreaterThan(before);
    getCore(w).ore.red = 10;
    run(w, 30);
    expect(bay.done).toBe(true);
  });
});

describe('whole game', () => {
  it('survives a save and load mid-run with an identical result', () => {
    const a = createWorld(3);
    mine(a); run(a, 20); placeNearCore(a, 'depot');
    run(a, 3);
    const b: World = JSON.parse(JSON.stringify(a));
    run(a, 60); run(b, 60);
    expect(b).toEqual(a);
  });

  it('loads a version 1 save, keeping the base', () => {
    const w: any = createWorld(3);
    const red: number[] = w.red;
    w.tick = 9000;
    for (const k of ['enemies', 'wave', 'cleared', 'nextWave', 'kills', 'lost']) delete w[k];
    delete w.made; delete w.points; delete w.studied; delete w.research; delete w.autoRepair; delete w.links;
    for (const k of ['hp', 'hurt', 'ammo', 'good']) delete w.buildings[0][k];
    for (const d of w.drones) delete d.cargoType;
    delete w.red;
    w.ore = w.ore.map((o: number, i: number) => (red[i] ? 0 : o));
    w.oreMax = w.oreMax.map((o: number, i: number) => (red[i] ? 0 : o));
    w.version = 1; w.mined = 50;
    w.buildings[0].ore = 77; w.buildings[0].delivered = 0;
    const m = migrate(JSON.parse(JSON.stringify(w)))!;
    run(m, 5);
    expect(m).toMatchObject({ version: WORLD_VERSION, mined: amounts({ blue: 50, red: 0 }), wave: 0, lost: false });
    expect(m.nextWave).toBe(9000 + WAVES.firstSeconds * TICKS_PER_SECOND);
    expect(getCore(m).ore.blue).toBe(77);
    expect(m.red.some((r) => r)).toBe(true);
    expect(getCore(m).hp).toBe(BUILDINGS.core.hp);
  });
});
