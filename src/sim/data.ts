// All balance numbers live here. Change these to tune the game; no logic needs to change.

export const TICKS_PER_SECOND = 20;
/** Tiles along each side of the story and tower defense maps, and of all other games. */
export const MAP_SIZE = 64;
export const WIDE_MAP = 128;
/** Rail World: the open game on a bigger map, with fewer, richer patches far apart, and canyons in between. */
export const RAIL_MAP = 192;
/**
 * What is different there. The map is used all the way out: a distance `out` of 1 is as far as `margin` tiles from the
 * edge of the map, whichever way that is, so farthest in the corners. Nests keep to the sides, `corner` tiles from the
 * corners. `patches` are the far ones: blue and red, each that many tiles at that richness, `apart` from each other and
 * `clear` of every nest. One lies in each corner, `prize` times as rich. The canyons lie in a ring around the
 * starting area with `passes` ways through, each far patch has one around it on the side of the Core (`round` tiles away,
 * `half` of a turn to either side), and there are more farther out.
 */
export const RAIL = {
  margin: 12,
  nests: { out: 0.94, more: 0.06, corner: 40 },
  patches: { blue: { count: 6, tiles: 36, rich: 120 }, red: { count: 4, tiles: 20, rich: 70 }, near: 54, out: 0.95, corner: 4, prize: 1.5, apart: 30, clear: 24 },
  canyons: { at: 41, passes: 4, pass: 9, round: 11, half: 0.3, far: 16 },
  hills: 24, vents: 14, rocks: 260,
  /** Waves come this many at once, after as long a wait as they would have taken one by one. So attacks are rarer and stronger, but no harder on average. */
  pack: 2,
  /** That alone would be too much for a base that is still small. So the first waves, up to `full`, are smaller: `least` of their size up to wave `until`, then more each time. */
  ease: { least: 0.5, until: 4, full: 9 },
  /** From this wave on, attacks come from two sides. */
  twoSidesFrom: 5,
};

/**
 * In the game, blue ore is called cyrium, red ore emberite and green ore verdanite.
 * Blue ore is common and pays for everything. Red ore is rare and goes into higher-level buildings.
 * Green ore lies far from the Core and goes into alloy, which everything advanced is built from.
 * Everything else is made by machines. See RECIPES.
 */
export type Res = 'blue' | 'red' | 'green' | 'plate' | 'ammo' | 'screw' | 'flux' | 'sprocket' | 'coil' | 'shell' | 'chem' | 'cell' | 'alloy' | 'circuit' | 'frame' | 'processor' | 'warhead' | 'module';
export const RESOURCES: Res[] = ['blue', 'red', 'green', 'plate', 'ammo', 'screw', 'flux', 'sprocket', 'coil', 'shell', 'chem', 'cell', 'alloy', 'circuit', 'frame', 'processor', 'warhead', 'module'];
/** What comes out of the ground. `red` in the world holds the place in this list of the ore on each tile. */
export const ORES: Res[] = ['blue', 'red', 'green'];
/** Shown from the start. The others appear once there is a use for them. */
export const BASIC: Res[] = ['blue', 'red', 'plate', 'ammo'];
/** What to call a number of something. */
export const NOUN: Record<Res, string> = {
  blue: 'cyrium', red: 'emberite', green: 'verdanite', plate: 'plates', ammo: 'ammo', screw: 'screws', flux: 'flux', sprocket: 'sprockets', coil: 'coils', shell: 'shells', chem: 'chemicals', cell: 'power cells', alloy: 'alloy', circuit: 'circuits', frame: 'frames', processor: 'processors', warhead: 'warheads', module: 'gate modules',
};
export const RES_NAMES: Record<Res, string> = {
  blue: 'Cyrium', red: 'Emberite', green: 'Verdanite', plate: 'Plate', ammo: 'Ammo', screw: 'Screw', flux: 'Flux', sprocket: 'Sprocket', coil: 'Coil', shell: 'Shell', chem: 'Chemical', cell: 'Power cell', alloy: 'Alloy', circuit: 'Circuit', frame: 'Frame', processor: 'Processor', warhead: 'Warhead', module: 'Gate module',
};
export type Amounts = Record<Res, number>;
const each = (n: number) => Object.fromEntries(RESOURCES.map((r) => [r, n])) as Amounts;
/** Fills in zero for everything not listed. */
export const amounts = (a: Partial<Amounts> = {}): Amounts => ({ ...each(0), ...a });

export const DRONE = {
  speed: 3, // tiles per second
  capacity: 4, // ore per trip
  mineSeconds: 1, // seconds per ore
  cost: 20, // blue ore
  buildSeconds: 8,
  startCount: 2,
};

export type BuildingType = 'core' | 'depot' | 'bay' | 'turret' | 'heavy' | 'pylon' | 'smelter' | 'factory' | 'lab' | 'assembler' | 'fabricator' | 'rig' | 'stop' | 'net' | SpecialTurret
  /** The end of the open game. */
  | 'gate'
  /** Only in the story. */
  | 'workshop' | PartType | 'station' | 'crystal'
  /** Only in the tower defense basin: a wall that fills one square. */
  | 'block';
/** One-off machines, put together in a workshop and then carried into place. */
export type PartType = 'drill' | 'resonator' | 'mast' | 'lens' | 'heart';
/** Turrets that have to be researched. */
export type SpecialTurret = 'mortar' | 'flame' | 'venom' | 'frost' | 'arc' | 'laser' | 'beacon' | 'rail' | 'cannon';

export interface TurretDef {
  /** What it does when it fires. See stepTurret. */
  kind: TurretKind;
  /** Items it can be loaded with, best first. */
  feeds: Res[];
  range: number; // tiles
  damage: number;
  shotsPerSecond: number;
  shotsPerOre: number; // per item loaded
  maxShots: number;
}

