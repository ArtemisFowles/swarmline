import { CRAFTS_HELD, BELT, BUILDINGS, RESOURCES, TICKS_PER_SECOND, type Res } from './data';
import { railsAt } from './trains';
import { accepts, ammoRoom, buildingAt, canTake, collects, feeds, getBuilding, getCore, type BeltPlan, inputsOf, intake, isStore, loadTurret, partNeed, passesUnder, perCraft, space } from './sim';
import { bonus, craftTicks, recipeOf } from './research';
import { stamp, type Belt, type BeltItem, type Building, type Dir, type World } from './world';

// Belts. The rules, for the player and for this code:
//  - A belt pointing into a building delivers to it.
//  - A belt pointing straight out of a storage building or machine takes from it. Passing alongside does nothing.
//    From a machine it takes only the finished product.
//  - Belts never dig. Only drones mine.
//  - A belt can run on underneath a turret, which takes what it needs as it passes. One line can feed a whole row.
//  - A belt only picks up what its last stop can hold, so it cannot jam itself with the wrong kind.
//    A line with no last stop picks up what the turrets along it can use.
//  - A belt pointing into another belt merges with it.
//  - A belt with several ways out is a splitter. It sends items out each way in turn, skipping any
//    that is blocked or has no use for the item.
//  - A bridge takes a belt straight over other belts, one storey up and no higher. It runs from a belt that points
//    into it down to the next tile, and never touches what is underneath.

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
  /** The buildings that the line and its branches finally point into. For one that runs out under turrets, the last of those. */
  ends: number[];
  /** What follows each way out of the next splitter. */
  forks?: Route[];
}
const NOWHERE: Route = { stops: [], ends: [] };
/** One way out of a belt: into another belt, or into a building. */
interface Port { dir: Dir; belt?: Belt; into?: number; route: Route }

interface Coming { ids: number[]; only: boolean; count: Partial<Record<Res, number>> }
/** Items on belts, sorted by which of some buildings they can still get to. */
interface Spread { ids: number[]; groups: Map<string, { to: number[]; count: Partial<Record<Res, number>> }> }
interface Net {
  stamp: string;
  rev: number;
  buildings: string;
  at: Map<number, Belt>;
  /** The bridges, one storey up. */
  top: Map<number, Belt>;
  /** Downstream belts first, so a whole line can move in one tick. */
  order: Belt[];
  /** The ways out of each belt that lead to something. */
  ports: Map<Belt, Port[]>;
  /** The belts that run into each belt, and which way they point. More than one makes it a merger. */
  feeders: Map<Belt, { b: Belt; dir: Dir }[]>;
  /** The turret or other building each belt runs underneath. */
  under: Map<Belt, number>;
  route: Map<Belt, Route>;
  /** How many belts lie between each one and the farthest end of its line. */
  far: Map<Belt, number>;
  /** The building straight behind each belt, if things can be taken from it. */
  source: Map<Belt, number>;
  /** Items on their way to machines that need more than one kind, counted anew every tick. */
  coming: { tick: number; to: Map<string, Coming>; spread: Map<string, Spread> };
  /** How many items can wait for a turret, for those that have been counted. */
  lone: Map<number, number>;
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
  const at = new Map(w.belts.filter((b) => !b.up).map((b) => [b.tile, b])), top = new Map(w.belts.filter((b) => b.up).map((b) => [b.tile, b]));
  const n: Net = { stamp: now, rev: w.beltRev, buildings: key, at, top, order: [], ports: new Map(), feeders: new Map(), under: new Map(), route: new Map(), far: new Map(), source: new Map(), held: new Set(), lone: new Map(), coming: { tick: -1, to: new Map(), spread: new Map() } };
  const building = (t: number) => (t < 0 ? undefined : buildingAt(w, t % w.size, Math.floor(t / w.size)));

