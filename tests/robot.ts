import { BUILDINGS, type BuildingType, type Hard, type Res, type SpecialTurret } from '../src/sim/data';
import { waveAngles, spawnPoint } from '../src/sim/combat';
import { startMission, missionOf, type MissionId } from '../src/sim/missions';
import { BRANCHES, UPGRADES, blocked, unlocked } from '../src/sim/research';
import { canPlace, command, droneCap, getCore, step, totalOre } from '../src/sim/sim';
import { centre, type Building, type World } from '../src/sim/world';

// A robot player for the story missions. It only uses the commands a person has, once a second, and plays
// steadily rather than cleverly: a few turrets for every wave, machines fed by drones, no belts, no shields.

interface P { x: number; y: number }
export interface Run { w: World; log: string[]; minutes: number }

export function playMission(id: MissionId, opts: { late?: number; hard?: Hard; special?: SpecialTurret; turrets?: number; minutes?: number; watch?: (w: World) => void } = {}): Run {
  const w = startMission(id, opts.hard), log: string[] = [], m = missionOf(w)!, perWave = opts.turrets ?? 1.6;
  const core = getCore(w), home = centre(core), GUNS: BuildingType[] = ['turret', 'heavy', 'mortar', 'flame', 'frost', 'arc', 'venom'], special = opts.special;
  const send = (drones: number[], target: any) => command(w, { type: 'order', drones, target });
  const spot = (type: BuildingType, p: P, out = 9): P | null => {
    const d = BUILDINGS[type];
    for (let r = 0; r < out; r += 0.7) for (let k = 0; k < 14; k++) {
      const x = Math.round(p.x - d.w / 2 + Math.cos(k * 0.45) * r), y = Math.round(p.y - d.h / 2 + Math.sin(k * 0.45) * r);
      if (canPlace(w, type, x, y)) return { x, y };
    }
    return null;
  };
  const ore = (p: P, red: number, avoid?: P & { r: number }) => {
    let best = -1, bd = Infinity;
    w.ore.forEach((o, i) => {
      const x = i % w.size, y = Math.floor(i / w.size), d = Math.hypot(x - p.x, y - p.y);
      if (o > 0 && w.red[i] === red && d < bd && !(avoid && Math.hypot(x - avoid.x, y - avoid.y) < avoid.r) && [1, -1, w.size, -w.size].some((q) => !w.rocks[i + q])) { bd = d; best = i; }
    });
    return best;
  };
  const near = (p: P, r: number, ...types: BuildingType[]) => w.buildings.filter((b) => types.includes(b.type) && Math.hypot(centre(b).x - p.x, centre(b).y - p.y) <= r);
  const all = (...types: BuildingType[]) => w.buildings.filter((b) => types.includes(b.type));
  const sites = () => w.buildings.filter((b) => !b.done).length;
  const put = (type: BuildingType, p: P, holds?: Res, crew = 3) => {
    if (!unlocked(w, type)) return false;
    const s = spot(type, p);
    if (!s) return false;
    // The nearest drones that are not carrying something heavy.
    const ds = w.drones.filter((d) => d.job?.kind !== 'haul' && d.job?.kind !== 'build').sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    command(w, { type: 'place', building: type, ...s, drones: ds.slice(0, crew).map((d) => d.id), holds });
    return true;
  };
  /** What unfinished buildings still need is already spoken for. */
  const owed = (r: Res) => w.buildings.reduce((n, b) => n + (b.done ? 0 : BUILDINGS[b.type].cost[r] - b.delivered[r]), r === 'blue' && core.queue && !core.timer ? 20 : 0);
  const afford = (type: BuildingType, spare = 0) => (Object.entries(BUILDINGS[type].cost) as [Res, number][]).every(([r, n]) => !n || totalOre(w, r) - owed(r) >= n + (r === 'blue' ? spare : 0));
  /** Turrets wanted around a place, facing where trouble comes from. */
  const guard = (p: P, want: number, from: P[]) => {
    const have = near(p, 9, ...GUNS).length;
    if (have >= want) return false;
    const t = from[have % from.length], a = Math.atan2(t.y - p.y, t.x - p.x) + ((have * 0.7) % 1.4) - 0.7;
    const type: BuildingType = special && unlocked(w, special) && have % 3 !== 0 && afford(special) && totalOre(w, BUILDINGS[special].turret!.feeds[0]) ? special : unlocked(w, 'mortar') && have % 4 === 3 && afford('mortar') && totalOre(w, 'shell') ? 'mortar' : unlocked(w, 'heavy') && afford('heavy') && totalOre(w, 'red') >= 45 ? 'heavy' : 'turret';
    return afford(type) && put(type, { x: p.x + Math.cos(a) * 4, y: p.y + Math.sin(a) * 4 });
  };
  const maker = (type: BuildingType, holds: Res, n: number, p: P) => {
    if (all(type).filter((b) => b.holds === holds).length >= n) return false;
    return afford(type) && put(type, p, holds);
  };
  /** Keeps so many drones feeding each machine. */
  const feeders = () => {
    for (const b of all('smelter', 'factory', 'assembler', 'lab', 'workshop')) {
      if (!b.done || (b.type === 'workshop' && !b.part)) continue;
      // Ammo only from plates to spare, and only as much as is useful.
      const idle = (b.type === 'factory' && (totalOre(w, 'ammo') >= 60 || (!!m.parts && totalOre(w, 'plate') < 12))) || (b.type === 'lab' && (b.holds === 'plate' ? w.studied.plate >= 90 || totalOre(w, 'plate') < 8 : totalOre(w, 'blue') < (special ? 35 : 60)));
      if (idle) { for (const d of w.drones) if (d.job?.kind === 'feed' && d.job.machine === b.id) d.job = null; continue; }
      const on = w.drones.filter((d) => (d.job?.kind === 'feed' && d.job.machine === b.id) || (d.prev?.kind === 'feed' && d.prev.machine === b.id)).length;
      if (on >= (b.type === 'workshop' ? 2 : 1)) continue;
      const free = w.drones.filter((d) => !d.job || d.job.kind === 'mine');
      if (free.length <= 2) return;
      send([free.sort((x, y) => +!!x.job - +!!y.job)[0].id], { kind: 'building', id: b.id });
    }
  };
  // A moment of doing nothing first: enough to make a different game of it.
  for (let t = 0; t < (opts.late ?? 0); t++) step(w);
  let told = -1;
  const quiet = m.run?.quiet && m.spots ? { x: m.spots.resonator!.x + 1, y: m.spots.resonator!.y + 1, r: m.run.quiet + 1 } : undefined;
  for (let s = 0; s < (opts.minutes ?? 45) * 60 && !w.lost && w.finishedTick === null; s++) {
    if (w.objective !== told) { told = w.objective; log.push(`${(s / 60).toFixed(1)} min: ${m.goals[told]?.title ?? 'done'} (wave ${w.wave}, ${w.drones.length} drones, ${all(...GUNS).length} guns, blue ${totalOre(w, 'blue')}, red ${totalOre(w, 'red')})`); }
    const flags = w.mission!.flags, from = waveAngles(w, w.wave + 1).map((a) => spawnPoint(w, a)), item = w.mission!.items[0];
    if (core.queue === 0 && core.ore.blue >= 25 && w.drones.length < droneCap(w)) command(w, { type: 'queue-drone' });
    const want = Math.min(22, Math.ceil((w.wave + 1) * perWave));
    const p = (dx: number, dy: number) => ({ x: home.x + dx, y: home.y + dy });
    const chain: Partial<Record<MissionId, () => boolean>> = {
      touchdown: () => false,
      seam: () => {
        const seam = { x: 48, y: 31 };
        if (w.drones.length < 4) return false;
        if (!near(seam, 8, 'depot').length) return afford('depot', 20) && put('depot', seam, 'red', 3);
        if (!near(seam, 10, 'turret', 'heavy').length) return afford('turret') && put('turret', { x: 52, y: 29 }, undefined, 3);
        if (!near({ x: 47, y: 39 }, 7, 'depot').some((b) => b.holds === 'blue')) return afford('depot') && put('depot', { x: 47, y: 37 }, 'blue');
        return guard(seam, Math.ceil(want * 0.6), [{ x: 62, y: 14 }]);
      },
      fire: () => maker('smelter', 'plate', 1, p(-2, 6)) || maker('factory', 'ammo', 1, p(3, 7)) || maker('smelter', 'plate', 2, p(-5, 5))
        || maker('smelter', 'screw', 1, p(5, 4)) || maker('smelter', 'flux', 1, p(-5, 0)) || (!all('workshop').length && afford('workshop') && put('workshop', p(0, -6)))
        || (!!(item || flags.drill) && (guard({ x: 39, y: 21 }, 7, [{ x: 62, y: 20 }, { x: 50, y: 1 }]) || (!near({ x: 36, y: 28 }, 7, 'depot').length && afford('depot') && put('depot', { x: 35, y: 27 }, 'blue')))),
      trail: () => {
        if (!all('lab').length) return afford('lab') && put('lab', p(0, 7), 'blue');
        if (maker('smelter', 'plate', 1, p(-5, 5)) || maker('factory', 'ammo', 1, p(5, 6))) return true;
        for (const [k, q] of [[10, 27], [31, 9], [54, 31]].entries()) {
          if (flags[`visit${k}`] || w.wave < 2 + k) continue;
          const c = { x: q[0], y: q[1] };
          if (!near(c, 6, 'depot').length) return afford('depot', 30) && put('depot', c, 'blue');
          if (near(c, 6, 'turret', 'heavy').length < 2) return afford('turret') && put('turret', c);
        }
        return false;
      },
      quiet: () => maker('smelter', 'plate', 1, p(-3, 6)) || maker('smelter', 'screw', 1, p(1, 6)) || maker('smelter', 'flux', 1, p(5, 5)) || maker('assembler', 'sprocket', 1, p(-7, 1)) || maker('assembler', 'coil', 1, p(0, -6))
        || maker('factory', 'ammo', 1, p(-7, 5)) || maker('assembler', 'chem', 1, p(-7, -4)) || (!all('workshop').length && afford('workshop') && put('workshop', p(6, -4))) || maker('smelter', 'plate', 2, p(5, 9))
        || (all('depot').length < 3 && afford('depot', 40) && put('depot', p(8, 3), 'blue'))
        || (!!(item || flags.resonator) && (guard({ x: 40, y: 22 }, 12, [{ x: 34, y: 1 }, { x: 62, y: 32 }]) || (!near({ x: 36, y: 26 }, 8, 'depot').length && afford('depot') && put('depot', { x: 36, y: 25 }, 'blue')))),
      landing: () => {
        if (all('smelter').length && !all('lab').length && afford('lab')) return put('lab', p(-3, 7), 'plate');
        if (maker('smelter', 'plate', 1, p(-3, 6)) || maker('smelter', 'screw', 1, p(1, 6)) || maker('assembler', 'sprocket', 1, p(-7, 1)) || maker('smelter', 'plate', 2, p(5, 6)) || maker('factory', 'ammo', 1, p(6, -1)) || (!all('workshop').length && afford('workshop') && put('workshop', p(0, -6)))
          || maker('smelter', 'flux', 1, p(-6, 5)) || maker('assembler', 'coil', 1, p(-7, -4)) || maker('assembler', 'cell', 1, p(6, -5)) || maker('smelter', 'screw', 2, p(9, 4))) return true;
        for (const [part, q] of Object.entries(m.spots!) as [string, P][]) {
          const c = { x: q.x + 1, y: q.y + 1 };
          if (!flags[part] && item?.what !== part) continue;
          if (!near(c, 7, 'depot').length) return afford('depot') && put('depot', c, 'blue');
          if (guard(c, flags.heart || item?.what === 'heart' ? 9 : 4, [c.y < 20 ? { x: c.x, y: 1 } : c.x < 20 ? { x: 1, y: 30 } : { x: 62, y: 32 }])) return true;
        }
        return false;
      },
    };
    const busy = sites() >= 2;
    if (!busy && s > 12) {
      const enough = near(home, 9, ...GUNS).length >= Math.min(want, id === 'landing' ? 12 : 10) * (id === 'seam' ? 0.6 : 1);
      const few = near(home, 9, ...GUNS).length < Math.min(9, w.wave + 2) * Math.min(1, perWave);
      if (!enough && few && guard(home, want, from)) { /* built */ }
      else if (unlocked(w, 'bay') && w.drones.length + core.queue >= droneCap(w) && all('bay').length < 3 && afford('bay')) { if (true) put('bay', p(4, -5 + all('bay').length * 3)); }
      else if (special && w.wave >= 1 && !all('lab').length && afford('lab') && put('lab', p(-3, 8), 'blue')) { /* built */ }
      else if (special && w.wave >= 2 && w.research.includes(special) && (maker('smelter', 'plate', 1, p(-3, 6)) || maker('smelter', 'flux', 1, p(-7, 0)) || maker('assembler', 'chem', 1, p(-1, -7)))) { /* built */ }
      else if (chain[id]?.()) { /* built */ }
      else if (!enough && s % 8 === 0 && totalOre(w, 'blue') > 90) guard(home, want, from);
    }
    // The way to the special turret comes before anything else.
    const line = special && BRANCHES.map((b) => b.upgrades).find((l) => l.some((u) => u.unlocks === special)), first = line && !w.research.includes(special!) ? line.slice(0, line.findIndex((u) => u.unlocks === special) + 1) : null;
    if (first) for (const u of first) if (!blocked(w, u)) command(w, { type: 'research', id: u.id });
    if (!first && (m.only?.includes('lab') || !m.only)) for (const u of UPGRADES) if (['damage1', 'rapid', 'magazines', 'range', 'drills', 'holds', 'damage2', 'furnaces'].includes(u.id) && !blocked(w, u)) command(w, { type: 'research', id: u.id });
    // Heavy loads, once the place they go to is guarded.
    if (item) {
      const on = w.drones.filter((d) => d.job?.kind === 'haul').length, goal = { x: item.tx, y: item.ty };
      const ready = item.what === 'pod' ? w.drones.length >= 3 : near(goal, 9, ...GUNS).filter((b) => b.done).length >= (item.what === 'heart' || item.what === 'resonator' ? 7 : 3);
      if (ready && on < item.crew) send(w.drones.filter((d) => d.job?.kind !== 'haul' && d.job?.kind !== 'build').sort((a, b) => Math.hypot(a.x - item.x, a.y - item.y) - Math.hypot(b.x - item.x, b.y - item.y)).slice(0, item.crew - on).map((d) => d.id), { kind: 'item', id: item.id });
    }
    if (s % 3 === 0) feeders();
    // Emberite when it is wanted, cyrium otherwise. Outposts get a miner of their own.
    const running = !!flags.resonator, avoid = running ? quiet : undefined;
    if (id === 'seam') {
      const red = w.buildings.find((b) => b.type === 'depot' && b.holds === 'red' && b.done);
      if (red && (flags.home ?? 0) < 60 && w.drones.filter((d) => d.job?.kind === 'ferry').length < 2) { const d = w.drones.find((o) => !o.job || o.job.kind === 'mine'); if (d) send([d.id], { kind: 'building', id: red.id }); }
    }
    const redMiners = w.drones.filter((d) => d.job?.kind === 'mine' && w.red[d.job.tile]).length, redWant = id === 'touchdown' ? 0 : totalOre(w, 'red') < 40 ? (id === 'seam' ? (all('depot').some((b) => b.holds === 'red' && b.done) ? 2 : 0) : 2) : 0;
    // Out of emberite with everyone on cyrium: move one over.
    if (!redMiners && redWant && ore(home, 1, avoid) >= 0 && !w.drones.some((d) => !d.job)) { const d = w.drones.find((o) => o.job?.kind === 'mine'); if (d) d.job = null; }
    for (const d of w.drones) {
      if (d.job && !(avoid && d.job.kind === 'mine' && Math.hypot((d.job.tile % w.size) - avoid.x, Math.floor(d.job.tile / w.size) - avoid.y) < avoid.r)) continue;
      const wantRed = redMiners < redWant && ore(home, 1, avoid) >= 0;
      const far = all('depot').find((b) => b.done && b.holds === 'blue' && b.ore.blue < 60 && Math.hypot(b.x - home.x, b.y - home.y) > 14 && !w.drones.some((o) => o.job?.kind === 'mine' && Math.hypot((o.job.tile % w.size) - b.x, Math.floor(o.job.tile / w.size) - b.y) < 9));
      const at = far && !wantRed ? ore(centre(far), 0, avoid) : ore(id === 'seam' && wantRed ? { x: 48, y: 31 } : home, wantRed ? 1 : 0, avoid);
      if (at >= 0) send([d.id], { kind: 'ore', tile: at });
    }
    opts.watch?.(w);
    for (let t = 0; t < 20 && !w.lost && w.finishedTick === null; t++) step(w);
  }
  const minutes = w.tick / 1200;
  log.push(`${w.finishedTick ? 'WON' : w.lost ? 'LOST' : 'STUCK'} at ${minutes.toFixed(1)} min: goal ${w.objective}/${m.goals.length}, wave ${w.wave}, lost ${w.mission!.losses}, ${w.drones.length} drones, ${all(...GUNS).length} guns, core ${Math.round(core.hp)}, ${JSON.stringify(Object.fromEntries(Object.entries(w.tally!).filter(([, n]) => n)))}`);
  return { w, log, minutes };
}
export type { Building };