export interface Recipe {
  needs: [Res, number][];
  to: Res;
  toCount: number;
  seconds: number;
}
/** Everything that can be made. Which machine makes what is set by `makes` in BUILDINGS. */
export const RECIPES: Partial<Record<Res, Recipe>> = {
  plate: { needs: [['blue', 2]], to: 'plate', toCount: 1, seconds: 2 },
  screw: { needs: [['blue', 1]], to: 'screw', toCount: 2, seconds: 2 },
  flux: { needs: [['red', 1]], to: 'flux', toCount: 2, seconds: 2 },
  ammo: { needs: [['plate', 1]], to: 'ammo', toCount: 2, seconds: 2 },
  sprocket: { needs: [['plate', 1], ['screw', 1]], to: 'sprocket', toCount: 1, seconds: 2 },
  coil: { needs: [['flux', 2], ['screw', 1]], to: 'coil', toCount: 1, seconds: 2 },
  shell: { needs: [['plate', 1], ['sprocket', 1]], to: 'shell', toCount: 2, seconds: 2 },
  chem: { needs: [['flux', 1], ['blue', 1]], to: 'chem', toCount: 3, seconds: 2 },
  cell: { needs: [['coil', 1], ['sprocket', 1]], to: 'cell', toCount: 2, seconds: 2 },
  // The advanced ones have to be researched. They take longer, so it pays to run several machines side by side.
  alloy: { needs: [['green', 2], ['plate', 2]], to: 'alloy', toCount: 1, seconds: 4 },
  circuit: { needs: [['coil', 2], ['plate', 1]], to: 'circuit', toCount: 1, seconds: 4 },
  frame: { needs: [['alloy', 2], ['sprocket', 2], ['screw', 4]], to: 'frame', toCount: 1, seconds: 8 },
  processor: { needs: [['circuit', 2], ['cell', 1], ['chem', 2]], to: 'processor', toCount: 1, seconds: 8 },
  warhead: { needs: [['frame', 2], ['processor', 1], ['shell', 4]], to: 'warhead', toCount: 1, seconds: 12 },
  module: { needs: [['frame', 2], ['processor', 1], ['cell', 2]], to: 'module', toCount: 1, seconds: 10 },
};

export interface BuildingDef {
  name: string;
  w: number;
  h: number;
  cost: Amounts;
  /** How much of each ore it can hold. A depot holds only one kind at a time. */
  storage: Amounts;
  /** How many drones it adds to the drone limit. */
  droneCap: number;
  hp: number;
  buildable: boolean;
  blurb: string;
  turret?: TurretDef;
  /** A machine: what it can be set to make. The first is what it starts with. */
  makes?: Res[];
  /** Collects the items that the current research asks for. */
  lab?: boolean;
  /** A story machine. It breaks down instead of being destroyed, and runs again once it is half repaired. */
  device?: boolean;
  /** Part of the landscape: nothing attacks it. */
  neutral?: boolean;
}

/** What each special part is made from, and how long the workshop takes once it has everything. `crew` drones carry it. */
export const PARTS: Record<PartType, { needs: [Res, number][]; seconds: number; crew: number }> = {
  drill: { needs: [['plate', 30], ['screw', 30], ['flux', 20]], seconds: 15, crew: 4 },
  resonator: { needs: [['coil', 40], ['sprocket', 40], ['chem', 60]], seconds: 20, crew: 4 },
  mast: { needs: [['plate', 40], ['sprocket', 20]], seconds: 15, crew: 4 },
  lens: { needs: [['coil', 20], ['flux', 30]], seconds: 15, crew: 4 },
  heart: { needs: [['cell', 30]], seconds: 20, crew: 4 },
};
/** Heavy loads move at this many tiles a second. */
export const HAUL_SPEED = 1.5;

