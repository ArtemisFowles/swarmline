import { WAVES } from './data';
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
  { title: 'Mine 10 blue ore', goal: 10, progress: (w) => w.mined.blue,
    hint: 'Drag a box around your drones, then right-click the blue crystals.',
    touchHint: 'Tap “All drones”, then tap the blue crystals.' },
  { title: 'Build a third drone', goal: 3, progress: (w) => w.drones.length,
    hint: 'Press “Build drone”. It uses ore stored in the Core.' },
  { title: 'Build a turret', goal: 1, progress: (w) => built(w, 'turret') + built(w, 'heavy'),
    hint: 'The swarm is coming. The marker at the screen edge shows which side the next wave comes from.' },
  { title: 'Load a turret', goal: 20, progress: (w) => Math.max(0, ...w.buildings.map((b) => b.ammo)),
    hint: 'Select one drone and right-click the turret. It keeps nearby turrets loaded too.',
    touchHint: 'Select one drone and tap the turret. It keeps nearby turrets loaded too.' },
  { title: 'Beat the first wave', goal: 1, progress: (w) => w.cleared,
    hint: 'Turrets burn ore. Keep some stored near them.' },
  { title: 'Build a depot next to ore', goal: 1, progress: (w) => built(w, 'depot'),
    hint: 'Shorter trips mean more ore. The swarm attacks whatever it reaches first.' },
  { title: 'Mine 10 red ore', goal: 10, progress: (w) => w.mined.red,
    hint: 'Red is rare, and the better buildings need it. Look for it on the minimap.' },
  { title: 'Build a drone bay', goal: 1, progress: (w) => built(w, 'bay'),
    hint: 'You can only run 4 drones without one.' },
  { title: 'Run 8 drones', goal: 8, progress: (w) => w.drones.length,
    hint: 'Core short on ore? Select a drone and right-click a depot to ferry its ore back.',
    touchHint: 'Core short on ore? Select a drone and tap a depot to ferry its ore back.' },
  { title: `Survive ${WAVES.goal} waves`, goal: WAVES.goal, progress: (w) => w.cleared,
    hint: `From wave ${WAVES.twoSidesFrom} the swarm attacks from two sides at once.` },
];
