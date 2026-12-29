import { BASIN, BUILDINGS, SIEGE, TICKS_PER_SECOND, TOWERS, upgradesFor, type BuildingType, type GoodId, type RelicId } from '../src/sim/data';
import { canBuildTower, canRank, goodPrice, createSiege, groundOf, onPad, siegeLanes, siegeMap, type SiegeId } from '../src/sim/siege';
import { changed, locked, MAZE, middleOf, route, routeLength } from '../src/sim/maze';
import { command, step } from '../src/sim/sim';
import { centre, makeBuilding, type World } from '../src/sim/world';

/** Buys whatever is next on the list as soon as it can, and puts it where it covers the most of the lanes in use. */
export function spot(w: World, type: BuildingType, near?: BuildingType): { x: number; y: number } | undefined {
  const g = groundOf(siegeMap(w)!, w.size), range = BUILDINGS[type].turret!.range;
  const lanes = [...new Set([1, 2, 3].flatMap((k) => siegeLanes(w, w.wave + k)))];
  // A lane with less cover than the others counts for more.
  const guns = w.buildings.filter((b) => BUILDINGS[b.type].turret).map((b) => ({ ...centre(b), r: BUILDINGS[b.type].turret!.range, cost: TOWERS[b.type]!.cost }));
  const pts = lanes.map((l) => g.lanes[l].filter((_, i) => i % 8 === 0));
  const held = pts.map((l) => guns.reduce((n, b) => n + b.cost * l.filter((p) => Math.hypot(p.x - b.x, p.y - b.y) <= b.r).length, 0));
  let best: { x: number; y: number } | undefined, most = 0;
  for (const p of g.pads) {
    const { x, y } = onPad(type, p);
    if (!canBuildTower(w, type, x, y)) continue;
    const c = centre({ type, x, y });
    let score = pts.reduce((n, l, k) => n + l.filter((p) => Math.hypot(p.x - c.x, p.y - c.y) <= range).length / (1 + held[k] / 1500), 0);
    if (near) score *= 1 + w.buildings.filter((b) => b.type === near && Math.hypot(centre(b).x - c.x, centre(b).y - c.y) < 6).length * 0.1;
    if (score > most) { most = score; best = { x, y }; }
  }
  return best;
}

export function playSiege(id: SiegeId, plan: BuildingType[], { waves = SIEGE.waves, most = 999, sloppy = false, ups = true, relic = undefined as RelicId | undefined, shop = true } = {}) {
  const w = createSiege(id), log: string[] = [];
  if (relic) w.siege!.offer = [relic];
  let next = 0, seen = 0;
  while (!w.lost && w.cleared < waves && w.tick < 60 * 60 * TICKS_PER_SECOND) {
    if (w.tick % 20 === 0) {
      if (ups) for (const o of w.buildings) if (canRank(o)) { const list = upgradesFor(o.type); command(w, { type: 'upgrade', id: o.id, pick: list[(o.ups?.length ?? 0) % list.length].id }); }
      if (relic && w.siege!.hearts) command(w, { type: 'relic', relic });
      // Once there is a decent line of turrets, some of the money goes to the shop.
      if (shop && next > 9) for (const g of ['damage', 'rate', 'range'] as GoodId[]) if (w.siege!.goods[g] < Math.floor((next - 6) / 4) && w.siege!.cash >= goodPrice(w, g)) command(w, { type: 'buy', good: g });
    }
    if (w.tick % 10 === 0 && next < most) {
      const type = plan[next < plan.length ? next : Math.floor(plan.length / 2) + ((next - plan.length) % Math.ceil(plan.length / 2))];
      if (w.siege!.cash >= TOWERS[type]!.cost) {
        let at = spot(w, type);
        if (sloppy) {
          // Anywhere on high ground, without thinking.
          const all = groundOf(siegeMap(w)!, w.size).pads.map((p) => onPad(type, p)).filter((p) => canBuildTower(w, type, p.x, p.y));
          at = all[(next * 7919 + 13) % all.length];
        }
        if (at) command(w, { type: 'place', building: type, ...at, drones: [] });
        next++;
      }
    }
    step(w);
    if (w.cleared > seen) { seen = w.cleared; log.push(`${seen}:${w.siege!.lives}L/${w.siege!.cash}c/${w.enemies.length}`); }
  }
  return { w, log };
}