const NONE = amounts();
/** Machines keep a little of everything they work with. */
/** Room for finished items in a machine. */
const BUFFER = each(20);
/** Machines and labs hold ingredients for this many crafts, so that little is tied up in them. */
export const CRAFTS_HELD = 3;

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  core: { name: 'Core', w: 3, h: 3, cost: NONE, storage: { ...each(50), blue: 150 }, droneCap: 4, hp: 600, buildable: false,
    blurb: 'Builds drones, using only the cyrium stored here.' },
  depot: { name: 'Depot', w: 2, h: 2, cost: amounts({ blue: 30 }), storage: each(100), droneCap: 0, hp: 160, buildable: true,
    blurb: 'Holds 100 of one item. You can change which at any time.' },
  bay: { name: 'Drone bay', w: 2, h: 2, cost: amounts({ blue: 40, red: 10 }), storage: NONE, droneCap: 4, hp: 160, buildable: true,
    blurb: 'Raises the drone limit by 4, or by 6 once More drones is researched.' },
  turret: { name: 'Turret', w: 1, h: 1, cost: amounts({ blue: 25 }), storage: NONE, droneCap: 0, hp: 140, buildable: true,
    blurb: 'Fires fast and holds little, so keep cyrium coming. The swarm goes for turrets first.',
    turret: { kind: 'gun', feeds: ['ammo', 'blue'], range: 8, damage: 3, shotsPerSecond: 12, shotsPerOre: 8, maxShots: 64 } },
  heavy: { name: 'Heavy turret', w: 2, h: 2, cost: amounts({ blue: 50, red: 30 }), storage: NONE, droneCap: 0, hp: 320, buildable: true,
    blurb: 'Hits three times as hard as a turret, from farther away.',
    turret: { kind: 'gun', feeds: ['ammo', 'blue'], range: 11, damage: 10, shotsPerSecond: 6, shotsPerOre: 5, maxShots: 50 } },
  pylon: { name: 'Shield pylon', w: 1, h: 1, cost: amounts({ blue: 5 }), storage: NONE, droneCap: 0, hp: 350, buildable: true,
    blurb: 'Holds up a shield to the pylons it is linked with. Hits on the shield drain both.' },
  smelter: { name: 'Smelter', w: 2, h: 2, cost: amounts({ blue: 40, red: 10 }), storage: BUFFER, droneCap: 0, hp: 200, buildable: true,
    blurb: 'Refines ore. Choose plates or screws from cyrium, or flux from emberite.', makes: ['plate', 'screw', 'flux'] },
  factory: { name: 'Ammo factory', w: 3, h: 2, cost: amounts({ blue: 50, red: 20 }), storage: BUFFER, droneCap: 0, hp: 240, buildable: true,
    blurb: 'Turns a plate into 2 ammo. Ammo hits twice as hard as raw ore.', makes: ['ammo'] },
  lab: { name: 'Research lab', w: 2, h: 2, cost: amounts({ blue: 40, red: 5 }), storage: BUFFER, droneCap: 0, hp: 200, buildable: true,
    blurb: 'Collects the items your research needs. More labs work faster.', lab: true },
  assembler: { name: 'Assembler', w: 3, h: 3, cost: amounts({ blue: 50, plate: 10 }), storage: BUFFER, droneCap: 0, hp: 260, buildable: true,
    blurb: 'Combines two items into a better one. Bring both in on one belt or two.', makes: ['sprocket', 'coil', 'shell', 'chem', 'cell', 'alloy', 'circuit'] },
  fabricator: { name: 'Fabricator', w: 4, h: 3, cost: amounts({ blue: 80, plate: 20, circuit: 10 }), storage: BUFFER, droneCap: 0, hp: 360, buildable: true,
    blurb: 'Builds the most advanced items, out of three others each. Slow, so build several.', makes: ['frame', 'processor', 'warhead', 'module'] },
  rig: { name: 'Mining rig', w: 3, h: 3, cost: amounts({ blue: 60, plate: 20, sprocket: 10 }), storage: BUFFER, droneCap: 0, hp: 260, buildable: true,
    blurb: 'Stands on ore and digs up everything under and right beside it. Lead a belt out of it.' },
  stop: { name: 'Train station', w: 3, h: 4, cost: amounts({ blue: 40, plate: 20, sprocket: 10 }), storage: each(300), droneCap: 0, hp: 400, buildable: true,
    blurb: 'Track leaves from its short ends. A train takes whatever you choose here to the other station.' },
  net: { name: 'Network mast', w: 2, h: 2, cost: amounts({ blue: 30, red: 10 }), storage: NONE, droneCap: 0, hp: 300, buildable: true,
    blurb: 'Drones can work around it, once you send some here to stay.' },
  mortar: { name: 'Mortar', w: 2, h: 2, cost: amounts({ blue: 50, plate: 15 }), storage: NONE, droneCap: 0, hp: 240, buildable: true,
    blurb: 'Lobs shells that hurt everything where they land. Cannot hit anything close.',
    turret: { kind: 'mortar', feeds: ['shell'], range: 14, damage: 20, shotsPerSecond: 0.5, shotsPerOre: 2, maxShots: 12 } },
  flame: { name: 'Flamethrower', w: 1, h: 1, cost: amounts({ blue: 30, red: 10 }), storage: NONE, droneCap: 0, hp: 200, buildable: true,
    blurb: 'Short reach. Sets the swarm and the ground on fire. Fire melts ice, and blows up anything poisoned.',
    turret: { kind: 'flame', feeds: ['chem'], range: 4.5, damage: 2, shotsPerSecond: 5, shotsPerOre: 10, maxShots: 60 } },
  venom: { name: 'Venom turret', w: 1, h: 1, cost: amounts({ blue: 30, red: 10, plate: 5 }), storage: NONE, droneCap: 0, hp: 140, buildable: true,
    blurb: 'Poisons slowly but surely. When a poisoned creature dies, the poison jumps to the ones beside it.',
    turret: { kind: 'venom', feeds: ['chem'], range: 9, damage: 1, shotsPerSecond: 1.25, shotsPerOre: 4, maxShots: 24 } },
  frost: { name: 'Cryo turret', w: 1, h: 1, cost: amounts({ blue: 40, red: 5 }), storage: NONE, droneCap: 0, hp: 180, buildable: true,
    blurb: 'Chills everything around it. Chilled creatures walk and bite half as fast, and lightning hits them twice as hard.',
    turret: { kind: 'frost', feeds: ['coil'], range: 5.5, damage: 1, shotsPerSecond: 1, shotsPerOre: 6, maxShots: 24 } },
  arc: { name: 'Tesla coil', w: 1, h: 1, cost: amounts({ blue: 40, red: 10, plate: 10 }), storage: NONE, droneCap: 0, hp: 160, buildable: true,
    blurb: 'Lightning that jumps from one creature to the next. Twice as strong against chilled ones.',
    turret: { kind: 'arc', feeds: ['coil'], range: 8, damage: 14, shotsPerSecond: 1.25, shotsPerOre: 4, maxShots: 24 } },
  laser: { name: 'Laser', w: 2, h: 2, cost: amounts({ blue: 60, red: 30, plate: 20 }), storage: NONE, droneCap: 0, hp: 260, buildable: true,
    blurb: 'A beam that burns through everything in a straight line.',
    turret: { kind: 'laser', feeds: ['cell'], range: 12, damage: 3, shotsPerSecond: 10, shotsPerOre: 16, maxShots: 96 } },
  beacon: { name: 'Marking beacon', w: 1, h: 1, cost: amounts({ blue: 40, red: 10, plate: 10 }), storage: NONE, droneCap: 0, hp: 160, buildable: true,
    blurb: 'Marks everything around it. Marked creatures take 50% more damage from everything.',
    turret: { kind: 'beacon', feeds: ['cell'], range: 8, damage: 0, shotsPerSecond: 0.5, shotsPerOre: 10, maxShots: 20 } },
  rail: { name: 'Railgun', w: 2, h: 2, cost: amounts({ blue: 80, alloy: 20, frame: 5, processor: 5 }), storage: NONE, droneCap: 0, hp: 320, buildable: true,
    blurb: 'Fires a slug of alloy through everything in a very long line. Nothing hits harder.',
    turret: { kind: 'rail', feeds: ['alloy'], range: 17, damage: 150, shotsPerSecond: 0.5, shotsPerOre: 4, maxShots: 20 } },
  cannon: { name: 'Siege cannon', w: 3, h: 3, cost: amounts({ blue: 120, plate: 60, circuit: 20, processor: 10 }), storage: NONE, droneCap: 0, hp: 500, buildable: true,
    blurb: 'Fires warheads at nests from very far away. It ignores everything else.',
    turret: { kind: 'cannon', feeds: ['warhead'], range: 40, damage: 1000, shotsPerSecond: 0.125, shotsPerOre: 1, maxShots: 4 } },
  gate: { name: 'The Gate', w: 5, h: 5, cost: amounts({ blue: 200, plate: 100, alloy: 50 }), storage: BUFFER, droneCap: 0, hp: 3000, buildable: true, device: true,
    blurb: 'The way home. Built up in four stages, each needing hundreds of items. Leave room for belts, and for turrets around it.' },
  workshop: { name: 'Workshop', w: 3, h: 3, cost: amounts({ blue: 60, plate: 10 }), storage: BUFFER, droneCap: 0, hp: 400, buildable: true,
    blurb: 'Puts together the special part for this mission. Bring the items by belt, or send drones to it.' },
  drill: { name: 'Drill', w: 2, h: 2, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, device: true, blurb: 'Cuts through bedrock, very loudly.' },
  resonator: { name: 'Resonator', w: 2, h: 2, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, device: true, blurb: 'Hums back at the crystal. Mining nearby drowns it out.' },
  mast: { name: 'Beacon mast', w: 2, h: 2, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, device: true, blurb: 'The first piece of the landing beacon.' },
  lens: { name: 'Beacon lens', w: 2, h: 2, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, device: true, blurb: 'The second piece of the landing beacon.' },
  heart: { name: 'Beacon heart', w: 2, h: 2, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, device: true, blurb: 'The last piece of the landing beacon.' },
  station: { name: 'Survey station', w: 2, h: 2, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, neutral: true, blurb: 'Left behind by Dr Roe’s survey team.' },
  block: { name: 'Wall', w: 1, h: 1, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: true, blurb: 'Creatures have to walk around it.' },
  crystal: { name: 'Singing crystal', w: 3, h: 3, cost: NONE, storage: NONE, droneCap: 0, hp: 500, buildable: false, neutral: true, blurb: 'Far too big to mine. It hums.' },
};

