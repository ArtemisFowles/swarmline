import { BUILDINGS, SIEGE, TICKS_PER_SECOND, TOWERS, upgradesFor, type BuildingType, type GoodId, type RelicId } from '../src/sim/data';
import { canBuildTower, canRank, goodPrice, createSiege, groundOf, siegeLanes, siegeMap, type SiegeId } from '../src/sim/siege';
import { command, step } from '../src/sim/sim';
import { centre, type World } from '../src/sim/world';

/** Buys whatever is next on the list as soon as it can, and puts it where it covers the most of the lanes in use. */
export function spot(w: World, type: BuildingType, near?: BuildingType): { x: number; y: number } | undefined {
  const g = groundOf(siegeMap(w)!, w.size), range = BUILDINGS[type].turret!.range;
  const lanes = [...new Set([1, 2, 3].flatMap((k) => siegeLanes(w, w.wave + k)))];
  // A lane with less cover than the others counts for more.
  const guns = w.buildings.filter((b) => BUILDINGS[b.type].turret).map((b) => ({ ...centre(b), r: BUILDINGS[b.type].turret!.range, cost: TOWERS[b.type]!.cost }));
  const pts = lanes.map((l) => g.lanes[l].filter((_, i) => i % 8 === 0));
  const held = pts.map((l) => guns.reduce((n, b) => n + b.cost * l.filter((p) => Math.hypot(p.x - b.x, p.y - b.y) <= b.r).length, 0));
  let best: { x: number; y: number } | undefined, most = 0;
  for (let y = 0; y < w.size; y++) for (let x = 0; x < w.size; x++) {
    if (!g.high[y * w.size + x] || !canBuildTower(w, type, x, y)) continue;
    const c = centre({ type, x, y });
    let score = pts.reduce((n, l, k) => n + l.filter((p) => Math.hypot(p.x - c.x, p.y - c.y) <= range).length / (1 + held[k] / 1500), 0);
    if (near) score *= 1 + w.buildings.filter((b) => b.type === near && Math.hypot(centre(b).x - c.x, centre(b).y - c.y) < 6).length * 0.1;
    if (score > most) { most = score; best = { x, y }; }
  }
  return best;
}

export function playSiege(id: SiegeId, plan: BuildingType[], { waves = SIEGE.waves, most = 999, sloppy = false, ups = true, relic = undefined as RelicId | undefined, shop = true } = {}) {
  const w = createSiege(id), log: string[] = [];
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
          const all: { x: number; y: number }[] = [];
          for (let y = 0; y < w.size; y++) for (let x = 0; x < w.size; x++) if (canBuildTower(w, type, x, y)) all.push({ x, y });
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
