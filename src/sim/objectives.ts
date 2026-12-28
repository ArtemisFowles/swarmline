import type { World } from './world';

export interface Objective {
  title: string;
  hint: string;
  touchHint?: string;
  goal: number;
  progress: (w: World) => number;
}

const built = (w: World, type: string) => w.buildings.filter((b) => b.type === type && b.done).length;

export const OBJECTIVES: Objective[] = [
  { title: 'Mine 10 ore', goal: 10, progress: (w) => w.mined,
    hint: 'Drag a box around your drones, then right-click the teal crystals.',
    touchHint: 'Tap “All drones”, then tap the teal crystals.' },
  { title: 'Build a third drone', goal: 3, progress: (w) => w.drones.length,
    hint: 'Press “Build drone”. It uses ore stored in the Core.' },
  { title: 'Build a depot next to ore', goal: 1, progress: (w) => built(w, 'depot'),
    hint: 'Shorter trips mean more ore. Drones carry the materials to the site.' },
  { title: 'Build a drone bay', goal: 1, progress: (w) => built(w, 'bay'),
    hint: 'You can only run 4 drones without one.' },
  { title: 'Run 8 drones', goal: 8, progress: (w) => w.drones.length,
    hint: 'Core short on ore? Select a drone and right-click a depot to ferry its ore back.',
    touchHint: 'Core short on ore? Select a drone and tap a depot to ferry its ore back.' },
  { title: 'Stockpile 400 ore', goal: 400, progress: (w) => w.buildings.reduce((n, b) => n + b.ore, 0),
    hint: 'You need more storage, and the nearest patch will not last.' },
];