  for (const b of w.belts) {
    const over = b.up ? undefined : building(b.tile);
    if (over) n.under.set(b, over.id);
    const ports: Port[] = [];
    for (const dir of waysOut(b)) {
      const t = neighbour(w, b.tile, dir), deck = top.get(t), nb = deck?.dir === dir ? deck : at.get(t);
      if (nb) {
        // Two belts pointing at each other do not connect.
        if (!waysOut(nb).includes(opposite(dir))) ports.push({ dir, belt: nb, route: NOWHERE });
        continue;
      }
      const into = b.up ? undefined : building(t);
      // Pointing on from under a turret into the rest of the same turret is not a second stop.
      if (into && into !== over && (BUILDINGS[into.type].turret || !passesUnder(into.type))) {
        ports.push({ dir, into: into.id, route: { stops: [into.id], ends: [into.id] } });
      }
    }
    n.ports.set(b, ports);
  }

  for (const [b, ports] of n.ports) for (const p of ports) if (p.belt) n.feeders.set(p.belt, [...(n.feeders.get(p.belt) ?? []), { b, dir: p.dir }]);

  // Work out routes from the far ends back. A way out that loops back on itself leads nowhere.
  const solve = (b: Belt) => {
    const ports = n.ports.get(b)!, over = n.under.get(b);
    for (const p of ports) if (p.belt) p.route = n.route.get(p.belt) ?? NOWHERE;
    let route = ports.length === 0 ? NOWHERE : ports.length === 1 ? ports[0].route : {
      stops: unique(ports.flatMap((p) => p.route.stops)), ends: unique(ports.flatMap((p) => p.route.ends)), forks: ports.map((p) => p.route),
    };
    if (over !== undefined && !route.stops.includes(over) && BUILDINGS[getBuilding(w, over)!.type].turret) route = { ...route, stops: [over, ...route.stops], ends: route.ends.length ? route.ends : [over] };
    n.route.set(b, route);
    n.far.set(b, 1 + Math.max(0, ...ports.map((p) => (p.belt && n.far.get(p.belt)) || 0)));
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
    if (b.up) continue;
    const o = building(neighbour(w, b.tile, opposite(b.dir)));
    if (o && !BUILDINGS[o.type].lab && !passesUnder(o.type) && !n.route.get(b)!.ends.includes(o.id)) n.source.set(b, o.id);
  }
  nets.set(w, n);
  return n;
}

const leadsTo = (n: Net, from: Belt, to: Belt) => n.ports.get(from)!.some((p) => p.belt === to);
/** Whether several lines come together on a belt. */
export const merges = (w: World, b: Belt) => (net(w).feeders.get(b)?.length ?? 0) > 1;
/** The belt on the ground there. */
export const beltAt = (w: World, tile: number) => net(w).at.get(tile);
/** The bridge there. */
export const deckAt = (w: World, tile: number) => net(w).top.get(tile);
/** The sides on which a belt runs onto a bridge or comes off one, or on a bridge, on which that goes on. */
export function rises(w: World, b: Belt): Dir[] {
  const n = net(w);
  return [...n.ports.get(b)!.filter((p) => p.belt?.up).map((p) => p.dir), ...(n.feeders.get(b) ?? []).filter((f) => f.b.up).map((f) => opposite(f.dir))];
}
/** Whether a bridge or one of its ramps takes up a tile, so that nothing can stand on it or pass above it. */
export const onBridge = (w: World, tile: number) => {
  const b = beltAt(w, tile);
  return !!deckAt(w, tile) || (!!b && rises(w, b).length > 0);
};
/** Whether a bridge can go where a plan has one: straight across a plain belt (one that runs into it from behind will go up onto the bridge), with a belt on the ground or more of the bridge before and after. */
export function fits(w: World, plan: BeltPlan[], p: BeltPlan): boolean {
  const under = beltAt(w, p.tile), across = (d: Dir) => d % 2 !== p.dir % 2;
  const clear = (t: number) => t >= 0 && !w.rocks[t] && !w.high?.[t] && !railsAt(w, t).length && !buildingAt(w, t % w.size, Math.floor(t / w.size));
  if (!clear(p.tile) || (!under && !deckAt(w, p.tile))) return false;
  if (under && (!waysOut(under).every(across) || rises(w, under).length || (net(w).feeders.get(under) ?? []).some((f) => f.dir === opposite(p.dir)))) return false;
  return [p.dir, opposite(p.dir)].every((d) => {
    const t = neighbour(w, p.tile, d), deck = deckAt(w, t);
    if (plan.some((o) => o.up && o.tile === t)) return true;
    return clear(t) && (deck ? !across(deck.dir) : !!beltAt(w, t) || plan.some((o) => o.tile === t));
  });
}
/** What a plan costs. Belts that are already there are free. */
export const beltCost = (w: World, plan: BeltPlan[]) => plan.reduce((n, { tile, dir, up }) => {
  const deck = deckAt(w, tile);
  return n + (up ? (deck ? 0 : BELT.bridge) : beltAt(w, tile) || (deck && deck.dir % 2 === dir % 2) ? 0 : BELT.cost);
}, 0);
export const worth = (b: Belt) => (b.up ? BELT.bridge : BELT.cost);
/** One number for each belt, even where a bridge runs over another. For those on the ground it is the tile. */
export const beltKey = (w: World, b: Belt) => b.tile + (b.up ? w.size * w.size : 0);

