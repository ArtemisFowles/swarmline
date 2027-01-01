import { RAIL, MARKS, NEST, GATE, NOUN, BUILDINGS, BASIN, MEDALS, SIEGE, WAVES } from './data';
import { UPGRADES, hasGreen, isOpen } from './research';
import { craftProgress, getGate } from './sim';
import { missionOf } from './missions';
import { scoreOf, wavesOf, type SiegeId } from './siege';
import { packOf, type World } from './world';

export interface Objective {
  title: string;
  hint: string;
  touchHint?: string;
  /** How to write the count: plain numbers if missing. */
  show?: 'time' | 'percent' | 'points';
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
    hint: 'Press Belt, then drag from a depot to the building that should receive it.' },
  { title: 'Mine 10 emberite', goal: 10, progress: (w) => w.mined.red,
    hint: 'Emberite is the red mineral. It is rare, and the better buildings need it. Look for it on the minimap.' },
  { title: 'Build a drone bay', goal: 1, progress: (w) => built(w, 'bay'),
    hint: 'You can only run 4 drones without one.' },
  { title: 'Run 8 drones', goal: 8, progress: (w) => w.drones.length,
    hint: 'Core short on ore? Run a belt from a depot to it.' },
  { title: 'Make 20 ammo', goal: 20, progress: (w) => w.made,
    hint: 'Belt cyrium into a smelter, plates into an ammo factory, and ammo to a depot near your turrets.' },
  { title: 'Research an upgrade', goal: 1, progress: (w) => w.research.length,
    hint: 'Build a research lab, open Research and pick something. Then send drones or a belt to the lab with what it asks for.' },
  { title: 'Build a special turret', goal: 1, progress: (w) => UPGRADES.reduce((n, u) => n + (u.unlocks ? built(w, u.unlocks) : 0), 0),
    hint: 'Research unlocks them. Each needs its own supplies, made in assemblers from two items at once.' },
  { title: 'Upgrade a machine', goal: 1, progress: (w) => w.buildings.filter((b) => (b.mark ?? 1) > 1).length,
    hint: `Research Mark 2 machines, then click a smelter and press Upgrade. It works ${MARKS.speed[1]} times as fast, on the same spot.` },
  { title: `Survive ${WAVES.goal} waves`, goal: WAVES.goal, progress: (w) => w.cleared,
    hint: `From wave ${WAVES.twoSidesFrom} the swarm attacks from two sides at once. Waves keep coming after that, but grow more slowly.` },
];

/** Where there is verdanite, the open game goes on until the Gate opens. */
const LONG: Objective[] = [
  { title: 'Destroy a nest', goal: 1, progress: (w) => (w.nests ? w.nests - w.enemies.filter((e) => e.type === 'nest').length : 1),
    hint: `A siege cannon does it from far away. Research it, make warheads in a fabricator, and build it within ${BUILDINGS.cannon.turret!.range} tiles. Every nest gone makes waves ${NEST.share * 100}% smaller and frees the verdanite beside it. The first one also opens the rest of the research tree. The Gate takes more than two nests can give.` },
  { title: 'Research the Gate', goal: 1, progress: (w) => +w.research.includes('gate'),
    hint: 'It is at the far right of the research tree, behind more drones, fortress shields and Mark 3 machines.' },
  { title: 'Build the Gate', goal: 1, progress: (w) => built(w, 'gate'),
    hint: 'It needs 5 by 5 tiles of level ground, room for belts, and turrets all around. It cannot be moved once its first stage has started.' },
  ...GATE.stages.map((s, k): Objective => ({ title: `The Gate, stage ${k + 1} of ${GATE.stages.length}: ${s.name}`, goal: 100, show: 'percent',
    progress: (w) => {
      const b = getGate(w), at = b?.stage ?? 0;
      if ((w.gate ?? 0) > k) return 100;
      // Collecting is most of it. The last part comes from powering it up.
      return !b?.done ? 0 : at > k ? 90 + Math.floor(9 * craftProgress(w, b)!) : Math.floor(90 * (craftProgress(w, b) ?? 0));
    },
    hint: `Bring it ${s.needs.map(([r, n]) => `${n} ${NOUN[r]}`).join(', ').replace(/, ([^,]*)$/, ' and $1')}. Then power it up and hold off the swarm for ${GATE.seconds} seconds. After that, ${s.gives}.` })),
];
const OPEN = [...OBJECTIVES, ...LONG];
/** Where waves come two at a time, half as many do. */
const PACKED = OPEN.map((o) => (o === OBJECTIVES[OBJECTIVES.length - 1] ? { ...o, title: `Survive ${Math.ceil(WAVES.goal / RAIL.pack)} waves`, goal: Math.ceil(WAVES.goal / RAIL.pack), hint: `From wave ${RAIL.twoSidesFrom} the swarm attacks from two sides at once. Waves reach their full strength at wave ${RAIL.ease.full}, and keep coming after that.` } : o));

