import { CRAFTS_HELD, BELT, BUILDINGS, RESOURCES, TICKS_PER_SECOND, type Res } from './data';
import { accepts, ammoRoom, buildingAt, canTake, feeds, getBuilding, inputsOf, intake, loadTurret, oreType, partNeed, passesUnder, perCraft, space } from './sim';
import { bonus } from './research';
import { stamp, type Belt, type BeltItem, type Building, type Dir, type World } from './world';

// Belts. The rules, for the player and for this code:
//  - A belt pointing into a building delivers to it.
//  - A belt pointing straight out of a storage building or machine takes from it. Passing alongside does nothing.
//    From a machine it takes only the finished product.
//  - A belt on or beside an ore patch digs it.
//  - A belt can run on underneath a turret, which takes what it needs as it passes. One line can feed a whole row.
//  - A belt only picks up what its last stop can hold, so it cannot jam itself with the wrong kind.
//    A line with no last stop picks up what the turrets along it can use.
//  - A belt pointing into another belt merges with it.
//  - A belt with several ways out is a splitter. It sends items out each way in turn, skipping any
//    that is blocked or has no use for the item.

export const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const SPEED = BELT.speed / TICKS_PER_SECOND;
export const opposite = (d: Dir) => ((d + 2) % 4) as Dir;

/** Neighbouring tile in a direction, or -1 at the map edge. */
export function neighbour(w: World, tile: number, dir: Dir): number {
  const x = (tile % w.size) + DX[dir], y = Math.floor(tile / w.size) + DY[dir];
  return x < 0 || y < 0 || x >= w.size || y >= w.size ? -1 : y * w.size + x;
}

/** What lies ahead of a belt. */
interface Route {
  /** Every building that may receive something, nearest first. */
  stops: number[];
  /** The buildings that the line and its branches finally point into. */
  ends: number[];
  /** What follows each way out of the next splitter. */
  forks?: Route[];
}
const NOWHERE: Route = { stops: [], ends: [] };
/** One way out of a belt: into another belt, or into a building. */
interface Port { dir: Dir; belt?: Belt; into?: number; route: Route }

interface Net {
  stamp: string;
  rev: number;
  buildings: string;
  at: Map<number, Belt>;
  /** Downstream belts first, so a whole line can move in one tick. */
  order: Belt[];
  /** The ways out of each belt that lead to something. */
  ports: Map<Belt, Port[]>;
  /** The turret or other building each belt runs underneath. */
  under: Map<Belt, number>;
  route: Map<Belt, Route>;
  /** The building straight behind each belt, if things can be taken from it. */
  source: Map<Belt, number>;
  /** Items on their way to each machine that needs more than one kind, counted anew every tick. */
  coming: { tick: number; to: Map<number, Partial<Record<Res, number>>> };
  /** Belts whose last item could not move in the current tick. */
  held: Set<Belt>;
}
const nets = new WeakMap<World, Net>();
const unique = (a: number[]) => [...new Set(a)];
export const waysOut = (b: Belt): Dir[] => (b.split ? [b.dir, ...b.split] : [b.dir]);