/**
 * Takes belts away and returns them. A bridge goes as a whole, with the belts that run onto it, or those would push
 * into the belt underneath. A splitter that lost a branch goes on with the ways out it has left.
 */
export function cutBelts(w: World, first: Belt[]): Belt[] {
  const n = net(w), gone = new Set(first);
  for (const b of gone) {
    if (!b.up) continue;
    for (const p of n.ports.get(b)!) if (p.belt?.up) gone.add(p.belt);
    for (const f of n.feeders.get(b) ?? []) if (f.b.up || n.ports.get(f.b)!.length < 2) gone.add(f.b);
  }
  for (const b of w.belts) {
    if (!b.split || gone.has(b)) continue;
    const lost = n.ports.get(b)!.filter((p) => p.belt && gone.has(p.belt)).map((p) => p.dir), left = waysOut(b).filter((d) => !lost.includes(d));
    if (left.length) b.dir = left[0];
    if (left.length > 1) b.split = left.slice(1); else delete b.split;
  }
  w.belts = w.belts.filter((b) => !gone.has(b));
  w.beltRev++;
  return [...gone];
}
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
export function wholeLine(w: World, from: number | Belt): number[] {
  const n = net(w), line = new Set<Belt>(), todo = [typeof from === 'number' ? n.at.get(from) : from];
  for (let b = todo.pop(); b; b = todo.pop()) {
    if (line.has(b)) continue;
    line.add(b);
    for (const p of n.ports.get(b)!) if (p.belt) todo.push(p.belt);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const [b, ports] of n.ports) if (!line.has(b) && ports.some((p) => p.belt && line.has(p.belt))) { line.add(b); grew = true; }
  }
  return [...line].map((b) => beltKey(w, b));
}

/** The side a belt is fed from, for drawing: straight behind if possible, else the one side that feeds it. */
export function inlet(w: World, b: Belt): Dir {
  const n = net(w), back = opposite(b.dir);
  const feeds = (s: Dir) => !!n.feeders.get(b)?.some((f) => f.dir === opposite(s));
  if (feeds(back)) return back;
  const sides = ([0, 1, 2, 3] as Dir[]).filter((s) => !waysOut(b).includes(s) && feeds(s));
  return sides.length === 1 ? sides[0] : back;
}

const TURRET_ORDER: Res[] = ['ammo', 'shell', 'chem', 'coil', 'cell', 'alloy', 'blue', ...RESOURCES];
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

