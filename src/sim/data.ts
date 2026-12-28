// All balance numbers live here. Change these to tune the game; no logic needs to change.

export const TICKS_PER_SECOND = 20;
export const MAP_SIZE = 64;

export const DRONE = {
  speed: 3, // tiles per second
  capacity: 4, // ore per trip
  mineSeconds: 1, // seconds per ore
  cost: 20,
  buildSeconds: 8,
  startCount: 2,
};

export type BuildingType = 'core' | 'depot' | 'bay';

export interface BuildingDef {
  name: string;
  w: number;
  h: number;
  cost: number;
  /** Ore it can hold. 0 means it is not a storage building. */
  storage: number;
  /** How many drones it adds to the drone limit. */
  droneCap: number;
  buildable: boolean;
  blurb: string;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  core: { name: 'Core', w: 3, h: 3, cost: 0, storage: 150, droneCap: 4, buildable: false,
    blurb: 'Builds drones, using only the ore stored here.' },
  depot: { name: 'Depot', w: 2, h: 2, cost: 30, storage: 100, droneCap: 0, buildable: true,
    blurb: 'A drop-off point that holds 100 ore. Send a drone to it to ferry its ore to the Core.' },
  bay: { name: 'Drone bay', w: 2, h: 2, cost: 40, storage: 0, droneCap: 4, buildable: true,
    blurb: 'Raises the drone limit by 4.' },
};

export const START_ORE = 40;
/** Share of the cost returned when a finished building is removed. Unfinished sites return everything. */
export const DEMOLISH_REFUND = 0.5;
/** When a tile runs dry, a miner looks this many tiles around it for another. */
export const MINE_SEARCH_RADIUS = 3;