/** Everything that follows from the layout. Rebuilt only when belts or buildings change. */
function net(w: World): Net {
  const now = stamp(w), old = nets.get(w);
  if (old?.stamp === now) return old;
  const key = w.buildings.map((b) => b.id).join();
  if (old && old.rev === w.beltRev && old.buildings === key) { old.stamp = now; return old; }
  const at = new Map(w.belts.map((b) => [b.tile, b]));
  const n: Net = { stamp: now, rev: w.beltRev, buildings: key, at, order: [], ports: new Map(), under: new Map(), route: new Map(), source: new Map(), held: new Set(), coming: { tick: -1, to: new Map() } };
  const building = (t: number) => (t < 0 ? undefined : buildingAt(w, t % w.size, Math.floor(t / w.size)));

  for (const b of w.belts) {
    const over = building(b.tile);
    if (over) n.under.set(b, over.id);
    const ports: Port[] = [];
    for (const dir of waysOut(b)) {
      const t = neighbour(w, b.tile, dir), nb = at.get(t);
      if (nb) {
        // Two belts pointing at each other do not connect.
        if (!waysOut(nb).includes(opposite(dir))) ports.push({ dir, belt: nb, route: NOWHERE });
        continue;
      }
      const into = building(t);
      // Pointing on from under a turret into the rest of the same turret is not a second stop.
      if (into && into !== over && (BUILDINGS[into.type].turret || !passesUnder(into.type))) {
        ports.push({ dir, into: into.id, route: { stops: [into.id], ends: [into.id] } });
      }
    }
    n.ports.set(b, ports);
  }

  // Work out routes from the far ends back. A way out that loops back on itself leads nowhere.
  const solve = (b: Belt) => {
    const ports = n.ports.get(b)!, over = n.under.get(b);
    for (const p of ports) if (p.belt) p.route = n.route.get(p.belt) ?? NOWHERE;
    let route = ports.length === 0 ? NOWHERE : ports.length === 1 ? ports[0].route : {
      stops: unique(ports.flatMap((p) => p.route.stops)), ends: unique(ports.flatMap((p) => p.route.ends)), forks: ports.map((p) => p.route),
    };
    if (over !== undefined && !route.stops.includes(over) && BUILDINGS[getBuilding(w, over)!.type].turret) route = { ...route, stops: [over, ...route.stops] };
    n.route.set(b, route);
    n.order.push(b);
  };
  const seen = new Set<Belt>();
  for (const start of w.belts) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [{ b: start, i: 0 }];
    while (stack.length) {
      const top = stack[stack.length - 1], port = n.ports.get(top.b)![top.i++];
      if (!port) { solve(top.b); stack.pop(); } else if (port.belt && !seen.has(port.belt)) { seen.add(port.belt); stack.push({ b: port.belt, i: 0 }); }
    }
  }
  for (const b of w.belts) {
    const o = building(neighbour(w, b.tile, opposite(b.dir)));
    if (o && !BUILDINGS[o.type].lab && !passesUnder(o.type) && !n.route.get(b)!.ends.includes(o.id)) n.source.set(b, o.id);
  }
  nets.set(w, n);
  return n;
}

const leadsTo = (n: Net, from: Belt, to: Belt) => n.ports.get(from)!.some((p) => p.belt === to);
export const beltAt = (w: World, tile: number) => net(w).at.get(tile);
/** Where a line ends up: the building it points into, or else the last turret it passes under. */
export const destination = (w: World, b: Belt) => {
  const r = net(w).route.get(b), id = r && (r.ends[0] ?? r.stops[r.stops.length - 1]);
  return id === undefined ? undefined : getBuilding(w, id);
};

/** The sides on which belts run in or out underneath a building, as "tile:side", or nothing if none do. */
export function openings(w: World, id: number): Set<string> {
  const n = net(w), out = new Set<string>();
  for (const [b, over] of n.under) {
    if (over !== id) continue;
    for (const d of waysOut(b)) out.add(`${b.tile}:${d}`);
    for (let s = 0 as Dir; s < 4; s++) {
      const o = n.at.get(neighbour(w, b.tile, s));
      if (o && leadsTo(n, o, b)) out.add(`${b.tile}:${s}`);
    }
  }
  return out;
}

/** Every belt that is part of the same line: all the way down, and everything that feeds into it. */
export function wholeLine(w: World, tile: number): number[] {
  const n = net(w), line = new Set<Belt>(), todo = [n.at.get(tile)];
  for (let b = todo.pop(); b; b = todo.pop()) {
    if (line.has(b)) continue;
    line.add(b);
    for (const p of n.ports.get(b)!) if (p.belt) todo.push(p.belt);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const [b, ports] of n.ports) if (!line.has(b) && ports.some((p) => p.belt && line.has(p.belt))) { line.add(b); grew = true; }
  }
  return [...line].map((b) => b.tile);
}

/** The side a belt is fed from, for drawing: straight behind if possible, else the one side that feeds it. */
export function inlet(w: World, b: Belt): Dir {
  const n = net(w), back = opposite(b.dir);
  const feeds = (s: Dir) => { const o = n.at.get(neighbour(w, b.tile, s)); return !!o && leadsTo(n, o, b); };
  if (feeds(back)) return back;
  const sides = ([0, 1, 2, 3] as Dir[]).filter((s) => !waysOut(b).includes(s) && feeds(s));
  return sides.length === 1 ? sides[0] : back;
}

const TURRET_ORDER: Res[] = ['ammo', 'shell', 'chem', 'coil', 'cell', 'blue', ...RESOURCES];
/** Whether anything ahead wants an item, without it getting stuck at a splitter or the end of the line. */
function wanted(w: World, route: Route, r: Res): boolean {
  const live = route.forks?.filter((f) => f.stops.length);
  if (live?.length) return live.some((f) => wanted(w, f, r));
  // The last stop has to take it, or whatever it leaves would block the line.
  const last = route.ends[0] ?? route.stops[route.stops.length - 1];
  if (last !== undefined && !canHold(getBuilding(w, last)!, r)) return false;
  return route.stops.some((id) => canHold(getBuilding(w, id)!, r));
}