/** After a machine is set to something else, what was already on its way still goes in, however much it is, and on to the Core. Nothing new is sent. */
const leftover = (b: Building, r: Res) => b.done && (!!BUILDINGS[b.type].makes || !!BUILDINGS[b.type].lab) && !inputsOf(b).includes(r);
/** The most of one ingredient on its way to a machine at a time. */
const MOST_COMING = 20;
/**
 * A line can bring more of one ingredient than fits while the other is still stuck behind it. It is let in, or the
 * line would block for good.
 */
const unblocks = (b: Building, r: Res) => b.done && !!BUILDINGS[b.type].makes && inputsOf(b).includes(r)
  && inputsOf(b).some((k) => k !== r && b.ore[k] < perCraft(b, k));
function deliver(w: World, b: Building, r: Res): boolean {
  if (b.paused) return false;
  if (space(b, r) > 0) { b.ore[r]++; return true; }
  // What it has no use for goes straight on to the Core, so a line never jams, and so does far too much of one ingredient.
  if (leftover(b, r) || (unblocks(b, r) && b.ore[r] >= MOST_COMING)) { getCore(w).ore[r]++; return true; }
  if (intake(b, r) > 0 || unblocks(b, r)) { b.ore[r]++; return true; }
  if (feeds(b, r) && ammoRoom(w, b) >= 1) { loadTurret(b, r, 1); return true; }
  // A workshop and the Gate keep whatever is still on its way, so the next part never waits behind the last one's items.
  if (collects(b) && b.done) { b.ore[r]++; return true; }
  return false;
}

/** Combines several ingredients, so a line has to bring them in step. */
const combines = (b: Building) => !!BUILDINGS[b.type].makes && inputsOf(b).length > 1;
/** A machine that has no room left for what it makes. */
const stuck = (b: Building) => { const c = recipeOf(b); return !!c && b.ore[c.to] + c.toCount > BUILDINGS[b.type].storage[c.to]; };
const endsOf = (w: World, route: Route) => route.ends.map((id) => getBuilding(w, id)!);
const takersOf = (ends: Building[], r: Res) => ends.filter((e) => canHold(e, r));
const fresh = (w: World, n: Net) => { if (n.coming.tick !== w.tick) n.coming = { tick: w.tick, to: new Map(), spread: new Map() }; };
/** Items on belts that can reach any of these buildings, or with `only`, that cannot go anywhere else. */
function coming(w: World, n: Net, to: Building[], r: Res, only = false): number {
  fresh(w, n);
  const key = `${only} ${to.map((b) => b.id)}`;
  let c = n.coming.to.get(key);
  if (!c) {
    n.coming.to.set(key, c = { ids: to.map((b) => b.id), only, count: {} });
    for (const b of n.order) if (reaches(c, n.route.get(b)!)) for (const it of b.items) c.count[it.res] = (c.count[it.res] ?? 0) + 1;
  }
  return c.count[r] ?? 0;
}
const reaches = (c: Coming, route: Route) => (c.only ? route.ends.length > 0 && route.ends.every((id) => c.ids.includes(id)) : route.ends.some((id) => c.ids.includes(id)));
/** How much of an item each of these buildings has or is about to get, on average. */
const level = (w: World, n: Net, to: Building[], r: Res, only = false) =>
  (coming(w, n, to, r, only) + to.reduce((k, b) => k + (isStore(b) ? 0 : b.ore[r]), 0)) / Math.max(1, to.length);

const groupOf = (s: Spread, route: Route) => {
  const to = s.ids.flatMap((id, i) => (route.ends.includes(id) ? [i] : [])), key = to.join();
  let g = s.groups.get(key);
  if (!g) s.groups.set(key, g = { to, count: {} });
  return g;
};
/**
 * How much of an item each of these buildings has or can count on. What is past the last splitter belongs to the one it
 * leads to. Anything before that goes to whoever has least of those it can still get to, as splitters see to. So one
 * that is full, with a queue in front of it, says nothing about the others.
 */
