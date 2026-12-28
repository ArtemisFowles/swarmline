import {
  AUTO_LOAD, BELT, BUILDINGS, DEMOLISH_REFUND, DRONE, MINE_SEARCH_RADIUS, RESOURCES, SITE_HEALTH, SUPPLY_RADIUS, TICKS_PER_SECOND, WAVES,
  amounts, type BuildingType, type Res,
} from './data';
import { beltAt, neighbour, stepBelts, waysOut } from './belts';
import { stepCombat } from './combat';
import { link, shieldAt, unlink, validShield } from './shields';
import { OBJECTIVES } from './objectives';
import { centre, makeBuilding, makeDrone, type Building, type Dir, type Drone, type World } from './world';

// Rules only. Nothing in this folder may import from the view or touch the DOM.
// The player changes the world through command(); time changes it through step().

export type Target =
  | { kind: 'ore'; tile: number }
  | { kind: 'building'; id: number }
  | { kind: 'ground'; x: number; y: number };

/** A belt to lay. With `split`, the direction is added to the belt already there instead of replacing its own. */
export interface BeltPlan { tile: number; dir: Dir; split?: boolean }

export type Command =
  | { type: 'order'; drones: number[]; target: Target }
  | { type: 'place'; building: BuildingType; x: number; y: number; drones: number[]; holds?: Res }
  | { type: 'place-shield'; points: number[]; drones: number[] }
  | { type: 'demolish'; id: number }
  | { type: 'remove-area'; x0: number; y0: number; x1: number; y1: number }
  | { type: 'assign-depot'; id: number; holds: Res }
  | { type: 'lay-belt'; belts: BeltPlan[] }
  | { type: 'remove-belts'; tiles: number[] }
  | { type: 'auto-load'; on: boolean }
  | { type: 'queue-drone' }
  | { type: 'cancel-drone' };

export type GameEvent =
  | { type: 'notice'; text: string }
  | { type: 'built'; id: number }
  | { type: 'drone-built'; id: number }
  | { type: 'objective'; index: number }
  | { type: 'wave'; wave: number }
  | { type: 'shot'; turret: number; x: number; y: number }
  | { type: 'killed'; x: number; y: number }
  | { type: 'attacked'; id: number }
  | { type: 'destroyed'; building: BuildingType; x: number; y: number }
  | { type: 'belt-cut'; x: number; y: number }
  | { type: 'won' }
  | { type: 'lost' };

const STEP = DRONE.speed / TICKS_PER_SECOND;
const MINE_TICKS = Math.round(DRONE.mineSeconds * TICKS_PER_SECOND);

// ---- Queries (also used by the view) ----

export const getBuilding = (w: World, id: number) => w.buildings.find((b) => b.id === id);
export const getCore = (w: World) => w.buildings.find((b) => b.type === 'core')!;
export const isStore = (b: Building) => b.done && (b.type === 'core' || b.type === 'depot');
export const accepts = (b: Building, r: Res) => isStore(b) && (b.type !== 'depot' || b.holds === r);
/** A depot that is being cleared shares its room between old and new contents. */
export const space = (b: Building, r: Res) => {
  if (!accepts(b, r)) return 0;
  const used = b.type === 'depot' ? RESOURCES.reduce((n, k) => n + b.ore[k], 0) : b.ore[r];
  return Math.max(0, BUILDINGS[b.type].storage[r] - used);
};
/** Room for an item anywhere in storage. */
export const roomFor = (w: World, r: Res) => w.buildings.reduce((n, b) => n + space(b, r), 0);
/** Items left in a depot from before its type was changed. */
export const leftovers = (b: Building): Res[] => (b.type === 'depot' ? RESOURCES.filter((r) => r !== b.holds && b.ore[r] > 0) : []);
/** How much would be lost for lack of room if a depot changed to another type now. */
export const lostBySwitch = (w: World, b: Building, to: Res) =>
  RESOURCES.reduce((n, r) => n + (r === to ? 0 : Math.max(0, b.ore[r] - (roomFor(w, r) - space(b, r)))), 0);