/** Plays the basin: rows of walls with a gap at alternating ends, and turrets in place of the walls that see the most of the way. `rows`: how far apart, 0 for no walls. */
export function playMaze(seed: number, plan: BuildingType[], { waves = BASIN.waves, rows = 2, think = false, relic = undefined as RelicId | undefined, goods = true } = {}) {
  const w = createSiege('maze', seed), s = w.siege!, m = s.maze!, N = MAZE.side, log: string[] = [];
  if (relic) s.offer = [relic];
  const put = (type: BuildingType, cell: number) => { const at = onPad(type, middleOf(cell)); if (!canBuildTower(w, type, at.x, at.y)) return false; command(w, { type: 'place', building: type, ...at, drones: [] }); return true; };
  const x = (c: number) => c % N, y = (c: number) => Math.floor(c / N), across = Math.abs(x(m.start) - x(m.end)) > Math.abs(y(m.start) - y(m.end));
  const along = across ? x : y, from = Math.min(along(m.start), along(m.end)), to = Math.max(along(m.start), along(m.end)), walls: number[] = [];
  if (rows) for (let k = from + 1, n = 0; k < to; k += rows, n++) for (let j = 0; j < N - 1; j++) { const i = n % 2 ? j : N - 1 - j; walls.push(across ? i * N + k : k * N + i); }
  let next = 0, wall = 0, seen = 0, was = 0;
  while (!w.lost && w.cleared < waves && w.tick < 180 * 60 * TICKS_PER_SECOND) {
    if (w.tick % 20 === 0) {
      for (const o of w.buildings) if (canRank(o)) { const list = upgradesFor(o.type); command(w, { type: 'upgrade', id: o.id, pick: list[(o.ups?.length ?? 0) % list.length].id }); }
      if (relic && s.hearts) command(w, { type: 'relic', relic });
      if (goods && next > 9) for (const g of ['damage', 'rate', 'range'] as GoodId[]) if (s.goods[g] < Math.floor((next - 6) / 4) && s.cash >= goodPrice(w, g)) command(w, { type: 'buy', good: g });
      // The thoughtful one tries every square on the way, and walls off whichever makes it longest.
      if (think && !locked(w)) for (let k = 0; k < 12 && s.cash >= (next < 2 ? 102 : 2); k++) {
        const was = routeLength(w); let best = -1, most = was + 1;
        for (const cell of route(w).slice(1, -1)) {
          const at = onPad('block', middleOf(cell));
          if (!canBuildTower(w, 'block', at.x, at.y)) continue;
          w.buildings.push(makeBuilding(-1, 'block', at.x, at.y)); changed(w);
          const long = routeLength(w);
          w.buildings.pop(); changed(w);
          if (long > most) { most = long; best = cell; }
        }
        if (best < 0) break;
        put('block', best);
      }
      // Most of the first credits go into the maze, but two turrets have to stand before the first wave.
      while (!locked(w) && wall < walls.length && s.cash >= (next < 2 ? 102 : 2)) put('block', walls[wall++]);
      const type = plan[next < plan.length ? next : Math.floor(plan.length / 2) + ((next - plan.length) % Math.ceil(plan.length / 2))];
      if (s.cash >= TOWERS[type]!.cost) {
        const way = route(w).map(middleOf), on = new Set(route(w)), r = BUILDINGS[type].turret!.range;
        const cells = Array.from({ length: N * N }, (_, c) => c).filter((c) => !on.has(c) && !m.rocks.includes(c)).map((c) => ({ c, n: way.filter((p) => Math.hypot(p.x - middleOf(c).x, p.y - middleOf(c).y) <= r).length + (m.spots.some((o) => o.cell === c) ? 4 : 0) })).sort((a, b) => b.n - a.n);
        for (const { c } of cells.slice(0, 60)) if (put(type, c)) break;
        next++;
      }
    }
    step(w);
    if (w.cleared > seen) { seen = w.cleared; log.push(`${seen}:${Math.round(s.dealt!)}d/${w.kills}k/${next}t/${Math.round((w.tick - was) / 20)}s`); was = w.tick; }
  }
  return { w, log };
}
