import { sendRaid } from './combat';
import { BUILDINGS, HARD, type Hard, NOUN as NAMES, ORE_RICHNESS, PARTS, TICKS_PER_SECOND, amounts, type Amounts, type BuildingType, type EnemyType, type PartType, type Res } from './data';
import type { Objective } from './objectives';
import { UPGRADES, current, learn, stateOf } from './research';
import { bareWorld, blob, centre, makeBuilding, makeDrone, rng, type World } from './world';

// The opening story: six missions, each with its own map, waves, goals and script.
// This file says what happens in them. story.ts makes it happen.

export type MissionId = 'touchdown' | 'seam' | 'fire' | 'trail' | 'quiet' | 'landing';
export type Speaker = 'tarr' | 'quill' | 'roe';
export interface Line { who: Speaker; text: string }
type Mix = Partial<Record<EnemyType, number>>;
interface Point { x: number; y: number }

export interface Goal extends Objective {
  /** Where it is, for the marker on the map. */
  at?: (w: World) => Point | undefined;
  /** Said when it becomes the current goal. */
  start?: Line[];
}
export interface Mission {
  id: MissionId;
  name: string;
  minutes: number;
  /** One line for the list of missions. */
  about: string;
  brief: Line[];
  end: Line[];
  bonus: { title: string; test: (w: World) => boolean }[];
  /** What can be built. Everything if missing. */
  only?: (BuildingType | 'belt')[];
  /** Special parts, in the order the workshop makes them, and the top-left tile where each belongs. */
  parts?: PartType[];
  spots?: Partial<Record<PartType, Point>>;
  /** The special machine runs for this long once all parts are in place. Mining within `quiet` tiles of it stops it. */
  run?: { seconds: number; quiet?: number };
  waves: { first: number; every: number; mix: (wave: number) => { type: EnemyType; count: number }[]; from: (wave: number, w: World) => number[] };
  goals: Goal[];
  tick?: (w: World, say: (...lines: Line[]) => void) => void;
  make: () => World;
}

const tarr = (text: string): Line => ({ who: 'tarr', text });
const quill = (text: string): Line => ({ who: 'quill', text });
const roe = (text: string): Line => ({ who: 'roe', text });

const secs = (s: number) => s * TICKS_PER_SECOND;
const near = (w: World, type: BuildingType, p: Point, reach: number) => w.buildings.filter((b) => {
  const c = centre(b);
  return b.type === type && b.done && Math.hypot(c.x - p.x, c.y - p.y) <= reach;
});
const count = (w: World, ...types: BuildingType[]) => w.buildings.filter((b) => b.done && types.includes(b.type)).length;
const GUNS = (Object.keys(BUILDINGS) as BuildingType[]).filter((t) => BUILDINGS[t].turret);
const made = (r: Res) => (w: World) => w.tally?.[r] ?? 0;
/** The direction from the middle of the map to a point, which is how attacks are aimed. */
const toward = (x: number, y: number) => Math.atan2(y - 32, x - 32);
const NORTH = -Math.PI / 2, SOUTH = Math.PI / 2, EAST = 0, WEST = Math.PI;

/** How many creatures come, compared with the numbers written below. The one place to make a mission easier or harder. */
export const TOUGH: Record<MissionId, number> = { touchdown: 1, seam: 1.5, fire: 1.7, trail: 1.7, quiet: 1.5, landing: 1.32 };
const raid = (w: World, n: number, mix: Mix, from: number[]) => sendRaid(w, n, Object.fromEntries(Object.entries(mix).map(([t, k]) => [t, Math.round(k * TOUGH[w.mission!.id] * HARD[hardOf(w)].more)])), from);

/** The wave ironbacks first come in, in missions where something other than bullets can be built. */
const IRONBACKS: Partial<Record<MissionId, number>> = { trail: 7, quiet: 6, landing: 6 };
export const hardOf = (w: World): Hard => w.mission?.hard ?? 'beginner';
/** A wave of the story at the difficulty being played. */
export function missionMix(w: World, wave: number): { type: EnemyType; count: number }[] {
  const { more, ironbacks } = HARD[hardOf(w)], mix = missionOf(w)!.waves.mix(wave).map((m) => ({ ...m, count: Math.round(m.count * more) })), first = IRONBACKS[w.mission!.id];
  if (ironbacks && first && wave >= first) mix.push({ type: 'ironback', count: Math.round((1.5 + (wave - first) * 0.8) * more) });
  return mix;
}
const IRON_WARNING = quill('I am hearing something heavier behind the next waves. Bullets will not stop it. Fire, poison, lightning, shells or lasers will. We have a few minutes.');
/** Said three waves before the first ironbacks, so that there is time to prepare. */
export function warnOfIronbacks(w: World): Line[] {
  const f = w.mission!.flags, first = IRONBACKS[w.mission!.id];
  if (f.iron || !first || !HARD[hardOf(w)].ironbacks || w.wave < first - 3) return [];
  f.iron = 1;
  return [IRON_WARNING];
}

