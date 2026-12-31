import { FIRST_BAYS, WIDE_MAP, LAND, MARKS, COLD, EFFECTS, SIEGE, type RelicId, RANKS, RELIC, SHOP, type Upgrade3, type SpotKind, SPOTS, wareOf, BASIC, BELT, BUILDINGS, DRONE, RECIPES, RIG, RESOURCES, TICKS_PER_SECOND, type Amounts, type BuildingType, type Recipe, type Res, footprint } from './data';
import { missionOf } from './missions';
import type { Building, World } from './world';

// Research. Every technology asks for its own items. Labs collect them, one technology at a time, and what has
// been handed in stays with it, even if something else goes first for a while.

/** `room`: how many items a lab holds. */
export const LAB = { secondsPerItem: 1, room: 12 };

/** Everything an upgrade can change. Multipliers are 1 and additions 0 until something is researched. */
export interface Bonus {
  mining: number; capacity: number; flying: number;
  belt: number; /** The best version machines can be upgraded to. */ mark: number;
  shots: number; rate: number; damage: number; range: number;
  shield: number; repair: number; mend: number;
  blast: number; toxic: number;
  drones: number;
  /** Drone bays allowed on top of the first few, and drones for each bay on top of the usual. */
  bays: number; berths: number;
  /** Added to the reach of network masts. */ signal: number;
  /** How much trains carry, and how fast they go. */ cargo: number; steam: number;
  /** Speed of every machine. */ pace: number;
}
const BASE: Bonus = { mining: 1, capacity: 0, flying: 1, belt: 1, mark: 1, shots: 1, rate: 1, damage: 1, range: 0, shield: 1, repair: 1, mend: 0, blast: 1, toxic: 1, drones: 0, bays: 0, berths: 0, signal: 0, cargo: 1, steam: 1, pace: 1 };

export interface Upgrade {
  id: string; name: string; text: string;
  /** What has to be researched first: all of these. */
  after: string[];
  /** Something to do instead of items to hand in. Labs have no part in it, and it is done the moment that is. */
  task?: 'nest';
  /** What the labs need. */
  cost: Partial<Amounts>;
  gives?: Partial<Bonus>;
  unlocks?: BuildingType;
  /** Items that machines can make from then on. */
  teaches?: Res[];
  /** Only on maps with nests, only in the open game, or only on wide maps. */
  where?: 'nests' | 'open' | 'wide';
  /** How far down it is drawn. The highest one shown is at the top, whatever its number. How far right follows from what comes before it. */
  row: number;
}
/**
 * The research tree. A later upgrade replaces an earlier one of the same kind.
 * Whatever a technology costs has to be possible to make once everything before it is done.
 */
