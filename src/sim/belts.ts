import { BELT, BUILDINGS, RESOURCES, TICKS_PER_SECOND, type Res } from './data';
import { accepts, ammoRoom, buildingAt, getBuilding, isStore, oreType, space } from './sim';
import { stamp, type Belt, type Building, type Dir, type World } from './world';

// Belts. The rules, for the player and for this code:
//  - A belt pointing into a building delivers to it.
//  - A belt beside a building that stores ore takes ore from it, unless that is where the belt delivers.
//  - A belt on or beside an ore patch digs it.
//  - A belt only picks up ore that its destination can hold, so it cannot jam itself with the wrong kind.
//  - A belt pointing into another belt merges with it.

export const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const SPEED = BELT.speed / TICKS_PER_SECOND;
const DIG_TICKS = BELT.digSeconds * TICKS_PER_SECOND;
export const opposite = (d: Dir) => ((d + 2) % 4) as Dir;

/** Neighbouring tile in a direction, or -1 at the map edge. */
export function neighbour(w: World, tile: number, dir: Dir): number {
  const x = (tile % w.size) + DX[dir], y = Math.floor(tile / w.size) + DY[dir];
  return x < 0 || y < 0 || x >= w.size || y >= w.size ? -1 : y * w.size + x;
}

interface Net {
  stamp: string;
  rev: number;
  buildings: string;
  at: Map<number, Belt>;
  /** Downstream belts first, so a whole line can move in one tick. */
  order: Belt[];
  next: Map<Belt, Belt>;
  /** The building at the end of the line each belt belongs to. */
  dest: Map<Belt, number>;
  /** Neighbouring buildings each belt can take from, with the side they are on. */
  sources: Map<Belt, { id: number; side: Dir }[]>;
}
const nets = new WeakMap<World, Net>();

/** Everything that follows from the layout. Rebuilt only when belts or buildings change. */
function net(w: World): Net {
  const now = stamp(w), old = nets.get(w);
  if (old?.stamp === now) return old;
  const key = w.buildings.map((b) => b.id).join();
  if (old && old.rev === w.beltRev && old.buildings === key) { old.stamp = now; return old; }
  const at = new Map(w.belts.map((b) => [b.tile, b]));
  const n: Net = { stamp: now, rev: w.beltRev, buildings: key, at, order: [], next: new Map(), dest: new Map(), sources: new Map() };
  const building = (t: number) => (t < 0 ? undefined : buildingAt(w, t % w.size, Math.floor(t / w.size)));

  for (const b of w.belts) {
    const nb = at.get(neighbour(w, b.tile, b.dir));
    // Two belts pointing at each other do not connect.
    if (nb && nb.dir !== opposite(b.dir)) n.next.set(b, nb);
  }
  const done = new Set<Belt>();
  for (const start of w.belts) {
    const chain: Belt[] = [], here = new Set<Belt>();
    let b: Belt | undefined = start;
    while (b && !done.has(b) && !here.has(b)) { chain.push(b); here.add(b); b = n.next.get(b); }
    // b is now an already solved belt, the start of a loop, or nothing.
    let dest = b ? (here.has(b) ? undefined : n.dest.get(b)) : building(neighbour(w, chain[chain.length - 1].tile, chain[chain.length - 1].dir))?.id;
    for (const c of chain.reverse()) {
      done.add(c);
      n.order.push(c);
      if (dest !== undefined) n.dest.set(c, dest);
    }
  }
  for (const b of w.belts) {
    const list: { id: number; side: Dir }[] = [];
    for (let s = 0 as Dir; s < 4; s++) {
      const o = building(neighbour(w, b.tile, s));
      if (o && BUILDINGS[o.type].storage.blue && o.id !== n.dest.get(b)) list.push({ id: o.id, side: s });
    }
    n.sources.set(b, list);
  }
  nets.set(w, n);
  return n;
}

export const beltAt = (w: World, tile: number) => net(w).at.get(tile);
export const destination = (w: World, b: Belt) => { const id = net(w).dest.get(b); return id === undefined ? undefined : getBuilding(w, id); };