/** Waves from a list. After the last one they grow a little each time. */
const waves = (id: MissionId, list: Mix[], grow: Mix) => (wave: number) => {
  const last = list[Math.min(wave, list.length) - 1], extra = Math.max(0, wave - list.length);
  const types = new Set([...Object.keys(last), ...(extra ? Object.keys(grow) : [])] as EnemyType[]);
  return [...types].map((type) => ({ type, count: Math.floor((last[type] ?? 0) * TOUGH[id] + extra * (grow[type] ?? 0) * TOUGH[id]) })).filter((m) => m.count > 0);
};

// ---- Drawing maps ----

interface Plan {
  id: MissionId;
  seed: number;
  core: Point;
  start: Partial<Amounts>;
  drones: number;
  /** Drones allowed on top of the usual limit. 4 if missing. */
  cap?: number;
  /** Patches of ore: middle, number of tiles, richness. */
  blue: [number, number, number, number][];
  red: [number, number, number, number][];
  green?: [number, number, number, number][];
  /** Rock ridges through a list of points, this many tiles thick. */
  ridges?: { through: [number, number][]; thick: number }[];
  /** Loose rocks strewn about. */
  loose: number;
  /** Places that must stay clear. */
  clear?: [number, number, number][];
  also?: (w: World) => void;
}
function draw(p: Plan): World {
  const w = bareWorld(p.seed, p.core.x, p.core.y), n = w.size, rand = rng(p.seed), core = w.buildings[0], c = centre(core);
  w.mission = { id: p.id, cap: p.cap ?? 4, items: [], part: 0, ran: 0, losses: 0, flags: {} };
  Object.assign(core.ore, amounts(p.start));
  const clear: [number, number, number][] = [[c.x, c.y, 6], ...(p.clear ?? [])];
  const free = (i: number) => clear.every(([x, y, r]) => Math.hypot((i % n) + 0.5 - x, Math.floor(i / n) + 0.5 - y) > r);
  for (const { through, thick } of p.ridges ?? []) {
    for (let k = 0; k + 1 < through.length; k++) {
      const [x0, y0] = through[k], [x1, y1] = through[k + 1], len = Math.hypot(x1 - x0, y1 - y0);
      for (let s = 0; s <= len; s += 0.5) {
        const x = x0 + ((x1 - x0) * s) / len, y = y0 + ((y1 - y0) * s) / len, r = (thick / 2) * (0.8 + rand() * 0.5);
        for (let ty = Math.floor(y - r); ty <= y + r; ty++) for (let tx = Math.floor(x - r); tx <= x + r; tx++) {
          if (tx < 0 || ty < 0 || tx >= n || ty >= n || Math.hypot(tx + 0.5 - x, ty + 0.5 - y) > r) continue;
          w.rocks[ty * n + tx] = 1;
        }
      }
    }
  }
  const ore = (list: Plan['blue'], red: number, rand = rng(p.seed + 1)) => {
    for (const [x, y, tiles, rich] of list) blob(n, rand, x, y, tiles, (i) => !w.oreMax[i] && Math.hypot((i % n) + 0.5 - c.x, Math.floor(i / n) + 0.5 - c.y) > 3.5, (i) => {
      w.rocks[i] = 0;
      w.red[i] = red;
      w.ore[i] = w.oreMax[i] = Math.round(rich * ORE_RICHNESS * (0.8 + rand() * 0.4));
    });
  };
  ore(p.blue, 0, rand);
  ore(p.red, 1, rand);
  for (let k = 0; k < p.loose; k++) blob(n, rand, rand() * n, rand() * n, 2 + Math.floor(rand() * 5), (i) => free(i) && !w.oreMax[i], (i) => { w.rocks[i] = 1; });
  ore(p.green ?? [], 2);
  for (let k = 0; k < p.drones; k++) w.drones.push(makeDrone(w.nextId++, c.x - (p.drones - 1) / 2 + k, c.y + 2.4));
  p.also?.(w);
  return w;
}
const place = (w: World, type: BuildingType, x: number, y: number) => {
  const b = makeBuilding(w.nextId++, type, x, y), d = BUILDINGS[type];
  b.done = true;
  for (let ty = y; ty < y + d.h; ty++) for (let tx = x; tx < x + d.w; tx++) w.rocks[ty * w.size + tx] = w.ore[ty * w.size + tx] = 0;
  w.buildings.push(b);
  return b;
};

// ---- The places that matter ----

