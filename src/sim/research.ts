import { COLD, EFFECTS, SIEGE, type RelicId, RANKS, RELIC, SHOP, type Upgrade3, type SpotKind, SPOTS, wareOf, BASIC, BELT, BUILDINGS, DRONE, RECIPES, RESOURCES, TICKS_PER_SECOND, type Amounts, type BuildingType, type Recipe, type Res, type SpecialTurret } from './data';
import { missionOf } from './missions';
import type { Building, World } from './world';

// Research. Labs eat items and turn them into points, which are not a physical thing: they are simply
// spent on upgrades. Higher tiers open once the labs have studied enough of a better item.

/** What one item is worth. A plate is two blue ore, and makes two ammo. */
export const LAB = { secondsPerItem: 1, points: { blue: 1, red: 5, plate: 4, ammo: 4, screw: 1, flux: 4, sprocket: 7, coil: 8, shell: 6, chem: 3, cell: 12 } satisfies Amounts };

export type Tier = 1 | 2 | 3;
/** What has to be studied to open a tier. */
export const TIERS: Record<Tier, { cost: number; opens?: { res: Res; count: number } }> = {
  1: { cost: 40 },
  2: { cost: 120, opens: { res: 'plate', count: 20 } },
  3: { cost: 250, opens: { res: 'ammo', count: 40 } },
};

/** Everything an upgrade can change. Multipliers are 1 and additions 0 until something is researched. */
export interface Bonus {
  mining: number; capacity: number; flying: number;
  belt: number; craft: number;
  shots: number; rate: number; damage: number; range: number;
  shield: number; repair: number; mend: number;
  blast: number; toxic: number;
}
const BASE: Bonus = { mining: 1, capacity: 0, flying: 1, belt: 1, craft: 1, shots: 1, rate: 1, damage: 1, range: 0, shield: 1, repair: 1, mend: 0, blast: 1, toxic: 1 };

export interface Upgrade { id: string; name: string; text: string; tier: Tier; gives: Partial<Bonus>; unlocks?: SpecialTurret }
/** Each branch is worked through from left to right. A later upgrade replaces an earlier one of the same kind. */
export const BRANCHES: { name: string; upgrades: Upgrade[] }[] = [
  { name: 'Drones', upgrades: [
    { id: 'drills', name: 'Sharper drills', text: 'Drones dig 50% faster', tier: 1, gives: { mining: 1.5 } },
    { id: 'holds', name: 'Bigger holds', text: 'Drones carry 6 instead of 4', tier: 2, gives: { capacity: 2 } },
    { id: 'engines', name: 'Better engines', text: 'Drones fly 50% faster', tier: 3, gives: { flying: 1.5 } },
  ] },
  { name: 'Industry', upgrades: [
    { id: 'belts1', name: 'Fast belts', text: 'Belts carry 50% more', tier: 1, gives: { belt: 1.5 } },
    { id: 'furnaces', name: 'Hot furnaces', text: 'Every machine runs 50% faster', tier: 2, gives: { craft: 1.5 } },
    { id: 'belts2', name: 'Express belts', text: 'Belts carry 100% more', tier: 3, gives: { belt: 2 } },
  ] },
  { name: 'Loading', upgrades: [
    { id: 'magazines', name: 'Bigger magazines', text: 'Turrets hold 50% more shots', tier: 1, gives: { shots: 1.5 } },
    { id: 'rapid', name: 'Rapid fire', text: 'Turrets fire 50% faster', tier: 2, gives: { rate: 1.5 } },
    { id: 'drums', name: 'Drum magazines', text: 'Turrets hold 100% more shots', tier: 3, gives: { shots: 2 } },
  ] },
  { name: 'Firepower', upgrades: [
    { id: 'damage1', name: 'Heavy rounds', text: 'Every shot does 25% more damage', tier: 1, gives: { damage: 1.25 } },
    { id: 'range', name: 'Long barrels', text: 'Turrets reach 2 tiles farther', tier: 2, gives: { range: 2 } },
    { id: 'damage2', name: 'Dense rounds', text: 'Every shot does 60% more damage', tier: 3, gives: { damage: 1.6 } },
  ] },
  { name: 'Siege', upgrades: [
    { id: 'mortar', name: 'Mortar', text: 'New turret: shells that hit a whole area', tier: 1, gives: {}, unlocks: 'mortar' },
    { id: 'blast', name: 'Bigger blasts', text: 'Shells hit a 40% wider area', tier: 2, gives: { blast: 1.4 } },
    { id: 'beacon', name: 'Marking beacon', text: 'New turret: marked creatures take 50% more damage', tier: 3, gives: {}, unlocks: 'beacon' },
  ] },
  { name: 'Chemistry', upgrades: [
    { id: 'flame', name: 'Flamethrower', text: 'New turret: sets the swarm and the ground on fire', tier: 1, gives: {}, unlocks: 'flame' },
    { id: 'venom', name: 'Venom turret', text: 'New turret: poison that spreads', tier: 2, gives: {}, unlocks: 'venom' },
    { id: 'volatile', name: 'Volatile mix', text: 'Fire and poison do 50% more damage', tier: 3, gives: { toxic: 1.5 } },
  ] },
  { name: 'Energy', upgrades: [
    { id: 'frost', name: 'Cryo turret', text: 'New turret: slows everything around it', tier: 1, gives: {}, unlocks: 'frost' },
    { id: 'arc', name: 'Tesla coil', text: 'New turret: chain lightning', tier: 2, gives: {}, unlocks: 'arc' },
    { id: 'laser', name: 'Laser', text: 'New turret: a beam through the whole crowd', tier: 3, gives: {}, unlocks: 'laser' },
  ] },
  { name: 'Shields and repair', upgrades: [
    { id: 'shield', name: 'Hardened shields', text: 'Shield pylons take a third less damage', tier: 1, gives: { shield: 2 / 3 } },
    { id: 'kits', name: 'Repair kits', text: 'Drones repair twice as fast, for half the ore', tier: 2, gives: { repair: 2 } },
    { id: 'mend', name: 'Living shields', text: 'Pylons mend by themselves even while under attack', tier: 3, gives: { mend: 6 } },
  ] },
];
export const UPGRADES = BRANCHES.flatMap((b) => b.upgrades);