const canHold = (b: Building, r: Res) => accepts(b, r)
  || (b.done && !b.paused && (inputsOf(b).includes(r) || feeds(b, r)));

/** After a machine is set to something else, what was already on its way still goes in, however much it is, and can be taken out again. Nothing new is sent. */
const leftover = (b: Building, r: Res) => b.done && !!BUILDINGS[b.type].makes && !inputsOf(b).includes(r);
/** The most of one ingredient on its way to a machine at a time. */
const MOST_COMING = 20;
/**
 * A line can bring more of one ingredient than fits while the other is still stuck behind it. It is let in, or the
 * line would block for good.
 */
const unblocks = (b: Building, r: Res) => b.done && !!BUILDINGS[b.type].makes && b.ore[r] < MOST_COMING && inputsOf(b).includes(r)
  && inputsOf(b).some((k) => k !== r && b.ore[k] < perCraft(b, k));
const labRoom = (b: Building) => intake(b, b.holds) > 0;
function deliver(w: World, b: Building, r: Res): boolean {
  if (b.paused) return false;
  // Labs eat anything that reaches them, so a belt never jams when they are told to study something else.
  if (BUILDINGS[b.type].lab && b.done && r !== b.holds && labRoom(b)) { b.ore[r]++; return true; }
  if (space(b, r) > 0) { b.ore[r]++; return true; }
  if (intake(b, r) > 0 || leftover(b, r) || unblocks(b, r)) { b.ore[r]++; return true; }
  if (feeds(b, r) && ammoRoom(w, b) >= 1) { loadTurret(b, r, 1); return true; }
  // A workshop keeps whatever is still on its way, so the next part never waits behind the last one's items.
  if (b.type === 'workshop' && b.done) { b.ore[r]++; return true; }
  return false;
}

/**
 * How well stocked the machine at the end of a line is with an item, counting what is on its way, or Infinity
 * if it needs no more. Only for machines with several ingredients: with both on one belt, sending too much of
 * one would block the other. Anything else is always 0.
 */
function supply(w: World, n: Net, route: Route, r: Res): number {
  const end = route.ends.length === 1 ? getBuilding(w, route.ends[0])! : undefined;
  const shop = end?.type === 'workshop';
  if (!end || !(BUILDINGS[end.type].makes || shop) || (!shop && inputsOf(end).length < 2) || !inputsOf(end).includes(r)) return 0;
  if (n.coming.tick !== w.tick) {
    n.coming = { tick: w.tick, to: new Map() };
    for (const b of n.order) for (const id of n.route.get(b)!.ends) {
      let m = n.coming.to.get(id);
      if (!m) n.coming.to.set(id, m = {});
      for (const it of b.items) m[it.res] = (m[it.res] ?? 0) + 1;
    }
  }
  const count = (k: Res) => end.ore[k] + (n.coming.to.get(end.id)?.[k] ?? 0), have = count(r);
  if (shop) return have >= partNeed(end, r) ? Infinity : have / partNeed(end, r);
  // Never further ahead of the other ingredient than fits inside, or it would block the line for it.
  const ahead = have / perCraft(end, r) - Math.min(...inputsOf(end).filter((k) => k !== r).map((k) => count(k) / perCraft(end, k)));
  return ahead >= CRAFTS_HELD || have >= MOST_COMING ? Infinity : have;
}
function sent(n: Net, route: Route, r: Res) {
  for (const id of route.ends) { const m = n.coming.to.get(id); if (m) m[r] = (m[r] ?? 0) + 1; }
}

/** Puts one ore on a belt from its surroundings, if there is any to be had. */
function load(w: World, n: Net, b: Belt, route: Route) {
  const last = b.items[b.items.length - 1];
  const room = !last || last.at >= BELT.gap;
  const behind = n.source.get(b), from = behind === undefined ? undefined : getBuilding(w, behind);
  if (room && from) {
    // Turrets get real ammo first when both are on offer.
    const order = route.stops.some((id) => BUILDINGS[getBuilding(w, id)!.type].turret) ? TURRET_ORDER : RESOURCES;
    let res: Res | undefined, least = Infinity;
    for (const r of order) {
      if (!canTake(from, r) || !wanted(w, route, r)) continue;
      const have = supply(w, n, route, r);
      if (have < least) { least = have; res = r; }
    }
    if (res) {
      sent(n, route, res);
      from.ore[res]--;
      b.items.push({ res, at: 0, from: opposite(b.dir) });
      return;
    }
  }
  const digTicks = Math.round((BELT.digSeconds * TICKS_PER_SECOND) / bonus(w).mining);
  if (b.dig < digTicks) b.dig++;
  if (b.dig < digTicks || !room) return;
  const spots: [number, Dir][] = [[b.tile, opposite(b.dir)]];
  for (let s = 0 as Dir; s < 4; s++) spots.push([neighbour(w, b.tile, s), s]);
  for (const [t, from] of spots) {
    if (t < 0 || w.ore[t] <= 0 || !wanted(w, route, oreType(w, t)) || supply(w, n, route, oreType(w, t)) === Infinity) continue;
    const res = oreType(w, t);
    sent(n, route, res);
    w.ore[t]--;
    w.mined[res]++;
    b.dig = 0;
    b.items.push({ res, at: 0, from });
    return;
  }
}