/** Whether drones and belts may take an item from a building: anything in storage, but only finished goods from a machine. */
export const canTake = (b: Building, r: Res) => b.done && b.ore[r] > 0 && (isStore(b) || BUILDINGS[b.type].recipe?.to === r);
/** Room for an item a machine works with. */
export function intake(b: Building, r: Res): number {
  const def = BUILDINGS[b.type];
  return b.done && def.recipe?.from === r ? def.storage[r] - b.ore[r] : 0;
}
export const loadable = (r: Res) => r === 'blue' || r === 'ammo';
export function loadTurret(b: Building, r: Res, count: number) {
  const shots = count * BUILDINGS[b.type].turret!.shotsPerOre;
  b.ammo += shots;
  if (r === 'ammo') b.good += shots;
}
/** Everything in storage or ready to collect. */
export const totalOre = (w: World, r: Res) => w.buildings.reduce((n, b) => n + (canTake(b, r) ? b.ore[r] : 0), 0);
export const nextRes = (r: Res) => RESOURCES[(RESOURCES.indexOf(r) + 1) % RESOURCES.length];
export const oreType = (w: World, tile: number): Res => (w.red[tile] ? 'red' : 'blue');
export const droneCap = (w: World) => w.buildings.reduce((n, b) => n + (b.done ? BUILDINGS[b.type].droneCap : 0), 0);
/** How far a building is through what it is making now, 0 to 1, or undefined if it is making nothing. */
export function craftProgress(b: Building): number | undefined {
  const recipe = BUILDINGS[b.type].recipe;
  if (recipe && b.done) return b.timer ? 1 - b.timer / (recipe.seconds * TICKS_PER_SECOND) : 0;
  if (b.type !== 'core' || !b.queue) return undefined;
  return b.timer ? 1 - b.timer / (DRONE.buildSeconds * TICKS_PER_SECOND) : 0;
}
export const crewOf = (w: World, site: number) =>
  w.drones.filter((d) => d.job?.kind === 'build' && d.job.site === site).length;

export function buildingAt(w: World, tx: number, ty: number): Building | undefined {
  return w.buildings.find((b) => {
    const d = BUILDINGS[b.type];
    return tx >= b.x && ty >= b.y && tx < b.x + d.w && ty < b.y + d.h;
  });
}

/** Everything removable that touches an area. */
export const inArea = (w: World, x0: number, y0: number, x1: number, y1: number) => w.buildings.filter((b) => {
  const d = BUILDINGS[b.type];
  return b.type !== 'core' && b.x <= x1 && b.y <= y1 && b.x + d.w > x0 && b.y + d.h > y0;
});

/** Belts can run underneath anything that neither stores nor makes things. Turrets take what they need as it passes. */
export const passesUnder = (type: BuildingType) => {
  const d = BUILDINGS[type];
  return !d.recipe && !RESOURCES.some((r) => d.storage[r]);
};

export function canPlace(w: World, type: BuildingType, x: number, y: number): boolean {
  const d = BUILDINGS[type];
  if (!d.buildable || x < 0 || y < 0 || x + d.w > w.size || y + d.h > w.size) return false;
  for (let ty = y; ty < y + d.h; ty++) {
    for (let tx = x; tx < x + d.w; tx++) {
      const i = ty * w.size + tx;
      if (w.rocks[i] || w.ore[i] > 0 || (beltAt(w, i) && !passesUnder(type)) || shieldAt(w, i) || buildingAt(w, tx, ty)) return false;
    }
  }
  return true;
}

/** How much of one ore a site still needs, not counting what other drones are already carrying to it. */
function unclaimed(w: World, site: Building, me: Drone, r: Res): number {
  let need = BUILDINGS[site.type].cost[r] - site.delivered[r];
  for (const d of w.drones) {
    if (d !== me && d.cargoType === r && d.job?.kind === 'build' && d.job.site === site.id) need -= d.cargo;
  }
  return need;
}
const needs = (w: World, site: Building, me: Drone) => RESOURCES.filter((r) => unclaimed(w, site, me, r) > 0);

/** The kind of ore patch closest to a new depot. */
export function nearestPatch(w: World, x: number, y: number): Res {
  let best = -1, bestD = Infinity;
  w.ore.forEach((o, i) => {
    const dist = Math.hypot((i % w.size) + 0.5 - x, Math.floor(i / w.size) + 0.5 - y);
    if (o > 0 && dist < bestD) { bestD = dist; best = i; }
  });
  return best < 0 ? 'blue' : oreType(w, best);
}

function nearest(w: World, x: number, y: number, ok: (b: Building) => boolean): Building | undefined {
  let best: Building | undefined;
  let bestD = Infinity;
  for (const b of w.buildings) {
    if (!ok(b)) continue;
    const c = centre(b);
    const dist = Math.hypot(c.x - x, c.y - y);
    if (dist < bestD) { bestD = dist; best = b; }
  }
  return best;
}

