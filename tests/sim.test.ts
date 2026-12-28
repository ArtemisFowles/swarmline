import { describe, expect, it } from 'vitest';
import { BUILDINGS, DRONE, TICKS_PER_SECOND } from '../src/sim/data';
import { canPlace, command, getCore, step, totalOre } from '../src/sim/sim';
import { centre, createWorld, type World } from '../src/sim/world';

const run = (w: World, seconds: number) => { for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) step(w); };
const ids = (w: World) => w.drones.map((d) => d.id);
const cargo = (w: World) => w.drones.reduce((n, d) => n + d.cargo, 0);

function nearestOre(w: World, x: number, y: number) {
  let best = -1, bd = Infinity;
  w.ore.forEach((o, i) => {
    const dist = Math.hypot((i % w.size) + 0.5 - x, Math.floor(i / w.size) + 0.5 - y);
    if (o > 0 && dist < bd) { bd = dist; best = i; }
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
    const before = totalOre(w) + w.ore.reduce((a, b) => a + b, 0);
    mine(w);
    const tiles = w.drones.map((d) => d.job?.kind === 'mine' && d.job.tile);
    expect(new Set(tiles).size).toBe(2);
    run(w, 60);
    expect(w.mined).toBeGreaterThan(20);
    expect(totalOre(w) + cargo(w) + w.ore.reduce((a, b) => a + b, 0)).toBe(before);
  });
  it('goes idle when the patch is empty, with nothing left in hand', () => {
    const w = createWorld(1), t = coreOre(w);
    w.ore = w.ore.map((_, i) => (i === t ? 3 : 0));
    mine(w, [w.drones[0].id]);
    run(w, 40);
    expect(w.drones[0]).toMatchObject({ job: null, cargo: 0 });
    expect(getCore(w).ore).toBe(43);
  });
  it('waits when all storage is full, then resumes', () => {
    const w = createWorld(1);
    getCore(w).ore = BUILDINGS.core.storage;
    mine(w);
    run(w, 30);
    expect(w.drones[0].status).toBe('storage-full');
    getCore(w).ore = 0;
    run(w, 10);
    expect(getCore(w).ore).toBeGreaterThan(0);
  });
});

describe('construction', () => {
  it('uses exactly the cost, then sends drones back to mining', () => {
    const w = createWorld(1);
    mine(w);
    getCore(w).ore = 100;
    const start = 100;
    placeNearCore(w, 'depot');
    run(w, 60);
    const depot = w.buildings.find((b) => b.type === 'depot')!;
    expect(depot).toMatchObject({ done: true, delivered: BUILDINGS.depot.cost });
    expect(totalOre(w) + cargo(w)).toBe(start + w.mined - BUILDINGS.depot.cost);
    expect(w.drones.every((d) => d.job?.kind === 'mine')).toBe(true);
  });
  it('does not deadlock when storage is empty: miners dig the material themselves', () => {
    const w = createWorld(1);
    mine(w);
    getCore(w).ore = 0;
    placeNearCore(w, 'bay');
    run(w, 150);
    expect(w.buildings.some((b) => b.type === 'bay' && b.done)).toBe(true);
  });
  it('one crew works through several sites', () => {
    const w = createWorld(1);
    getCore(w).ore = 150;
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
    site.delivered = 12;
    command(w, { type: 'demolish', id: site.id });
    expect(getCore(w).ore).toBe(52);
    placeNearCore(w, 'depot');
    const depot = w.buildings[1];
    Object.assign(depot, { done: true, ore: 100 });
    getCore(w).ore = 100;
    command(w, { type: 'demolish', id: depot.id });
    expect(w.buildings).toContain(depot);
  });
});

describe('drones', () => {
  it('are paid for from the Core and stop at the limit', () => {
    const w = createWorld(1);
    getCore(w).ore = 100;
    for (let i = 0; i < 5; i++) command(w, { type: 'queue-drone' });
    run(w, 40);
    expect(w.drones.length).toBe(4);
    expect(getCore(w).ore).toBe(100 - 2 * DRONE.cost);
  });
  it('ferry ore from a depot to the Core', () => {
    const w = createWorld(1);
    placeNearCore(w, 'depot');
    const depot = w.buildings[1];
    Object.assign(depot, { done: true, ore: 40 });
    command(w, { type: 'order', drones: ids(w), target: { kind: 'building', id: depot.id } });
    run(w, 60);
    expect(depot.ore).toBe(0);
    expect(getCore(w).ore).toBe(80);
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

  // A simple scripted player. Also reports pacing, to help with balancing.
  it('can be finished on many maps', () => {
    const minutes: number[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const w = createWorld(seed);
      for (let s = 0; s < 3600 && w.finishedTick === null; s++) {
        const idle = w.drones.filter((d) => !d.job).map((d) => d.id);
        const c = centre(getCore(w)), t = coreOre(w);
        const depots = w.buildings.filter((b) => b.type === 'depot').length;
        const bays = w.buildings.filter((b) => b.type === 'bay').length;
        if (w.buildings.every((b) => b.done)) {
          if (w.objective >= 2 && !depots) {
            command(w, { type: 'place', building: 'depot', ...spot(w, 'depot', (t % w.size) + 0.5, t / w.size), drones: ids(w).slice(0, 2) });
          } else if (w.objective >= 3 && !bays) placeNearCore(w, 'bay', ids(w).slice(0, 2));
          else if (w.objective >= 5 && depots < 4) {
            command(w, { type: 'place', building: 'depot', ...spot(w, 'depot', (t % w.size) + 0.5, t / w.size), drones: ids(w).slice(0, 3) });
          }
        }
        if (w.objective >= 1 && getCore(w).queue === 0 && w.drones.length < (bays ? 8 : 4) && getCore(w).ore >= 20) {
          command(w, { type: 'queue-drone' });
        }
        if (idle.length) command(w, { type: 'order', drones: idle, target: { kind: 'ore', tile: nearestOre(w, c.x, c.y) } });
        // Ferry with one drone if the Core runs short while a depot is stocked.
        const stocked = w.buildings.find((b) => b.type === 'depot' && b.ore >= 40);
        if (stocked && getCore(w).ore < 20 && w.drones.length < 8 && !w.drones.some((d) => d.job?.kind === 'ferry')) {
          command(w, { type: 'order', drones: [w.drones[0].id], target: { kind: 'building', id: stocked.id } });
        }
        run(w, 1);
      }
      expect(w.finishedTick, `seed ${seed} stuck at objective ${w.objective}`).not.toBeNull();
      minutes.push(+(w.finishedTick! / TICKS_PER_SECOND / 60).toFixed(1));
    }
    console.log('scripted finish times (min):', minutes.join(', '));
  });
});