function shares(w: World, n: Net, all: Building[], r: Res): number[] {
  if (all.length < 2) return [level(w, n, all, r)];
  fresh(w, n);
  const key = all.map((b) => b.id).join(), own = all.map((b) => (isStore(b) ? 2 * CRAFTS_HELD : b.ore[r]));
  let s = n.coming.spread.get(key);
  if (!s) {
    n.coming.spread.set(key, s = { ids: all.map((b) => b.id), groups: new Map() });
    for (const b of n.order) if (b.items.length) { const g = groupOf(s, n.route.get(b)!); for (const it of b.items) g.count[it.res] = (g.count[it.res] ?? 0) + 1; }
  }
  // Those with the least choice first.
  for (const g of [...s.groups.values()].sort((a, b) => a.to.length - b.to.length)) {
    let loose = g.count[r] ?? 0;
    if (!loose || !g.to.length) continue;
    const low = [...g.to].sort((a, b) => own[a] - own[b]);
    for (let i = 0; i < low.length; i++) {
      // Fill up the lowest ones together until they are level with the next.
      const step = i + 1 < low.length ? (own[low[i + 1]] - own[low[i]]) * (i + 1) : Infinity, by = Math.min(loose, step) / (i + 1);
      for (let k = 0; k <= i; k++) own[low[k]] += by;
      if (loose <= step) break;
      loose -= step;
    }
  }
  return own;
}

/**
 * How well stocked the machines at the end of a line are with an item, counting what is on its way, or Infinity
 * if they need no more. Only for lines to machines with several ingredients: with both on one belt, sending too
 * much of one would block the other. Anything else is always 0.
 */
function supply(w: World, n: Net, b: Belt, route: Route, r: Res): number {
  const ends = endsOf(w, route);
  if (!ends.some((e) => combines(e) || collects(e))) return 0;
  const takers = takersOf(ends, r);
  if (!takers.length) return 0;
  const all = level(w, n, takers, r), shop = takers.find((e) => collects(e));
  // Where a line splits, only as much is on the way as gets used up in the time it takes. Otherwise two ingredients fill the belt, and a third can't get on.
  const trip = n.far.get(b)! / (SPEED * bonus(w).belt);
  let least = Infinity;
  const each = shares(w, n, takers, r);
  for (const [i, e] of takers.entries()) { const have = collects(e) || isStore(e) ? all : each[i]; if (have < least && short(e, have)) least = have; }
  return shop && least < Infinity ? all / partNeed(shop, r) : least;

  function short(e: Building, have: number): boolean {
    if (collects(e)) return have < partNeed(e, r);
    if (isStore(e)) return space(e, r) > coming(w, n, takers, r);
    if (armed(e)) {
      // Turrets get what they have room for. More may only wait where it is in nobody else's way.
      const room = route.stops.map((id) => getBuilding(w, id)!).reduce((k, b) => k + (armed(b) && feeds(b, r) ? ammoRoom(w, b) : 0), 0);
      return have < room + queue(w, n, e);
    }
    if (!combines(e)) return have < 2 * CRAFTS_HELD * perCraft(e, r);
    // Never further ahead of the other ingredient than fits inside, or it would block the line for it.
    const other = Math.min(...inputsOf(e).filter((k) => k !== r).map((k) => { const to = takersOf(ends, k); return shares(w, n, to, k)[to.indexOf(e)] / perCraft(e, k); }));
    // One whose product piles up can't go on, so it gets no more than it has room for.
    const crafts = have / perCraft(e, r), most = ends.length > 1 && stuck(e) ? CRAFTS_HELD : ends.length > 1 ? CRAFTS_HELD + 1 + (1.2 * trip) / craftTicks(w, e) : Infinity;
    return have < MOST_COMING && crafts < most && crafts - other < CRAFTS_HELD;
  }
}
const armed = (b: Building) => !!BUILDINGS[b.type].turret;
/** How many items can wait for a turret without being in the way of anything but turrets: one for each belt that leads only to those, shared between them. */
function queue(w: World, n: Net, b: Building): number {
  let k = n.lone.get(b.id);
  if (k === undefined) { k = n.order.reduce((sum, o) => { const { ends } = n.route.get(o)!; return sum + (ends.includes(b.id) && ends.every((id) => armed(getBuilding(w, id)!)) ? 1 / ends.length : 0); }, 0); n.lone.set(b.id, k); }
  return k;
}
function sent(n: Net, route: Route, r: Res) {
  for (const s of n.coming.spread.values()) { const g = groupOf(s, route); g.count[r] = (g.count[r] ?? 0) + 1; }
  for (const c of n.coming.to.values()) if (reaches(c, route)) c.count[r] = (c.count[r] ?? 0) + 1;
}