export const UPGRADES: Upgrade[] = [
  // Raw cyrium, to get started.
  { id: 'drills', name: 'Sharper drills', text: 'Drones dig 50% faster', after: [], cost: { blue: 40 }, gives: { mining: 1.5 }, row: 0.5 },
  { id: 'belts1', name: 'Fast belts', text: 'Belts move 50% faster', after: [], cost: { blue: 40 }, gives: { belt: 1.5 }, row: 2 },
  { id: 'shield', name: 'Hardened shields', text: 'Shield pylons take a third less damage', after: [], cost: { blue: 40 }, gives: { shield: 2 / 3 }, row: 3.5 },
  { id: 'magazines', name: 'Bigger magazines', text: 'Turrets hold 50% more shots', after: [], cost: { blue: 40 }, gives: { shots: 1.5 }, row: 5 },
  { id: 'damage1', name: 'Heavy rounds', text: 'Every shot does 25% more damage', after: [], cost: { blue: 40 }, gives: { damage: 1.25 }, row: 6.5 },
  // Smelters, and a first assembler.
  { id: 'holds', name: 'Bigger holds', text: 'Drones carry 6 instead of 4, and you can build 2 more drone bays', after: ['drills'], cost: { plate: 20, screw: 20 }, gives: { capacity: 2, bays: 2 }, row: 0.5 },
  { id: 'furnaces', name: 'Mark 2 machines', text: 'Machines and rigs can be upgraded to work twice as fast', after: ['belts1'], cost: { plate: 40, screw: 40 }, gives: { mark: 2 }, row: 2 },
  { id: 'frost', name: 'Cryo turret', text: 'New turret: slows everything around it', after: ['shield'], cost: { screw: 20, flux: 30 }, unlocks: 'frost', row: 3.5 },
  { id: 'rapid', name: 'Rapid fire', text: 'Turrets fire 50% faster', after: ['magazines'], cost: { plate: 15, ammo: 30 }, gives: { rate: 1.5 }, row: 5 },
  { id: 'mortar', name: 'Mortar', text: 'New turret: shells that hit a whole area', after: ['damage1'], cost: { plate: 20, sprocket: 10 }, unlocks: 'mortar', row: 6 },
  { id: 'flame', name: 'Flamethrower', text: 'New turret: sets the swarm and the ground on fire', after: ['damage1'], cost: { plate: 10, flux: 20 }, unlocks: 'flame', row: 7 },
  // Assemblers.
  { id: 'kits', name: 'Repair kits', text: 'Drones repair twice as fast, for half the ore', after: ['holds'], cost: { plate: 30, sprocket: 20 }, gives: { repair: 2 }, row: 0 },
  { id: 'rig', name: 'Mining rig', text: 'New building: digs up ore by itself, straight onto a belt', after: ['holds', 'furnaces'], cost: { screw: 40, sprocket: 30 }, unlocks: 'rig', row: 1.25 },
  { id: 'arc', name: 'Tesla coil', text: 'New turret: chain lightning', after: ['furnaces', 'frost'], cost: { plate: 50, sprocket: 40, coil: 30 }, unlocks: 'arc', row: 2.75 },
  { id: 'train', name: 'Trains', text: 'New building: stations, with a train between them', after: ['furnaces'], cost: { plate: 40, sprocket: 20 }, unlocks: 'stop', where: 'wide', row: -1 },
  { id: 'range', name: 'Long barrels', text: 'Turrets reach 2 tiles farther', after: ['rapid', 'mortar'], cost: { ammo: 40, sprocket: 30 }, gives: { range: 2 }, row: 4.95 },
  { id: 'venom', name: 'Venom turret', text: 'New turret: poison that spreads', after: ['mortar', 'flame'], cost: { sprocket: 10, chem: 40 }, unlocks: 'venom', row: 6.5 },
  // Several assemblers side by side, and verdanite.
  { id: 'engines', name: 'Better engines', text: 'Drones fly 50% faster, and you can build 2 more drone bays', after: ['kits', 'rig'], cost: { sprocket: 40, cell: 40 }, gives: { flying: 1.5, bays: 4 }, row: 0 },
  { id: 'alloy', name: 'Alloy', text: 'Assemblers can make alloy, from verdanite and plates', after: ['rig'], cost: { green: 30, sprocket: 40 }, teaches: ['alloy'], row: 1 },
  { id: 'mend', name: 'Living shields', text: 'Pylons mend by themselves even while under attack', after: ['kits', 'arc'], cost: { coil: 60, cell: 40 }, gives: { mend: 6 }, row: 2 },
  { id: 'belts2', name: 'Express belts', text: 'Belts move twice as fast as at the start', after: ['rig', 'arc'], cost: { sprocket: 50, coil: 80 }, gives: { belt: 2 }, row: 3 },
  { id: 'circuit', name: 'Circuits', text: 'Assemblers can make circuits, from coils and plates', after: ['arc'], cost: { coil: 100, cell: 40 }, teaches: ['circuit'], row: 4 },
  { id: 'express', name: 'Faster trains', text: 'Trains go 50% faster', after: ['train'], cost: { sprocket: 60, cell: 30 }, gives: { steam: 1.5 }, where: 'wide', row: -1 },
  { id: 'drums', name: 'Drum magazines', text: 'Turrets hold 100% more shots', after: ['range'], cost: { ammo: 80, shell: 30 }, gives: { shots: 2 }, row: 5.9 },
  { id: 'blast', name: 'Bigger blasts', text: 'Mortar shells hit a 40% wider area', after: ['range', 'venom'], cost: { shell: 40, chem: 40 }, gives: { blast: 1.4 }, row: 6.9 },
  // Alloy and circuits.
  { id: 'freight', name: 'Heavy freight', text: 'Trains carry twice as much', after: ['express'], cost: { plate: 120, coil: 60, cell: 40 }, gives: { cargo: 2 }, where: 'wide', row: -1 },
  { id: 'fabricator', name: 'Fabricator', text: 'New building: makes frames and processors, from three items each', after: ['alloy', 'belts2', 'circuit'], cost: { cell: 40, circuit: 100 }, unlocks: 'fabricator', teaches: ['frame', 'processor'], row: 3 },
  { id: 'damage2', name: 'Dense rounds', text: 'Every shot does 60% more damage', after: ['alloy', 'drums'], cost: { shell: 60, cell: 40 }, gives: { damage: 1.6 }, row: 4 },
  { id: 'laser', name: 'Laser', text: 'New turret: a beam through the whole crowd', after: ['circuit', 'range'], cost: { cell: 60, circuit: 80 }, unlocks: 'laser', row: 5 },
  { id: 'beacon', name: 'Marking beacon', text: 'New turret: marked creatures take 50% more damage', after: ['circuit', 'drums'], cost: { cell: 60, circuit: 60 }, unlocks: 'beacon', row: 6 },
  { id: 'volatile', name: 'Volatile mix', text: 'Fire and poison do 50% more damage', after: ['blast'], cost: { shell: 60, chem: 160 }, gives: { toxic: 1.5 }, row: 7 },
  // The first nest. Until it is gone verdanite is scarce, so nothing takes any but the way to the siege cannon and its
  // warheads. That way nobody can run out of it by accident. Tests make sure of it.
  { id: 'spoils', name: 'Break a nest', text: 'Shows what else verdanite is good for, and frees what grew beside the nest', after: ['fabricator'], cost: {}, task: 'nest', where: 'nests', row: 3 },
  // Frames and processors.
  { id: 'network', name: 'More drones', text: 'Every drone bay allows 2 more drones', after: ['engines', 'spoils'], cost: { frame: 20, processor: 30 }, gives: { berths: 2 }, row: 0 },
  { id: 'signal', name: 'Stronger signal', text: 'Network masts reach 5 tiles farther', after: ['engines', 'spoils'], cost: { frame: 20, processor: 20 }, gives: { signal: 5 }, where: 'wide', row: 1 },
  { id: 'fortress', name: 'Fortress shields', text: 'Shield pylons take two thirds less damage', after: ['mend', 'spoils'], cost: { frame: 40, processor: 20 }, gives: { shield: 1 / 3 }, row: 2 },
  { id: 'plasma', name: 'Mark 3 machines', text: 'Machines and rigs can be upgraded to work three times as fast', after: ['laser', 'spoils'], cost: { frame: 30, processor: 30 }, gives: { mark: 3 }, row: 3.1 },
  { id: 'rail', name: 'Railgun', text: 'New turret: a slug through everything in a very long line', after: ['damage2', 'laser', 'spoils'], cost: { frame: 40, processor: 40 }, unlocks: 'rail', row: 4.2 },
  { id: 'cannon', name: 'Siege cannon', text: 'New turret: destroys nests from very far away, with warheads', after: ['fabricator', 'damage2'], cost: { frame: 20, processor: 30 }, unlocks: 'cannon', teaches: ['warhead'], where: 'nests', row: 6 },
  // The end of the open game.
  { id: 'gate', name: 'The Gate', text: 'New building: the way home, and its modules', after: ['spoils'], cost: { alloy: 150, frame: 80, processor: 80 }, unlocks: 'gate', teaches: ['module'], where: 'open', row: 5.4 },
];
const BY_ID = new Map(UPGRADES.map((u) => [u.id, u]));
export const upgrade = (id: string) => BY_ID.get(id);
/** What has to come first in this game. Where there are no nests, what comes before breaking one counts instead. */
export const before = (w: World, u: Upgrade): string[] => [...new Set(u.after.flatMap((id) => { const o = BY_ID.get(id)!; return o.task && !partOf(w, o) ? before(w, o) : [id]; }))];
/** How far right a technology is drawn, from 0. */
export const stepOf = (u: Upgrade, w?: World): number => { const after = w ? before(w, u) : u.after; return after.length ? 1 + Math.max(...after.map((id) => stepOf(BY_ID.get(id)!, w))) : 0; };