/** Every belt that is part of the same line: all the way down, and everything that feeds into it. */
export function wholeLine(w: World, tile: number): number[] {
  const n = net(w), line = new Set<Belt>();
  for (let b = n.at.get(tile); b && !line.has(b); b = n.next.get(b)) line.add(b);
  for (let grew = true; grew;) {
    grew = false;
    for (const [b, nb] of n.next) if (line.has(nb) && !line.has(b)) { line.add(b); grew = true; }
  }
  return [...line].map((b) => b.tile);
}

/** The side a belt is fed from, for drawing: straight behind if possible, else the one side that feeds it. */
export function inlet(w: World, b: Belt): Dir {
  const n = net(w), back = opposite(b.dir);
  const feeds = (s: Dir) => { const o = n.at.get(neighbour(w, b.tile, s)); return !!o && n.next.get(o) === b; };
  if (feeds(back)) return back;
  const sides = ([0, 1, 2, 3] as Dir[]).filter((s) => s !== b.dir && feeds(s));
  return sides.length === 1 ? sides[0] : back;
}

const canHold = (b: Building, r: Res) => accepts(b, r) || (r === 'blue' && b.done && !!BUILDINGS[b.type].turret);

function deliver(b: Building, r: Res): boolean {
  if (space(b, r) > 0) { b.ore[r]++; return true; }
  if (r === 'blue' && ammoRoom(b) >= 1) { b.ammo += BUILDINGS[b.type].turret!.shotsPerOre; return true; }
  return false;
}

/** Puts one ore on a belt from its surroundings, if there is any to be had. */
function load(w: World, n: Net, b: Belt, dest: Building) {
  const last = b.items[b.items.length - 1];
  const room = !last || last.at >= BELT.gap;
  for (const s of n.sources.get(b)!) {
    const from = getBuilding(w, s.id);
    if (!room || !from || !isStore(from)) continue;
    const res = RESOURCES.find((r) => from.ore[r] > 0 && canHold(dest, r));
    if (!res) continue;
    from.ore[res]--;
    b.items.push({ res, at: 0, from: s.side });
    return;
  }
  if (b.dig < DIG_TICKS) b.dig++;
  if (b.dig < DIG_TICKS || !room) return;
  const spots: [number, Dir][] = [[b.tile, opposite(b.dir)]];
  for (let s = 0 as Dir; s < 4; s++) spots.push([neighbour(w, b.tile, s), s]);
  for (const [t, from] of spots) {
    if (t < 0 || w.ore[t] <= 0 || !canHold(dest, oreType(w, t))) continue;
    const res = oreType(w, t);
    w.ore[t]--;
    w.mined[res]++;
    b.dig = 0;
    b.items.push({ res, at: 0, from });
    return;
  }
}

export function stepBelts(w: World) {
  if (!w.belts.length) return;
  const n = net(w);
  for (const b of n.order) {
    const nb = n.next.get(b), destId = n.dest.get(b);
    const dest = destId === undefined ? undefined : getBuilding(w, destId);
    for (let i = 0; i < b.items.length; i++) {
      const it = b.items[i];
      let limit = 1;
      if (i > 0) limit = b.items[i - 1].at - BELT.gap;
      else if (nb) limit = nb.items.length ? 1 + nb.items[nb.items.length - 1].at - BELT.gap : 2;
      it.at = Math.max(it.at, Math.min(it.at + SPEED, limit));
    }
    const front = b.items[0];
    if (front && front.at >= 1 - 1e-9) {
      if (nb && nb !== b) {
        const last = nb.items[nb.items.length - 1];
        if (!last || last.at - Math.max(0, front.at - 1) >= BELT.gap - 1e-9) {
          b.items.shift();
          front.at = Math.max(0, front.at - 1);
          front.from = opposite(b.dir);
          nb.items.push(front);
        }
      } else if (!nb && dest && deliver(dest, front.res)) {
        b.items.shift();
        w.belted++;
      }
    }
    if (dest) load(w, n, b, dest);
  }
}
