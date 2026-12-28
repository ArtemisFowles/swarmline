// All balance numbers live here. Change these to tune the game; no logic needs to change.

export const TICKS_PER_SECOND = 20;
export const MAP_SIZE = 64;

/** Blue is common and pays for everything. Red is rare and goes into higher-level buildings. */
export type Res = 'blue' | 'red';
export const RESOURCES: Res[] = ['blue', 'red'];
export type Amounts = Record<Res, number>;

export const DRONE = {
  speed: 3, // tiles per second
  capacity: 4, // ore per trip
  mineSeconds: 1, // seconds per ore
  cost: 20, // blue ore
  buildSeconds: 8,
  startCount: 2,
};

export type BuildingType = 'core' | 'depot' | 'bay' | 'turret' | 'heavy';

export interface TurretDef {
  range: number; // tiles
  damage: number;
  shotsPerSecond: number;
  shotsPerOre: number; // blue ore
  maxShots: number;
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
}

const NONE: Amounts = { blue: 0, red: 0 };

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  core: { name: 'Core', w: 3, h: 3, cost: NONE, storage: { blue: 150, red: 50 }, droneCap: 4, hp: 600, buildable: false,
    blurb: 'Builds drones, using only the blue ore stored here.' },
  depot: { name: 'Depot', w: 2, h: 2, cost: { blue: 30, red: 0 }, storage: { blue: 100, red: 100 }, droneCap: 0, hp: 160, buildable: true,
    blurb: 'Holds 100 of one ore, blue or red. Press Tab to choose which. You can also switch it later while it is empty.' },
  bay: { name: 'Drone bay', w: 2, h: 2, cost: { blue: 40, red: 10 }, storage: NONE, droneCap: 4, hp: 160, buildable: true,
    blurb: 'Raises the drone limit by 4.' },
  turret: { name: 'Turret', w: 1, h: 1, cost: { blue: 25, red: 0 }, storage: NONE, droneCap: 0, hp: 140, buildable: true,
    blurb: 'Fires fast and holds little, so it needs steady deliveries of blue ore by drone or belt.',
    turret: { range: 8, damage: 5, shotsPerSecond: 6, shotsPerOre: 4, maxShots: 32 } },
  heavy: { name: 'Heavy turret', w: 2, h: 2, cost: { blue: 50, red: 20 }, storage: NONE, droneCap: 0, hp: 320, buildable: true,
    blurb: 'Kills with one shot, from farther away. Uses more blue ore.',
    turret: { range: 11, damage: 30, shotsPerSecond: 3, shotsPerOre: 1, maxShots: 12 } },
};

export const START_ORE = 40;
/** Share of the cost returned when a finished building is removed. Unfinished sites return everything. */
export const DEMOLISH_REFUND = 0.5;
/** When a tile runs dry, a miner looks this many tiles around it for another. */
export const MINE_SEARCH_RADIUS = 3;

/** A supply drone also looks after turrets this close to the one it was sent to. */
export const SUPPLY_RADIUS = 8;

/** Automatic loading: drones top up any turret below this share, and leave mining for ones below the second. */
export const AUTO_LOAD = { topUpBelow: 0.8, borrowMinersBelow: 0.6, maxShareOfDrones: 0.5 };

export const BELT = {
  speed: 2, // tiles per second
  gap: 0.5, // tiles between items, so a full belt carries speed / gap = 4 ore per second
  cost: 1, // blue ore per tile
  digSeconds: 4, // each belt tile on or beside an ore patch digs one ore this often
};

export const ENEMY = {
  hp: 30,
  speed: 1.6, // tiles per second
  damage: 3, // per bite
  biteSeconds: 1,
};

export const WAVES = {
  firstSeconds: 180,
  everySeconds: 75,
  /** Survive this many to win. Waves keep coming afterwards. */
  goal: 10,
  size: (wave: number) => Math.round(2 + 2 * wave + 0.25 * wave * wave),
  /** From this wave on, attacks come from two sides. */
  twoSidesFrom: 6,
};

/** Damaged buildings mend by themselves once nothing has hit them for a while. */
export const REPAIR = { delaySeconds: 10, hpPerSecond: 3 };