/** Multiplies the ore in every tile on the map. */
export const ORE_RICHNESS = 2;
export const START_ORE = 40;
/** Share of the cost returned when a finished building is removed. Unfinished sites return everything. */
export const DEMOLISH_REFUND = 0.5;
/** When a tile runs dry, a miner looks this many tiles around it for another. */
export const MINE_SEARCH_RADIUS = 3;

/** Real ammo against raw ore. Damage left over after a kill carries on into the next enemy behind. */
export const AMMO = { damage: 2, carryRadius: 1.5 };

/** What the special turrets do. Times are in seconds, distances in tiles. */
export const EFFECTS = {
  mortar: { flight: 1, blast: 1.6, closest: 3.5 },
  /** `spread` is half the width of the flame, in radians. Ground keeps burning for `groundSeconds`. */
  flame: { spread: 0.6, seconds: 3, perSecond: 6, groundSeconds: 3, groundReach: 0.8, groundMost: 60 },
  venom: { splash: 1, seconds: 7, perSecond: 4.5, jump: 1.5 },
  chill: { seconds: 2, pace: 0.5 },
  arc: { jumps: 5, reach: 3, keeps: 0.85, chilled: 2 },
  mark: { seconds: 3, damage: 1.5 },
  laser: { width: 0.45 },
  rail: { width: 0.6 },
  /** A warhead: seconds in the air, how wide the blast is, and how close is too close. */
  cannon: { flight: 3, blast: 4, closest: 12 },
  /** Fire on a poisoned creature uses up the poison in one blast. */
  toxicBlast: { damage: 20, reach: 1.5 },
};

/** The farthest apart two linked pylons can be, in tiles, at any angle. */
export const SHIELD = { maxSpan: 8 };

/**
 * Finished machines can be upgraded one by one, once that is researched. Drones bring the components, and it keeps
 * working meanwhile. `speed` is what a Mark 1, 2 and 3 machine does compared with a new one.
 */
export const MARKS: { speed: number[]; cost: Partial<Record<BuildingType, Partial<Amounts>[]>> } = {
  speed: [1, 2, 3],
  cost: {
    smelter: [{ screw: 10, sprocket: 5 }, { frame: 2, processor: 1 }],
    factory: [{ plate: 10, sprocket: 5 }, { frame: 2, processor: 1 }],
    assembler: [{ sprocket: 10, coil: 10 }, { frame: 3, processor: 2 }],
    rig: [{ plate: 10, sprocket: 10 }, { frame: 3, processor: 1 }],
    fabricator: [{ sprocket: 20, circuit: 10 }, { frame: 5, processor: 5 }],
  },
};

/** The lie of the land on wide maps. High ground is as good as a wall: the swarm can't climb it, and nothing but track can be built on it. */
export const LAND = {
  /** How much faster a machine works that stands on a heat vent. */
  vent: 1.5,
};
/** Nests hatch guards while something of yours stands within `wakes` tiles, or while they are under fire. Verdanite that close can't be mined until they are gone. Each one gone takes `share` off every wave. */
export const NEST = { count: 5, wakes: 14, everySeconds: 3, guards: 8, mendsPerSecond: 25, share: 0.12 };

