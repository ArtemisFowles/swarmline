import { MARKS, CRAFTS_HELD,
  AUTO_LOAD, GATE, BUILDINGS, DEMOLISH_REFUND, DRONE, DRONE_REPAIR, ENEMIES, HAUL_SPEED, MINE_SEARCH_RADIUS, NOUN, ORES, PARTS, RIG, RESOURCES, SITE_HEALTH, SUPPLY_RADIUS, TICKS_PER_SECOND,
  amounts, type Amounts, type BuildingType, type EnemyType, type Res, type Upgrade3, type Aim, type GoodId, type RelicId, canTurn, footprint } from './data';
import { beltAt, beltCost, beltKey, cutBelts, deckAt, fits, onBridge, stepBelts, waysOut, worth } from './belts';
import { NOWHERE, covers as reached, coversBuilding, coversTile, inNet, homeOf, inReach, together, zoneAt, zones } from './zones';
import { CLIMB, INSIDE, layLine, layPart, liftLine, linesAt, linesOf, planRail, railBlocks, stepTrains, tooSteep, trackFrom, tracksOf } from './trains';
import { sendGroup, stepCombat, surge } from './combat';
import { bayCap, nextMark, LAB, allowed, askLabs, asksFor, checkTasks, bonus, choose, current, digTicks, given, learn, shareOf, carry, craftTicks, maxShots, options, recipeOf, unlocked } from './research';
import { link, shieldAt, unlink, validShield } from './shields';
import { goalsOf, won } from './objectives';
import { fillsPad } from './maze';
import { PAD, canBuildTower, covers, siegeCommand, stepSiege } from './siege';
import { missionOf, reserved, type Line } from './missions';
import { landed, partDone, stepMission } from './story';
import { guarded, centre, makeBuilding, makeDrone, type Belt, type Building, type Dir, type Drone, type Job, type Item, type World } from './world';

// Rules only. Nothing in this folder may import from the view or touch the DOM.
// The player changes the world through command(); time changes it through step().

export type Target =
  | { kind: 'ore'; tile: number }
  | { kind: 'building'; id: number }
  | { kind: 'item'; id: number }
  | { kind: 'ground'; x: number; y: number };

/** A belt to lay. With `split`, the direction is added to the belt already there instead of replacing its own. */
export interface BeltPlan { tile: number; dir: Dir; split?: boolean; /** A bridge over the belt there. */ up?: boolean }

export type Command =
  /** Lays track through these points, from station to station. */
  | { type: 'lay-rail'; points: number[]; /** It may stop short of a station, to be finished later. */ part?: boolean }
  | { type: 'lift-rail'; id: number }
  /** Moves drones to the network of a mast, or with the id of the Core to that. */
  | { type: 'assign-zone'; drones: number[]; zone: number }
  /** Has a train station send an item, or keep it. */
  | { type: 'ship'; id: number; res: Res; on: boolean }
  | { type: 'order'; drones: number[]; target: Target }
  | { type: 'place'; building: BuildingType; x: number; y: number; turned?: boolean; drones: number[]; holds?: Res }
  | { type: 'place-shield'; points: number[]; drones: number[] }
  | { type: 'demolish'; id: number }
  /** Switches a machine or lab on or off. */
  | { type: 'switch'; id: number; on: boolean }
  | { type: 'remove-area'; x0: number; y0: number; x1: number; y1: number }
  | { type: 'assign-depot'; id: number; holds: Res }
  | { type: 'lay-belt'; belts: BeltPlan[] }
  | { type: 'remove-belts'; tiles: number[]; /** They are belt keys, so of a bridge and the belt under it only one goes. */ exact?: boolean }
  | { type: 'auto-load'; on: boolean }
  | { type: 'auto-repair'; on: boolean }
  /** Puts a kind of creature in the waves or leaves it out. */
  | { type: 'use-enemy'; enemy: EnemyType; on: boolean }
  /** Sends a few of one kind at once, to try them out. */
  | { type: 'send-enemy'; enemy: EnemyType }
  /** Has a machine upgraded, with `all` every one of its kind that can be. Asked again while under way, it is called off. */
  | { type: 'raise'; id: number; all?: boolean }
  /** Powers up the next stage of the Gate, once everything for it is there. */
  | { type: 'charge'; id: number }
  | { type: 'research'; id: string; first?: boolean }
  /** Brings the next wave at once. */
  | { type: 'call-wave' }
  | { type: 'buy'; good: GoodId }
  | { type: 'relic'; relic: RelicId }
  | { type: 'upgrade'; id: number; pick: Upgrade3 }
  | { type: 'aim'; id: number; aim: Aim }
  | { type: 'queue-drone' }
  | { type: 'cancel-drone' };

export type GameEvent =
  /** A train has left a station or come to a stop at one. */
  | { type: 'train'; id: number; leaves: boolean; x: number; y: number }
  | { type: 'notice'; text: string }
  | { type: 'built'; id: number }
  /** A machine has reached its next version. */
  | { type: 'raised'; id: number }
  /** A stage of the Gate is being powered up, or is finished. Counted from 1. */
  | { type: 'charging'; id: number; stage: number }
  | { type: 'stage'; id: number; stage: number }
  | { type: 'drone-built'; id: number }
  | { type: 'objective'; index: number }
  | { type: 'wave'; wave: number }
  /** `hits`: for lightning, every creature it jumped to in turn. For a laser, `x` and `y` are where the beam ends. */
  /** `enemy` is the one aimed at, `hp` what the shot left it with, and `good` whether it was real ammo. */
  | { type: 'shot'; turret: number; x: number; y: number; enemy: number; hp: number; good: boolean; hits?: { x: number; y: number }[] }
  /** Something that spreads out from a point: a shell landing, or a poisoned creature blowing up. */
  | { type: 'blast'; x: number; y: number; reach: number; kind: 'shell' | 'warhead' | 'toxic' | 'goo' }
  | { type: 'killed'; id: number; enemy: EnemyType; x: number; y: number; /** It came straight back, and what the kill paid. */ back?: boolean; pay?: number }
  | { type: 'attacked'; id: number }
  | { type: 'destroyed'; building: BuildingType; x: number; y: number }
  /** A spitter hitting something from afar. */
  | { type: 'spit'; fromX: number; fromY: number; x: number; y: number }
  | { type: 'belt-cut'; x: number; y: number }
  /** People talking, in the story. */
  | { type: 'say'; lines: Line[] }
  /** A story machine broke down. */
  | { type: 'broken'; building: BuildingType }
  /** Tower defense: a turret bought, and a creature that reached the Core. */
  | { type: 'bought'; id: number }
  /** A turret has earned a rank. */
  | { type: 'ranked'; id: number }
  /** The swarm heart has been won. */
  | { type: 'heart' }
  /** A creature went through a portal. `pair`: which two. */
  | { type: 'ported'; id: number; pair: number; x: number; y: number; toX: number; toY: number }
  | { type: 'leak'; lives: number; x: number; y: number }
  | { type: 'won' }
  | { type: 'lost' };

const STEP = DRONE.speed / TICKS_PER_SECOND;

// ---- Queries (also used by the view) ----

export const getBuilding = (w: World, id: number) => w.buildings.find((b) => b.id === id);
export const getCore = (w: World) => w.buildings.find((b) => b.type === 'core')!;
export const getWorkshop = (w: World) => w.buildings.find((b) => b.type === 'workshop');
export const getGate = (w: World) => w.buildings.find((b) => b.type === 'gate');
/** Collects a set list of items: a workshop for its part, the Gate for its next stage. */
export const collects = (b: Building) => b.type === 'workshop' || b.type === 'gate';
/** What such a building is collecting for now. */
export const billFor = (b: Building): [Res, number][] | undefined => (b.type === 'gate' ? GATE.stages[b.stage ?? 0]?.needs : b.part && PARTS[b.part].needs);
/** Whether the next stage of the Gate can be powered up. */
export const canCharge = (b: Building) => b.type === 'gate' && b.done && !b.timer && !b.off && !!billFor(b)?.every(([r, n]) => b.ore[r] >= n);
/** Once the Gate has started on its first stage, it stays where it is. */
export const isFixed = (b: Building) => b.type === 'gate' ? !!b.stage : !BUILDINGS[b.type].buildable;
export const isStore = (b: Building) => b.done && (b.type === 'core' || b.type === 'depot' || b.type === 'stop');
export const accepts = (b: Building, r: Res) => isStore(b) && (b.type === 'stop' ? !!b.sends?.includes(r) : b.type !== 'depot' || b.holds === r);
/** A depot that is being cleared shares its room between old and new contents. */
export const space = (b: Building, r: Res) => {
  if (!accepts(b, r)) return 0;
  const used = b.type === 'depot' ? RESOURCES.reduce((n, k) => n + b.ore[k], 0) : b.ore[r];
  return Math.max(0, BUILDINGS[b.type].storage[r] - used);
};
/** Room for an item anywhere in storage, or in the storage that one drone network reaches. */
export const roomFor = (w: World, r: Res, zone?: number) => w.buildings.reduce((n, b) => n + (zone === undefined || coversBuilding(w, zone, b) ? space(b, r) : 0), 0);
/** Items left in a depot from before its type was changed. */
export const leftovers = (b: Building): Res[] => (b.type === 'depot' ? RESOURCES.filter((r) => r !== b.holds && b.ore[r] > 0) : []);
/** Room elsewhere that drones can take the contents of a building to. */
const roomAround = (w: World, r: Res, b: Building) => w.buildings.reduce((n, o) => n + (o !== b && together(w, o, b) ? space(o, r) : 0), 0);
/** How much would be lost for lack of room if a depot changed to another type now. */
export const lostBySwitch = (w: World, b: Building, to: Res) =>
  RESOURCES.reduce((n, r) => n + (r === to ? 0 : Math.max(0, b.ore[r] - roomAround(w, r, b))), 0);