/** Games that count for a best score have one plain goal instead of the lessons. */
export const ORDER = { res: 'cell', count: 200 } as const;
const HOLD: Objective[] = [
  { title: `Beat ${SIEGE.waves} waves`, goal: SIEGE.waves, progress: (w) => w.cleared, hint: 'Buy turrets below and put them on the raised ground. Every kill pays. Whatever reaches the Core costs lives.' },
  ...Array.from({ length: 40 }, (_, k) => ({ title: `Beat wave ${SIEGE.waves + (k + 1) * 5}`, goal: SIEGE.waves + (k + 1) * 5, progress: (w: World) => w.cleared, hint: 'You have won. See how much longer you can hold.' })),
];
const BASIN_HOLD: Objective[] = MEDALS.map((m) => ({ title: `${m.name} medal`, goal: m.score, show: 'points', progress: scoreOf,
  hint: `Damage and kills over ${BASIN.waves} waves are your score. Nothing stays dead, so make the way long and winding, and put turrets where it passes them twice. Lead them into a portal to send them back.` }));
const MODE_GOALS: Record<Exclude<NonNullable<World['mode']>, SiegeId>, Objective[]> = {
  // A new milestone every five waves, for as long as you last.
  endless: Array.from({ length: 40 }, (_, k) => ({ title: `Beat wave ${(k + 1) * 5}`, goal: (k + 1) * 5, progress: (w) => w.cleared, hint: 'Your score is the number of waves you beat before the Core falls.' })),
  weekly: Array.from({ length: 40 }, (_, k) => ({ title: `Beat wave ${(k + 1) * 5}`, goal: (k + 1) * 5, progress: (w) => w.cleared, hint: 'Everyone has this map and these creatures until Monday.' })),
  rush: [{ title: `Beat ${WAVES.goal} waves`, goal: WAVES.goal, progress: (w) => w.cleared, hint: 'The clock is your score. Call waves early to save time, if you dare.' }],
  order: [{ title: `Make ${ORDER.count} power cells`, goal: ORDER.count, progress: (w) => w.tally?.[ORDER.res] ?? 0, hint: 'The clock is your score. Assemblers make cells from coils and sprockets. Give them a depot to go to.' }],
};
export const goalsOf = (w: World): Objective[] => missionOf(w)?.goals ?? (w.siege ? (w.siege.maze ? BASIN_HOLD : HOLD) : w.mode ? MODE_GOALS[w.mode as keyof typeof MODE_GOALS] : hasGreen(w) ? (packOf(w) > 1 ? PACKED : OPEN) : OBJECTIVES);
/** Whether the game has just been won. Endless games never are. */
export function won(w: World): boolean {
  if (w.siege) return w.cleared >= wavesOf(w);
  if (w.mission || w.mode === 'order') return w.objective >= goalsOf(w).length;
  if (isOpen(w) && hasGreen(w)) return (w.gate ?? 0) >= GATE.stages.length;
  return w.mode !== 'endless' && w.mode !== 'weekly' && w.cleared >= WAVES.goal;
}