/**
 * The Gate, the long goal of the open game. Every stage takes a delivery, then has to be powered up: for `seconds`
 * the swarm comes from every side at once, with `force` times the next wave. While it is broken down, no time counts.
 */
export const GATE: { seconds: number; stages: { name: string; needs: [Res, number][]; force: number; gives: string }[] } = {
  seconds: 90,
  stages: [
    { name: 'Foundation', needs: [['plate', 300], ['sprocket', 200], ['alloy', 300]], force: 1, gives: 'you can have 6 more drones' },
    { name: 'Ring', needs: [['alloy', 400], ['coil', 200], ['frame', 200]], force: 1.5, gives: 'every machine works 25% faster' },
    { name: 'Mind', needs: [['circuit', 200], ['cell', 200], ['processor', 100]], force: 2, gives: 'every shot does 25% more damage' },
    { name: 'Heart', needs: [['module', 200]], force: 3, gives: 'the Gate opens' },
  ],
};

/** Building sites are flimsy until they are finished. */
export const SITE_HEALTH = 0.15;

/** A supply drone also looks after turrets this close to the one it was sent to. */
export const SUPPLY_RADIUS = 8;

/** Automatic loading: drones top up any turret below this share, and leave mining for ones below the second. */
export const AUTO_LOAD = { topUpBelow: 0.8, borrowMinersBelow: 0.6, maxShareOfDrones: 0.5 };

/** A mining rig reaches this many tiles past its edges, and digs one ore in this many seconds. */
/** How many drone bays there can be before any research. */
export const FIRST_BAYS = 4;
export const RIG = { reach: 1, seconds: 1 };

export const BELT = {
  speed: 2, // tiles per second
  gap: 0.5, // tiles between items, so a full belt carries speed / gap = 4 ore per second
  cost: 1, // blue ore per tile
  bridge: 4, // blue ore per tile of a bridge over another belt
  hp: 24,
};

/** Drone networks: how far those of the Core and of a mast reach, in tiles, and how close a mast may stand to another one, and to the Core. */
export const NETWORK = { core: 26, mast: 16, apart: 12, off: 18 };

/**
 * Trains. Track costs plates for each tile, more of them where it needs a bridge. A train is a carriage with a locomotive at
 * each end, and a `plough` sticks out in front of those. The locomotive in front folds from the length `engine` to `folded` to fit into a station. It pulls out once
 * `worth` items are ready at either end, or after `patience` seconds with any at all. Above the speed `rams` it hurts whatever
 * stands on the track, by `ram` a tick for each tile of its length. `clear` is the room it leaves on each side of a crossing.
 */
export const TRAIN = { track: 0.5, bridge: 1, shortest: 8, holds: 150, engine: 2.6, folded: 1, plough: 0.4, carriage: 2.4, gap: 0.15, clear: 0.9, speed: 8, gain: 3, wait: 3, worth: 50, patience: 12, rams: 2, ram: 8 };

export type EnemyType =
  | 'crawler' | 'runner' | 'splitter' | 'brute' | 'beetle' | 'spitter' | 'breaker' | 'raider' | 'bloater' | 'burrower' | 'brood'
  /** Never sent by themselves: what is left of a splitter, and what a brood mother lays. */
  | 'splitling' | 'hatchling'
  /** Where waves come from on wide maps. It never moves. */
  | 'nest'
  /** Only in the harder versions of the story. */
  | 'ironback'
  /** Only in tower defense: the mini boss that carries the swarm heart. */
  | 'warden';

export interface EnemyDef {
  name: string;
  text: string;
  hp: number;
  speed: number; // tiles per second
  damage: number; // per bite
  size: number; // 1 is an ordinary crawler
  /** The first wave it can be part of. Without this, it is never sent by itself. */
  from?: number;
  /** How many crawlers one of these takes the place of in a wave. */
  worth: number;
  /** Taken off every direct hit, though a fifth always gets through. Fire, poison and lasers ignore it. */
  armour?: number;
  /** What bullets do to it, and what everything else does, compared with usual. */
  hide?: { bullets: number; others: number };
  /** Goes for its own goal and cannot be drawn away by turrets. */
  stubborn?: boolean;
}
export const ENEMIES: Record<EnemyType, EnemyDef> = {
  crawler: { name: 'Crawler', text: 'The ordinary one. Goes for turrets first.', hp: 30, speed: 2, damage: 3, size: 1, from: 1, worth: 1 },
  runner: { name: 'Runner', text: 'Fast and frail. Gets through while slow turrets are still aiming.', hp: 14, speed: 3.8, damage: 2, size: 0.75, from: 2, worth: 0.5 },
  splitter: { name: 'Splitter', text: 'Breaks into three when killed. The three share its health between them.', hp: 30, speed: 1.7, damage: 4, size: 1.3, from: 3, worth: 1.6 },
  brute: { name: 'Brute', text: 'Huge and slow, with bites that wreck a turret in seconds.', hp: 260, speed: 1.1, damage: 14, size: 2, from: 4, worth: 5 },
  beetle: { name: 'Armoured beetle', text: 'Shrugs off small bullets. Use heavy turrets, lasers, fire or poison.', hp: 70, speed: 1.6, damage: 5, size: 1.3, from: 5, worth: 2.2, armour: 4 },
  spitter: { name: 'Spitter', text: 'Spits acid over walls from just outside the reach of a basic turret. Charges when it runs out.', hp: 30, speed: 1.8, damage: 3, size: 1.1, from: 6, worth: 2 },
  breaker: { name: 'Pylon breaker', text: 'Runs straight at your shield pylons and ignores everything else.', hp: 70, speed: 2.4, damage: 9, size: 1.3, from: 7, worth: 2, stubborn: true },
  raider: { name: 'Belt raider', text: 'Eats items off your belts, then chews through the belt itself.', hp: 25, speed: 2.6, damage: 3, size: 0.9, from: 7, worth: 0.8, stubborn: true },
  bloater: { name: 'Bloater', text: 'Bursts into goo when it dies. Turrets in the goo fire at half speed.', hp: 80, speed: 1.3, damage: 3, size: 1.6, from: 8, worth: 2 },
  burrower: { name: 'Burrower', text: 'Tunnels under shield walls. Nothing can hit it down there.', hp: 45, speed: 1.8, damage: 5, size: 1.1, from: 9, worth: 1.5, stubborn: true },
  brood: { name: 'Brood mother', text: 'Waits out of reach and lays ten young, then comes in herself.', hp: 200, speed: 1, damage: 8, size: 2, from: 10, worth: 6 },
  splitling: { name: 'Splitling', text: '', hp: 10, speed: 2.8, damage: 2, size: 0.6, worth: 0.3 },
  ironback: { name: 'Ironback', text: 'Bullets bounce off, from turrets and heavy turrets alike. Fire, poison, lightning, shells and lasers all go right through.', hp: 400, speed: 1.5, damage: 12, size: 1.7, worth: 4, hide: { bullets: 0.02, others: 3 } },
  warden: { name: 'Hive warden', text: 'Carries the swarm heart. Kill it to win the heart.', hp: 700, speed: 1, damage: 20, size: 2.4, worth: 6 },
  hatchling: { name: 'Hatchling', text: '', hp: 12, speed: 2.4, damage: 2, size: 0.6, worth: 0.5 },
  nest: { name: 'Nest', text: 'Waves come from here. Verdanite inside its pink circle can’t be mined while it stands, and building there wakes its guards. Destroy it and every wave gets smaller.', hp: 6000, speed: 0, damage: 0, size: 4, worth: 20, stubborn: true },
};
/** The ones that can be sent in waves, in the order they first appear. */
export const ENEMY_TYPES = (Object.keys(ENEMIES) as EnemyType[]).filter((t) => ENEMIES[t].from);