// ---- What the labs are working on ----

export const asksFor = (u: Upgrade) => RESOURCES.filter((r) => u.cost[r]);
/** Handed in so far. */
export const given = (w: World, u: Upgrade, r: Res) => Math.min(u.cost[r] ?? 0, w.given[u.id]?.[r] ?? 0);
/** How much of a technology has been handed in, 0 to 1. */
export function shareOf(w: World, u: Upgrade): number {
  if (w.research.includes(u.id)) return 1;
  const all = asksFor(u);
  if (!all.length) return 0;
  return all.reduce((n, r) => n + given(w, u, r), 0) / all.reduce((n, r) => n + u.cost[r]!, 0);
}
/** The first on the list that can go ahead. Some may have to wait for a nest to be destroyed. */
export const current = (w: World): Upgrade | undefined => BY_ID.get(w.queue.find((id) => ready(w, BY_ID.get(id)!))!);
const ready = (w: World, u: Upgrade) => before(w, u).every((id) => w.research.includes(id));
export type State = 'done' | 'now' | 'queued' | 'open' | 'later' | 'never';
/** Some maps have no verdanite, so whatever needs it is out of reach there. */
export const hasGreen = (w: World) => w.red.includes(2);
/** The game without a set end, or a score to beat. */
export const isOpen = (w: World) => !w.mission && !w.mode && !w.siege;
/** Whether a technology is part of this kind of game at all. */
export const partOf = (w: World, u: Upgrade) => (u.where === 'nests' ? !!w.nests : u.where === 'open' ? isOpen(w) && hasGreen(w) : u.where === 'wide' ? w.size >= WIDE_MAP : true);
const reachable = (w: World, u: Upgrade): boolean => hasGreen(w) || !(u.cost.green || before(w, u).some((id) => !w.research.includes(id) && !reachable(w, BY_ID.get(id)!)));
export function stateOf(w: World, u: Upgrade): State {
  if (w.research.includes(u.id)) return 'done';
  return w.queue.includes(u.id) ? (current(w) === u ? 'now' : 'queued') : !partOf(w, u) || !reachable(w, u) ? 'never' : ready(w, u) ? 'open' : 'later';
}
/** Everything that still has to be done for a technology, in order, itself included. */
export function pathTo(w: World, id: string, path: string[] = []): string[] {
  if (w.research.includes(id) || path.includes(id)) return path;
  for (const a of before(w, BY_ID.get(id)!)) pathTo(w, a, path);
  path.push(id);
  return path;
}
/** Puts a technology at the end of the list, after whatever it needs first. If it is on the list, it comes off, with all that depends on it.
 * With `first`, it goes to the front instead. */