const POD = { x: 50, y: 15 };
const SEAM = { x: 48, y: 31 };
const FACE = { x: 38, y: 20 };
const STATIONS = [{ x: 9, y: 26 }, { x: 30, y: 8 }, { x: 53, y: 30 }];
const CRYSTAL = { x: 43, y: 17 };
const HUM = { x: 39, y: 21 };
const BEACON = { mast: { x: 30, y: 10 }, lens: { x: 10, y: 44 }, heart: { x: 51, y: 43 } };
/** How close a turret and a depot have to be to a survey station. */
export const VISIT = 6;
const mid = (p: Point) => ({ x: p.x + 1, y: p.y + 1 });
const PART_NEEDS = (p: PartType) => PARTS[p].needs;
/** The load to carry, or else where it goes. */
const load = (w: World) => w.mission!.items[0];
const partGoals = (part: PartType, name: string, spot: Point, from: Line[], ready: Line[], needs: Res[]): Goal[] => [
  { title: `Build the ${name}`, goal: 100, show: 'percent', start: from,
    progress: (w) => {
      const m = w.mission!, shop = w.buildings.find((b) => b.type === 'workshop' && b.done);
      if (m.items.some((i) => i.what === part) || m.flags[part]) return 100;
      if (!shop || shop.part !== part) return 0;
      if (shop.timer) return 99;
      const list = PART_NEEDS(part);
      return Math.floor((list.reduce((n, [r, k]) => n + Math.min(k, shop.ore[r]), 0) / list.reduce((n, [, k]) => n + k, 0)) * 98);
    },
    hint: `Bring ${needs.map((r) => `${PART_NEEDS(part).find(([k]) => k === r)![1]} ${NAMES[r]}`).join(', ').replace(/, ([^,]*)$/, ' and $1')} to the workshop, by belt or by sending drones to it.` },
  { title: `Carry the ${name} into place`, goal: 1, start: ready, progress: (w) => (w.mission!.flags[part] ? 1 : 0), at: (w) => load(w) ?? mid(spot),
    hint: 'Select at least 4 drones, then right-click the part. They lift it together and fly it to the marked spot.',
    touchHint: 'Tap “All drones”, then tap the part. At least 4 have to lift it together.' },
];
const workshop: Goal = { title: 'Build a workshop', goal: 1, progress: (w) => count(w, 'workshop') + (w.mission!.part ? 1 : 0),
  hint: 'Find it under Production. It needs 10 plates. Put it where your belts can reach it.' };