/** Early missions keep some buildings, belts and research for later. */
export function allowed(w: World, what: BuildingType | 'belt'): boolean {
  if (what === 'block') return !!w.siege?.maze;
  if (w.siege) return !!wareOf(what as BuildingType);
  const only = missionOf(w)?.only;
  return !only || only.includes(what) || (only.includes('lab') && UPGRADES.some((u) => u.unlocks === what));
}
/** Whether a type of building can be built yet. */
export const unlocked = (w: World, type: BuildingType) => w.siege || type === 'block' ? allowed(w, type) : (type === 'workshop' ? !!missionOf(w)?.parts : allowed(w, type)) && UPGRADES.every((u) => u.unlocks !== type || w.research.includes(u.id));

/** What a machine is making, or undefined if the building is not a machine. */
export function recipeOf(b: { type: BuildingType; holds: Res }): Recipe | undefined {
  const makes = BUILDINGS[b.type].makes;
  return makes && RECIPES[makes.includes(b.holds) ? b.holds : makes[0]];
}
/** What a depot, lab or machine can be set to. Only the basic items are offered until something else is being made. */
export function options(w: World, type: BuildingType): Res[] {
  const { makes, lab } = BUILDINGS[type];
  if (makes) return makes.length > 1 ? makes : [];
  if (type !== 'depot' && !lab) return [];
  return w.buildings.some((b) => b.type === 'assembler' || !BASIC.includes(recipeOf(b)?.to ?? 'blue')) ? RESOURCES : BASIC;
}

const known = new WeakMap<string[], { count: number; bonus: Bonus }>();
/** What all finished research adds up to. */
export function bonus(w: World): Bonus {
  const old = known.get(w.research);
  if (old?.count === w.research.length) return old.bonus;
  const b: Bonus = Object.assign({}, BASE, ...UPGRADES.filter((u) => w.research.includes(u.id)).map((u) => u.gives));
  known.set(w.research, { count: w.research.length, bonus: b });
  return b;
}

export function tierOpen(w: World, tier: Tier): boolean {
  const o = TIERS[tier].opens;
  return !o || w.studied[o.res] >= o.count;
}
/** Why an upgrade cannot be bought now, or null if it can. */
export function blocked(w: World, u: Upgrade): 'done' | 'tier' | 'earlier' | 'points' | null {
  if (w.research.includes(u.id)) return 'done';
  if (!tierOpen(w, u.tier)) return 'tier';
  const line = BRANCHES.find((b) => b.upgrades.includes(u))!.upgrades, before = line[line.indexOf(u) - 1];
  if (before && !w.research.includes(before.id)) return 'earlier';
  return w.points < TIERS[u.tier].cost ? 'points' : null;
}

// ---- Figures that research changes. Crafting takes a whole number of ticks, so these are what really happens. ----

export const carry = (w: World) => DRONE.capacity + bonus(w).capacity;
export const craftTicks = (w: World, b: Building) => Math.max(1, Math.round((recipeOf(b)!.seconds * TICKS_PER_SECOND) / bonus(w).craft));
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
export const maxShots = (w: World, b: Building) => Math.round(BUILDINGS[b.type].turret!.maxShots * bonus(w).shots);
export const reach = (w: World, b: { type: BuildingType; ups?: Upgrade3[]; spot?: SpotKind }) => (BUILDINGS[b.type].turret!.range + bonus(w).range) * ranked(b, 'range', RANKS.half)
  * (w.siege ? (1 + SHOP.step * w.siege.goods.range) * (w.siege.relic === 'longshot' ? RELIC.far : w.siege.relic === 'overdrive' ? RELIC.near : 1) : 1);

export interface Rates { uses: { res: Res; perSecond: number }[]; makes: { res: Res | 'points'; perSecond: number } | null }
/** What a building uses and makes per second when it never has to wait. For planning. */
export function rates(w: World, b: Building): Rates {
  const { turret, lab } = BUILDINGS[b.type], recipe = recipeOf(b);
  if (recipe) {
    const per = TICKS_PER_SECOND / craftTicks(w, b);
    return { uses: recipe.needs.map(([res, n]) => ({ res, perSecond: n * per })), makes: { res: recipe.to, perSecond: recipe.toCount * per } };
  }
  if (lab) return { uses: [{ res: b.holds, perSecond: 1 / LAB.secondsPerItem }], makes: { res: 'points', perSecond: LAB.points[b.holds] / LAB.secondsPerItem } };
  if (turret) return { uses: [{ res: turret.kind === 'gun' && b.ammo && !b.good ? 'blue' : turret.feeds[0], perSecond: TICKS_PER_SECOND / shotTicks(w, b) / turret.shotsPerOre }], makes: null };
  return { uses: [], makes: null };
}
/** Items per second on a full belt. */
export const beltRate = (w: World) => (BELT.speed * bonus(w).belt) / BELT.gap;