/** Whether a building uses things up to make something, so that it can be switched off. */
export const switchable = (b: { type: BuildingType }) => !!BUILDINGS[b.type].makes || !!BUILDINGS[b.type].lab || b.type === 'workshop' || b.type === 'cannon';
/** What a machine or lab works with. */
export const inputsOf = (b: Building): Res[] => (b.type === 'stop' ? b.sends ?? [] : collects(b) ? billFor(b)?.map(([r]) => r) ?? [] : BUILDINGS[b.type].lab ? RESOURCES.filter((r) => b.asks?.[r]) : recipeOf(b)?.needs.map(([r]) => r) ?? []);
/** Whether drones and belts may take an item from a building: anything in storage, and anything in a machine that it has no use for itself. */
export const canTake = (b: Building, r: Res) => b.done && b.ore[r] > 0 && (isStore(b) ? b.type !== 'stop' || !b.sends?.includes(r) : ((!!BUILDINGS[b.type].makes || b.type === 'rig') && !inputsOf(b).includes(r)));
/** How many of an item a workshop or the Gate needs for what it is making. */
export const partNeed = (b: Building, r: Res) => billFor(b)?.find(([k]) => k === r)?.[1] ?? 0;
/** How many of an ingredient one craft takes. */
export const perCraft = (b: Building, r: Res) => recipeOf(b)?.needs.find(([k]) => k === r)?.[1] ?? 0;
/** Room for an item a machine or lab works with. */
export function intake(b: Building, r: Res): number {
  const def = BUILDINGS[b.type];
  if (!b.done || b.paused || !inputsOf(b).includes(r)) return 0;
  if (b.type === 'stop') return space(b, r);
  if (collects(b)) return Math.max(0, partNeed(b, r) - b.ore[r]);
  if (def.lab) return Math.max(0, Math.min(b.asks![r]!, LAB.room - RESOURCES.reduce((n, k) => n + b.ore[k], 0)));
  return Math.max(0, CRAFTS_HELD * perCraft(b, r) - b.ore[r]);
}
/** Whether a turret can be loaded with an item. */
export const feeds = (b: Building, r: Res) => !!BUILDINGS[b.type].turret?.feeds.includes(r);
export function loadTurret(b: Building, r: Res, count: number) {
  const shots = count * BUILDINGS[b.type].turret!.shotsPerOre;
  b.ammo += shots;
  if (r === 'ammo') b.good += shots;
}
/** Everything in storage or ready to collect. */
export const totalOre = (w: World, r: Res) => w.buildings.reduce((n, b) => n + (canTake(b, r) ? b.ore[r] : 0), 0);
export const nextRes = (r: Res) => RESOURCES[(RESOURCES.indexOf(r) + 1) % RESOURCES.length];
export const oreType = (w: World, tile: number): Res => ORES[w.red[tile]];
export const BAYS_FULL = (n: number) => `You can only have ${n} drone bays${n < 8 ? `. Research ${n < 6 ? 'Bigger holds' : 'Better engines'} to allow 2 more` : ''}`;
export const droneCap = (w: World) => w.buildings.reduce((n, b) => n + (b.done ? BUILDINGS[b.type].droneCap + (b.type === 'bay' ? bonus(w).berths : 0) : 0), (w.mission?.cap ?? 0) + bonus(w).drones);
/** How far a building is through what it is making now, 0 to 1, or undefined if it is making nothing. */
export function craftProgress(w: World, b: Building): number | undefined {
  const { makes, lab } = BUILDINGS[b.type];
  if (makes && b.done) return b.timer ? Math.max(0, 1 - b.timer / craftTicks(w, b)) : 0;
  // A lab shows how far the whole technology is.
  if (lab && b.done) { const u = current(w); return u ? shareOf(w, u) : 0; }
  if (b.type === 'rig' && b.done) return b.timer ? 1 - b.timer / digTicks(w, b) : 0;
  if (b.type === 'workshop' && b.done && b.part) {
    const { needs, seconds } = PARTS[b.part], all = needs.reduce((n, [, k]) => n + k, 0);
    return b.timer ? 1 - b.timer / (seconds * TICKS_PER_SECOND) : needs.reduce((n, [r, k]) => n + Math.min(k, b.ore[r]), 0) / all;
  }
  if (b.type === 'gate' && b.done) {
    const needs = billFor(b);
    return b.timer ? 1 - b.timer / (GATE.seconds * TICKS_PER_SECOND) : needs && needs.reduce((n, [r, k]) => n + Math.min(k, b.ore[r]), 0) / needs.reduce((n, [, k]) => n + k, 0);
  }
  if (b.type !== 'core' || !b.queue) return undefined;
  return b.timer ? 1 - b.timer / (DRONE.buildSeconds * TICKS_PER_SECOND) : 0;
}
/** Items on a belt that is turned around go back the way they came, from where they are. */
const turnBack = (b: Belt, dir: Dir) => {
  for (const i of b.items) if (i.from === dir) { i.from = b.dir; i.at = 1 - i.at; delete i.to; }
  b.items.sort((p, q) => q.at - p.at);
};
/** The building a job is about, if any. */
export const placeOf = (j: Job | null | undefined): number | undefined =>
  !j ? undefined : j.kind === 'build' ? j.site : j.kind === 'supply' || j.kind === 'refill' ? j.turret : j.kind === 'feed' ? j.machine : j.kind === 'clear' ? j.depot : j.kind === 'repair' ? j.building : j.kind === 'ferry' ? j.from : undefined;
/** The drones that work for a building: sent to it, doing something for it now, or coming back to it after a quick job elsewhere. All drones of a mast's network count as its own. */
export const workersOf = (w: World, b: Building): Drone[] => w.drones.filter((d) => (b.type === 'net' && b.done ? homeOf(w, d) === b.id : placeOf(d.job) === b.id || placeOf(d.prev) === b.id));
export const crewOf = (w: World, site: number) =>
  w.drones.filter((d) => d.job?.kind === 'build' && d.job.site === site).length;

export function buildingAt(w: World, tx: number, ty: number): Building | undefined {
  return w.buildings.find((b) => {
    const d = footprint(b);
    if (w.siege && fillsPad(b.type)) return covers(b, tx + 0.5, ty + 0.5);
    return tx >= b.x && ty >= b.y && tx < b.x + d.w && ty < b.y + d.h;
  });
}

/** Everything removable that touches an area. */
export const inArea = (w: World, x0: number, y0: number, x1: number, y1: number) => w.buildings.filter((b) => {
  const d = BUILDINGS[b.type];
  if (w.siege) { const c = centre(b), r = PAD / 2; return fillsPad(b.type) && c.x - r < x1 + 1 && c.x + r > x0 && c.y - r < y1 + 1 && c.y + r > y0; }
  const s = footprint(b);
  return d.buildable && !isFixed(b) && b.x <= x1 && b.y <= y1 && b.x + s.w > x0 && b.y + s.h > y0;
});

/** Belts can run underneath anything that neither stores nor makes things. Turrets take what they need as it passes. */
export const passesUnder = (type: BuildingType) => {
  const d = BUILDINGS[type];
  return !RESOURCES.some((r) => d.storage[r]);
};

/** Sites, and machines that wait for the parts of their next version. */
const isOpen = (b: Building) => !b.done || !!b.raise;
/** What drones have to bring to a site, or to a machine that is being upgraded, and what is there already. */
export const billOf = (b: Building): Partial<Amounts> => (b.raise ? MARKS.cost[b.type]![(b.mark ?? 1) - 1] : BUILDINGS[b.type].cost);
export const broughtTo = (b: Building): Amounts => b.raise ?? b.delivered;

export function canPlace(w: World, type: BuildingType, x: number, y: number, turned = false): boolean {
  if (w.siege) return canBuildTower(w, type, x, y);
  const d = footprint({ type, turned });
  if ((type === 'workshop' || type === 'gate') && w.buildings.some((b) => b.type === type)) return false;
  if (!BUILDINGS[type].buildable || x < 0 || y < 0 || x + d.w > w.size || y + d.h > w.size) return false;
  if (!inReach(w, type, x, y, turned)) return false;
  // Never half on high ground, and shields need level ground all the way.
  const high = w.high?.[y * w.size + x];
  if (high && type === 'pylon') return false;
  for (let ty = y; ty < y + d.h; ty++) {
    for (let tx = x; tx < x + d.w; tx++) {
      const i = ty * w.size + tx;
      if (w.rocks[i] || w.high?.[i] !== high || (w.ore[i] > 0 && type !== 'rig') || (beltAt(w, i) && !passesUnder(type)) || onBridge(w, i) || shieldAt(w, i) || railBlocks(w, i, type === 'stop' ? { x, y, turned } : null) || buildingAt(w, tx, ty) || reserved(w, i)) return false;
    }
  }
  return type !== 'rig' || !!underRig(w, x, y);
}