const receives = (w: World, b: Building, r: Res) => !b.paused && ((BUILDINGS[b.type].lab && b.done && labRoom(b)) || space(b, r) > 0 || intake(b, r) > 0 || leftover(b, r) || unblocks(b, r) || (feeds(b, r) && ammoRoom(w, b) >= 1) || (b.type === 'workshop' && b.done));

/** Gives the item in the middle of a splitter the next way out that is free and has a use for it. */
function choose(w: World, n: Net, b: Belt, ports: Port[], it: BeltItem) {
  const first = b.turn ?? 0;
  // Leftovers that nothing ahead asked for go to a lab, if there is one.
  const stray = !ports.some((p) => wanted(w, p.route, it.res));
  for (let k = 0; k < ports.length; k++) {
    const i = (first + k) % ports.length, p = ports[i];
    if (stray ? !p.route.ends.some((id) => BUILDINGS[getBuilding(w, id)!.type].lab) : !wanted(w, p.route, it.res)) continue;
    const tail = p.belt?.items[p.belt.items.length - 1];
    if (p.belt ? tail && tail.at < BELT.gap && n.held.has(p.belt) : !receives(w, getBuilding(w, p.into!)!, it.res)) continue;
    it.to = p.dir;
    b.turn = (i + 1) % ports.length;
    return;
  }
}

export function stepBelts(w: World) {
  if (!w.belts.length) return;
  const n = net(w), speed = SPEED * bonus(w).belt;
  for (const b of n.order) {
    const route = n.route.get(b)!, over = n.under.get(b), above = over === undefined ? undefined : getBuilding(w, over);
    const ports = n.ports.get(b)!, splits = ports.length > 1, front = b.items[0];
    if (splits && front && front.at >= 0.5 && !ports.some((p) => p.dir === front.to)) {
      delete front.to;
      choose(w, n, b, ports, front);
    }
    let port: Port | undefined = splits ? ports.find((p) => p.dir === front?.to) : ports[0];
    // Under the last turret of a line, wait there instead of running off the open end.
    if (above && port && !port.route.stops.length) port = undefined;
    const nb = port?.belt, before = b.items[b.items.length - 1]?.at;
    for (let i = 0; i < b.items.length; i++) {
      const it = b.items[i];
      let limit = 1;
      if (i > 0) limit = b.items[i - 1].at - BELT.gap;
      else if (splits && !port) limit = 0.5;
      else if (nb) limit = nb.items.length ? 1 + nb.items[nb.items.length - 1].at - BELT.gap : 2;
      // On a splitter, only the front item may go past the middle.
      if (splits && i > 0) limit = Math.min(limit, 0.5);
      it.at = Math.max(it.at, Math.min(it.at + speed, limit));
    }
    if (before !== undefined && b.items[b.items.length - 1].at === before) n.held.add(b); else n.held.delete(b);
    // A turret overhead takes what it needs from the middle of the belt onwards.
    if (above?.done && BUILDINGS[above.type].turret) {
      const i = b.items.findIndex((it) => it.at >= 0.5 && deliver(w, above, it.res));
      if (i >= 0) { b.items.splice(i, 1); w.belted++; }
    }
    if (front && front === b.items[0] && front.at >= 1 - 1e-9) {
      if (nb && nb !== b) {
        const last = nb.items[nb.items.length - 1];
        if (!last || last.at - Math.max(0, front.at - 1) >= BELT.gap - 1e-9) {
          b.items.shift();
          front.at = Math.max(0, front.at - 1);
          front.from = opposite(port!.dir);
          delete front.to;
          nb.items.push(front);
        }
      } else if (port?.into !== undefined && deliver(w, getBuilding(w, port.into)!, front.res)) {
        b.items.shift();
        w.belted++;
      }
    }
    if (route.stops.length) load(w, n, b, route);
  }
}