/** Nearest tile of the same ore that no other drone is working. Each tile fits one miner. */
function findOre(w: World, tile: number, radius: number, me: Drone): number {
  const cx = tile % w.size, cy = Math.floor(tile / w.size);
  const taken = new Set<number>();
  for (const d of w.drones) {
    if (d === me) continue;
    if (d.job?.kind === 'mine') taken.add(d.job.tile);
    if (d.prev?.kind === 'mine') taken.add(d.prev.tile);
  }
  let best = -1, bestD = Infinity;
  for (let y = Math.max(0, cy - radius); y <= Math.min(w.size - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(w.size - 1, cx + radius); x++) {
      const i = y * w.size + x;
      if (w.ore[i] <= 0 || w.red[i] !== w.red[tile] || taken.has(i)) continue;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist < bestD) { bestD = dist; best = i; }
    }
  }
  return best;
}

// ---- Commands ----

function newSite(w: World, type: BuildingType, x: number, y: number): Building {
  const site = makeBuilding(w.nextId++, type, x, y);
  site.hp *= SITE_HEALTH;
  w.buildings.push(site);
  return site;
}

function assignBuild(d: Drone, site: number) {
  if (d.job && d.job.kind !== 'build' && d.job.kind !== 'refill') d.prev = d.job.kind === 'move' ? null : d.job;
  d.job = { kind: 'build', site };
  d.unloading = d.gathering = false;
  d.timer = 0;
}

