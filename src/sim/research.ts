import { BELT, BUILDINGS, DRONE, TICKS_PER_SECOND, type Amounts, type Res } from './data';
import type { Building, World } from './world';

// Research. Labs eat items and turn them into points, which are not a physical thing: they are simply
// spent on upgrades. Higher tiers open once the labs have studied enough of a better item.

/** What one item is worth. A plate is two blue ore, and makes two ammo. */
export const LAB = { secondsPerItem: 1, buffer: 20, points: { blue: 1, red: 5, plate: 4, ammo: 4 } satisfies Amounts };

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
}
const BASE: Bonus = { mining: 1, capacity: 0, flying: 1, belt: 1, craft: 1, shots: 1, rate: 1, damage: 1, range: 0, shield: 1, repair: 1, mend: 0 };

export interface Upgrade { id: string; name: string; text: string; tier: Tier; gives: Partial<Bonus> }
/** Each branch is worked through from left to right. A later upgrade replaces an earlier one of the same kind. */
export const BRANCHES: { name: string; upgrades: Upgrade[] }[] = [
  { name: 'Drones', upgrades: [
    { id: 'drills', name: 'Sharper drills', text: 'Drones and belts dig 50% faster', tier: 1, gives: { mining: 1.5 } },
    { id: 'holds', name: 'Bigger holds', text: 'Drones carry 6 instead of 4', tier: 2, gives: { capacity: 2 } },
    { id: 'engines', name: 'Better engines', text: 'Drones fly 50% faster', tier: 3, gives: { flying: 1.5 } },
  ] },
  { name: 'Industry', upgrades: [
    { id: 'belts1', name: 'Fast belts', text: 'Belts carry 50% more', tier: 1, gives: { belt: 1.5 } },
    { id: 'furnaces', name: 'Hot furnaces', text: 'Smelters and factories run 50% faster', tier: 2, gives: { craft: 1.5 } },
    { id: 'belts2', name: 'Express belts', text: 'Belts carry twice as much as at first', tier: 3, gives: { belt: 2 } },
  ] },
  { name: 'Loading', upgrades: [
    { id: 'magazines', name: 'Bigger magazines', text: 'Turrets hold 50% more shots', tier: 1, gives: { shots: 1.5 } },
    { id: 'rapid', name: 'Rapid fire', text: 'Turrets fire about 50% faster', tier: 2, gives: { rate: 1.5 } },
    { id: 'drums', name: 'Drum magazines', text: 'Turrets hold twice as many shots as at first', tier: 3, gives: { shots: 2 } },
  ] },
  { name: 'Firepower', upgrades: [
    { id: 'damage1', name: 'Heavy rounds', text: 'Every shot does 25% more damage', tier: 1, gives: { damage: 1.25 } },
    { id: 'range', name: 'Long barrels', text: 'Turrets reach 2 tiles farther', tier: 2, gives: { range: 2 } },
    { id: 'damage2', name: 'Dense rounds', text: 'Every shot does 60% more damage than at first', tier: 3, gives: { damage: 1.6 } },
  ] },
  { name: 'Shields and repair', upgrades: [
    { id: 'shield', name: 'Hardened shields', text: 'Shield pylons take a third less damage', tier: 1, gives: { shield: 2 / 3 } },
    { id: 'kits', name: 'Repair kits', text: 'Drones repair twice as fast, for half the ore', tier: 2, gives: { repair: 2 } },
    { id: 'mend', name: 'Living shields', text: 'Pylons mend by themselves even while under attack', tier: 3, gives: { mend: 6 } },
  ] },
];
export const UPGRADES = BRANCHES.flatMap((b) => b.upgrades);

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

// ---- Figures that research changes. Anything timed is a whole number of ticks, so these are what really happens. ----

const ticks = (seconds: number) => Math.max(1, Math.round(seconds * TICKS_PER_SECOND));
export const carry = (w: World) => DRONE.capacity + bonus(w).capacity;
export const craftTicks = (w: World, b: Building) => ticks(BUILDINGS[b.type].recipe!.seconds / bonus(w).craft);
export const shotTicks = (w: World, b: Building) => ticks(1 / (BUILDINGS[b.type].turret!.shotsPerSecond * bonus(w).rate));
export const maxShots = (w: World, b: Building) => Math.round(BUILDINGS[b.type].turret!.maxShots * bonus(w).shots);
export const reach = (w: World, type: Building['type']) => BUILDINGS[type].turret!.range + bonus(w).range;

/** What a building uses and makes per second when it never has to wait. For planning. */
export function rates(w: World, b: Building): { uses: { res: Res; perSecond: number } | null; makes: { res: Res | 'points'; perSecond: number } | null } {
  const { recipe, turret, lab } = BUILDINGS[b.type];
  if (recipe) {
    const per = TICKS_PER_SECOND / craftTicks(w, b);
    return { uses: { res: recipe.from, perSecond: recipe.fromCount * per }, makes: { res: recipe.to, perSecond: recipe.toCount * per } };
  }
  if (lab) return { uses: { res: b.holds, perSecond: 1 / LAB.secondsPerItem }, makes: { res: 'points', perSecond: LAB.points[b.holds] / LAB.secondsPerItem } };
  if (turret) return { uses: { res: b.good > 0 || !b.ammo ? 'ammo' : 'blue', perSecond: TICKS_PER_SECOND / shotTicks(w, b) / turret.shotsPerOre }, makes: null };
  return { uses: null, makes: null };
}
/** Items per second on a full belt. */
export const beltRate = (w: World) => (BELT.speed * bonus(w).belt) / BELT.gap;