export function choose(w: World, id: string, first = false) {
  const u = BY_ID.get(id);
  if (!u) return;
  const state = stateOf(w, u);
  if (state === 'done' || state === 'never' || u.task) return;
  const todo = pathTo(w, id).filter((p) => !BY_ID.get(p)!.task);
  if (first) { const path = todo; w.queue = [...path, ...w.queue.filter((q) => !path.includes(q))]; }
  else if (w.queue.includes(id)) w.queue = w.queue.filter((q) => !pathTo(w, q).includes(id));
  else w.queue.push(...todo.filter((p) => !w.queue.includes(p)));
  askLabs(w);
}
/** A technology is finished, whether or not everything was handed in. */
export function learn(w: World, u: Upgrade) {
  w.research.push(u.id);
  w.queue = w.queue.filter((q) => q !== u.id);
  delete w.given[u.id];
  askLabs(w);
}
/** Finishes what asks for a deed, once it is done and it is its turn. */
export function checkTasks(w: World): Upgrade | undefined {
  if (!w.nests) return;
  const u = UPGRADES.find((o) => o.task && !w.research.includes(o.id) && partOf(w, o) && ready(w, o));
  if (!u || w.enemies.filter((e) => e.type === 'nest' && e.hp > 0).length >= w.nests) return;
  learn(w, u);
  return u;
}
/** Tells every lab what is still missing, not counting what is inside one already. */
export function askLabs(w: World) {
  const labs = w.buildings.filter((b) => BUILDINGS[b.type].lab && b.done), u = current(w);
  if (!labs.length) return;
  const asks: Partial<Amounts> = {};
  if (u) for (const r of asksFor(u)) { const n = u.cost[r]! - given(w, u, r) - labs.reduce((k, b) => k + b.ore[r], 0); if (n > 0) asks[r] = n; }
  for (const b of labs) b.asks = asks;
}

