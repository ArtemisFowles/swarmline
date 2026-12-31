import { describe, expect, it } from 'vitest';
import { canPlace, command, getCore, step, type GameEvent } from '../src/sim/sim';
import { waveMix } from '../src/sim/combat';
import { BUILDINGS, TICKS_PER_SECOND, WAVES, type BuildingType } from '../src/sim/data';
import { centre, createWorld, makeBuilding, type World } from '../src/sim/world';

const irons = (w: World, wave: number) => waveMix(w, wave).find((m) => m.type === 'ironback')?.count ?? 0;
/** Launches the next wave at once, and forgets the creatures. */
function next(w: World) { const ev: GameEvent[] = []; w.nextWave = w.tick; ev.push(...step(w)); w.enemies = []; return ev; }

/** Always-loaded turrets round the Core of an open game, against one late wave. Returns the turrets lost, or all of them if the Core falls. */
function stand(wave: number, set: Partial<Record<BuildingType, number>>, iron = true): [lost: number, of: number] {
  const w = createWorld(1), c = centre(getCore(w)), order: BuildingType[] = [];
  w.drones = []; w.rocks.fill(0); w.ore.fill(0); w.wave = wave - 1; w.nextWave = 1; w.iron = 20; w.research = ['damage1', 'damage2', 'rapid', 'range'];
  if (!iron) w.leftOut = ['ironback'];
  for (let i = 0; i < 40; i++) for (const [t, n] of Object.entries(set)) if (i < n) order.push(t as BuildingType);
  order.forEach((t, k) => {
    const d = BUILDINGS[t];
    for (let r = 4; r < 12; r += 0.7) for (let j = 0; j < 20; j++) {
      const a = k * 2.4 + j * 0.31, x = Math.round(c.x + Math.cos(a) * r - d.w / 2), y = Math.round(c.y + Math.sin(a) * r - d.h / 2);
      if (!canPlace(w, t, x, y)) continue;
      const b = makeBuilding(w.nextId++, t, x, y);
      b.done = true;
      w.buildings.push(b);
      return;
    }
  });
  const before = w.buildings.length;
  for (let s = 0; s < 150 && !w.lost && (s < 10 || w.enemies.length); s++) {
    if (s === 5) w.nextWave = 1e9;
    for (const b of w.buildings) { const t = BUILDINGS[b.type].turret; if (t) { b.ammo = t.maxShots; if (t.feeds[0] === 'ammo') b.good = b.ammo; } }
    for (let i = 0; i < TICKS_PER_SECOND && !w.lost; i++) step(w);
  }
  return [w.lost ? before - 1 : before - w.buildings.length, before - 1];
}

describe('ironbacks outside the story', () => {
  it('come from wave 20 on, more each time, and are announced at wave 15', () => {
    const w = createWorld(3), said: number[] = [];
    while (w.wave < 24) {
      expect(irons(w, w.wave + 1) > 0).toBe(w.wave + 1 >= 20);
      if (next(w).some((e) => e.type === 'notice' && e.text.includes('Ironbacks'))) said.push(w.wave);
    }
    expect(said).toEqual([WAVES.iron.from - WAVES.iron.notice]);
    expect([irons(w, 20), irons(w, 40)]).toEqual([3, 13]);
  });
  it('give a game that was further along the same notice', () => {
    const w = createWorld(3);
    w.wave = 53;
    expect(next(w).some((e) => e.type === 'notice' && e.text.includes('wave 59'))).toBe(true);
    expect([irons(w, 58), irons(w, 59)]).toEqual([0, 3]);
  });
  it('can be left out like the others', () => {
    const w = createWorld(3);
    w.iron = 20;
    command(w, { type: 'use-enemy', enemy: 'ironback', on: false });
    expect(irons(w, 30)).toBe(0);
  });
  it('break a base of heavy turrets, but not one with a few others beside them', () => {
    expect(stand(54, { heavy: 8 }, false)[0]).toBe(0);
    expect(stand(20, { heavy: 8 })[0]).toBeLessThanOrEqual(2);
    expect(stand(30, { heavy: 8 })).toEqual([8, 8]);
    expect(stand(54, { heavy: 16 })).toEqual([16, 16]);
    for (const t of ['flame', 'arc', 'mortar', 'laser'] as const) expect(stand(54, { heavy: 8, [t]: 4 })[0], t).toBeLessThanOrEqual(1);
  }, 60000);
});
