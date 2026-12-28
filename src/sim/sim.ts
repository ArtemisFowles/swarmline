import { BUILDINGS, DEMOLISH_REFUND, DRONE, MINE_SEARCH_RADIUS, TICKS_PER_SECOND, type BuildingType } from './data';
import { OBJECTIVES } from './objectives';
import { centre, makeDrone, type Building, type Drone, type World } from './world';

// Rules only. Nothing in this folder may import from the view or touch the DOM.
// The player changes the world through command(); time changes it through step().

export type Target =
  | { kind: 'ore'; tile: number }
  | { kind: 'building'; id: number }
  | { kind: 'ground'; x: number; y: number };

export type Command =
  | { type: 'order'; drones: number[]; target: Target }
  | { type: 'place'; building: BuildingType; x: number; y: number; drones: number[] }
  | { type: 'demolish'; id: number }
  | { type: 'queue-drone' }
  | { type: 'cancel-drone' };

export type GameEvent =
  | { type: 'notice'; text: string }
  | { type: 'built'; id: number }
  | { type: 'drone-built'; id: number }
  | { type: 'objective'; index: number };

const STEP = DRONE.speed / TICKS_PER_SECOND;
const MINE_TICKS = Math.round(DRONE.mineSeconds * TICKS_PER_SECOND);

// ---- Queries (also used by the view) ----

export const getBuilding = (w: World, id: number) => w.buildings.find((b) => b.id === id);
export const getCore = (w: World) => w.buildings.find((b) => b.type === 'core')!;
export const isStore = (b: Building) => b.done && BUILDINGS[b.type].storage > 0;
export const space = (b: Building) => BUILDINGS[b.type].storage - b.ore;
export const totalOre = (w: World) => w.buildings.reduce((n, b) => n + b.ore, 0);
export const storageCap = (w: World) => w.buildings.reduce((n, b) => n + (b.done ? BUILDINGS[b.type].storage : 0), 0);
export const droneCap = (w: World) => w.buildings.reduce((n, b) => n + (b.done ? BUILDINGS[b.type].droneCap : 0), 0);
export const crewOf = (w: World, site: number) =>
  w.drones.filter((d) => d.job?.kind === 'build' && d.job.site === site).length;

export function buildingAt(w: World, tx: number, ty: number): Building | undefined {
  return w.buildings.find((b) => {
    const d = BUILDINGS[b.type];
    return tx >= b.x && ty >= b.y && tx < b.x + d.w && ty < b.y + d.h;
  });
}

export function canPlace(w: World, type: BuildingType, x: number, y: number): boolean {
  const d = BUILDINGS[type];
  if (!d.buildable || x < 0 || y < 0 || x + d.w > w.size || y + d.h > w.size) return false;
  for (let ty = y; ty < y + d.h; ty++) {
    for (let tx = x; tx < x + d.w; tx++) {
      const i = ty * w.size + tx;
      if (w.rocks[i] || w.ore[i] > 0 || buildingAt(w, tx, ty)) return false;
    }
  }
  return true;
}

/** Ore a site still needs, not counting what other drones are already carrying to it. */
function unclaimedNeed(w: World, site: Building, me: Drone): number {
  let need = BUILDINGS[site.type].cost - site.delivered;
  for (const d of w.drones) {
    if (d !== me && d.job?.kind === 'build' && d.job.site === site.id) need -= d.cargo;
  }
  return need;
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

/** Nearest ore tile that no other drone is working. Each tile fits one miner. */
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
      if (w.ore[i] <= 0 || taken.has(i)) continue;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist < bestD) { bestD = dist; best = i; }
    }
  }
  return best;
}

// ---- Commands ----

function assignBuild(d: Drone, site: number) {
  if (d.job && d.job.kind !== 'build') d.prev = d.job.kind === 'move' ? null : d.job;
  d.job = { kind: 'build', site };
  d.unloading = d.gathering = false;
  d.timer = 0;
}