export function command(w: World, c: Command): GameEvent[] {
  const ev: GameEvent[] = [];
  if (w.lost) return ev;
  const notice = (text: string) => ev.push({ type: 'notice', text });

  switch (c.type) {
    case 'order': {
      const ds = w.drones.filter((d) => c.drones.includes(d.id));
      const b = c.target.kind === 'building' ? getBuilding(w, c.target.id) : undefined;
      if (c.target.kind === 'building' && !b) break;
      if (b && !b.done) {
        ds.forEach((d) => assignBuild(d, b.id));
        break;
      }
      for (const d of ds) {
        d.job = d.prev = null;
        d.unloading = d.gathering = false;
        d.timer = 0;
      }
      let unplaced = 0;
      ds.forEach((d, k) => {
        if (c.target.kind === 'ore') {
          const tile = findOre(w, c.target.tile, 4, d);
          if (tile < 0) unplaced++;
          else d.job = { kind: 'mine', tile };
        } else if (b?.type === 'depot') {
          d.job = { kind: 'ferry', from: b.id };
        } else if (b && BUILDINGS[b.type].recipe) {
          d.job = { kind: 'feed', machine: b.id };
        } else if (b && BUILDINGS[b.type].turret) {
          d.job = { kind: 'supply', turret: b.id };
        } else if (b) {
          const p = centre(b);
          if (!d.cargo) d.job = { kind: 'move', x: p.x + (k - (ds.length - 1) / 2) * 0.8, y: b.y + BUILDINGS[b.type].h + 0.7 };
        } else if (c.target.kind === 'ground') {
          // Spread a group over a small square so the drones do not stack.
          const side = Math.ceil(Math.sqrt(ds.length));
          d.job = {
            kind: 'move',
            x: Math.min(w.size - 0.5, Math.max(0.5, c.target.x + ((k % side) - (side - 1) / 2) * 0.9)),
            y: Math.min(w.size - 0.5, Math.max(0.5, c.target.y + (Math.floor(k / side) - (side - 1) / 2) * 0.9)),
          };
        }
      });
      if (unplaced) notice(`No free ore tile there for ${unplaced} ${unplaced === 1 ? 'drone' : 'drones'}`);
      break;
    }
    case 'place': {
      if (!canPlace(w, c.building, c.x, c.y)) { notice('Can’t build there'); break; }
      const site = newSite(w, c.building, c.x, c.y);
      if (c.building === 'depot') { const p = centre(site); site.holds = c.holds ?? nearestPatch(w, p.x, p.y); }
      // Selected drones switch to the new site. When it is done they move on to any other unfinished one.
      let crew = w.drones.filter((d) => c.drones.includes(d.id));
      if (!crew.length) crew = w.drones.filter((d) => !d.job);
      crew.forEach((d) => assignBuild(d, site.id));
      if (!crew.length) notice('Every drone is busy. Select some and send them to the site');
      break;
    }
    case 'place-shield': {
      if (!validShield(w, c.points)) { notice('A shield can’t go there'); break; }
      const posts = c.points.map((t) => {
        const x = t % w.size, y = Math.floor(t / w.size), old = buildingAt(w, x, y);
        return { b: old ?? newSite(w, 'pylon', x, y), fresh: !old };
      });
      posts.slice(1).forEach((p, i) => link(w, posts[i].b.id, p.b.id));
      const sites = posts.filter((p) => p.fresh).map((p) => p.b);
      if (!sites.length) break;
      let crew = w.drones.filter((d) => c.drones.includes(d.id));
      if (!crew.length) crew = w.drones.filter((d) => !d.job);
      // Drones already on a pylon finish it first: they move on to unfinished ones by themselves.
      const free = crew.filter((d) => d.job?.kind !== 'build');
      free.forEach((d, k) => assignBuild(d, sites[k % sites.length].id));
      if (!crew.length && !w.drones.some((d) => d.job?.kind === 'build')) notice('Every drone is busy. Select some and send them to the pylon');
      break;
    }
    case 'demolish': {
      const b = getBuilding(w, c.id);
      if (!b || b.type === 'core') break;
      const others = w.buildings.filter((o) => o !== b);
      const room = (r: Res) => others.reduce((n, o) => n + space(o, r), 0);
      if (RESOURCES.some((r) => room(r) < b.ore[r])) {
        notice('No room elsewhere for the ore stored here');
        break;
      }
      w.buildings.splice(w.buildings.indexOf(b), 1);
      unlink(w, b.id);
      const def = BUILDINGS[b.type];
      for (const r of RESOURCES) {
        let back = b.ore[r] + (b.done ? Math.floor(def.cost[r] * DEMOLISH_REFUND) : b.delivered[r]);
        if (r === 'blue' && def.turret) back += Math.floor((b.ammo - b.good) / def.turret.shotsPerOre);
        if (r === 'ammo' && def.turret) back += Math.floor(b.good / def.turret.shotsPerOre);
        for (const o of others) {
          const n = Math.min(back, space(o, r));
          o.ore[r] += n;
          back -= n;
        }
      }
      break;
    }
    case 'remove-area': {
      const [x0, x1] = [c.x0, c.x1].sort((a, b) => a - b), [y0, y1] = [c.y0, c.y1].sort((a, b) => a - b);
      const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
      const tiles = w.belts.map((b) => b.tile).filter((t) => inside(t % w.size, Math.floor(t / w.size)));
      if (tiles.length) ev.push(...command(w, { type: 'remove-belts', tiles }));
      for (const b of inArea(w, x0, y0, x1, y1)) ev.push(...command(w, { type: 'demolish', id: b.id }));
      break;
    }
    case 'assign-depot': {
      const b = getBuilding(w, c.id);
      if (b?.type !== 'depot') break;
      b.holds = c.holds;
      // Drones move the old contents to other storage. Whatever has no room there is lost.
      for (const r of leftovers(b)) {
        const lost = Math.max(0, b.ore[r] - roomFor(w, r));
        b.ore[r] -= lost;
        if (lost) notice(`No room elsewhere: ${lost} ${r} lost`);
      }
      break;
    }
    case 'lay-belt': {
      const ok = c.belts.length > 0 && c.belts.every(({ tile: t }) => {
        if (t < 0 || t >= w.size * w.size || w.rocks[t]) return false;
        const b = buildingAt(w, t % w.size, Math.floor(t / w.size));
        return !b || passesUnder(b.type);
      });
      if (!ok) { notice('Can’t lay a belt there'); break; }
      const cost = c.belts.filter((n) => !beltAt(w, n.tile)).length * BELT.cost;
      if (totalOre(w, 'blue') < cost) { notice(`That belt needs ${cost} blue. You have ${totalOre(w, 'blue')} in storage`); break; }
      const x = c.belts[0].tile % w.size, y = Math.floor(c.belts[0].tile / w.size);
      for (let left = cost; left > 0;) {
        const from = nearest(w, x, y, (b) => canTake(b, 'blue'))!;
        const n = Math.min(left, from.ore.blue);
        from.ore.blue -= n;
        left -= n;
      }
      for (const { tile, dir, split } of c.belts) {
        const old = w.belts.find((b) => b.tile === tile);
        if (old && split) { if (!waysOut(old).includes(dir)) old.split = [...(old.split ?? []), dir]; }
        else if (old) { old.dir = dir; old.worn = 0; delete old.split; }
        else w.belts.push({ tile, dir, items: [], dig: 0 });
      }
      w.beltRev++;
      break;
    }
    case 'remove-belts': {
      const gone = w.belts.filter((b) => c.tiles.includes(b.tile));
      if (!gone.length) break;
      w.belts = w.belts.filter((b) => !gone.includes(b));
      // A splitter that lost a branch goes on with the ways out it has left.
      for (const b of w.belts) {
        if (!b.split) continue;
        const left = waysOut(b).filter((d) => !gone.some((g) => g.tile === neighbour(w, b.tile, d)));
        if (left.length) b.dir = left[0];
        if (left.length > 1) b.split = left.slice(1); else delete b.split;
      }
      w.beltRev++;
      // Everything comes back: the belt itself and whatever it was carrying.
      const back = amounts({ blue: gone.length * BELT.cost });
      for (const b of gone) for (const i of b.items) back[i.res]++;
      for (const r of RESOURCES) for (const b of w.buildings) {
        const n = Math.min(back[r], space(b, r));
        b.ore[r] += n;
        back[r] -= n;
      }
      break;
    }
    case 'auto-load':
      w.autoLoad = c.on;
      break;
    case 'queue-drone': {
      const core = getCore(w);
      if (w.drones.length + core.queue >= droneCap(w)) notice('Drone limit reached. Build a drone bay');
      else core.queue++;
      break;
    }
    case 'cancel-drone': {
      const core = getCore(w);
      if (!core.queue) break;
      core.queue--;
      if (!core.queue && core.timer) {
        core.timer = 0;
        core.ore.blue = Math.min(BUILDINGS.core.storage.blue, core.ore.blue + DRONE.cost);
      }
      break;
    }
  }
  return ev;
}