const GUARDED = 'A nest guards this verdanite. Destroy the nest first';
/** The tiles that a rig at this place can dig. */
function rigTiles(w: World, x: number, y: number): number[] {
  const { w: wide, h: high } = BUILDINGS.rig, out: number[] = [];
  for (let ty = Math.max(0, y - RIG.reach); ty < Math.min(w.size, y + high + RIG.reach); ty++) for (let tx = Math.max(0, x - RIG.reach); tx < Math.min(w.size, x + wide + RIG.reach); tx++) if (w.ore[ty * w.size + tx] > 0 && !guarded(w, ty * w.size + tx)) out.push(ty * w.size + tx);
  return out;
}
/** The ore there is most of around a rig, if there is any. */
export function underRig(w: World, x: number, y: number): { res: Res; left: number } | null {
  const sum: Partial<Record<Res, number>> = {};
  for (const t of rigTiles(w, x, y)) sum[oreType(w, t)] = (sum[oreType(w, t)] ?? 0) + w.ore[t];
  const best = ORES.filter((r) => sum[r]).sort((a, b) => sum[b]! - sum[a]!)[0];
  return best ? { res: best, left: sum[best]! } : null;
}

/** How much of one item a site still needs, not counting what other drones are carrying to it or are on their way to fetch. */
function unclaimed(w: World, site: Building, me: Drone | null, r: Res): number {
  let need = (billOf(site)[r] ?? 0) - broughtTo(site)[r];
  for (const d of w.drones) {
    if (d === me || d.job?.kind !== 'build' || d.job.site !== site.id) continue;
    if (d.cargo) { if (d.cargoType === r) need -= d.cargo; } else if (d.src && !d.src.got && d.src.to === site.id && d.src.res === r) need -= carry(w);
  }
  return need;
}
const needs = (w: World, site: Building, me: Drone | null) => RESOURCES.filter((r) => unclaimed(w, site, me, r) > 0);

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
      if (w.ore[i] <= 0 || w.red[i] !== w.red[tile] || taken.has(i) || guarded(w, i) || !coversTile(w, homeOf(w, me), i)) continue;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist < bestD) { bestD = dist; best = i; }
    }
  }
  return best;
}

// ---- Commands ----

function newSite(w: World, type: BuildingType, x: number, y: number, turned = false): Building {
  const site = makeBuilding(w.nextId++, type, x, y);
  if (turned) site.turned = true;
  site.hp *= SITE_HEALTH;
  w.buildings.push(site);
  return site;
}

/** Idle drones for a new site: those of the network it is in, or else those of the Core. */
function idleFor(w: World, site: Building): Drone[] {
  const idle = w.drones.filter((d) => !d.job), own = idle.filter((d) => inNet(w, d, site));
  return own.length ? own : idle.filter((d) => d.zone === undefined);
}

function assignBuild(d: Drone, site: number) {
  if (d.job && d.job.kind !== 'build' && d.job.kind !== 'refill' && !(d.job.kind === 'repair' && !d.job.post)) d.prev = d.job.kind === 'move' ? null : d.job;
  d.job = { kind: 'build', site };
  d.unloading = d.gathering = false;
  d.timer = 0;
}

/** Takes something out of storage, closest first. There has to be enough. */
function pay(w: World, r: Res, cost: number, tile: number) {
  for (let left = cost; left > 0;) {
    const from = nearest(w, tile % w.size, Math.floor(tile / w.size), (b) => canTake(b, r))!, n = Math.min(left, from.ore[r]);
    from.ore[r] -= n;
    left -= n;
  }
}
/** Puts things back wherever there is room. The rest is lost. */
function putAway(w: World, back: Amounts) {
  for (const r of RESOURCES) for (const b of w.buildings) {
    const n = Math.min(back[r], space(b, r));
    b.ore[r] += n;
    back[r] -= n;
  }
}
/** A station out in the field sends off the ore beside it until told otherwise. */
function firstCargo(w: World, b: Building): Res[] {
  const c = centre(b), home = centre(getCore(w)), r = nearestPatch(w, c.x, c.y);
  return Math.hypot(c.x - home.x, c.y - home.y) > 20 && w.ore.some((o, i) => o > 0 && oreType(w, i) === r && Math.hypot((i % w.size) + 0.5 - c.x, Math.floor(i / w.size) + 0.5 - c.y) < 12) ? [r] : [];
}