/** Times are in seconds, distances in tiles. */
export const ENEMY = {
  biteSeconds: 1,
  splitsInto: 3,
  spit: { reach: 8, everySeconds: 2, times: 6 },
  goo: { reach: 2.2, seconds: 8, slows: 0.5 },
  /** Raiders swallow an item this often, and bite the belt after so many. */
  raid: { everySeconds: 0.5, items: 10 },
  /** A burrower digs when a shield is this many steps ahead, and stays down for a moment after passing it. */
  burrow: { ahead: 3, seconds: 1.2 },
  brood: { waitsAt: 15, young: 10, everySeconds: 2.5 },
};

export const WAVES = {
  firstSeconds: 300,
  everySeconds: 75,
  /** Survive this many to win. Waves keep coming afterwards. */
  goal: 10,
  size: (wave: number) => Math.round(2 + 2 * wave + 0.75 * wave * wave),
  /** The share of a wave made up of special creatures, and how many kinds there can be at once. */
  special: 0.5,
  kinds: 3,
  /** The open game goes on for hours, so once `goal` waves are beaten they grow by the same amount each time, and leave more time in between. */
  later: { more: 5, everySeconds: 120 },
  /** Outside the story: ironbacks, which no bullet hurts, come from wave `from` on, announced `notice` waves ahead. `more` are added each wave, on top of the rest. */
  iron: { from: 20, notice: 5, first: 3, more: 0.5 },
  /** From this wave on, attacks come from two sides. */
  twoSidesFrom: 6,
};

/**
 * Drones repair with blue ore. Idle ones look after anything damaged, and miners are borrowed for what is worse off.
 * A drone posted at a building looks after everything within `radius` of it.
 */
export const DRONE_REPAIR = { hpPerSecond: 15, hpPerOre: 60, idleBelow: 0.95, borrowMinersBelow: 0.6, maxShareOfDrones: 0.34, crew: 3, radius: 9 };

/** Damaged buildings mend by themselves once nothing has hit them for a while. */
export const REPAIR = { delaySeconds: 10, hpPerSecond: 3 };

/**
 * What the swarm goes for. The number is how many extra tiles it will walk past that
 * kind of building to reach something it likes better, so 0 is the top of the list.
 * Production comes right after turrets, because losing it hurts most. Pylons are never wanted for themselves.
 */
export const SWARM = {
  reluctance: { block: 0, turret: 0, heavy: 0, mortar: 0, flame: 0, venom: 0, frost: 0, arc: 0, laser: 0, beacon: 0, rail: 0, cannon: 0, gate: 24, smelter: 6, factory: 6, assembler: 6, fabricator: 6, rig: 6, lab: 9, bay: 12, depot: 16, stop: 12, net: 14, core: 24, pylon: 60, workshop: 6, drill: 3, resonator: 3, mast: 3, lens: 3, heart: 3, station: 500, crystal: 500 } satisfies Record<BuildingType, number>,
  /** Unfinished sites are poor bait, whatever they will become. */
  site: 30,
  belt: 36,
  /** Chewing through a building that is in the way counts as this many tiles of walking. */
  breakThrough: 20,
  /** When one is shot, others this close join it in going for the turret. */
  rallyRadius: 5,
};

// ---- Tower defense ----