// ---- Time ----

/** Moves toward a point; true once there. */
function fly(d: Drone, x: number, y: number): boolean {
  const dx = x - d.x, dy = y - d.y, dist = Math.hypot(dx, dy);
  if (dist <= STEP) { d.x = x; d.y = y; return true; }
  d.x += (dx / dist) * STEP;
  d.y += (dy / dist) * STEP;
  return false;
}

/** Each drone uses its own spot over a building, so they do not all overlap. */
function flyToBuilding(d: Drone, b: Building): boolean {
  const c = centre(b), a = d.id * 2.4;
  return fly(d, c.x + Math.cos(a) * 0.6, c.y + Math.sin(a) * 0.6);
}

/** Digs one ore at a time. False when there is nothing left nearby. */
function dig(w: World, d: Drone, job: { tile: number }): boolean {
  if (w.ore[job.tile] <= 0) {
    const next = findOre(w, job.tile, MINE_SEARCH_RADIUS, d);
    if (next < 0) return false;
    job.tile = next;
    d.timer = 0;
  }
  d.status = 'moving';
  if (!fly(d, (job.tile % w.size) + 0.5, Math.floor(job.tile / w.size) + 0.5)) return true;
  d.status = 'mining';
  if (++d.timer >= MINE_TICKS) {
    d.timer = 0;
    w.ore[job.tile]--;
    d.cargo++;
    d.cargoType = oreType(w, job.tile);
    w.mined[d.cargoType]++;
  }
  return true;
}

/** Carries cargo to the nearest storage that takes it and has room. */
/**
 * Puts cargo into storage. With `squeeze`, leftovers go in even when storage is full, so that a drone with
 * something else to do never gets stuck holding them.
 */
function unload(w: World, d: Drone, only?: Building, squeeze = false) {
  const r = d.cargoType;
  const b = only ? (space(only, r) > 0 ? only : undefined)
    : nearest(w, d.x, d.y, (o) => space(o, r) > 0) ?? (squeeze ? nearest(w, d.x, d.y, (o) => accepts(o, r)) : undefined);
  if (!b) { d.status = 'storage-full'; return; }
  d.status = 'delivering';
  if (flyToBuilding(d, b)) {
    const n = squeeze ? d.cargo : Math.min(d.cargo, space(b, r));
    b.ore[r] += n;
    d.cargo -= n;
  }
}

function pickUp(d: Drone, from: Building, r: Res, most: number) {
  const n = Math.min(most, from.ore[r]);
  from.ore[r] -= n;
  d.cargo += n;
  d.cargoType = r;
}