/** Puts one item on a belt from the building behind it, if that has something wanted ahead. */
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
      const have = supply(w, n, b, route, r);
      if (have < least) { least = have; res = r; }
    }
    if (res) {
      sent(n, route, res);
      from.ore[res]--;
      b.items.push({ res, at: 0, from: opposite(b.dir) });
      return;
    }
  }
}

const receives = (w: World, b: Building, r: Res) => !b.paused && (space(b, r) > 0 || intake(b, r) > 0 || leftover(b, r) || unblocks(b, r) || (feeds(b, r) && ammoRoom(w, b) >= 1) || (collects(b) && b.done));

/** Gives the item in the middle of a splitter the next way out that is free and has a use for it. */
function choose(w: World, n: Net, b: Belt, ports: Port[], it: BeltItem) {
  const first = b.turn ?? 0;
  // Leftovers that nothing ahead asked for go to a lab or a machine, which gets rid of them.
  const stray = !ports.some((p) => wanted(w, p.route, it.res));
  let turns = ports.map((_, k) => (first + k) % ports.length);
  // Machines with several ingredients would jam if they took turns, so each item goes where there is least of it. Storage gets what is left over.
  if (!stray && ports.some((p) => endsOf(w, p.route).some(combines))) {
    const full = (p: Port) => { const t = p.belt?.items[p.belt.items.length - 1]; return p.belt ? !!t && t.at < BELT.gap && n.held.has(p.belt) : !receives(w, getBuilding(w, p.into!)!, it.res); };
    const stock = ports.map((p) => { const to = takersOf(endsOf(w, p.route), it.res); 
      // Nobody waits for turrets that have all they can take.
      if (to.every(armed) && full(p)) return Infinity;
      return to.length && to.every(isStore) ? 2 * CRAFTS_HELD : level(w, n, to, it.res, true); });
    // If that way is full it waits a little, rather than overfill another machine.
    const least = Math.min(...turns.filter((i) => wanted(w, ports[i].route, it.res)).map((i) => stock[i]));
    turns = turns.filter((i) => stock[i] <= least + CRAFTS_HELD).sort((p, q) => stock[p] - stock[q]);
  }
  for (const i of turns) {
    const p = ports[i];
    if (stray ? !p.route.ends.some((id) => { const e = getBuilding(w, id)!; return !e.paused && (BUILDINGS[e.type].lab || BUILDINGS[e.type].makes); }) : !wanted(w, p.route, it.res)) continue;
    const tail = p.belt?.items[p.belt.items.length - 1];
    if (p.belt ? tail && tail.at < BELT.gap && n.held.has(p.belt) : !receives(w, getBuilding(w, p.into!)!, it.res)) continue;
    it.to = p.dir;
    b.turn = (i + 1) % ports.length;
    return;
  }
}

/** Whether another line is waiting for its turn on a belt that this one was the last to put something on. */
function yields(n: Net, to: Belt, dir: Dir, speed: number): boolean {
  if (to.fed !== dir) return false;
  return n.feeders.get(to)!.some((f) => {
    const it = f.b.items[0];
    return f.dir !== dir && !!it && it.at >= 1 - 2 * speed && (n.ports.get(f.b)!.length < 2 || it.to === f.dir);
  });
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
        if ((!last || last.at - Math.max(0, front.at - 1) >= BELT.gap - 1e-9) && !yields(n, nb, port!.dir, speed)) {
          b.items.shift();
          nb.fed = port!.dir;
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
