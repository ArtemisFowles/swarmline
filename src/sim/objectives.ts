import { WAVES } from './data';
import { UPGRADES } from './research';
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
  { title: 'Mine 10 cyrium', goal: 10, progress: (w) => w.mined.blue,
    hint: 'Drag a box around your drones, then right-click the blue crystals. That is cyrium.',
    touchHint: 'Tap “All drones”, then tap the blue crystals. That is cyrium.' },
  { title: 'Build a third drone', goal: 3, progress: (w) => w.drones.length,
    hint: 'Press “Build drone”. It uses ore stored in the Core.' },
  { title: 'Build a turret', goal: 1, progress: (w) => built(w, 'turret') + built(w, 'heavy'),
    hint: 'The swarm is coming. The marker at the screen edge shows which side the next wave comes from.' },
  { title: 'Load a turret', goal: 16, progress: (w) => Math.max(0, ...w.buildings.map((b) => b.ammo)),
    hint: 'With auto-load on, drones do this for you, using cyrium from the nearest storage.' },
  { title: 'Beat the first wave', goal: 1, progress: (w) => w.cleared,
    hint: 'Turrets empty fast. Keep cyrium stored near them so drones can reload quickly.' },
  { title: 'Build a depot next to ore', goal: 1, progress: (w) => built(w, 'depot'),
    hint: 'Shorter trips mean more ore. The swarm attacks whatever it reaches first.' },
  { title: 'Deliver 20 ore by belt', goal: 20, progress: (w) => w.belted,
    hint: 'Press Belt, then drag from an ore patch or a depot to the building that should receive it.' },
  { title: 'Mine 10 emberite', goal: 10, progress: (w) => w.mined.red,
    hint: 'Emberite is the red mineral. It is rare, and the better buildings need it. Look for it on the minimap.' },
  { title: 'Build a drone bay', goal: 1, progress: (w) => built(w, 'bay'),
    hint: 'You can only run 4 drones without one.' },
  { title: 'Run 8 drones', goal: 8, progress: (w) => w.drones.length,
    hint: 'Core short on ore? Run a belt from a depot to it.' },
  { title: 'Make 20 ammo', goal: 20, progress: (w) => w.made,
    hint: 'Belt cyrium into a smelter, plates into an ammo factory, and ammo to a depot near your turrets.' },
  { title: 'Research an upgrade', goal: 1, progress: (w) => w.research.length,
    hint: 'Build a research lab, feed it cyrium, then open Research to spend the points.' },
  { title: 'Build a special turret', goal: 1, progress: (w) => UPGRADES.reduce((n, u) => n + (u.unlocks ? built(w, u.unlocks) : 0), 0),
    hint: 'Research unlocks them. Each needs its own supplies, made in assemblers from two items at once.' },
  { title: `Survive ${WAVES.goal} waves`, goal: WAVES.goal, progress: (w) => w.cleared,
    hint: `From wave ${WAVES.twoSidesFrom} the swarm attacks from two sides at once.` },
];