/** Early missions keep some buildings, belts and research for later. */
export function allowed(w: World, what: BuildingType | 'belt'): boolean {
  if (what === 'block') return !!w.siege?.maze;
  if (w.siege) return !!wareOf(what as BuildingType);
  const only = missionOf(w)?.only;
  return !only || only.includes(what) || (only.includes('lab') && UPGRADES.some((u) => u.unlocks === what));
}
/** Whether a type of building can be built yet. */
export const unlocked = (w: World, type: BuildingType) => type === 'net' ? !!w.zones && !w.siege : w.siege || type === 'block' ? allowed(w, type) : (type === 'workshop' ? !!missionOf(w)?.parts : allowed(w, type)) && UPGRADES.every((u) => u.unlocks !== type || w.research.includes(u.id));

/** What a machine is making, or undefined if the building is not a machine. */
export function recipeOf(b: { type: BuildingType; holds: Res }): Recipe | undefined {
  const makes = BUILDINGS[b.type].makes;
  return makes && RECIPES[makes.includes(b.holds) ? b.holds : makes[0]];
}
/** Whether an item can be had yet: some have to be researched, and not every map has verdanite. */
export const known = (w: World, r: Res) => (r === 'green' ? hasGreen(w) : UPGRADES.every((u) => !u.teaches?.includes(r) || w.research.includes(u.id)));
/** What a depot or machine can be set to. Only the basic items are offered until something else is being made. */
export function options(w: World, type: BuildingType): Res[] {
  const { makes } = BUILDINGS[type];
  if (makes) return makes.length > 1 ? makes.filter((r) => known(w, r)) : [];
  if (type !== 'depot') return [];
  return w.buildings.some((b) => b.type === 'assembler' || b.type === 'rig' || !BASIC.includes(recipeOf(b)?.to ?? 'blue')) ? RESOURCES.filter((r) => known(w, r)) : BASIC;
}

const sums = new WeakMap<string[], { count: number; gate: number; bonus: Bonus }>();
/** What all finished research adds up to, and the finished stages of the Gate. */
export function bonus(w: World): Bonus {
  const old = sums.get(w.research), gate = w.gate ?? 0;
  if (old?.count === w.research.length && old.gate === gate) return old.bonus;
  const b: Bonus = Object.assign({}, BASE, ...UPGRADES.filter((u) => w.research.includes(u.id)).map((u) => u.gives));
  if (gate >= 1) b.drones += 6;
  if (gate >= 2) b.pace *= 1.25;
  if (gate >= 3) b.damage *= 1.25;
  sums.set(w.research, { count: w.research.length, gate, bonus: b });
  return b;
}

// ---- Figures that research changes. Crafting takes a whole number of ticks, so these are what really happens. ----