export const MISSIONS: Mission[] = [
  {
    id: 'touchdown', name: 'Touchdown', minutes: 10,
    about: 'Land, dig in, and fetch the supply pod that missed.',
    brief: [
      tarr('Core, this is Tarr, up on the Long Patience. You’re down. Hard, but down.'),
      tarr('Four thousand people are asleep behind me and this ship is coming apart. We need a landing site, and we need you to build it.'),
      quill('I am Quill. I run the Core. We have two drones, some cyrium, and one supply pod that fell a long way north-east of us.'),
    ],
    end: [
      tarr('Three waves of those things. What do they even want?'),
      quill('I have compared the times. They did not come when we landed.'),
      quill('They came when we started digging.'),
    ],
    bonus: [
      { title: 'Fetch the pod before the first wave', test: (w) => (w.mission!.flags.pod ?? Infinity) < secs(240) },
      { title: 'Lose no buildings', test: (w) => w.mission!.losses === 0 },
    ],
    only: ['turret', 'depot'],
    waves: { first: 240, every: 120, mix: waves('touchdown', [{ crawler: 3 }, { crawler: 6 }, { crawler: 8, runner: 3 }], { crawler: 3, runner: 1 }), from: (n) => [[EAST, WEST + 0.6, NORTH][(n - 1) % 3]] },
    goals: [
      { title: 'Mine 10 cyrium', goal: 10, progress: (w) => w.mined.blue,
        at: () => ({ x: 38, y: 29 }), start: [quill('Cyrium first. It is the blue crystal to our east. Everything here is built from it.')],
        hint: 'Drag a box around your drones, then right-click the blue crystals.', touchHint: 'Tap “All drones”, then tap the blue crystals.' },
      { title: 'Build a third drone', goal: 3, progress: (w) => w.drones.length, hint: 'Press “Build drone”. It uses cyrium stored in the Core.' },
      { title: 'Build two turrets', goal: 2, progress: (w) => count(w, 'turret'), start: [quill('Something is moving at the edge of my sensors. I would like a turret. I would prefer two.')],
        hint: 'Open Defense, pick Turret and place it near the Core. The marker at the edge of the screen shows where the next wave comes from.' },
      { title: 'Bring back the supply pod', goal: 1, progress: (w) => (w.mission!.flags.pod ? 1 : 0), at: (w) => load(w),
        start: [tarr('That pod has two more drones packed inside. Go and get it, before something else does.')],
        hint: 'Select at least 2 drones and right-click the pod. They lift it together and fly it home.', touchHint: 'Tap “All drones”, then tap the pod. At least 2 have to lift it together.' },
      { title: 'Beat 3 waves', goal: 3, progress: (w) => w.cleared, start: [quill('Two more drones, unpacked. Put them on the crystals: turrets fire cyrium, and they empty in seconds.')],
        hint: 'Drones load turrets by themselves. Add turrets on the side the next wave comes from. Ready early? Press “Call it now”.' },
    ],
    make: () => draw({
      id: 'touchdown', seed: 1101, core: { x: 28, y: 32 }, start: { blue: 40 }, drones: 2, cap: 0,
      blue: [[38, 29, 16, 30], [21, 40, 16, 30], [27, 21, 10, 30]], red: [], loose: 40, clear: [[POD.x, POD.y, 3], [38, 29, 5]],
      also: (w) => w.mission!.items.push({ id: w.nextId++, what: 'pod', x: POD.x, y: POD.y, tx: 29.5, ty: 36.4, crew: 2 }),
    }),
  },
  {
    id: 'seam', name: 'The Red Seam', minutes: 12,
    about: 'Hold two bases at once to bring home the emberite.',
    brief: [
      tarr('Good news: you’re alive. Bad news: cyrium alone won’t build a landing site. We need emberite.'),
      quill('There is none here. The nearest seam is beyond the ridge to the east, through a narrow pass.'),
      tarr('So build a second base out there, and don’t lose the first one while you’re at it.'),
    ],
    end: [
      quill('Fifty emberite in the Core. I also found something beside the seam.'),
      tarr('Tell me it’s more emberite.'),
      quill('It is a survey marker. Human. The boot prints around it are eleven years old.'),
    ],
    bonus: [
      { title: 'Build a heavy turret', test: (w) => count(w, 'heavy') > 0 },
      { title: 'Lose no more than 2 buildings', test: (w) => w.mission!.losses <= 2 },
    ],
    only: ['turret', 'heavy', 'depot', 'bay', 'belt'],
    waves: { first: 270, every: 100, mix: waves('seam', [{ crawler: 5 }, { crawler: 7 }, { crawler: 9, runner: 5 }, { crawler: 11, splitter: 3 }, { crawler: 16, splitter: 4, runner: 6 }], { crawler: 4, splitter: 1 }),
      from: (n) => (n >= 5 ? [toward(8, 8), toward(62, 14)] : n % 2 ? [toward(8, 8)] : [toward(62, 14)]) },
    goals: [
      { title: 'Build a depot at the seam', goal: 1, at: () => SEAM, progress: (w) => (near(w, 'depot', SEAM, 8).some((b) => b.holds === 'red') ? 1 : 0),
        start: [quill('Stock up here first. Then send a few drones through the pass. A depot beside the seam makes every trip shorter.')],
        hint: 'Place a depot next to the red crystals in the east, set to emberite. Drones carry cyrium there to build it.' },
      { title: 'Guard the seam with 2 turrets', goal: 2, at: () => SEAM, progress: (w) => GUNS.reduce((n, t) => n + near(w, t, SEAM, 10).length, 0),
        start: [quill('The swarm goes for turrets first. Out there, those will be the only ones they see.')],
        hint: 'There is a small cyrium patch south of the seam. A cyrium depot beside it keeps the turrets loaded.' },
      { title: 'Bring 50 emberite to the Core', goal: 50, at: () => SEAM, progress: (w) => w.mission!.flags.home ?? 0,
        start: [tarr('Now get it home. Drones will do. A belt would do better, if you can keep it in one piece.')],
        hint: 'Send drones to the emberite depot and they ferry it to the Core. Or draw a belt from the depot, through the pass, all the way home.' },
      { title: 'Hold both bases: beat 5 waves', goal: 5, progress: (w) => w.cleared, start: [quill('They have noticed that there are two of us now. The next big one comes from both sides.')],
        hint: 'Odd waves come for the Core and even ones for the seam. The fifth comes for both.' },
    ],
    tick(w) {
      // Counts what arrives, so that spending it does not undo the work.
      const f = w.mission!.flags, now = w.buildings[0].ore.red;
      f.home = (f.home ?? 0) + Math.max(0, now - (f.red ?? 0));
      f.red = now;
    },
    make: () => draw({
      id: 'seam', seed: 2207, core: { x: 16, y: 30 }, start: { blue: 100, red: 20 }, drones: 5,
      blue: [[20, 21, 18, 40], [12, 41, 16, 40], [47, 41, 12, 30]], red: [[SEAM.x, SEAM.y, 16, 30]], loose: 30,
      ridges: [{ through: [[31, 0], [33, 12], [31, 25]], thick: 5 }, { through: [[32, 39], [30, 50], [33, 64]], thick: 5 }],
      clear: [[32, 32, 6], [SEAM.x, SEAM.y, 7], [24, 32, 5], [40, 32, 5]],
    }),
  },
  {
    id: 'fire', name: 'First Fire', minutes: 15,
    about: 'Start making plates and ammo, then build a drill to open the rock.',
    brief: [
      tarr('The best cyrium for miles is sitting inside solid bedrock. Drones won’t scratch it.'),
      quill('A drill would. We do not have one. I do have the plans, and an opinion about the noise.'),
      tarr('Noted. Get some furnaces lit, then build me that drill.'),
    ],
    end: [
      tarr('Look at the size of that. There’s enough in there to land a city.'),
      quill('There is a tunnel behind it. It is perfectly round, and warm.'),
      quill('Nobody dug it. Not people, and not us.'),
    ],
    bonus: [
      { title: 'Make 60 ammo', test: (w) => w.made >= 60 },
      { title: 'Finish within 15 minutes', test: (w) => w.tick <= secs(900) },
    ],
    only: ['turret', 'heavy', 'pylon', 'depot', 'bay', 'belt', 'smelter', 'factory', 'workshop'],
    parts: ['drill'], spots: { drill: FACE }, run: { seconds: 90 },
    waves: { first: 300, every: 90, mix: waves('fire', [{ crawler: 5 }, { crawler: 8, runner: 3 }, { crawler: 10, splitter: 3 }, { crawler: 11, runner: 8 }, { crawler: 13, brute: 1 }, { crawler: 14, splitter: 5 }], { crawler: 3, runner: 2, brute: 0.34 }),
      from: (n) => [[WEST, toward(40, 62), toward(12, 2)][(n - 1) % 3]] },
    goals: [
      { title: 'Make 10 plates', goal: 10, progress: made('plate'), start: [quill('A smelter turns cyrium into plates. Plates become ammo, and ammo hits twice as hard as raw crystal.')],
        hint: 'Build a smelter and send drones to it, or run a belt into it. Its output needs a plate depot or the Core to go to.' },
      { title: 'Make 20 ammo', goal: 20, progress: (w) => w.made, hint: 'Belt plates from the smelter into an ammo factory, and ammo on to a depot near your turrets.' },
      workshop,
      ...partGoals('drill', 'drill', FACE, [tarr('Plates, screws and flux. The workshop does the clever part, you just keep feeding it.')],
        [quill('The drill is ready. The rock face is to the north-east. Put turrets there before you switch it on: it will be heard.')], ['plate', 'screw', 'flux']),
      { title: 'Keep the drill running', goal: 90, show: 'time', progress: (w) => Math.floor(w.mission!.ran / TICKS_PER_SECOND), at: () => mid(FACE),
        start: [tarr('Drill’s biting! Ninety seconds. Keep it in one piece.')], hint: 'If it breaks down, drones have to repair it before it runs again.' },
      { title: 'Beat what the noise woke up', goal: 1, at: () => mid(FACE), progress: (w) => (w.enemies.some((e) => e.raid) ? 0 : 1), start: [quill('We are through. They are not finished with us yet.')],
        hint: 'Kill everything that came for the drill.' },
    ],
    tick(w, say) {
      const f = w.mission!.flags;
      if (f.drill && !f.raid && w.mission!.ran >= secs(12)) {
        f.raid = w.tick;
        raid(w, 1, { crawler: 12, runner: 4 }, [toward(62, 20)]);
        say(quill('Large movement in the east. They are coming straight for the drill.'));
      }
      if (f.raid && !f.raid2 && w.mission!.ran >= secs(50)) {
        f.raid2 = w.tick;
        raid(w, 2, { brute: 2, crawler: 10 }, [toward(50, 1)]);
        say(tarr('What is THAT? Core, you have big ones coming from the north.'));
      }
      if (!f.open && w.mission!.ran >= secs(90)) {
        f.open = w.tick;
        for (let y = 18; y < 24; y++) for (let x = 39; x < 48; x++) w.rocks[y * w.size + x] = 0;
        w.beltRev++; // paths have changed
      }
    },
    make: () => draw({
      id: 'fire', seed: 3301, core: { x: 14, y: 43 }, start: { blue: 150, red: 50 }, drones: 6,
      blue: [[25, 49, 20, 45], [9, 33, 16, 45], [36, 30, 12, 30], [49, 20, 26, 80]], red: [[27, 37, 14, 35], [52, 13, 12, 60]], loose: 26,
      ridges: [{ through: [[44, 9], [44, 30]], thick: 7 }, { through: [[44, 28], [58, 28]], thick: 7 }, { through: [[58, 28], [58, 8]], thick: 6 }, { through: [[58, 8], [44, 8]], thick: 6 }],
      clear: [[39, 21, 6], [27, 32, 4], [33, 26, 4], [20, 38, 4]],
      also: (w) => { for (let y = 17; y < 25; y++) for (let x = 37; x < 41; x++) w.rocks[y * w.size + x] = x >= 40 ? 1 : 0; },
    }),
  },
  {
    id: 'trail', name: 'Roe’s Trail', minutes: 18,
    about: 'Reach three lost survey stations and hear what they recorded.',
    brief: [
      quill('I traced the survey marker. It belonged to Dr Imre Roe, who landed here eleven years ago with nine others.'),
      tarr('Nobody told me there was a first landing.'),
      quill('Nobody told anyone. Three of their stations still have power. I would like to hear them.'),
    ],
    end: [
      roe('Station three. I’m the last one, I think. I finally understand the crystals.'),
      roe('It isn’t ore. It’s an ear. Every time we dig, it rings, and all of them hear it. Stop digging. Please, stop digging.'),
      tarr('We can’t stop. If we stop, four thousand people die up here.'),
      quill('Then we need to learn how to be quiet.'),
    ],
    bonus: [
      { title: 'Research 4 upgrades', test: (w) => w.research.length >= 4 },
      { title: 'Lose no more than 4 buildings', test: (w) => w.mission!.losses <= 4 },
    ],
    only: ['turret', 'heavy', 'pylon', 'depot', 'bay', 'belt', 'smelter', 'factory', 'lab', 'assembler'],
    waves: { first: 300, every: 90, mix: waves('trail', [{ crawler: 6 }, { crawler: 8, runner: 5 }, { crawler: 8, beetle: 3 }, { crawler: 12, splitter: 4 }, { crawler: 12, beetle: 5 }, { crawler: 12, runner: 8, brute: 1 }, { crawler: 14, beetle: 6 }, { crawler: 16, splitter: 5, spitter: 2 }], { crawler: 3, beetle: 1, runner: 2, brute: 0.34 }),
      from: (n) => [[SOUTH + 0.5, SOUTH - 0.6, WEST - 0.5, EAST + 0.5][(n - 1) % 4]] },
    goals: [
      { title: 'Build a research lab', goal: 1, progress: (w) => count(w, 'lab'), start: [quill('Some of what lives here has armour. Our turrets will need new ideas. Build a lab and feed it.')],
        hint: 'Labs are under Production. They collect the items that your research asks for.' },
      { title: 'Research an upgrade', goal: 1, progress: (w) => w.research.length, hint: 'Open Research and pick something, then send drones or a belt to the lab. Armoured beetles shrug off small bullets, but not fire, shells or poison.' },
      { title: 'Reach the 3 survey stations', goal: 3, progress: (w) => STATIONS.filter((_, k) => w.mission!.flags[`visit${k}`]).length, at: (w) => { const k = STATIONS.findIndex((_, i) => !w.mission!.flags[`visit${i}`]); return k < 0 ? undefined : mid(STATIONS[k]); },
        start: [quill('I have marked the stations. Each needs power and protection before it will talk: a depot and a turret, close by.')],
        hint: `Build a depot and a turret within ${VISIT} tiles of a station. Take them in any order. Each one finishes the research your labs are on, and wakes something up.` },
      { title: 'Hold while Quill repairs the recording', goal: 120, show: 'time', progress: (w) => Math.floor((w.tick - Math.max(...STATIONS.map((_, k) => w.mission!.flags[`visit${k}`] ?? w.tick))) / TICKS_PER_SECOND),
        start: [quill('That is all three. The last message is damaged. Give me two minutes.'), tarr('You’ve got company coming from two sides. Hurry up, Quill.')], hint: 'Keep the Core standing until the message is complete.' },
    ],
    tick(w, say) {
      const f = w.mission!.flags;
      const wakes: [Mix, number[]][] = [[{ beetle: 8 }, [WEST]], [{ runner: 16 }, [NORTH]], [{ splitter: 7 }, [EAST]]];
      const says = [
        [roe('Station one, day forty. The animals ignore us completely. Beautiful things. Mallory wants to start drilling tomorrow.')],
        [roe('Station two, day fifty-one. We lost the drill, and Mallory. They came from everywhere, straight for it.')],
        [roe('Day sixty. It rang again last night. The crystal, I mean. Nobody had touched it.')],
      ];
      STATIONS.forEach((s, k) => {
        if (f[`visit${k}`] || w.tick % 10) return;
        const p = mid(s);
        if (!near(w, 'depot', p, VISIT).length || !GUNS.some((t) => near(w, t, p, VISIT).length)) return;
        f[`visit${k}`] = w.tick;
        // With nothing chosen, they pick something themselves.
        const u = current(w) ?? UPGRADES.find((o) => stateOf(w, o) === 'open');
        if (u) learn(w, u);
        say(...says[k], quill('Their files finish what the lab was working on. Also, something heard us.'));
        raid(w, k + 1, ...wakes[k]);
      });
      if (!f.last && STATIONS.every((_, k) => f[`visit${k}`]) && w.tick > Math.max(...STATIONS.map((_, k) => f[`visit${k}`])) + secs(25)) {
        f.last = w.tick;
        raid(w, 4, { crawler: 16, beetle: 4, runner: 6 }, [SOUTH + 0.8, SOUTH - 0.8]);
      }
    },
    make: () => draw({
      id: 'trail', seed: 4409, core: { x: 30, y: 45 }, start: { blue: 150, red: 50, plate: 10 }, drones: 6,
      blue: [[21, 50, 20, 50], [43, 49, 20, 50], [14, 33, 10, 30], [38, 11, 10, 30], [48, 37, 10, 30]], red: [[35, 36, 14, 40], [24, 14, 10, 30], [12, 55, 8, 40]], loose: 34,
      ridges: [{ through: [[20, 20], [26, 30]], thick: 4 }, { through: [[42, 18], [40, 28]], thick: 4 }],
      clear: [...STATIONS.map((s): [number, number, number] => [s.x + 1, s.y + 1, 6]), [31, 28, 4], [20, 40, 4], [44, 42, 4]],
      also: (w) => { for (const s of STATIONS) place(w, 'station', s.x, s.y); },
    }),
  },
  {
    id: 'quiet', name: 'The Quiet Machine', minutes: 22,
    about: 'Finish the machine that Roe designed to calm the swarm.',
    brief: [
      quill('Roe left plans for a resonator. It sings back at the crystals until they stop ringing. He never finished it.'),
      tarr('You want to build an untested machine from a dead man’s notes, in the open, next to the biggest crystal on the planet.'),
      quill('Yes. While it runs, mining near it would drown it out. We should stock up first.'),
    ],
    end: [
      quill('It is quiet. All of it. They have stopped walking.'),
      tarr('Quill, listen. We just lost the last main engine. The Long Patience is coming down, tonight, with or without a landing site.'),
      quill('That will be the loudest thing this planet has ever heard.'),
    ],
    bonus: [
      { title: 'Never let the resonator break down', test: (w) => !w.mission!.flags.broke },
      { title: 'Finish within 22 minutes', test: (w) => w.tick <= secs(1320) },
    ],
    parts: ['resonator'], spots: { resonator: HUM }, run: { seconds: 240, quiet: 13 },
    waves: { first: 330, every: 90, mix: waves('quiet', [{ crawler: 7 }, { crawler: 9, raider: 3 }, { crawler: 10, breaker: 2, runner: 4 }, { crawler: 12, beetle: 4 }, { crawler: 12, burrower: 4, raider: 4 }, { crawler: 14, brute: 1, splitter: 3 }, { crawler: 14, spitter: 4, beetle: 4 }, { crawler: 16, raider: 6, breaker: 3 }, { crawler: 18, bloater: 3, burrower: 5 }], { crawler: 3, beetle: 1, runner: 2, brute: 0.34 }),
      from: (n) => [[NORTH + 0.2, EAST, WEST, SOUTH - 0.4][(n - 1) % 4]] },
    goals: [
      { title: 'Make 20 sprockets', goal: 20, progress: made('sprocket'), start: [tarr('Assemblers take two things in and give you one better thing back. You’re going to need a few of them.')],
        hint: 'An assembler makes sprockets from plates and screws, so you need two smelters first, one set to each.' },
      { title: 'Make 20 coils', goal: 20, progress: made('coil'), hint: 'Coils are flux and screws. Flux comes from a smelter fed with emberite.' },
      workshop,
      ...partGoals('resonator', 'resonator', HUM, [quill('Coils, sprockets and chemicals. An assembler makes chemicals from flux and cyrium.')],
        [quill('It is finished, and it is humming already. Fill your depots before you carry it out. Once it runs, nothing near it may dig.')], ['coil', 'sprocket', 'chem']),
      { title: 'Keep the resonator running', goal: 240, show: 'time', progress: (w) => Math.floor(w.mission!.ran / TICKS_PER_SECOND), at: () => mid(HUM),
        start: [quill('It is singing. Every one of them on this side of the planet will come to see why.'), tarr('Four minutes. Hold them off, and keep your drones away from those crystals.')],
        hint: 'Drones mining within the ring make it falter, and so does damage. Live off what you stored, or mine farther away.' },
    ],
    tick(w, say) {
      const f = w.mission!.flags, at = [10, 60, 110, 160, 205];
      const raids: [Mix, number[]][] = [
        [{ crawler: 16, runner: 8 }, [NORTH]], [{ crawler: 16, burrower: 6 }, [EAST]], [{ crawler: 16, brute: 2, breaker: 4 }, [NORTH, EAST]],
        [{ crawler: 20, beetle: 8, raider: 6 }, [EAST, WEST]], [{ crawler: 26, brute: 3, splitter: 5 }, [NORTH, EAST]],
      ];
      raids.forEach((r, k) => {
        if (f[`raid${k}`] || w.mission!.ran < secs(at[k])) return;
        f[`raid${k}`] = w.tick;
        raid(w, k + 1, ...r);
        if (k === 2) say(quill('Halfway. Something has changed. Some of them are only standing at the edge, listening.'));
        if (k === 4) say(tarr('Last push, Core. Nearly there.'));
      });
    },
    make: () => draw({
      id: 'quiet', seed: 5503, core: { x: 14, y: 45 }, start: { blue: 150, red: 50, plate: 30 }, drones: 6,
      blue: [[25, 50, 22, 60], [9, 35, 18, 60], [31, 38, 12, 40], [50, 22, 20, 90]], red: [[24, 38, 16, 50], [12, 56, 10, 50], [37, 10, 12, 70]], loose: 30,
      ridges: [{ through: [[28, 12], [22, 24]], thick: 4 }, { through: [[50, 34], [60, 40]], thick: 4 }],
      clear: [[CRYSTAL.x + 1.5, CRYSTAL.y + 1.5, 7], [HUM.x + 1, HUM.y + 1, 7], [32, 30, 5], [18, 38, 4]],
      also: (w) => { place(w, 'crystal', CRYSTAL.x, CRYSTAL.y); },
    }),
  },
  {
    id: 'landing', name: 'Bring Them Down', minutes: 35,
    about: 'Build the landing beacon in three places, then hold until the ship is down.',
    brief: [
      tarr('This is it. I can put the Long Patience down on your valley, but I can’t see it. I need a beacon.'),
      quill('Three pieces, in three places, so that you can judge the distance: a mast, a lens and a heart.'),
      tarr('Once it’s lit I’ll need five minutes. Everything down there will come for it. No pressure.'),
    ],
    end: [
      tarr('Contact. Engines off. We’re down. We’re DOWN!'),
      tarr('Four thousand hearts, all beating. Thank you, Core. Thank you, Quill.'),
      quill('Every one of them heard that. All of them, everywhere.'),
      tarr('Then we’d better keep building.'),
    ],
    bonus: [
      { title: 'Never let the beacon go dark', test: (w) => !w.mission!.flags.broke },
      { title: 'Finish within 35 minutes', test: (w) => w.tick <= secs(2100) },
    ],
    parts: ['mast', 'lens', 'heart'], spots: BEACON, run: { seconds: 300 },
    waves: { first: 330, every: 100, mix: waves('landing', [{ crawler: 8 }, { crawler: 10, runner: 5 }, { crawler: 12, beetle: 3 }, { crawler: 13, raider: 4, splitter: 2 }, { crawler: 14, brute: 1, spitter: 2 }, { crawler: 16, beetle: 5, breaker: 2 }, { crawler: 18, burrower: 5, runner: 6 }, { crawler: 18, bloater: 3, spitter: 4 }, { crawler: 20, brute: 2, raider: 5 }, { crawler: 22, beetle: 8, splitter: 4 }], { crawler: 3, beetle: 1, brute: 0.34 }),
      // Each finished piece draws them from one more side.
      from: (n, w) => { const f = w.mission!.flags, base = [NORTH + 0.25, WEST + 0.2, EAST - 0.2, SOUTH]; return Array.from({ length: 1 + (f.mast ? 1 : 0) + (f.lens ? 1 : 0) }, (_, k) => base[(n + k) % 4]); } },
    goals: [
      workshop,
      ...partGoals('mast', 'mast', BEACON.mast, [tarr('Mast first. Plates and sprockets, and plenty of both.')], [quill('The mast goes to the north ridge.')], ['plate', 'sprocket']),
      ...partGoals('lens', 'lens', BEACON.lens, [quill('The mast is up, and now they come from two sides. Next, the lens: coils and flux.')], [quill('The lens goes to the south-west flats.')], ['coil', 'flux']),
      ...partGoals('heart', 'heart', BEACON.heart, [tarr('Two down. The heart runs on power cells. Thirty of them. I’m sorry.'), quill('Cells are made from coils and sprockets. The swarm is now coming from three sides.')],
        [quill('The heart goes to the south-east. The moment it is in place, the beacon lights, and everything comes. Be ready first.')], ['cell']),
      { title: 'Keep the beacon lit', goal: 300, show: 'time', progress: (w) => Math.floor(w.mission!.ran / TICKS_PER_SECOND),
        at: (w) => { const b = w.buildings.find((o) => o.off); return b && centre(b); },
        start: [tarr('I see it! I SEE it! Starting the descent. Five minutes, Core. Give me five minutes!')],
        hint: 'All three pieces have to work. If one breaks down, the ship waits until drones have repaired it.' },
    ],
    tick(w, say) {
      const f = w.mission!.flags, at = [8, 60, 110, 160, 205, 250];
      const raids: [Mix, number[]][] = [
        [{ crawler: 16, runner: 8 }, [NORTH, SOUTH]], [{ crawler: 16, beetle: 6 }, [WEST, EAST]], [{ crawler: 16, brute: 2, raider: 5 }, [NORTH, WEST, EAST]],
        [{ crawler: 18, burrower: 6, spitter: 4 }, [SOUTH, WEST, EAST]], [{ crawler: 18, brood: 2, runner: 8 }, [NORTH, EAST]], [{ crawler: 24, brute: 3, beetle: 6 }, [NORTH, SOUTH, WEST, EAST]],
      ];
      raids.forEach((r, k) => {
        if (f[`raid${k}`] || w.mission!.ran < secs(at[k])) return;
        f[`raid${k}`] = w.tick;
        raid(w, k + 1, ...r);
        if (k === 1) say(tarr('Hull’s glowing. That’s normal. I’m fairly sure that’s normal.'));
        if (k === 3) say(quill('Two minutes. I can see you without instruments now.'));
        if (k === 5) say(tarr('Brace yourselves down there! Here we come!'));
      });
    },
    make: () => draw({
      id: 'landing', seed: 6607, core: { x: 30, y: 29 }, start: { blue: 150, red: 50, plate: 100 }, drones: 8,
      blue: [[21, 26, 22, 70], [41, 33, 22, 70], [30, 42, 18, 60], [38, 12, 10, 40], [12, 50, 10, 40], [55, 50, 10, 40]], red: [[39, 23, 16, 60], [22, 37, 16, 60], [50, 26, 12, 60]], green: [[6, 23, 16, 60]], loose: 30,
      ridges: [{ through: [[14, 14], [22, 10]], thick: 4 }, { through: [[46, 8], [54, 14]], thick: 4 }, { through: [[28, 56], [38, 58]], thick: 4 }],
      clear: [...Object.values(BEACON).map((s): [number, number, number] => [s.x + 1, s.y + 1, 7]), [31, 20, 4], [20, 40, 4], [42, 40, 4]],
    }),
  },
];

const byId = new Map(MISSIONS.map((m) => [m.id, m]));
export const missionOf = (w: World): Mission | undefined => (w.mission ? byId.get(w.mission.id) : undefined);

/** Whether a tile is kept free for a special part that is still to come. */
export function reserved(w: World, tile: number): boolean {
  const m = missionOf(w), x = tile % w.size, y = Math.floor(tile / w.size);
  return !!m?.spots && m.parts!.some((p) => {
    const s = m.spots![p]!;
    return !w.mission!.flags[p] && x >= s.x && y >= s.y && x < s.x + BUILDINGS[p].w && y < s.y + BUILDINGS[p].h;
  });
}

export function startMission(id: MissionId, hard: Hard = 'beginner'): World {
  const m = byId.get(id)!, w = m.make();
  if (hard !== 'beginner') w.mission!.hard = hard;
  w.nextWave = secs(m.waves.first);
  return w;
}