export function command(w: World, c: Command): GameEvent[] {
  if (w.siege) return siegeCommand(w, c);
  const ev: GameEvent[] = [];
  if (w.lost) return ev;
  const notice = (text: string) => ev.push({ type: 'notice', text });

  switch (c.type) {
    case 'assign-zone': {
      const z = zones(w).find((o) => o.id === c.zone);
      if (!z) break;
      const ds = w.drones.filter((d) => c.drones.includes(d.id) && homeOf(w, d) !== z.id);
      ds.forEach((d, k) => {
        if (z === zones(w)[0]) delete d.zone; else d.zone = z.id;
        d.prev = null;
        d.unloading = d.gathering = false;
        d.timer = 0;
        const a = (k / ds.length) * Math.PI * 2;
        d.job = { kind: 'move', x: z.x + Math.cos(a) * 2.2, y: z.y + Math.sin(a) * 2.2 };
      });
      break;
    }
    case 'order': {
      let ds = w.drones.filter((d) => c.drones.includes(d.id));
      const b = c.target.kind === 'building' ? getBuilding(w, c.target.id) : undefined;
      // Sent to a mast, or back to the Core, drones from elsewhere stay there.
      if (w.zones && b?.done && (b.type === 'net' || b.type === 'core')) {
        const from = ds.filter((d) => homeOf(w, d) !== b.id);
        ev.push(...command(w, { type: 'assign-zone', drones: from.map((d) => d.id), zone: b.id }));
        ds = ds.filter((d) => !from.includes(d));
      }
      if (c.target.kind === 'building' && !b) break;
      if (b && !b.done) {
        ds.forEach((d) => assignBuild(d, b.id));
        break;
      }
      if (c.target.kind === 'ore' && guarded(w, c.target.tile)) { notice(GUARDED); break; }
      if (w.zones && ds.length) {
        const t = c.target, at = b ? centre(b) : t.kind === 'ore' ? { x: (t.tile % w.size) + 0.5, y: Math.floor(t.tile / w.size) + 0.5 } : t.kind === 'ground' ? t : { x: -1e3, y: -1e3 };
        const able = ds.filter((d) => reached(w, homeOf(w, d), at.x, at.y));
        if (able.length < ds.length) notice(zoneAt(w, at.x, at.y) === NOWHERE ? 'No drone network there. Build a network mast first' : `That is in another network. Move ${ds.length - able.length === 1 ? 'the drone' : 'drones'} there first`);
        ds = able;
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
        } else if (c.target.kind === 'item') {
          const { id } = c.target;
          if (w.mission?.items.some((i) => i.id === id)) d.job = { kind: 'haul', item: id };
        } else if (b?.type === 'depot') {
          d.job = { kind: 'ferry', from: b.id };
        } else if (b && (inputsOf(b).length || (BUILDINGS[b.type].lab && b.done))) {
          d.job = { kind: 'feed', machine: b.id };
        } else if (b && BUILDINGS[b.type].turret) {
          d.job = { kind: 'supply', turret: b.id };
        } else if (b && b.type !== 'core') {
          d.job = { kind: 'repair', building: b.id, post: true };
        } else if (b) {
          const p = centre(b);
          if (!d.cargo) d.job = { kind: 'move', x: p.x + (k - (ds.length - 1) / 2) * 0.8, y: b.y + footprint(b).h + 0.7 };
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
      if (!unlocked(w, c.building)) break;
      if (c.building === 'bay' && w.buildings.filter((b) => b.type === 'bay').length >= bayCap(w)) { notice(BAYS_FULL(bayCap(w))); break; }
      const turned = !!c.turned && canTurn(c.building);
      if (!canPlace(w, c.building, c.x, c.y, turned)) { notice(c.building === 'workshop' && getWorkshop(w) ? 'One workshop is enough' : c.building === 'gate' && getGate(w) ? 'There can only be one Gate' : c.building === 'rig' && c.x >= 0 && c.y >= 0 && guarded(w, (c.y + 1) * w.size + c.x + 1) ? GUARDED : inReach(w, c.building, c.x, c.y, turned) ? 'Can’t build there' : c.building === 'net' ? 'Too close to the Core or to another mast' : 'No drone network here. Build a network mast first'); break; }
      const site = newSite(w, c.building, c.x, c.y, turned);
      if (c.building === 'depot') { const p = centre(site); site.holds = c.holds ?? nearestPatch(w, p.x, p.y); }
      else if (c.building === 'stop') site.sends = firstCargo(w, site);
      else if (c.building === 'rig') site.holds = underRig(w, c.x, c.y)!.res;
      else if (c.holds && options(w, c.building).includes(c.holds)) site.holds = c.holds;
      // Selected drones switch to the new site. When it is done they move on to any other unfinished one.
      let crew = w.drones.filter((d) => c.drones.includes(d.id));
      if (!crew.length) crew = idleFor(w, site);
      crew.forEach((d) => assignBuild(d, site.id));
      if (!crew.length) notice('Every drone is busy. Select some and send them to the site');
      break;
    }
    case 'place-shield': {
      if (!unlocked(w, 'pylon')) break;
      if (!validShield(w, c.points)) { notice('A shield can’t go there'); break; }
      const posts = c.points.map((t) => {
        const x = t % w.size, y = Math.floor(t / w.size), old = buildingAt(w, x, y);
        return { b: old ?? newSite(w, 'pylon', x, y), fresh: !old };
      });
      posts.slice(1).forEach((p, i) => link(w, posts[i].b.id, p.b.id));
      const sites = posts.filter((p) => p.fresh).map((p) => p.b);
      if (!sites.length) break;
      let crew = w.drones.filter((d) => c.drones.includes(d.id));
      if (!crew.length) crew = idleFor(w, sites[0]);
      // Drones already on a pylon finish it first: they move on to unfinished ones by themselves.
      const free = crew.filter((d) => d.job?.kind !== 'build');
      free.forEach((d, k) => assignBuild(d, sites[k % sites.length].id));
      if (!crew.length && !w.drones.some((d) => d.job?.kind === 'build')) notice('Every drone is busy. Select some and send them to the pylon');
      break;
    }
    case 'switch': {
      const b = getBuilding(w, c.id);
      if (b?.done && switchable(b)) b.paused = !c.on;
      break;
    }
    case 'raise': {
      const b = getBuilding(w, c.id);
      if (b?.raise) { giveBack(w, b); delete b.raise; break; }
      if (!b || !nextMark(w, b)) break;
      for (const o of c.all ? w.buildings.filter((k) => k.type === b.type) : [b]) if (nextMark(w, o)) o.raise = amounts();
      const cost = billOf(b), short = RESOURCES.filter((r) => cost[r] && !totalOre(w, r));
      if (short.length) notice(`Drones bring the parts once there are any: ${short.map((r) => NOUN[r]).join(' and ')}`);
      break;
    }
    case 'charge': {
      const b = getBuilding(w, c.id);
      if (!b || !canCharge(b)) break;
      const { needs, force } = GATE.stages[b.stage ?? 0];
      for (const [r, n] of needs) b.ore[r] -= n;
      b.stage = (b.stage ?? 0) + 1;
      b.timer = GATE.seconds * TICKS_PER_SECOND;
      surge(w, b, force);
      ev.push({ type: 'charging', id: b.id, stage: b.stage });
      break;
    }
    case 'demolish': {
      const b = getBuilding(w, c.id);
      if (!b || !BUILDINGS[b.type].buildable || isFixed(b)) break;
      // Its track goes with it.
      if (b.type === 'stop') for (const l of [...linesAt(w, b), trackFrom(w, b) ?? []].flat()) ev.push(...command(w, { type: 'lift-rail', id: l.id }));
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
        const marks = (MARKS.cost[b.type] ?? []).slice(0, (b.mark ?? 1) - 1).reduce((n, m) => n + (m[r] ?? 0), 0);
        let back = b.ore[r] + (b.raise?.[r] ?? 0) + (b.done ? Math.floor((def.cost[r] + marks) * DEMOLISH_REFUND) : b.delivered[r]);
        const gun = def.turret?.kind === 'gun';
        if (def.turret && r === (gun ? 'blue' : def.turret.feeds[0])) back += Math.floor((b.ammo - b.good) / def.turret.shotsPerOre);
        if (def.turret && gun && r === 'ammo') back += Math.floor(b.good / def.turret.shotsPerOre);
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
      // On a single tile, a bridge goes before the belt underneath.
      const deck = x0 === x1 && y0 === y1 ? deckAt(w, y0 * w.size + x0) : undefined;
      if (deck) { ev.push(...command(w, { type: 'remove-belts', tiles: [beltKey(w, deck)], exact: true })); break; }
      if (tiles.length) ev.push(...command(w, { type: 'remove-belts', tiles }));
      for (const l of linesOf(w)) if (l.tiles.slice(INSIDE, -INSIDE).some((t) => inside(t % w.size, Math.floor(t / w.size)))) ev.push(...command(w, { type: 'lift-rail', id: l.id }));
      for (const l of tracksOf(w)) if (l.tiles.slice(INSIDE).some((t) => inside(t % w.size, Math.floor(t / w.size)))) ev.push(...command(w, { type: 'lift-rail', id: l.id }));
      for (const b of inArea(w, x0, y0, x1, y1)) ev.push(...command(w, { type: 'demolish', id: b.id }));
      break;
    }
    case 'assign-depot': {
      const b = getBuilding(w, c.id);
      if (!b) break;
      if (BUILDINGS[b.type].makes) {
        // It starts again empty. Everything in it goes to the Core, with the ingredients of what was being made.
        // The Core squeezes in what it has no room for, so nothing is lost.
        if (!options(w, b.type).includes(c.holds) || c.holds === recipeOf(b)!.to) break;
        if (b.timer) for (const [r, n] of recipeOf(b)!.needs) b.ore[r] += n;
        b.timer = 0;
        b.holds = c.holds;
        if (RESOURCES.some((r) => b.ore[r])) notice('What was inside went to the Core');
        empty(w, b, RESOURCES);
        break;
      }
      if (b.type !== 'depot') break;
      b.holds = c.holds;
      // Drones move the old contents to other storage. Whatever has no room there is lost.
      for (const r of leftovers(b)) {
        const lost = Math.max(0, b.ore[r] - roomFor(w, r));
        b.ore[r] -= lost;
        if (lost) notice(`No room elsewhere: ${lost} ${NOUN[r]} lost`);
      }
      break;
    }
    case 'lay-belt': {
      if (!allowed(w, 'belt')) break;
      const ok = c.belts.length > 0 && c.belts.every(({ tile: t }) => {
        if (t < 0 || t >= w.size * w.size || w.rocks[t] || w.high?.[t] || reserved(w, t)) return false;
        const b = buildingAt(w, t % w.size, Math.floor(t / w.size));
        return !b || passesUnder(b.type);
      });
      if (!ok) { notice('Can’t lay a belt there'); break; }
      if (!c.belts.every((p) => !p.up || fits(w, c.belts, p))) { notice('A bridge needs a free tile on each side of the belts it crosses'); break; }
      if (tooSteep(w, c.belts.map((p) => p.tile))) { notice(`Too close to a train station. Track needs ${CLIMB} free tiles to climb over a belt`); break; }
      const cost = beltCost(w, c.belts);
      if (totalOre(w, 'blue') < cost) { notice(`That belt needs ${cost} ${NOUN.blue}. You have ${totalOre(w, 'blue')} in storage`); break; }
      pay(w, 'blue', cost, c.belts[0].tile);
      for (const { tile, dir, split, up } of c.belts) {
        // Along a bridge, a belt means the bridge.
        const deck = w.belts.find((b) => b.up && b.tile === tile), old = w.belts.find((b) => !b.up && b.tile === tile);
        if (deck && (up || deck.dir % 2 === dir % 2)) { turnBack(deck, dir); deck.dir = dir; continue; }
        if (up) { w.belts.push({ tile, dir, up, items: [] }); continue; }
        if (old && split) { if (!waysOut(old).includes(dir)) old.split = [...(old.split ?? []), dir]; }
        else if (old) { turnBack(old, dir); old.dir = dir; old.worn = 0; delete old.split; }
        else w.belts.push({ tile, dir, items: [] });
      }
      w.beltRev++;
      break;
    }
    case 'ship': {
      const b = getBuilding(w, c.id);
      if (b?.type !== 'stop') break;
      b.sends = RESOURCES.filter((r) => (r === c.res ? c.on : b.sends?.includes(r)));
      break;
    }
    case 'lay-rail': {
      if (!unlocked(w, 'stop')) break;
      const plan = planRail(w, c.points);
      if (!plan.ok && !(c.part && plan.part)) { notice(plan.why ?? 'Track has to end at a station'); break; }
      if (totalOre(w, 'plate') < plan.cost) { notice(`That track needs ${plan.cost} ${NOUN.plate}. You have ${totalOre(w, 'plate')} in storage`); break; }
      pay(w, 'plate', plan.cost, plan.tiles[0]);
      if (plan.ok) layLine(w, plan.tiles); else layPart(w, plan.tiles);
      break;
    }
    case 'lift-rail': {
      const l = linesOf(w).find((o) => o.id === c.id) ?? tracksOf(w).find((o) => o.id === c.id);
      if (l) putAway(w, liftLine(w, l));
      break;
    }
    case 'remove-belts': {
      const picked = w.belts.filter((b) => c.tiles.includes(c.exact ? beltKey(w, b) : b.tile));
      if (!picked.length) break;
      const gone = cutBelts(w, picked);
      // Everything comes back: the belt itself and whatever it was carrying.
      const back = amounts({ blue: gone.reduce((n, b) => n + worth(b), 0) });
      for (const b of gone) for (const i of b.items) back[i.res]++;
      putAway(w, back);
      break;
    }
    case 'use-enemy':
      if (w.mission || w.mode) break;
      w.leftOut = w.leftOut.filter((t) => t !== c.enemy);
      if (!c.on && c.enemy !== 'crawler') w.leftOut.push(c.enemy);
      break;
    case 'send-enemy': {
      if (w.mission || w.mode) break;
      const n = sendGroup(w, c.enemy);
      notice(`${n} × ${ENEMIES[c.enemy].name} on the way, from where the next wave will come`);
      break;
    }
    case 'auto-repair':
      w.autoRepair = c.on;
      break;
    case 'research': {
      if (allowed(w, 'lab')) choose(w, c.id, c.first);
      break;
    }
    case 'auto-load':
      w.autoLoad = c.on;
      break;
    case 'call-wave':
      if (w.enemies.length > 250) notice('Beat some of these first');
      else w.nextWave = Math.min(w.nextWave, w.tick + 1);
      break;
    case 'queue-drone': {
      const core = getCore(w);
      if (w.drones.length + core.queue >= droneCap(w)) notice(w.buildings.filter((b) => b.type === 'bay').length < bayCap(w) ? 'Drone limit reached. Build a drone bay' : `Drone limit reached. ${BAYS_FULL(bayCap(w))}`);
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
function fly(w: World, d: Drone, x: number, y: number): boolean {
  const dx = x - d.x, dy = y - d.y, dist = Math.hypot(dx, dy), go = STEP * bonus(w).flying;
  if (dist <= go) { d.x = x; d.y = y; return true; }
  d.x += (dx / dist) * go;
  d.y += (dy / dist) * go;
  return false;
}

/** Each drone uses its own spot over a building, so they do not all overlap. */
function flyToBuilding(w: World, d: Drone, b: Building): boolean {
  const c = centre(b), a = d.id * 2.4;
  return fly(w, d, c.x + Math.cos(a) * 0.6, c.y + Math.sin(a) * 0.6);
}

/** Waits at a building that has no room for it, or nothing to give. It is drawn circling, so that a crowd shows where things are stuck. */
function waitAt(w: World, d: Drone, b: Building) {
  d.holding = b.id;
  flyToBuilding(w, d, b);
}

/** Waits where it is, over whichever building that happens to be. */
function waitHere(w: World, d: Drone) {
  const b = nearest(w, d.x, d.y, (o) => o.done), c = b && centre(b);
  if (b && c && Math.hypot(c.x - d.x, c.y - d.y) < 1.5) d.holding = b.id;
}

/** Digs one ore at a time. False when there is nothing left nearby. */
function dig(w: World, d: Drone, job: { tile: number }): boolean {
  if (w.ore[job.tile] <= 0 || guarded(w, job.tile)) {
    const next = findOre(w, job.tile, MINE_SEARCH_RADIUS, d);
    if (next < 0) return false;
    job.tile = next;
    d.timer = 0;
  }
  d.status = 'moving';
  if (!fly(w, d, (job.tile % w.size) + 0.5, Math.floor(job.tile / w.size) + 0.5)) return true;
  d.status = 'mining';
  if (++d.timer >= Math.round((DRONE.mineSeconds * TICKS_PER_SECOND) / bonus(w).mining)) {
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
  const mine = (o: Building) => inNet(w, d, o);
  const b = only ? (space(only, r) > 0 ? only : undefined)
    : nearest(w, d.x, d.y, (o) => space(o, r) > 0 && mine(o)) ?? (squeeze ? nearest(w, d.x, d.y, (o) => accepts(o, r) && mine(o)) : undefined);
  if (!b) {
    d.status = 'storage-full';
    waitAt(w, d, only ?? nearest(w, d.x, d.y, (o) => accepts(o, r) && mine(o)) ?? getBuilding(w, homeOf(w, d)) ?? getCore(w));
    return;
  }
  d.status = 'delivering';
  if (flyToBuilding(w, d, b)) {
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
  if (d.src) d.src.got = true;
}

/** The place a drone is on its way to for one of these items, as long as there is something left. */
function heading(w: World, d: Drone, to: number, of: readonly Res[], ok: (b: Building) => boolean): { from: Building; res: Res } | undefined {
  const s = d.src, from = s && !s.got && s.to === to && of.includes(s.res) ? getBuilding(w, s.id) : undefined;
  return from && canTake(from, s!.res) && ok(from) ? { from, res: s!.res } : undefined;
}
/** Picks where to fetch an item for a building: the shortest trip for what there is to get, not counting what others are already coming for. */
function fetchFrom(w: World, d: Drone, to: number, r: Res, goal: { x: number; y: number }, ok: (b: Building) => boolean): Building | undefined {
  const claimed = new Map<number, number>();
  for (const o of w.drones) if (o !== d && o.src && !o.src.got && o.src.res === r && !o.cargo && placeOf(o.job) === o.src.to) claimed.set(o.src.id, (claimed.get(o.src.id) ?? 0) + carry(w));
  let best: Building | undefined, least = Infinity;
  for (const b of w.buildings) {
    if (!canTake(b, r) || !ok(b)) continue;
    const c = centre(b), n = Math.min(carry(w), b.ore[r] - (claimed.get(b.id) ?? 0));
    // If all of it is spoken for everywhere, the nearest one has to do.
    const trip = (Math.hypot(c.x - d.x, c.y - d.y) + Math.hypot(c.x - goal.x, c.y - goal.y) + 2) / Math.max(n, 0.01);
    if (trip < least) { least = trip; best = b; }
  }
  if (best) d.src = { id: best.id, res: r, to };
  return best;
}
/** Nothing to fetch right now: waits where it last got some, ready for more. False if there is no such place. */
function waitForMore(w: World, d: Drone, to: number, of: readonly Res[]): boolean {
  const s = d.src, b = s && s.to === to && of.includes(s.res) ? getBuilding(w, s.id) : undefined;
  if (!b?.done) return false;
  waitAt(w, d, b);
  return true;
}

function stepBuild(w: World, d: Drone, siteId: number, ev: GameEvent[]) {
  const site = getBuilding(w, siteId);
  const want = site && isOpen(site) ? needs(w, site, d) : [];
  // Others bring enough of what it was after.
  if (d.src && !d.src.got && !d.cargo && !want.includes(d.src.res)) delete d.src;
  const stocked = (r: Res) => w.buildings.some((b) => canTake(b, r));
  // It goes on to other sites in its own network, around the one it was sent to, and to masts.
  const mayGo = (b: Building) => !w.zones || b.type === 'net' || inNet(w, d, b) || (!!site && site.type !== 'net' && together(w, site, b));
  if (!site || !want.length) {
    // This site is covered: help the nearest other one, or go back to the earlier job.
    const next = nearest(w, d.x, d.y, (b) => isOpen(b) && b !== site && mayGo(b) && needs(w, b, d).some((r) => !b.done || stocked(r)));
    d.gathering = false;
    d.timer = 0;
    if (next) d.job = { kind: 'build', site: next.id };
    else { d.job = d.prev; d.prev = null; }
    return;
  }
  if (d.gathering && d.prev?.kind === 'mine') {
    // Nothing in storage to build with, so keep mining meanwhile.
    const r = oreType(w, d.prev.tile);
    const load = want.includes(r) ? Math.min(carry(w), unclaimed(w, site, d, r)) : carry(w);
    if (d.cargo < load && dig(w, d, d.prev)) return;
  }
  d.gathering = false;
  if (d.cargo > 0) {
    const r = d.cargoType;
    if (!want.includes(r)) { unload(w, d, undefined, want.some(stocked)); return; }
    d.status = 'building';
    if (!flyToBuilding(w, d, site)) return;
    const cost = billOf(site), here = broughtTo(site), n = Math.min(d.cargo, cost[r]! - here[r]);
    here[r] += n;
    d.cargo -= n;
    if (RESOURCES.every((k) => here[k] >= (cost[k] ?? 0))) {
      if (site.raise) {
        site.mark = (site.mark ?? 1) + 1;
        delete site.raise;
        ev.push({ type: 'raised', id: site.id });
        return;
      }
      site.done = true;
      site.hp = BUILDINGS[site.type].hp;
      ev.push({ type: 'built', id: site.id });
    }
    return;
  }
  const c = centre(site), going = heading(w, d, site.id, want, () => true), r = going?.res ?? want.find(stocked);
  if (!r) {
    const other = nearest(w, d.x, d.y, (b) => isOpen(b) && b !== site && mayGo(b) && needs(w, b, d).some(stocked));
    d.status = 'no-ore';
    if (other) d.job = { kind: 'build', site: other.id };
    // An upgrade can wait. Drones are sent again once its parts have been made.
    else if (site.done) { d.job = d.prev; d.prev = null; }
    else if (d.prev?.kind === 'mine') d.gathering = true;
    else waitForMore(w, d, site.id, want);
    return;
  }
  const from = going?.from ?? fetchFrom(w, d, site.id, r, c, () => true)!;
  d.status = 'building';
  if (flyToBuilding(w, d, from)) pickUp(d, from, r, Math.min(carry(w), unclaimed(w, site, d, r)));
}

/** Where a drone can fetch shots for a turret. Real ammo is worth a trip twice as long as raw ore. */
function shotSource(w: World, d: Drone, t: Building): { from: Building; res: Res } | undefined {
  const { x, y } = centre(t), found = BUILDINGS[t.type].turret!.feeds.flatMap((res) => {
    const from = nearest(w, x, y, (b) => canTake(b, res) && inNet(w, d, b));
    return from ? [{ from, res }] : [];
  });
  if (found.length < 2) return found[0];
  const far = (b: Building) => { const c = centre(b); return Math.hypot(c.x - x, c.y - y); };
  return far(found[0].from) <= far(found[1].from) * 2 + 4 ? found[0] : found[1];
}

/** Brings a machine what it needs, from storage or from the machine that makes it. */
function stepFeed(w: World, d: Drone, id: number) {
  const m = getBuilding(w, id), needs = m ? inputsOf(m) : [];
  if (!m || (!needs.length && !BUILDINGS[m.type].lab)) { d.job = null; return; }
  if (d.cargo && !needs.includes(d.cargoType)) { unload(w, d, undefined, true); return; }
  // Switched off: bring back what it carries, then wait nearby to carry on later.
  if (m.paused) {
    if (d.cargo && roomFor(w, d.cargoType, homeOf(w, d)) > 0) unload(w, d, undefined, true);
    else { d.status = 'standing-by'; waitAt(w, d, m); }
    return;
  }
  const c = centre(m), source = (r: Res) => nearest(w, c.x, c.y, (b) => b !== m && canTake(b, r) && inNet(w, d, b));
  // A workshop and a lab take whatever is still missing. A machine takes a little of everything.
  const lab = !!BUILDINGS[m.type].lab, shop = collects(m) || lab || m.type === 'stop', several = !shop && needs.length > 1;
  const crew = shop && !lab ? [] : w.drones.filter((o) => o !== d && o.job?.kind === 'feed' && o.job.machine === id);
  const held = (of: Drone[], r: Res) => of.reduce((n, o) => n + (o.cargoType === r ? o.cargo : 0), 0);
  const waiting = crew.filter((o) => o.cargo && Math.hypot(o.x - c.x, o.y - c.y) < 4);
  const coming = (r: Res) => held(crew, r), most = (r: Res) => CRAFTS_HELD * perCraft(m, r);
  // Little fits inside, so drones set off early and wait beside it with the next load, up to one more fill of it.
  // Whatever it is shortest of comes first.
  const short = needs.filter((r) => (lab ? intake(m, r) >= 1 && m.asks![r]! > coming(r) : shop ? intake(m, r) >= 1 : 2 * most(r) - m.ore[r] - held(waiting, r) >= perCraft(m, r)))
    .sort((a, b) => m.ore[a] + coming(a) - m.ore[b] - coming(b));
  const ready = short.filter((r) => source(r));
  // Drones that set out together each fetch something different.
  const ours = (b: Building) => b !== m && inNet(w, d, b), going = d.cargo ? undefined : heading(w, d, id, short, ours);
  const next = going?.res ?? (ready[crew.filter((o) => !o.cargo && o.id < d.id).length % ready.length] as Res | undefined);
  if (d.cargo) {
    const room = intake(m, d.cargoType);
    if (room < 1) {
      // Full of this one. Put it away if there is something better to do.
      const stuck = shop ? next : ready.find((r) => m.ore[r] < perCraft(m, r) && !coming(r));
      if (stuck) unload(w, d, undefined, true);
      else { d.status = 'standing-by'; waitAt(w, d, m); }
      return;
    }
    d.status = 'supplying';
    if (!flyToBuilding(w, d, m)) return;
    const n = Math.min(d.cargo, room);
    m.ore[d.cargoType] += n;
    d.cargo -= n;
    return;
  }
  if (!next) {
    d.status = short.length ? 'no-ore' : 'standing-by';
    if (short.length) { if (!waitForMore(w, d, id, short)) waitHere(w, d); }
    else waitAt(w, d, m);
    return;
  }
  d.status = 'supplying';
  const from = going?.from ?? fetchFrom(w, d, id, next, c, ours)!;
  if (flyToBuilding(w, d, from)) pickUp(d, from, next, lab ? Math.min(carry(w), intake(m, next), m.asks![next]! - coming(next)) : shop ? Math.min(carry(w), intake(m, next)) : several ? Math.min(carry(w), most(next)) : carry(w));
}

/** Several drones lift a heavy load together. It moves only while enough of them hold it. */
function stepHaul(w: World, d: Drone, id: number) {
  const i = w.mission?.items.find((o) => o.id === id);
  if (!i) { d.job = null; return; }
  if (d.cargo) { unload(w, d, undefined, true); return; }
  const spot = haulSpot(d, i);
  d.status = fly(w, d, spot.x, spot.y) ? 'hauling' : 'moving';
}
const haulSpot = (d: Drone, i: Item) => ({ x: i.x + Math.cos(d.id * 2.4) * 0.8, y: i.y + Math.sin(d.id * 2.4) * 0.8 });
/** Drones that have hold of a load. */
export const haulers = (w: World, i: Item) => w.drones.filter((d) => {
  const s = haulSpot(d, i);
  return d.job?.kind === 'haul' && d.job.item === i.id && Math.hypot(d.x - s.x, d.y - s.y) < 0.4;
});
function stepItems(w: World, ev: GameEvent[]) {
  if (!w.mission?.items.length) return;
  for (const i of [...w.mission.items]) {
    if (haulers(w, i).length < i.crew) continue;
    const dx = i.tx - i.x, dy = i.ty - i.y, left = Math.hypot(dx, dy), go = HAUL_SPEED / TICKS_PER_SECOND;
    if (left > go) { i.x += (dx / left) * go; i.y += (dy / left) * go; continue; }
    w.mission.items = w.mission.items.filter((o) => o !== i);
    for (const d of w.drones) if (d.job?.kind === 'haul' && d.job.item === i.id) d.job = null;
    landed(w, i, ev);
  }
}

/** Ore a turret has room for. */
export function ammoRoom(w: World, b: Building): number {
  const t = BUILDINGS[b.type].turret;
  return t && b.done && !b.paused ? Math.floor((maxShots(w, b) - b.ammo) / t.shotsPerOre) : 0;
}
const fullness = (w: World, b: Building) => b.ammo / maxShots(w, b);

/** Keeps the assigned turret and its neighbours loaded, emptiest first. */
function stepSupply(w: World, d: Drone, job: { turret: number }) {
  let post = getBuilding(w, job.turret);
  if (!post) {
    post = nearest(w, d.x, d.y, (b) => b.done && !!BUILDINGS[b.type].turret && inNet(w, d, b));
    if (!post) { d.job = null; return; }
    job.turret = post.id;
  }
  const p = centre(post), mine = w.buildings.filter((b) => {
    const c = centre(b);
    return ammoRoom(w, b) >= 1 && inNet(w, d, b) && Math.hypot(c.x - p.x, c.y - p.y) <= SUPPLY_RADIUS;
  }).sort((a, b) => fullness(w, a) - fullness(w, b));
  if (d.cargo) {
    const to = mine.find((b) => feeds(b, d.cargoType));
    if (!to) {
      // Nothing here takes this now. Swap it if a turret is waiting for something else.
      if (!w.buildings.some((b) => feeds(b, d.cargoType)) || mine.some((b) => shotSource(w, d, b))) unload(w, d, undefined, true);
      else { d.status = 'standing-by'; waitAt(w, d, post); }
      return;
    }
    d.status = 'supplying';
    if (flyToBuilding(w, d, to)) {
      const n = Math.min(d.cargo, ammoRoom(w, to));
      loadTurret(to, d.cargoType, n);
      d.cargo -= n;
    }
    return;
  }
  // With everything full, stand ready with a load for the turret it was sent to.
  const wanting = mine.length ? mine : [post], shots = [...new Set(wanting.flatMap((t) => BUILDINGS[t.type].turret!.feeds))], ours = (b: Building) => inNet(w, d, b);
  let get = heading(w, d, post.id, shots, ours);
  if (!get) for (const t of wanting) if ((get = shotSource(w, d, t))) { get.from = fetchFrom(w, d, post.id, get.res, centre(t), ours)!; break; }
  if (!get) { d.status = 'no-ore'; if (!waitForMore(w, d, post.id, shots)) waitHere(w, d); return; }
  d.status = 'supplying';
  if (flyToBuilding(w, d, get.from)) pickUp(d, get.from, get.res, carry(w));
}

/** One automatic trip: storage to turret, then back to whatever the drone was doing. */
function stepRefill(w: World, d: Drone, turret: number) {
  const back = () => { d.job = d.prev; d.prev = null; d.timer = 0; };
  const t = getBuilding(w, turret);
  if (!t || ammoRoom(w, t) < 1) { back(); return; }
  if (d.cargo && !feeds(t, d.cargoType)) { unload(w, d, undefined, true); return; }
  d.status = 'supplying';
  if (d.cargo) {
    if (!flyToBuilding(w, d, t)) return;
    const n = Math.min(d.cargo, ammoRoom(w, t));
    loadTurret(t, d.cargoType, n);
    d.cargo -= n;
    back();
    return;
  }
  const ours = (b: Building) => inNet(w, d, b);
  let get = heading(w, d, turret, BUILDINGS[t.type].turret!.feeds, ours);
  if (!get && (get = shotSource(w, d, t))) get.from = fetchFrom(w, d, turret, get.res, centre(t), ours)!;
  if (!get) { back(); return; }
  if (flyToBuilding(w, d, get.from)) pickUp(d, get.from, get.res, carry(w));
}

/** Whether anything of these is in stock where drones of a network can get it. */
const inStock = (w: World, zone: number, of: readonly Res[]) => of.some((r) => (w.zones ? w.buildings.some((b) => canTake(b, r) && coversBuilding(w, zone, b)) : totalOre(w, r) > 0));
/** The networks that reach a building and have any of these in stock. */
const stockedAt = (w: World, b: Building, of: readonly Res[]): Set<number> => new Set((w.zones ? zones(w).map((z) => z.id) : [0]).filter((z) => coversBuilding(w, z, b) && inStock(w, z, of)));
/** Whether there is anything in stock to load a turret with, for a drone that could. */
const stocked = (w: World, t: Building) => stockedAt(w, t, BUILDINGS[t.type].turret!.feeds).size > 0;

/** Automatic loading: sends idle drones first, then borrows miners for turrets that are running low. */
function dispatchRefills(w: World) {
  if (!w.autoLoad || w.tick % 5) return;
  const low = w.buildings.filter((b) => ammoRoom(w, b) >= 1 && fullness(w, b) < AUTO_LOAD.topUpBelow).sort((a, b) => fullness(w, a) - fullness(w, b));
  let busy = w.drones.filter((d) => d.job?.kind === 'refill').length;
  for (const t of low) {
    const c = centre(t), stock = stockedAt(w, t, BUILDINGS[t.type].turret!.feeds);
    let room = ammoRoom(w, t) - w.drones.filter((d) => d.job?.kind === 'refill' && d.job.turret === t.id).length * carry(w);
    while (room > 0) {
      const borrow = fullness(w, t) < AUTO_LOAD.borrowMinersBelow && busy < w.drones.length * AUTO_LOAD.maxShareOfDrones;
      let pick: Drone | undefined, best = Infinity;
      for (const d of w.drones) {
        if (!inNet(w, d, t)) continue;
        const idle = !d.job;
        // Loaded turrets matter more than mended ones, so repairs can be interrupted.
        const mending = d.job?.kind === 'repair' && !d.job.post;
        if (!idle && !mending && !(borrow && (d.job!.kind === 'mine' || d.job!.kind === 'ferry'))) continue;
        // An idle drone with the wrong load puts that away first.
        const loaded = d.cargo > 0 && feeds(t, d.cargoType), wrong = d.cargo > 0 && !loaded;
        if (!loaded && (!stock.has(homeOf(w, d)) || (wrong && !idle))) continue;
        const dist = Math.hypot(d.x - c.x, d.y - c.y) + (idle || mending ? 0 : 1000) + (wrong ? 20 : 0);
        if (dist < best) { best = dist; pick = d; }
      }
      if (!pick) break;
      if (pick.job?.kind !== 'repair') pick.prev = pick.job;
      pick.job = { kind: 'refill', turret: t.id };
      pick.unloading = false;
      room -= carry(w);
      busy++;
    }
  }
}

/** Puts what was brought for an upgrade into the Core. */
function giveBack(w: World, b: Building) {
  for (const r of RESOURCES) getCore(w).ore[r] += b.raise![r];
}
/** Sends drones to machines that are being upgraded, once there are parts for them. Idle ones first, then some miners. */
function dispatchRaises(w: World) {
  if (w.tick % 5) return;
  let busy = w.drones.filter((d) => d.job?.kind === 'build').length;
  for (const b of w.buildings) {
    if (!b.raise) continue;
    const ready = needs(w, b, null).filter((r) => w.buildings.some((o) => canTake(o, r))), c = centre(b);
    // One drone for each kind of part at a time is plenty.
    for (let crew = crewOf(w, b.id); crew < ready.length; crew++) {
      let pick: Drone | undefined, best = Infinity;
      for (const d of w.drones) {
        if (d.job && !((d.job.kind === 'mine' || d.job.kind === 'ferry') && busy < w.drones.length * DRONE_REPAIR.maxShareOfDrones)) continue;
        // Drones of the Core help out where there are none.
        if (!inNet(w, d, b) && d.zone !== undefined) continue;
        const dist = Math.hypot(d.x - c.x, d.y - c.y) + (d.job ? 1000 : 0) + (inNet(w, d, b) ? 0 : 500);
        if (dist < best) { best = dist; pick = d; }
      }
      if (!pick) return;
      assignBuild(pick, b.id);
      busy++;
    }
  }
}

/** 1 is as good as new. */
const health = (b: Building) => b.hp / BUILDINGS[b.type].hp;

/** Sends drones to damaged buildings, the worst off first. */
function dispatchRepairs(w: World) {
  if (!w.autoRepair || w.tick % 5) return;
  const hurt = w.buildings.filter((b) => b.done && health(b) < DRONE_REPAIR.idleBelow).sort((a, b) => health(a) - health(b));
  if (!hurt.length) return;
  // Ammo first: nobody starts repairing while a turret is running low.
  if (w.autoLoad && w.buildings.some((b) => ammoRoom(w, b) >= 1 && fullness(w, b) < AUTO_LOAD.borrowMinersBelow && stocked(w, b))) return;
  const most = Math.max(1, Math.floor(w.drones.length * DRONE_REPAIR.maxShareOfDrones));
  let busy = w.drones.filter((d) => d.job?.kind === 'repair').length;
  for (const b of hurt) {
    const stocks = stockedAt(w, b, ['blue']);
    const c = centre(b), borrow = health(b) < DRONE_REPAIR.borrowMinersBelow;
    let crew = w.drones.filter((d) => d.job?.kind === 'repair' && d.job.building === b.id).length;
    for (; crew < DRONE_REPAIR.crew; crew++) {
      let pick: Drone | undefined, best = Infinity;
      for (const d of w.drones) {
        if (d.job && !(borrow && busy < most && (d.job.kind === 'mine' || d.job.kind === 'ferry'))) continue;
        if (!inNet(w, d, b)) continue;
        const wrong = d.cargo > 0 && d.cargoType !== 'blue', stock = stocks.has(homeOf(w, d));
        if (wrong ? !stock || !!d.job : !d.cargo && !stock) continue;
        const dist = Math.hypot(d.x - c.x, d.y - c.y) + (d.job ? 1000 : 0) + (wrong ? 20 : 0);
        if (dist < best) { best = dist; pick = d; }
      }
      if (!pick) break;
      pick.prev = pick.job;
      pick.job = { kind: 'repair', building: b.id, post: false };
      pick.unloading = false;
      pick.timer = 0;
      busy++;
    }
  }
}

function stepRepair(w: World, d: Drone, job: { building: number; post: boolean }) {
  const post = getBuilding(w, job.building);
  let b = post && health(post) < 1 ? post : undefined;
  if (job.post && post) {
    // Posted here: whichever building around is worst off comes first.
    const p = centre(post);
    for (const o of w.buildings) {
      const c = centre(o);
      if (o.done && inNet(w, d, o) && health(o) < (b ? health(b) : 1) && Math.hypot(c.x - p.x, c.y - p.y) <= DRONE_REPAIR.radius) b = o;
    }
  }
  if (!b && !(job.post && post)) { d.job = d.prev; d.prev = null; d.timer = 0; return; }
  if (d.cargo && d.cargoType !== 'blue') { unload(w, d, undefined, true); return; }
  if (!d.cargo && d.timer <= 0) {
    const c = centre(b ?? post!), from = nearest(w, c.x, c.y, (o) => canTake(o, 'blue') && inNet(w, d, o));
    if (!from) {
      d.status = 'no-ore';
      if (!job.post) { d.job = d.prev; d.prev = null; }
      return;
    }
    d.status = 'supplying';
    if (flyToBuilding(w, d, from)) pickUp(d, from, 'blue', carry(w));
    return;
  }
  if (!b) { d.status = 'standing-by'; waitAt(w, d, post!); return; }
  d.status = 'moving';
  if (!flyToBuilding(w, d, b)) return;
  d.status = 'repairing';
  // The timer counts the health points left in the ore being used.
  const kit = bonus(w).repair, max = BUILDINGS[b.type].hp;
  if (d.timer <= 0) { d.cargo--; d.timer = DRONE_REPAIR.hpPerOre * kit; }
  const n = Math.min(max - b.hp, (DRONE_REPAIR.hpPerSecond * kit) / TICKS_PER_SECOND, d.timer);
  b.hp = max - b.hp - n < 1e-6 ? max : b.hp + n;
  d.timer -= n;
}

/** Sends drones to move old contents out of depots whose type was changed. Idle ones first, then some miners. */
function dispatchClearing(w: World, ev: GameEvent[]) {
  if (w.tick % 5) return;
  for (const b of w.buildings) {
    for (const r of leftovers(b)) {
      if (roomAround(w, r, b)) continue;
      ev.push({ type: 'notice', text: `No room elsewhere: ${b.ore[r]} ${NOUN[r]} lost` });
      b.ore[r] = 0;
    }
    const trips = leftovers(b).reduce((n, r) => n + Math.ceil(b.ore[r] / carry(w)), 0);
    if (!trips) continue;
    const c = centre(b), crew = w.drones.filter((d) => d.job?.kind === 'clear' && d.job.depot === b.id).length;
    let busy = w.drones.filter((d) => d.job?.kind === 'clear').length;
    for (let need = trips - crew; need > 0; need--) {
      let pick: Drone | undefined, best = Infinity;
      for (const d of w.drones) {
        // Only those that have somewhere to take it.
        if (!inNet(w, d, b) || !roomFor(w, leftovers(b)[0], homeOf(w, d))) continue;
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
    if (job.loaded && !roomFor(w, d.cargoType, homeOf(w, d))) {
      ev.push({ type: 'notice', text: `No room elsewhere: ${d.cargo} ${NOUN[d.cargoType]} lost` });
      d.cargo = 0;
    } else unload(w, d, undefined, !job.loaded);
    return;
  }
  job.loaded = false;
  const b = getBuilding(w, job.depot), r = b && leftovers(b)[0];
  if (!b || !r || !roomFor(w, r, homeOf(w, d))) { d.job = d.prev; d.prev = null; d.timer = 0; return; }
  d.status = 'ferrying';
  if (flyToBuilding(w, d, b)) { pickUp(d, b, r, carry(w)); job.loaded = d.cargo > 0; }
}

const LOST_MAST = 'A network mast is gone. Its drones are coming back to the Core';
function stepDrone(w: World, d: Drone, ev: GameEvent[]) {
  delete d.holding;
  if (d.zone !== undefined && !zones(w).some((z) => z.id === d.zone)) {
    if (!ev.some((e) => e.type === 'notice' && e.text === LOST_MAST)) ev.push({ type: 'notice', text: LOST_MAST });
    delete d.zone;
    d.job = d.prev = null;
    d.unloading = d.gathering = false;
    d.timer = 0;
  }
  const job = d.job;
  if (!job) {
    d.status = 'idle';
    if (d.cargo) unload(w, d);
    // After building somewhere else it goes home.
    else if (!reached(w, homeOf(w, d), d.x, d.y)) { const z = zones(w).find((o) => o.id === homeOf(w, d)); if (z) { d.status = 'moving'; fly(w, d, z.x, z.y); } }
    return;
  }
  switch (job.kind) {
    case 'move':
      d.status = 'moving';
      if (fly(w, d, job.x, job.y)) d.job = null;
      return;
    case 'mine':
      // A drone never mixes ores: leftover cargo of the other kind goes to storage first.
      if (d.cargo >= carry(w) || (d.cargo && d.cargoType !== oreType(w, job.tile))) d.unloading = true;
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
    case 'repair':
      stepRepair(w, d, job);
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
    case 'haul':
      stepHaul(w, d, job.item);
      return;
    case 'ferry': {
      // Away from the Core they bring it to a station that sends it off, or to whatever else takes it.
      const to = d.zone === undefined ? getCore(w) : nearest(w, d.x, d.y, (o) => o.id !== job.from && accepts(o, d.cargo ? d.cargoType : getBuilding(w, job.from)?.holds ?? 'blue') && inNet(w, d, o));
      if (d.cargo) { unload(w, d, to); return; }
      const from = getBuilding(w, job.from);
      if (!from) { d.job = null; return; }
      // Wait for a full load rather than flying back with scraps.
      if (!to || from.ore[from.holds] < carry(w)) { d.status = 'no-ore'; waitAt(w, d, from); return; }
      d.status = 'ferrying';
      if (flyToBuilding(w, d, from)) {
        pickUp(d, from, from.holds, carry(w));
      }
    }
  }
}

/** Machines take their input at the start and hand over the result at the end, waiting while it has no room. */
/** Moves items out of a machine into the Core. */
function empty(w: World, b: Building, items: Res[]) {
  for (const r of items) { getCore(w).ore[r] += b.ore[r]; b.ore[r] = 0; }
}
function stepMachine(w: World, b: Building, ev: GameEvent[]) {
  if (b.type === 'workshop') {
    // It always works on the next part the mission asks for.
    b.part = missionOf(w)?.parts?.[w.mission!.part];
    if (!b.done || !b.part) return;
    const { needs, seconds } = PARTS[b.part];
    if (b.timer && --b.timer === 0) { partDone(w, b, b.part, ev); return; }
    if (b.timer || b.paused || needs.some(([r, n]) => b.ore[r] < n)) return;
    for (const [r, n] of needs) b.ore[r] -= n;
    b.timer = seconds * TICKS_PER_SECOND;
    return;
  }
  if (b.type === 'gate') {
    // It only counts down while it runs, so it has to be kept in one piece.
    if (b.done && b.timer && !b.off && --b.timer === 0) { w.gate = b.stage; ev.push({ type: 'stage', id: b.id, stage: b.stage! }); }
    return;
  }
  const def = BUILDINGS[b.type], recipe = recipeOf(b);
  if (def.lab && b.done) {
    if ((b.timer && --b.timer > 0) || b.paused) return;
    // What it has no use for goes back to the Core: something else is being studied now, or a belt brought too much.
    const u = current(w), missing = (r: Res) => !!u && given(w, u, r) < (u.cost[r] ?? 0);
    empty(w, b, RESOURCES.filter((r) => b.ore[r] && !missing(r)));
    const r = u && asksFor(u).filter((k) => b.ore[k] > 0).sort((p, q) => b.ore[q] - b.ore[p])[0];
    if (!r) return;
    b.ore[r]--;
    w.studied[r]++;
    const got = (w.given[u.id] ??= {});
    got[r] = (got[r] ?? 0) + 1;
    b.timer = LAB.secondsPerItem * TICKS_PER_SECOND;
    if (shareOf(w, u) >= 1) { learn(w, u); ev.push({ type: 'notice', text: `Researched: ${u.name}${current(w) ? `. Next: ${current(w)!.name}` : ''}` }); }
    return;
  }
  if (b.type === 'rig' && b.done) {
    if (b.timer && --b.timer === 0) {
      const tiles = rigTiles(w, b.x, b.y).filter((t) => oreType(w, t) === b.holds), t = tiles.sort((p, q) => w.ore[q] - w.ore[p])[0];
      if (t !== undefined) { w.ore[t]--; b.ore[b.holds]++; w.mined[b.holds]++; }
    }
    if (b.timer || b.paused || w.tick % 5) return;
    const under = underRig(w, b.x, b.y);
    if (!under) return;
    // One kind at a time: whatever there is most of, until that runs out.
    if (!rigTiles(w, b.x, b.y).some((t) => oreType(w, t) === b.holds)) b.holds = under.res;
    if (b.ore[b.holds] < def.storage[b.holds]) b.timer = digTicks(w, b);
    return;
  }
  if (!recipe || !b.done) return;
  // Clears out leftovers in games saved before machines were emptied on a change.
  empty(w, b, RESOURCES.filter((r) => r !== recipe.to && b.ore[r] && !inputsOf(b).includes(r)));
  if (b.timer && --b.timer === 0) {
    b.ore[recipe.to] += recipe.toCount;
    if (recipe.to === 'ammo') w.made += recipe.toCount;
    (w.tally ??= amounts())[recipe.to] += recipe.toCount;
  }
  // What it has started it finishes, so nothing is wasted.
  if (b.timer || b.paused || recipe.needs.some(([r, n]) => b.ore[r] < n) || b.ore[recipe.to] + recipe.toCount > def.storage[recipe.to]) return;
  for (const [r, n] of recipe.needs) b.ore[r] -= n;
  b.timer = craftTicks(w, b);
}

export function step(w: World): GameEvent[] {
  const ev: GameEvent[] = [];
  if (w.lost) return ev;
  w.tick++;

  if (w.siege) { stepSiege(w, ev); return w.lost ? ev : stepGoals(w, ev); }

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

  if (checkTasks(w)) ev.push({ type: 'notice', text: `A nest is gone, and verdanite is good for more now${current(w) ? `. Next: ${current(w)!.name}` : ': see Research'}` });
  askLabs(w);
  for (const b of w.buildings) stepMachine(w, b, ev);
  dispatchRefills(w);
  dispatchClearing(w, ev);
  dispatchRepairs(w);
  dispatchRaises(w);
  for (const d of w.drones) stepDrone(w, d, ev);
  stepItems(w, ev);
  stepBelts(w);
  stepTrains(w, ev);
  stepCombat(w, ev);

  if (w.lost) return ev;
  stepMission(w, ev);
  return stepGoals(w, ev);
}

function stepGoals(w: World, ev: GameEvent[]): GameEvent[] {
  const goals = goalsOf(w);
  while (w.objective < goals.length && goals[w.objective].progress(w) >= goals[w.objective].goal) {
    ev.push({ type: 'objective', index: w.objective });
    w.objective++;
    if (w.mission) stepMission(w, ev);
  }
  // Surviving is what wins, even if some of the guiding goals were skipped.
  if (w.finishedTick === null && won(w)) {
    w.finishedTick = w.tick;
    if (!w.siege) w.objective = goals.length;
    ev.push({ type: 'won' });
  }
  return ev;
}