function stepBuild(w: World, d: Drone, siteId: number, ev: GameEvent[]) {
  const site = getBuilding(w, siteId);
  const want = site && !site.done ? needs(w, site, d) : [];
  const stocked = (r: Res) => w.buildings.some((b) => canTake(b, r));
  if (!site || !want.length) {
    // This site is covered: help the nearest other one, or go back to the earlier job.
    const next = nearest(w, d.x, d.y, (b) => !b.done && b !== site && needs(w, b, d).length > 0);
    d.gathering = false;
    d.timer = 0;
    if (next) d.job = { kind: 'build', site: next.id };
    else { d.job = d.prev; d.prev = null; }
    return;
  }
  if (d.gathering && d.prev?.kind === 'mine') {
    // Nothing in storage to build with, so keep mining meanwhile.
    const r = oreType(w, d.prev.tile);
    const load = want.includes(r) ? Math.min(DRONE.capacity, unclaimed(w, site, d, r)) : DRONE.capacity;
    if (d.cargo < load && dig(w, d, d.prev)) return;
  }
  d.gathering = false;
  if (d.cargo > 0) {
    const r = d.cargoType;
    if (!want.includes(r)) { unload(w, d, undefined, want.some(stocked)); return; }
    d.status = 'building';
    if (!flyToBuilding(d, site)) return;
    const cost = BUILDINGS[site.type].cost, n = Math.min(d.cargo, cost[r] - site.delivered[r]);
    site.delivered[r] += n;
    d.cargo -= n;
    if (RESOURCES.every((k) => site.delivered[k] >= cost[k])) {
      site.done = true;
      site.hp = BUILDINGS[site.type].hp;
      ev.push({ type: 'built', id: site.id });
    }
    return;
  }
  const r = want.find(stocked);
  if (!r) {
    const other = nearest(w, d.x, d.y, (b) => !b.done && b !== site && needs(w, b, d).some(stocked));
    d.status = 'no-ore';
    if (other) d.job = { kind: 'build', site: other.id };
    else if (d.prev?.kind === 'mine') d.gathering = true;
    return;
  }
  const c = centre(site), from = nearest(w, c.x, c.y, (b) => canTake(b, r))!;
  d.status = 'building';
  if (flyToBuilding(d, from)) pickUp(d, from, r, Math.min(DRONE.capacity, unclaimed(w, site, d, r)));
}

/** Where to fetch shots for a turret at this spot. Real ammo is worth a trip twice as long as raw ore. */
function shotSource(w: World, x: number, y: number): Building | undefined {
  const good = nearest(w, x, y, (b) => canTake(b, 'ammo')), raw = nearest(w, x, y, (b) => canTake(b, 'blue'));
  if (!good || !raw) return good ?? raw;
  const far = (b: Building) => { const c = centre(b); return Math.hypot(c.x - x, c.y - y); };
  return far(good) <= far(raw) * 2 + 4 ? good : raw;
}

/** Brings a machine what it needs, from storage or from the machine that makes it. */
function stepFeed(w: World, d: Drone, id: number) {
  const m = getBuilding(w, id), need = m && BUILDINGS[m.type].recipe?.from;
  if (!m || !need) { d.job = null; return; }
  if (d.cargo && d.cargoType !== need) { unload(w, d, undefined, true); return; }
  const room = intake(m, need);
  if (room < 1 || (!d.cargo && room < DRONE.capacity)) {
    d.status = 'standing-by';
    flyToBuilding(d, m);
    return;
  }
  d.status = 'supplying';
  if (d.cargo) {
    if (!flyToBuilding(d, m)) return;
    const n = Math.min(d.cargo, room);
    m.ore[need] += n;
    d.cargo -= n;
    return;
  }
  const c = centre(m), from = nearest(w, c.x, c.y, (b) => canTake(b, need));
  if (!from) { d.status = 'no-ore'; return; }
  if (flyToBuilding(d, from)) pickUp(d, from, need, DRONE.capacity);
}

/** Ore a turret has room for. */
export function ammoRoom(b: Building): number {
  const t = BUILDINGS[b.type].turret;
  return t && b.done ? Math.floor((t.maxShots - b.ammo) / t.shotsPerOre) : 0;
}
const fullness = (b: Building) => b.ammo / BUILDINGS[b.type].turret!.maxShots;

/** Keeps the assigned turret and its neighbours loaded, emptiest first. */
function stepSupply(w: World, d: Drone, job: { turret: number }) {
  let post = getBuilding(w, job.turret);
  if (!post) {
    post = nearest(w, d.x, d.y, (b) => b.done && !!BUILDINGS[b.type].turret);
    if (!post) { d.job = null; return; }
    job.turret = post.id;
  }
  const p = centre(post);
  if (d.cargo && !loadable(d.cargoType)) { unload(w, d, undefined, true); return; }
  if (d.cargo) {
    let to: Building | undefined;
    for (const b of w.buildings) {
      if (ammoRoom(b) < 1) continue;
      const c = centre(b);
      if (Math.hypot(c.x - p.x, c.y - p.y) <= SUPPLY_RADIUS && (!to || fullness(b) < fullness(to))) to = b;
    }
    if (!to) {
      d.status = 'standing-by';
      flyToBuilding(d, post);
      return;
    }
    d.status = 'supplying';
    if (flyToBuilding(d, to)) {
      const n = Math.min(d.cargo, ammoRoom(to));
      loadTurret(to, d.cargoType, n);
      d.cargo -= n;
    }
    return;
  }
  const from = shotSource(w, p.x, p.y);
  if (!from) { d.status = 'no-ore'; return; }
  d.status = 'supplying';
  if (flyToBuilding(d, from)) pickUp(d, from, from.ore.ammo > 0 && canTake(from, 'ammo') ? 'ammo' : 'blue', DRONE.capacity);
}