export function command(w: World, c: Command): GameEvent[] {
  const ev: GameEvent[] = [];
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
      const site: Building = {
        id: w.nextId++, type: c.building, x: c.x, y: c.y,
        delivered: 0, done: false, ore: 0, queue: 0, timer: 0,
      };
      w.buildings.push(site);
      let crew = w.drones.filter((d) => c.drones.includes(d.id));
      if (!crew.length) crew = w.drones.filter((d) => !d.job);
      // Drones already on another site keep it, and take this one next.
      crew.filter((d) => d.job?.kind !== 'build').forEach((d) => assignBuild(d, site.id));
      if (!crew.length) notice('Every drone is busy. Select some and send them to the site');
      break;
    }
    case 'demolish': {
      const b = getBuilding(w, c.id);
      if (!b || b.type === 'core') break;
      let back = b.ore + (b.done ? Math.floor(BUILDINGS[b.type].cost * DEMOLISH_REFUND) : b.delivered);
      const others = w.buildings.filter((o) => o !== b && isStore(o));
      if (others.reduce((n, o) => n + space(o), 0) < b.ore) {
        notice('No room elsewhere for the ore stored here');
        break;
      }
      w.buildings.splice(w.buildings.indexOf(b), 1);
      for (const o of others) {
        const n = Math.min(back, space(o));
        o.ore += n;
        back -= n;
      }
      break;
    }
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
        core.ore = Math.min(BUILDINGS.core.storage, core.ore + DRONE.cost);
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
    w.mined++;
  }
  return true;
}

/** Carries cargo to the nearest storage with room. */
function unload(w: World, d: Drone, only?: Building) {
  const b = only ? (space(only) > 0 ? only : undefined) : nearest(w, d.x, d.y, (o) => isStore(o) && space(o) > 0);
  if (!b) { d.status = 'storage-full'; return; }
  d.status = 'delivering';
  if (flyToBuilding(d, b)) {
    const n = Math.min(d.cargo, space(b));
    b.ore += n;
    d.cargo -= n;
  }
}

function stepBuild(w: World, d: Drone, siteId: number, ev: GameEvent[]) {
  const site = getBuilding(w, siteId);
  if (!site || site.done || unclaimedNeed(w, site, d) <= 0) {
    // This site is covered: help the nearest other one, or go back to the earlier job.
    const next = nearest(w, d.x, d.y, (b) => !b.done && b !== site && unclaimedNeed(w, b, d) > 0);
    d.gathering = false;
    d.timer = 0;
    if (next) d.job = { kind: 'build', site: next.id };
    else { d.job = d.prev; d.prev = null; }
    return;
  }
  const load = Math.min(DRONE.capacity, unclaimedNeed(w, site, d));
  if (d.gathering) {
    if (d.cargo < load && d.prev?.kind === 'mine' && dig(w, d, d.prev)) return;
    d.gathering = false;
  }
  if (d.cargo > 0) {
    d.status = 'building';
    if (!flyToBuilding(d, site)) return;
    const n = Math.min(d.cargo, BUILDINGS[site.type].cost - site.delivered);
    site.delivered += n;
    d.cargo -= n;
    if (site.delivered >= BUILDINGS[site.type].cost) {
      site.done = true;
      ev.push({ type: 'built', id: site.id });
    }
    return;
  }
  const c = centre(site);
  const from = nearest(w, c.x, c.y, (b) => isStore(b) && b.ore > 0);
  if (!from) {
    d.status = 'no-ore';
    if (d.prev?.kind === 'mine') d.gathering = true;
    return;
  }
  d.status = 'building';
  if (flyToBuilding(d, from)) {
    const n = Math.min(load, from.ore);
    from.ore -= n;
    d.cargo += n;
  }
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
      if (d.cargo >= DRONE.capacity) d.unloading = true;
      if (d.cargo === 0) d.unloading = false;
      if (d.unloading) { unload(w, d); return; }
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
    case 'ferry': {
      if (d.cargo) { unload(w, d, getCore(w)); return; }
      const from = getBuilding(w, job.from);
      if (!from) { d.job = null; return; }
      d.status = 'ferrying';
      if (flyToBuilding(d, from)) {
        const n = Math.min(DRONE.capacity, from.ore);
        // Wait for a full load rather than flying back with scraps.
        if (n < DRONE.capacity) { d.status = 'no-ore'; return; }
        from.ore -= n;
        d.cargo += n;
      }
    }
  }
}

export function step(w: World): GameEvent[] {
  const ev: GameEvent[] = [];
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
    } else if (core.ore >= DRONE.cost) {
      core.ore -= DRONE.cost;
      core.timer = Math.round(DRONE.buildSeconds * TICKS_PER_SECOND);
    }
  }

  for (const d of w.drones) stepDrone(w, d, ev);

  while (w.objective < OBJECTIVES.length && OBJECTIVES[w.objective].progress(w) >= OBJECTIVES[w.objective].goal) {
    ev.push({ type: 'objective', index: w.objective });
    w.objective++;
    if (w.objective === OBJECTIVES.length) w.finishedTick = w.tick;
  }
  return ev;
}