/** Everything about the difficulty and the money, in one place. */
export const SIEGE = {
  lives: 20, cash: 160, waves: 30, heartAfter: 15, firstSeconds: 40, everySeconds: 32,
  /** Share of the price returned when a turret is sold. */
  refund: 0.75,
  /** Credits for a creature worth one crawler, for beating a wave, and for each second a wave is called early. */
  kill: 4, beaten: (wave: number) => 15 + 3 * wave, early: 1,
  /** How many crawlers' worth of creatures come, and how much tougher they are than usual. */
  size: (wave: number) => 6 + 2.4 * wave,
  tough: (wave: number, growth: number) => 1.1 * growth ** (wave - 1),
};
/** What turrets cost here, in the order of the build menu, and what they do in this kind of game. */
export const TOWERS: Partial<Record<BuildingType, { cost: number; text: string }>> = {
  turret: { cost: 50, text: 'Cheap and quick. Good against ordinary crawlers.' },
  heavy: { cost: 120, text: 'Hits hard from far away. Beetles and brutes shrug off bullets.' },
  frost: { cost: 90, text: 'Sends out a pulse that halves the speed of everything around it for a while.' },
  venom: { cost: 90, text: 'Poison ignores armour, and jumps to others when its victim dies.' },
  flame: { cost: 100, text: 'Short reach. Sets the lane on fire. Best right beside a narrow stretch.' },
  mortar: { cost: 150, text: 'Shells that hurt a whole crowd and leave the ground quaking. Best where a lane narrows. Cannot hit anything close.' },
  arc: { cost: 170, text: 'Lightning that jumps along the line. Twice as strong against chilled creatures.' },
  beacon: { cost: 150, text: 'Everything around it takes 50% more damage from all your turrets.' },
  laser: { cost: 320, text: 'Burns through everything in a straight line. Put it where it looks along a lane.' },
};
/** The basin: what a wall costs, and squares that make the turret on them better. */
export const WALL = { cost: 2, text: 'Creatures walk around it. Drag to build a row. A turret can take its place later.' };
/** What something costs in tower defense, if it can be bought there at all. */
export const wareOf = (type: BuildingType) => TOWERS[type] ?? (type === 'block' ? WALL : undefined);
export type SpotKind = 'range' | 'power' | 'rate' | 'learn';
export const SPOTS: Record<SpotKind, { name: string; gain: number; short: string; text: string }> = {
  range: { name: 'Lookout', gain: 0.5, short: 'RANGE +50%', text: '50% more range' },
  power: { name: 'Hot vein', gain: 0.25, short: 'DAMAGE +25%', text: '25% more damage' },
  rate: { name: 'Power vent', gain: 0.25, short: 'FIRE RATE +25%', text: '25% faster fire' },
  learn: { name: 'Proving ground', gain: 1, short: 'KILLS x2', text: 'every kill counts twice towards upgrades' },
};
/** The colour of each pair of portals. */
export const PORTALS = ['#4a86ff', '#ff8c1a', '#ff4fd8'];
export const SPOT_KINDS = Object.keys(SPOTS) as SpotKind[];
/** The basin is a trial: a set number of waves runs through the maze at speed, and none of them can be stopped. Whatever is killed
 * comes straight back to life where it stood and runs on, so what counts is how long the turrets get to shoot. */
export const BASIN = {
  cash: 220, waves: 20, firstSeconds: 90, pause: 25, growth: 1.12,
  /** How much tougher everything is than in the lanes, what a kill worth one crawler pays, and what comes in with every wave however few it kills. */
  tough: 1.2, pays: 0.9, wage: (wave: number) => 60 + 12 * wave,
  /** In tiles a second: everything is quick here, and the usually quick ones a little quicker. */
  speed: (usual: number) => 9 + 1.8 * usual,
  /** How long a whole wave takes to come out, in seconds, and the longest gap between two creatures, in ticks. */
  pours: 7.5, gap: 9,
  /** Points for a kill, on top of one for each point of damage. */
  kill: 50,
};
/** What a score in the basin is worth. */
export const medalFor = (score: number): string | undefined => MEDALS.filter((m) => score >= m.score).pop()?.name;
/** Points, short enough for a phone. */
export const points = (n: number) => (n < 1e6 ? n.toLocaleString('en') : `${(n / 1e6).toFixed(2)} million`);
export const MEDALS = [
  { name: 'Bronze', score: 90e3 }, { name: 'Silver', score: 210e3 }, { name: 'Gold', score: 480e3 }, { name: 'Platinum', score: 1.2e6 }, { name: 'Diamond', score: 3e6 },
];
/** Tower defense: which of the creatures in range a turret goes for. The first is the default. */
export type Aim = 'first' | 'last' | 'strong' | 'weak' | 'fast' | 'slow';
export const AIMS: Record<Aim, string> = { first: 'Most progressed', last: 'Least progressed', strong: 'Highest health', weak: 'Lowest health', fast: 'Fastest', slow: 'Slowest' };
/** Turrets that hit everything around them have nothing to choose. */
export const canAim = (type: BuildingType) => !!TOWERS[type] && type !== 'frost' && type !== 'beacon';
export const TOWER_TYPES = Object.keys(TOWERS) as BuildingType[];

export type TurretKind = 'gun' | SpecialTurret;
/** What a turret does its harm with. */
export type HarmKind = TurretKind;
/** Tower defense: what works well against each creature, and what hardly does. Everything else does its usual damage. */
export const MATCH = { weak: 1.7, resists: 0.4 };
export const FOES: Partial<Record<EnemyType, { weak?: HarmKind; resists?: HarmKind }>> = {
  runner: { weak: 'arc', resists: 'mortar' },
  splitter: { weak: 'mortar' },
  beetle: { weak: 'venom', resists: 'gun' },
  brute: { weak: 'laser', resists: 'gun' },
  bloater: { weak: 'flame', resists: 'venom' },
  brood: { weak: 'venom', resists: 'laser' },
};
export const HARM_NAMES: Record<HarmKind, string> = { gun: 'bullets', mortar: 'shells', flame: 'fire', venom: 'poison', frost: 'cold', arc: 'lightning', laser: 'lasers', rail: 'slugs', cannon: 'warheads', beacon: 'marks' };

/** Cryo turrets in tower defense: seconds between pulses, how long each slows, and how long a creature then cannot be slowed again, so that a row of them never stops a lane for good. */
export const COLD = { every: 6, seconds: 4, rest: 2 };