/** One automatic trip: storage to turret, then back to whatever the drone was doing. */
function stepRefill(w: World, d: Drone, turret: number) {
  const back = () => { d.job = d.prev; d.prev = null; d.timer = 0; };
  const t = getBuilding(w, turret);
  if (!t || ammoRoom(t) < 1) { back(); return; }
  if (d.cargo && !loadable(d.cargoType)) { unload(w, d, undefined, true); return; }
  d.status = 'supplying';
  if (d.cargo) {
    if (!flyToBuilding(d, t)) return;
    const n = Math.min(d.cargo, ammoRoom(t));
    loadTurret(t, d.cargoType, n);
    d.cargo -= n;
    back();
    return;
  }
  const c = centre(t), from = shotSource(w, c.x, c.y);
  if (!from) { back(); return; }
  if (flyToBuilding(d, from)) pickUp(d, from, from.ore.ammo > 0 && canTake(from, 'ammo') ? 'ammo' : 'blue', DRONE.capacity);
}

/** Automatic loading: sends idle drones first, then borrows miners for turrets that are running low. */
function dispatchRefills(w: World) {
  if (!w.autoLoad || w.tick % 5) return;
  const stock = totalOre(w, 'blue') + totalOre(w, 'ammo') > 0;
  const low = w.buildings.filter((b) => ammoRoom(b) >= 1 && fullness(b) < AUTO_LOAD.topUpBelow).sort((a, b) => fullness(a) - fullness(b));
  let busy = w.drones.filter((d) => d.job?.kind === 'refill').length;
  for (const t of low) {
    const c = centre(t);
    let room = ammoRoom(t) - w.drones.filter((d) => d.job?.kind === 'refill' && d.job.turret === t.id).length * DRONE.capacity;
    while (room > 0) {
      const borrow = fullness(t) < AUTO_LOAD.borrowMinersBelow && busy < w.drones.length * AUTO_LOAD.maxShareOfDrones;
      let pick: Drone | undefined, best = Infinity;
      for (const d of w.drones) {
        const idle = !d.job;
        if (!idle && !(borrow && (d.job!.kind === 'mine' || d.job!.kind === 'ferry'))) continue;
        if (d.cargo ? !loadable(d.cargoType) : !stock) continue;
        const dist = Math.hypot(d.x - c.x, d.y - c.y) + (idle ? 0 : 1000);
        if (dist < best) { best = dist; pick = d; }
      }
      if (!pick) break;
      pick.prev = pick.job;
      pick.job = { kind: 'refill', turret: t.id };
      pick.unloading = false;
      room -= DRONE.capacity;
      busy++;
    }
  }
}

/** Sends drones to move old contents out of depots whose type was changed. Idle ones first, then some miners. */
function dispatchClearing(w: World, ev: GameEvent[]) {
  if (w.tick % 5) return;
  for (const b of w.buildings) {
    for (const r of leftovers(b)) {
      if (roomFor(w, r)) continue;
      ev.push({ type: 'notice', text: `No room elsewhere: ${b.ore[r]} ${r} lost` });
      b.ore[r] = 0;
    }
    const trips = leftovers(b).reduce((n, r) => n + Math.ceil(b.ore[r] / DRONE.capacity), 0);
    if (!trips) continue;
    const c = centre(b), crew = w.drones.filter((d) => d.job?.kind === 'clear' && d.job.depot === b.id).length;
    let busy = w.drones.filter((d) => d.job?.kind === 'clear').length;
    for (let need = trips - crew; need > 0; need--) {
      let pick: Drone | undefined, best = Infinity;
      for (const d of w.drones) {
        if (d.job && !(d.job.kind === 'mine' && busy < w.drones.length * AUTO_LOAD.maxShareOfDrones)) continue;
        const dist = Math.hypot(d.x - c.x, d.y - c.y) + (d.job ? 1000 : 0);
        if (dist < best) { best = dist; pick = d; }
      }
      if (!pick) break;
      pick.prev = pick.job;
      pick.job = { kind: 'clear', depot: b.id, loaded: false };
      pick.unloading = false;
      busy++;
    }
  }
}

function stepClear(w: World, d: Drone, job: { depot: number; loaded: boolean }, ev: GameEvent[]) {
  if (d.cargo) {
    if (job.loaded && !roomFor(w, d.cargoType)) {
      ev.push({ type: 'notice', text: `No room elsewhere: ${d.cargo} ${d.cargoType} lost` });
      d.cargo = 0;
    } else unload(w, d, undefined, !job.loaded);
    return;
  }
  job.loaded = false;
  const b = getBuilding(w, job.depot), r = b && leftovers(b)[0];
  if (!b || !r) { d.job = d.prev; d.prev = null; d.timer = 0; return; }
  d.status = 'ferrying';
  if (flyToBuilding(d, b)) { pickUp(d, b, r, DRONE.capacity); job.loaded = d.cargo > 0; }
}

