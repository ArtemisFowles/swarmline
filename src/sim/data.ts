// All balance numbers live here. Change these to tune the game; no logic needs to change.

export const TICKS_PER_SECOND = 20;
export const MAP_SIZE = 64;

/**
 * Blue ore is common and pays for everything. Red ore is rare and goes into higher-level buildings.
 * Plates and ammo are made by machines.
 */
export type Res = 'blue' | 'red' | 'plate' | 'ammo';
export const RESOURCES: Res[] = ['blue', 'red', 'plate', 'ammo'];
export const RES_NAMES: Record<Res, string> = { blue: 'Blue', red: 'Red', plate: 'Plate', ammo: 'Ammo' };
export type Amounts = Record<Res, number>;
/** Fills in zero for everything not listed. */
export const amounts = (a: Partial<Amounts> = {}): Amounts => ({ blue: 0, red: 0, plate: 0, ammo: 0, ...a });

export const DRONE = {
  speed: 3, // tiles per second
  capacity: 4, // ore per trip
  mineSeconds: 1, // seconds per ore
  cost: 20, // blue ore
  buildSeconds: 8,
  startCount: 2,
};

export type BuildingType = 'core' | 'depot' | 'bay' | 'turret' | 'heavy' | 'pylon' | 'smelter' | 'factory' | 'lab';

export interface TurretDef {
  range: number; // tiles
  damage: number;
  shotsPerSecond: number;
  shotsPerOre: number; // per blue ore or per ammo
  maxShots: number;
}

export interface Recipe {
  from: Res;
  fromCount: number;
  to: Res;
  toCount: number;
  seconds: number;
}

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
  recipe?: Recipe;
  /** Eats items for research points. */
  lab?: boolean;
}

const NONE = amounts();

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  core: { name: 'Core', w: 3, h: 3, cost: NONE, storage: { blue: 150, red: 50, plate: 50, ammo: 50 }, droneCap: 4, hp: 600, buildable: false,
    blurb: 'Builds drones, using only the blue ore stored here.' },
  depot: { name: 'Depot', w: 2, h: 2, cost: amounts({ blue: 30 }), storage: { blue: 100, red: 100, plate: 100, ammo: 100 }, droneCap: 0, hp: 160, buildable: true,
    blurb: 'Holds 100 of one item. You can change which at any time.' },
  bay: { name: 'Drone bay', w: 2, h: 2, cost: amounts({ blue: 40, red: 10 }), storage: NONE, droneCap: 4, hp: 160, buildable: true,
    blurb: 'Raises the drone limit by 4.' },
  turret: { name: 'Turret', w: 1, h: 1, cost: amounts({ blue: 25 }), storage: NONE, droneCap: 0, hp: 140, buildable: true,
    blurb: 'Fires fast and holds little, so keep blue ore coming. The swarm goes for turrets first.',
    turret: { range: 8, damage: 5, shotsPerSecond: 6, shotsPerOre: 4, maxShots: 32 } },
  heavy: { name: 'Heavy turret', w: 2, h: 2, cost: amounts({ blue: 50, red: 30 }), storage: NONE, droneCap: 0, hp: 320, buildable: true,
    blurb: 'Kills with one shot, from farther away. Uses more blue ore.',
    turret: { range: 11, damage: 30, shotsPerSecond: 2, shotsPerOre: 1, maxShots: 12 } },
  pylon: { name: 'Shield pylon', w: 1, h: 1, cost: amounts({ blue: 5 }), storage: NONE, droneCap: 0, hp: 350, buildable: true,
    blurb: 'Holds up a shield to the pylons it is linked with. Hits on the shield drain both.' },
  smelter: { name: 'Smelter', w: 2, h: 2, cost: amounts({ blue: 40, red: 10 }), storage: amounts({ blue: 12, plate: 12 }), droneCap: 0, hp: 200, buildable: true,
    blurb: 'Turns 2 blue ore into a plate.',
    recipe: { from: 'blue', fromCount: 2, to: 'plate', toCount: 1, seconds: 2 } },
  factory: { name: 'Ammo factory', w: 3, h: 2, cost: amounts({ blue: 50, red: 20 }), storage: amounts({ plate: 12, ammo: 24 }), droneCap: 0, hp: 240, buildable: true,
    blurb: 'Turns a plate into 2 ammo. Ammo hits twice as hard as raw ore.',
    recipe: { from: 'plate', fromCount: 1, to: 'ammo', toCount: 2, seconds: 2 } },
  lab: { name: 'Research lab', w: 2, h: 2, cost: amounts({ blue: 40, red: 5 }), storage: { blue: 20, red: 20, plate: 20, ammo: 20 }, droneCap: 0, hp: 200, buildable: true,
    blurb: 'Eats items and turns them into research points. Choose what to feed it.', lab: true },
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

/** The farthest apart two linked pylons can be, in tiles, at any angle. */
export const SHIELD = { maxSpan: 8 };

/** Building sites are flimsy until they are finished. */
export const SITE_HEALTH = 0.15;

/** A supply drone also looks after turrets this close to the one it was sent to. */
export const SUPPLY_RADIUS = 8;

/** Automatic loading: drones top up any turret below this share, and leave mining for ones below the second. */
export const AUTO_LOAD = { topUpBelow: 0.8, borrowMinersBelow: 0.6, maxShareOfDrones: 0.5 };

export const BELT = {
  speed: 2, // tiles per second
  gap: 0.5, // tiles between items, so a full belt carries speed / gap = 4 ore per second
  cost: 1, // blue ore per tile
  hp: 24,
  digSeconds: 4, // each belt tile on or beside an ore patch digs one ore this often
};

export const ENEMY = {
  hp: 30,
  speed: 2, // tiles per second
  damage: 3, // per bite
  biteSeconds: 1,
};

export const WAVES = {
  firstSeconds: 300,
  everySeconds: 75,
  /** Survive this many to win. Waves keep coming afterwards. */
  goal: 10,
  size: (wave: number) => Math.round(2 + 2 * wave + 0.6 * wave * wave),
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
  reluctance: { turret: 0, heavy: 0, smelter: 6, factory: 6, lab: 9, bay: 12, depot: 16, core: 24, pylon: 60 } satisfies Record<BuildingType, number>,
  /** Unfinished sites are poor bait, whatever they will become. */
  site: 30,
  belt: 36,
  /** Chewing through a building that is in the way counts as this many tiles of walking. */
  breakThrough: 20,
  /** When one is shot, others this close join it in going for the turret. */
  rallyRadius: 5,
};