/** How many drone bays can be built by now. */
export const bayCap = (w: World) => FIRST_BAYS + bonus(w).bays;
export const carry = (w: World) => DRONE.capacity + bonus(w).capacity;
export const craftTicks = (w: World, b: Building) => Math.max(1, Math.round((recipeOf(b)!.seconds * TICKS_PER_SECOND) / paceOf(w, b)));
/** Whether any of a building stands on a heat vent. */
export const onVent = (w: World, b: { type: BuildingType; x: number; y: number; turned?: boolean }) => {
  const d = footprint(b);
  return !!w.vents?.some((t) => { const x = (t % w.size) - b.x, y = Math.floor(t / w.size) - b.y; return x >= 0 && y >= 0 && x < d.w && y < d.h; });
};
/** How fast a machine works, compared with a new one on ordinary ground. */
export const paceOf = (w: World, b: Building) => bonus(w).pace * MARKS.speed[(b.mark ?? 1) - 1] * (MARKS.cost[b.type] && onVent(w, b) ? LAND.vent : 1);
/** What the next version of a machine takes, if there is one and it has been researched. */
export const nextMark = (w: World, b: Building): Partial<Amounts> | undefined => (b.done && !b.raise && bonus(w).mark > (b.mark ?? 1) ? MARKS.cost[b.type]?.[(b.mark ?? 1) - 1] : undefined);
/** Whether any of a building is on the high ground of a wide map, where nothing but track can be built. */
export function onHigh(w: World, b: { type: BuildingType; x: number; y: number; turned?: boolean }): boolean {
  const d = footprint(b);
  for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) if (x >= 0 && x < w.size && w.high?.[y * w.size + x]) return true;
  return false;
}
/** Not always whole: turrets carry the rest over to the next shot. */
export const shotTicks = (w: World, b: { type: BuildingType; ups?: Upgrade3[]; spot?: SpotKind }) => TICKS_PER_SECOND / ((w.siege && b.type === 'frost' ? 1 / COLD.every : BUILDINGS[b.type].turret!.shotsPerSecond) * bonus(w).rate * ranked(b, 'rate') * (w.siege ? (1 + SHOP.step * w.siege.goods.rate) * (w.siege.relic === 'overdrive' ? RELIC.fast : 1) : 1));
/** Tower defense: how much stronger or weaker the shop makes all damage. */
export const force = (w: World) => (w.siege ? (1 + SHOP.step * w.siege.goods.damage) * (({ longshot: RELIC.weak, toxic: RELIC.toxic, stand: 1 + RELIC.perLife * (SIEGE.lives - w.siege.lives) } as Partial<Record<RelicId, number>>)[w.siege.relic!] ?? 1) : 1);
/** The damage of one shot. */
export function shotDamage(w: World, b: { type: BuildingType; ups?: Upgrade3[]; spot?: SpotKind }): number {
  const full = BUILDINGS[b.type].turret!.damage * bonus(w).damage * ranked(b, 'power') * force(w);
  return w.siege?.relic === 'siege' ? Math.max(0, full - RELIC.less) * RELIC.times : full;
}
/** How often an improvement was picked for a turret. */
export const ranked = (b: { ups?: Upgrade3[]; spot?: SpotKind }, what: Upgrade3, share = 1) => (b.ups ?? []).reduce((n, u, k) => (u === what ? n * (1 + RANKS.gain[k] * share) : n), b.spot === what ? 1 + SPOTS[b.spot].gain * (what === 'range' ? 1 : share) : 1);
/** The share of its speed that a cryo turret takes from a creature in tower defense. */
export const chillOf = (b: { ups?: Upgrade3[]; spot?: SpotKind }) => 1 - EFFECTS.chill.pace + (b.ups ?? []).reduce((n, u, k) => n + (u === 'power' ? RANKS.cold[k] : 0), b.spot === 'power' ? 0.05 : 0);
/** Warheads are too dear to have more of them lying in a magazine. */
export const maxShots = (w: World, b: Building) => Math.round(BUILDINGS[b.type].turret!.maxShots * (b.type === 'cannon' ? 1 : bonus(w).shots));
export const reach = (w: World, b: { type: BuildingType; x?: number; y?: number; ups?: Upgrade3[]; spot?: SpotKind }) => (BUILDINGS[b.type].turret!.range + bonus(w).range) * ranked(b, 'range', RANKS.half)
  * (w.siege ? (1 + SHOP.step * w.siege.goods.range) * (w.siege.relic === 'longshot' ? RELIC.far : w.siege.relic === 'overdrive' ? RELIC.near : 1) : 1);

/** How long a rig takes to dig up one ore. */
export const digTicks = (w: World, b: Building) => Math.max(1, Math.round((RIG.seconds * TICKS_PER_SECOND) / paceOf(w, b)));

export interface Rates { uses: { res: Res; perSecond: number }[]; makes: { res: Res; perSecond: number } | null }
/** What a building uses and makes per second when it never has to wait. For planning. */
export function rates(w: World, b: Building): Rates {
  const { turret } = BUILDINGS[b.type], recipe = recipeOf(b);
  if (recipe) {
    const per = TICKS_PER_SECOND / craftTicks(w, b);
    return { uses: recipe.needs.map(([res, n]) => ({ res, perSecond: n * per })), makes: { res: recipe.to, perSecond: recipe.toCount * per } };
  }
  if (b.type === 'rig') return { uses: [], makes: { res: b.holds, perSecond: TICKS_PER_SECOND / digTicks(w, b) } };
  if (turret) return { uses: [{ res: turret.kind === 'gun' && b.ammo && !b.good ? 'blue' : turret.feeds[0], perSecond: TICKS_PER_SECOND / shotTicks(w, b) / turret.shotsPerOre }], makes: null };
  return { uses: [], makes: null };
}
/** Items per second on a full belt. */
export const beltRate = (w: World) => (BELT.speed * bonus(w).belt) / BELT.gap;
