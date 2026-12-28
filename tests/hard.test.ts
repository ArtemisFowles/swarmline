import { describe, expect, it } from 'vitest';
import { doneKey, loadProgress, nextMission, record, starsOf } from '../src/progress';
import { makeEnemy } from '../src/sim/combat';
import { BUILDINGS, HARDS, TICKS_PER_SECOND, type BuildingType, type Hard } from '../src/sim/data';
import { MISSIONS, hardOf, missionMix, startMission } from '../src/sim/missions';
import { canPlace, getCore, step, type GameEvent } from '../src/sim/sim';
import { centre, makeBuilding, type World } from '../src/sim/world';

const total = (w: World, wave: number) => missionMix(w, wave).filter((m) => m.type !== 'ironback').reduce((n, m) => n + m.count, 0);
const irons = (w: World, wave: number) => missionMix(w, wave).find((m) => m.type === 'ironback')?.count ?? 0;

/** Always-loaded turrets round the Core of the last mission, against one wave. Returns the turrets lost, or all of them if the Core falls. */
function stand(hard: Hard, wave: number, set: Partial<Record<BuildingType, number>>): number {
  const w = startMission('landing', hard), c = centre(getCore(w)), order: BuildingType[] = [];
  w.drones = []; w.rocks.fill(0); w.ore.fill(0); w.wave = wave - 1; w.nextWave = 1; w.research = ['damage1'];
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
  for (let s = 0; s < 200 && !w.lost && (s < 10 || w.enemies.length); s++) {
    if (s === 5) w.nextWave = 1e9;
    for (const b of w.buildings) { const t = BUILDINGS[b.type].turret; if (t) { b.ammo = t.maxShots; if (t.feeds[0] === 'ammo') b.good = b.ammo; } }
    for (let i = 0; i < TICKS_PER_SECOND && !w.lost; i++) step(w);
  }
  return w.lost ? before : before - w.buildings.length;
}

describe('difficulty of the story', () => {
  it('leaves the game as it was for beginners, and sends about 20% and 50% more otherwise', () => {
    for (const m of MISSIONS) {
      const [easy, mid, top] = HARDS.map((h) => startMission(m.id, h));
      expect([hardOf(easy), hardOf(mid), hardOf(top)]).toEqual(HARDS);
      expect(missionMix(easy, 8)).toEqual(m.waves.mix(8));
      expect(total(mid, 8) / total(easy, 8)).toBeCloseTo(1.2, 0.9);
      expect(total(top, 8) / total(easy, 8)).toBeCloseTo(1.5, 0.9);
    }
  });
  it('sends ironbacks only where something can be built against them, never to beginners', () => {
    for (const m of MISSIONS) for (let n = 1; n < 20; n++) {
      expect(irons(startMission(m.id), n)).toBe(0);
      if (irons(startMission(m.id, 'veteran'), n)) expect(!m.only || m.only.includes('lab')).toBe(true);
    }
    for (const id of ['trail', 'quiet', 'landing'] as const) expect(irons(startMission(id, 'nightmare'), 9)).toBeGreaterThan(irons(startMission(id, 'veteran'), 9));
  });
  it('warns of ironbacks once, before they come', () => {
    const w = startMission('quiet', 'veteran'), ev: GameEvent[] = [];
    w.wave = 2;
    for (let i = 0; i < 100; i++) ev.push(...step(w));
    expect(irons(w, w.wave + 1)).toBe(0);
    expect(ev.filter((e) => e.type === 'say' && e.lines.some((l) => l.text.includes('Bullets will not stop it'))).length).toBe(1);
  });
  it('makes heavy turrets alone fail where a few others beside them hold', () => {
    expect(stand('beginner', 11, { heavy: 12 })).toBe(0);
    expect(stand('veteran', 11, { heavy: 12 })).toBe(13);
    expect(stand('veteran', 11, { heavy: 20 })).toBeGreaterThan(5);
    for (const [t, n] of [['flame', 6], ['arc', 6], ['venom', 6], ['mortar', 5], ['laser', 4]] as const) expect(stand('veteran', 11, { heavy: 8, [t]: n }), t).toBeLessThanOrEqual(1);
  }, 60000);
  it('is saved with the game, and keeps results apart', () => {
    const p = loadProgress(), w = startMission('touchdown', 'veteran');
    expect(hardOf(JSON.parse(JSON.stringify(w)))).toBe('veteran');
    expect(makeEnemy(w, 'ironback', 5, 5).hp).toBe(400);
    w.finishedTick = 9000;
    record(p, w);
    expect([starsOf(p, 'touchdown'), starsOf(p, 'touchdown', 'veteran') > 0, starsOf(p, 'touchdown', 'nightmare')]).toEqual([0, true, 0]);
    expect([nextMission(p)!.id, nextMission(p, 'veteran')!.id]).toEqual(['touchdown', 'seam']);
    expect(doneKey('touchdown', 'beginner')).toBe('touchdown');
  });
});