/** The patch of quaking ground a mortar shell leaves behind in tower defense. It hurts whatever walks over it. */
export const QUAKE = { seconds: 3, reach: 1.6, perSecond: 4 };

/** Turrets earn a rank with every so many kills, and the player picks what each one improves. */
export type Upgrade3 = 'power' | 'rate' | 'range';
/** Each rank takes far more kills than the last, and gives more. Range and marks gain half as much, because they are worth more. Cold only gains a little speed taken away, or a lane would stand still. */
export const RANKS = { kills: [50, 200, 500, 1000], gain: [0.1, 0.2, 0.3, 0.4], half: 0.5, cold: [0.02, 0.03, 0.04, 0.05] };
/** What can be improved at a turret's next rank, counted from 0. A cryo turret or a beacon gains nothing from working faster. */
export const upgradesFor = (type: BuildingType, rank = 0): { id: Upgrade3; text: string }[] => {
  const kind = BUILDINGS[type].turret!.kind, full = Math.round((RANKS.gain[rank] ?? 0) * 100), half = Math.round(full * RANKS.half);
  return [
    { id: 'power' as const, text: kind === 'frost' ? `Slowing +${Math.round((RANKS.cold[rank] ?? 0) * 100)}%` : kind === 'beacon' ? `Mark +${half}%` : `Damage +${full}%` },
    ...(kind === 'frost' || kind === 'beacon' ? [] : [{ id: 'rate' as const, text: `Fire rate +${full}%` }]),
    { id: 'range' as const, text: `Range +${half}%` },
  ];
};

/** The shop. Goods are paid for in credits, help every turret, and can be bought again at a higher price. */
export type GoodId = 'damage' | 'rate' | 'range' | 'bounty';
export const GOODS: Record<GoodId, { name: string; text: string; cost: number }> = {
  damage: { name: 'Sharper rounds', text: 'All turrets do 10% more damage', cost: 200 },
  rate: { name: 'Faster loaders', text: 'All turrets fire 10% faster', cost: 200 },
  range: { name: 'Better optics', text: 'All turrets reach 10% farther', cost: 160 },
  bounty: { name: 'Salvage crews', text: 'Kills pay 10% more', cost: 120 },
};
export const SHOP = { most: 5, step: 0.1, dearer: 1.5 };
/** The one big choice, paid for with the swarm heart. Each gives a lot and takes something away. */
export type RelicId = 'longshot' | 'overdrive' | 'siege' | 'toxic' | 'bonds' | 'freeze' | 'finish' | 'stand' | 'hunter' | 'march';
/** What each does, in the numbers the texts below give. */
export const RELIC = {
  far: 2, weak: 0.75, fast: 1.75, near: 0.85, less: 3, times: 2.2, toxic: 1.25, pay: 1.6, dear: 1.5, brittle: 1.6, brief: 1,
  hurt: 0.4, finish: 2, fresh: 0.9, perLife: 0.06, lives: 5, big: 1.6, small: 0.85, march: 0.75, tough: 1.05,
};
/** How many of them a game offers. */
export const OFFER = 4;
export const RELICS: Record<RelicId, { name: string; gain: string; loss: string }> = {
  longshot: { name: 'Far sight', gain: 'All turrets reach twice as far', loss: 'They do 25% less damage' },
  overdrive: { name: 'Overdrive', gain: 'All turrets fire 75% faster', loss: 'They reach 15% less far' },
  siege: { name: 'Heavy charges', gain: 'What is left of each shot does 2.2 times the damage', loss: 'Every shot first loses 3 damage. Bad for fast little guns, great for big ones' },
  toxic: { name: 'Toxic payload', gain: 'All damage becomes poison: 25% stronger, and it ignores armour', loss: 'Bloaters shrug it off, and no weakness but poison counts' },
  bonds: { name: 'War bonds', gain: 'Kills pay 60% more', loss: 'Upgrades in the shop cost half as much again' },
  freeze: { name: 'Brittle ice', gain: 'Slowed creatures take 60% more damage', loss: 'Cryo turrets slow for 1 second less' },
  finish: { name: 'No survivors', gain: 'Creatures below 40% health take double damage', loss: 'Healthier ones take 10% less' },
  stand: { name: 'Last stand', gain: 'All damage rises 6% for every life you have lost', loss: 'You lose 5 lives now' },
  hunter: { name: 'Big game', gain: 'Brutes, beetles, bloaters and brood mothers take 60% more damage', loss: 'Everything smaller takes 15% less' },
  march: { name: 'Heavy air', gain: 'All creatures walk 25% slower', loss: 'New ones have 5% more health' },
};
/** What Big game counts as big. */
export const BIG: EnemyType[] = ['brute', 'beetle', 'bloater', 'brood'];

// ---- Difficulty of the story ----

export type Hard = 'beginner' | 'veteran' | 'nightmare';
/** `more`: how many creatures come, compared with the beginner's game. Ironbacks only come where it is set. */
export const HARD: Record<Hard, { name: string; text: string; more: number; ironbacks: boolean }> = {
  beginner: { name: 'Beginner', text: 'Learn the game at an easy pace.', more: 1, ironbacks: false },
  veteran: { name: 'Veteran', text: '20% more creatures, and ironbacks in the later missions, which shrug off bullets.', more: 1.2, ironbacks: true },
  nightmare: { name: 'Nightmare', text: '50% more creatures, and even more ironbacks. It may not be possible.', more: 1.5, ironbacks: true },
};
export const HARDS = Object.keys(HARD) as Hard[];

/** How many tiles a building takes up, across and down. One that was turned lies the other way. */
export const footprint = (b: { type: BuildingType; turned?: boolean }): { w: number; h: number } => {
  const d = BUILDINGS[b.type];
  return b.turned ? { w: d.h, h: d.w } : d;
};
/** Turning only makes a difference to a building that is longer one way. */
export const canTurn = (type: BuildingType) => BUILDINGS[type].w !== BUILDINGS[type].h;