function stepDrone(w: World, d: Drone, ev: GameEvent[]) {
  const job = d.job;
  if (!job) {
    d.status = 'idle';
    if (d.cargo) unload(w, d);
    return;
  }
  switch (job.kind) {
    case 'move':
      d.status = 'moving';
      if (fly(d, job.x, job.y)) d.job = null;
      return;
    case 'mine':
      // A drone never mixes ores: leftover cargo of the other kind goes to storage first.
      if (d.cargo >= DRONE.capacity || (d.cargo && d.cargoType !== oreType(w, job.tile))) d.unloading = true;
      if (d.cargo === 0) d.unloading = false;
      if (d.unloading) { unload(w, d, undefined, d.cargoType !== oreType(w, job.tile)); return; }
      if (!dig(w, d, job)) {
        if (d.cargo) d.unloading = true;
        else {
          d.job = null;
          d.status = 'idle';
          ev.push({ type: 'notice', text: 'Ore ran out here. A drone is idle' });
        }
      }
      return;
    case 'build':
      stepBuild(w, d, job.site, ev);
      return;
    case 'supply':
      stepSupply(w, d, job);
      return;
    case 'clear':
      stepClear(w, d, job, ev);
      return;
    case 'feed':
      stepFeed(w, d, job.machine);
      return;
    case 'refill':
      stepRefill(w, d, job.turret);
      return;
    case 'ferry': {
      if (d.cargo) { unload(w, d, getCore(w)); return; }
      const from = getBuilding(w, job.from);
      if (!from) { d.job = null; return; }
      d.status = 'ferrying';
      if (flyToBuilding(d, from)) {
        // Wait for a full load rather than flying back with scraps.
        if (from.ore[from.holds] < DRONE.capacity) { d.status = 'no-ore'; return; }
        pickUp(d, from, from.holds, DRONE.capacity);
      }
    }
  }
}

/** Machines take their input at the start and hand over the result at the end, waiting while it has no room. */
function stepMachine(w: World, b: Building) {
  const def = BUILDINGS[b.type], recipe = def.recipe;
  if (!recipe || !b.done) return;
  if (b.timer && --b.timer === 0) {
    b.ore[recipe.to] += recipe.toCount;
    if (recipe.to === 'ammo') w.made += recipe.toCount;
  }
  if (b.timer || b.ore[recipe.from] < recipe.fromCount || b.ore[recipe.to] + recipe.toCount > def.storage[recipe.to]) return;
  b.ore[recipe.from] -= recipe.fromCount;
  b.timer = Math.round(recipe.seconds * TICKS_PER_SECOND);
}

export function step(w: World): GameEvent[] {
  const ev: GameEvent[] = [];
  if (w.lost) return ev;
  w.tick++;

  const core = getCore(w);
  if (core.queue > 0) {
    if (core.timer > 0) {
      if (--core.timer === 0) {
        core.queue--;
        const c = centre(core);
        const d = makeDrone(w.nextId++, c.x, c.y);
        // Fly clear of the Core so new drones are easy to see and click.
        d.job = { kind: 'move', x: c.x - 1.5 + (w.drones.length % 4), y: c.y + 2.4 + (Math.floor(w.drones.length / 4) % 3) * 0.8 };
        w.drones.push(d);
        ev.push({ type: 'drone-built', id: d.id });
      }
    } else if (core.ore.blue >= DRONE.cost) {
      core.ore.blue -= DRONE.cost;
      core.timer = Math.round(DRONE.buildSeconds * TICKS_PER_SECOND);
    }
  }

  for (const b of w.buildings) stepMachine(w, b);
  dispatchRefills(w);
  dispatchClearing(w, ev);
  for (const d of w.drones) stepDrone(w, d, ev);
  stepBelts(w);
  stepCombat(w, ev);

  while (w.objective < OBJECTIVES.length && OBJECTIVES[w.objective].progress(w) >= OBJECTIVES[w.objective].goal) {
    ev.push({ type: 'objective', index: w.objective });
    w.objective++;
  }
  // Surviving is what wins, even if some of the guiding goals were skipped.
  if (w.finishedTick === null && w.cleared >= WAVES.goal) {
    w.finishedTick = w.tick;
    w.objective = OBJECTIVES.length;
    ev.push({ type: 'won' });
  }
  return ev;
}
