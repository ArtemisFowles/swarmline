import { NETWORK } from './data';
import { bonus } from './research';
import { centre, type Building, type Drone, type World } from './world';

// Drone networks. On wide maps a drone only works inside the network it belongs to: a circle around the Core, or
// around a mast. Networks overlap, and drones of each may work where they do. Nothing else is passed between networks by drones, so goods go by belt or train. Building is the exception:
// drones fetch parts for a site from anywhere and take them wherever it is.

export interface Zone { id: number; x: number; y: number; reach: number }

const known = new WeakMap<World, { tick: number; count: number; next: number; key: string; zones: Zone[] }>();
/** Every network there is. The Core's comes first. */
export function zones(w: World): Zone[] {
  if (!w.zones) return [];
  const old = known.get(w);
  // Asked for very often, so it only looks again once a tick, or when something has been built or removed.
  if (old && old.tick === w.tick && old.count === w.buildings.length && old.next === w.nextId) return old.zones;
  const now = { tick: w.tick, count: w.buildings.length, next: w.nextId }, key = `${w.research.length},${w.buildings.filter((b) => b.type === 'net' && b.done).map((b) => b.id)}`;
  if (old?.key === key) { Object.assign(old, now); return old.zones; }
  const list = w.buildings.filter((b) => b.type === 'core' || (b.type === 'net' && b.done)).map((b) => ({ id: b.id, ...centre(b), reach: reachOf(w, b) }));
  list.sort((a, b) => +(getType(w, b.id) === 'core') - +(getType(w, a.id) === 'core') || a.id - b.id);
  known.set(w, { ...now, key, zones: list });
  return list;
}
const getType = (w: World, id: number) => w.buildings.find((b) => b.id === id)!.type;
/** How far the network of the Core or of a mast goes. */
export const reachOf = (w: World, b: { type: Building['type'] }) => (b.type === 'core' ? NETWORK.core : NETWORK.mast + bonus(w).signal);

/** No network here. */
export const NOWHERE = -1;
/** Whether a network reaches a place. */
export function covers(w: World, zone: number, x: number, y: number): boolean {
  if (!w.zones) return true;
  const z = zones(w).find((o) => o.id === zone);
  return !!z && Math.hypot(z.x - x, z.y - y) <= z.reach;
}
export const coversTile = (w: World, zone: number, tile: number) => covers(w, zone, (tile % w.size) + 0.5, Math.floor(tile / w.size) + 0.5);
export const coversBuilding = (w: World, zone: number, b: Building) => { const c = centre(b); return covers(w, zone, c.x, c.y); };
/** The network that comes first at a place that several may reach: the Core's, or else the nearest mast's. 0 on maps without networks. */
export function zoneAt(w: World, x: number, y: number): number {
  if (!w.zones) return 0;
  const [core, ...masts] = zones(w), far = (z: Zone) => Math.hypot(z.x - x, z.y - y);
  if (core && far(core) <= core.reach) return core.id;
  let best = NOWHERE, near = Infinity;
  for (const z of masts) { const d = far(z); if (d <= z.reach && d < near) { near = d; best = z.id; } }
  return best;
}
/** The network a drone belongs to. */
export const homeOf = (w: World, d: Drone): number => (w.zones ? d.zone ?? zones(w)[0]?.id ?? 0 : 0);
/** Whether a drone may work at a building. */
export const inNet = (w: World, d: Drone, b: Building) => coversBuilding(w, homeOf(w, d), b);
/** Whether there is a network that reaches both buildings. */
export const together = (w: World, a: Building, b: Building) => !w.zones || zones(w).some((z) => coversBuilding(w, z.id, a) && coversBuilding(w, z.id, b));

/** Whether something can be built here: inside a network, or for a mast not too close to the others. */
export function inReach(w: World, type: Building['type'], x: number, y: number, turned = false): boolean {
  if (!w.zones) return type !== 'net';
  const c = centre({ type, x, y, turned });
  if (type !== 'net') return zoneAt(w, c.x, c.y) !== NOWHERE;
  // Sites count too, so that two are never planned for the same place.
  return !w.buildings.some((b) => { const o = centre(b), far = b.type === 'net' ? NETWORK.apart : b.type === 'core' ? NETWORK.off : 0; return Math.hypot(o.x - c.x, o.y - c.y) < far; });
}
