import './style.css';
import { beltAt, beltCost, beltKey, deckAt, wholeLine } from './sim/belts';
import { GATE, BUILDINGS, RESOURCES, TICKS_PER_SECOND, TOWER_TYPES, type BuildingType } from './sim/data';
import { UPGRADES, allowed, unlocked } from './sim/research';
import { zones } from './sim/zones';
import { INSIDE, railsOf } from './sim/trains';
import { goalsOf, won } from './sim/objectives';
import { MISSIONS, hardOf, startMission, type MissionId } from './sim/missions';
import { command, getBuilding, step, totalOre, type Command, type GameEvent } from './sim/sim';
import { LAST_SEED, loadProgress, onClock, record, weekSeed } from './progress';
import { createSiege, isSiege } from './sim/siege';
import { createRail, createWide, createWorld, migrate, type ModeId, type World } from './sim/world';
import { $, Hud, SLOT_KEYS, SMALL } from './view/hud';
import { Sound } from './audio/sound';
import { Input } from './view/input';
import { Lobby } from './view/lobby';
import { Menu, clock, type Slot } from './view/menu';
import { COLOURS, allDone, got, placeOf, ranked, standing, verdict, type Entry, type Standing } from './net/race';
import { Demo } from './demo';
import { dropGame, keepGame, keptGames, pack, readGame, renameGame, unpack } from './saves';
import { drawPictures } from './view/pictures';
import { Coop, type Spot } from './net/coop';
import { pulse } from './net/link';
import { sumOf } from './net/sync';
import { Renderer } from './view/renderer';
import { pacer } from './view/pace';

const YAW_KEY = 'swarmline-view-turn';

/** Each kind of game has its own saved game, so that starting one never loses another. */
const saveKey = (s: Slot, together = false) => (together ? `swarmline-coop-${s}` : s === 'open' ? 'swarmline-save' : `swarmline-save-${s}`);
const LAST_KEY = 'swarmline-last';
const progress = loadProgress();

function loadSave(s: Slot, together = false): World | null {
  try {
    const w = migrate(unpack(localStorage.getItem(saveKey(s, together))));
    // The basin used to be another game.
    if (w?.siege?.maze && w.siege.dealt === undefined) return null;
    // Last week's map is over.
    return w && s === 'weekly' && w.seed !== weekSeed(Date.now()) ? null : w;
  } catch { return null; }
}
// Tower defense can be played on after it is won, except for the trial in the basin.
const over = (w: World) => w.lost || (w.finishedTick !== null && !!(w.mission || w.mode) && (!w.siege || !!w.siege.maze));
/** Whether the player has been told that there is no room left to save. */
let told = false;
function save() {
  try {
    localStorage.setItem(YAW_KEY, String(left?.yaw ?? renderer.yaw));
    // A co-op game is kept by whoever hosts it, apart from the games played alone.
    if (!slot || coop.guest || coop.race) return;
    const key = saveKey(slot, coop.playing);
    if (!coop.playing) localStorage.setItem(LAST_KEY, slot);
    // A finished mission or scored game leaves nothing to go back to.
    if (slot !== 'open' && slot !== 'rail' && over(world)) localStorage.removeItem(key);
    else localStorage.setItem(key, pack(world));
    told = false;
  } catch (e) {
    // Without any storage there is nothing to be done. Without room, the player can make some.
    if (!told && (e as Error).name === 'QuotaExceededError') { told = true; hud.toast('This game can’t be saved: no room left. Delete a saved game in the menu'); }
  }
}
/** So little play is no loss. */
const BRIEF = 120 * TICKS_PER_SECOND;
/** Games that go on for hours. Starting another one never loses them. */
const long = (s: Slot) => s === 'open' || s === 'rail';
/**
 * Puts the game under way of a kind with the saved games, before another takes its place. Games that have hardly begun
 * are not worth it. Returns false if there is no room, and then nothing may take its place.
 */
function setAside(s: Slot, together: boolean, next: World): boolean {
  const old = loadSave(s, together);
  if (!old || over(old) || (old.seed === next.seed && old.tick === next.tick) || (!old.wave && old.tick < BRIEF)) return true;
  // Nor is one that was saved a moment ago.
  if (keptGames().some((k) => k.slot === s && !!k.coop === together && k.seed === old.seed && k.tick <= old.tick && old.tick < k.tick + BRIEF)) return true;
  return !!keepGame(old, s, saveName(s, old), { aside: true, ...(together ? { coop: true } : {}) });
}
/** A scored game given up partway still counts for the waves it beat. */
function giveUp(s: Slot) {
  const old = s === slot && !coop.playing ? world : loadSave(s);
  if (old?.mode && !onClock(old.mode)) record(progress, old);
}
const saveName = (s: Slot, w: World) => `${menu.title(s)}, wave ${w.wave}`;
const NO_ROOM = 'There is no room to keep the game you have under way. Delete a saved game first.';

const newSeed = () => 1 + Math.floor(Math.random() * LAST_SEED);
/** The kind of game being played, or null while the menu is waiting for a choice. */
let slot: Slot | null = null;
let world = createWorld(newSeed());
let speed = 1, resumeSpeed = 1;

/** Side by side: the maps of the others, each drawn into the same picture as this player's own, and whether they are in view. */
const boards: Renderer[] = [], shown: boolean[] = [];
/** How this player's own game stands. It stays as it is once the game is won or lost, whatever is played after that. */
let mine: Standing | null = null, settled = false;
/** While the menu is open, a demo plays behind it. This is where the player's own view was left. */
let demo: Demo | null = null, left: { x: number; y: number; far: number; yaw: number } | null = null;

const renderer = new Renderer($<HTMLCanvasElement>('view'));
const input = new Input(renderer, () => world, send, $('box'), onKey);
const hud = new Hud(renderer, input);
const sound = new Sound(renderer, () => world);
renderer.onHit = (x, y) => sound.play('hit', { x, y });
renderer.onDeath = (x, y) => sound.play('splat', { x, y });
const menu = new Menu(progress, sound, {
  saved: (s) => { const w = s === slot && !coop.playing ? world : loadSave(s); return w && !over(w) ? w : null; },
  resume: (s) => { if (s === slot && !coop.playing) { for (const id of ['end', 'brief', 'menu']) $<HTMLDialogElement>(id).close(); } else { const w = loadSave(s); play(s, w ?? fresh(s)); } },
  begin: (s, seed) => {
    giveUp(s);
    play(s, s === 'maze' && seed ? createSiege('maze', seed) : fresh(s));
  },
  close: () => $<HTMLDialogElement>('menu').close(),
  shared: (s) => { if (s === slot && coop.playing) return null; const w = loadSave(s, true); return w && !over(w) ? w : null; },
  share: (s) => { save(); lobby.open(s, menu.title(s)); },
  quit: (s, shared) => {
    if (!shared) giveUp(s);
    // The one being played would only save itself again.
    if (!shared && s === slot && !coop.playing) slot = null;
    try { localStorage.removeItem(saveKey(s, shared)); } catch { /* storage unavailable */ }
  },
  kept: keptGames,
  canKeep: () => !!slot && slot !== 'weekly' && !coop.guest && !coop.race && !over(world),
  keep: () => !!keepGame(world, slot!, saveName(slot!, world), coop.playing ? { coop: true } : {}),
  load: (k) => {
    save();
    const w = readGame(k.id);
    if (!w) return 'This saved game can’t be read.';
    // What was set aside moves back, which also makes room. What the player saved stays as it is.
    const back = () => { if (k.aside) keepGame(w, k.slot, k.name, { aside: true, ...(k.coop ? { coop: true } : {}) }, k.at); };
    if (k.aside) dropGame(k.id);
    if (k.coop) {
      // Two are needed for this one, so it becomes the shared game that the lobby offers to go on with.
      if (coop.playing) { coop.leave(); slot = null; }
      if (!setAside(k.slot, true, w)) { back(); return NO_ROOM; }
      try { localStorage.setItem(saveKey(k.slot, true), pack(w)); } catch { back(); return NO_ROOM; }
      lobby.open(k.slot, menu.title(k.slot));
      return '';
    }
    if (!play(k.slot, w, false, true)) { back(); return NO_ROOM; }
    return '';
  },
  rename: renameGame,
  drop: dropGame,
  slot: () => slot,
  basin: () => (slot === 'maze' ? world.seed : null),
  together: (s, name, race, seed) => { save(); lobby.open(s, name, '', race, seed); },
  coop: () => (coop.playing ? { host: coop.host, code: coop.code, race: coop.race } : null),
  leave: () => { save(); coop.leave(); slot = null; menu.open(); },
});
const coop: Coop = new Coop({
  slot: () => slot!, world: () => world, speed: () => speed,
  play: (s, w, at) => { slot = s; start(w); applySpeed(at); },
  swap: (w) => {
    world = w;
    input.trace = null;
    if (demo) return;
    if (coop.guest) { const { x, y } = renderer.target, far = renderer.distance; renderer.load(w); renderer.target.set(x, y); renderer.distance = far; } else renderer.swap();
  },
  events: (ev, mine) => handle(mine ? ev : ev.filter((e) => e.type !== 'notice')),
  order: (c) => command(world, c),
  setSpeed: applySpeed,
  toast: (t) => hud.toast(t),
  changed: () => { lobby.draw(); },
  ended: (why, code) => { slot = null; menu.open(); lobby.open(null, '', code ? `${why} Join again to go back in.` : why); $<HTMLInputElement>('co-in').value = code; },
}, __RULES__);
const lobby = new Lobby(coop, {
  saved: (s) => { const w = loadSave(s, true); return w && !over(w) ? clock(w.tick) : null; },
  start: (s, saved, seed) => play(s, (saved && loadSave(s, true)) || (s === 'maze' && seed ? createSiege('maze', seed) : fresh(s)), true),
});

function handle(events: GameEvent[]) {
  if (!demo) { renderer.effects(events, world.tick / TICKS_PER_SECOND); sound.events(events); }
  for (const e of events) {
    if (e.type === 'notice') hud.toast(e.text);
    if (e.type === 'objective') hud.toast(`Done: ${goalsOf(world)[e.index].title}`);
    if (e.type === 'wave') hud.toast(`Wave ${e.wave} is on its way`);
    if (e.type === 'attacked') hud.toast(`${BUILDINGS[getBuilding(world, e.id)!.type].name} under attack`);
    if (e.type === 'belt-cut') hud.toast('The swarm cut a belt');
    if (e.type === 'destroyed') hud.toast(`${BUILDINGS[e.building].name} destroyed`);
    if (e.type === 'raised') { const b = getBuilding(world, e.id); if (b) hud.toast(`${BUILDINGS[b.type].name} is now Mark ${b.mark}`); }
    if (e.type === 'charging') hud.toast(`Stage ${e.stage} is powering up. The whole swarm is coming for the Gate`);
    if (e.type === 'stage' && e.stage < GATE.stages.length) hud.toast(`Stage ${e.stage} finished: ${GATE.stages[e.stage - 1].gives}`);
    if (e.type === 'broken') hud.toast(`${BUILDINGS[e.building].name} broke down. Drones have to repair it`);
    if (e.type === 'say') menu.say(e.lines);
    if (e.type === 'ranked') hud.toast(`${BUILDINGS[getBuilding(world, e.id)!.type].name} can be upgraded`);
    if (e.type === 'heart') hud.toast(`You got a swarm heart! ${input.touch ? 'Spend it' : 'Press B to spend it'} in the shop`);
    if (e.type === 'leak') { hud.leaked(); if (e.lives) hud.toast('One got through to the Core'); }
    if (e.type === 'won' || e.type === 'lost') {
      // Records are for games played alone, which each side of a race is.
      menu.ending(world, !coop.together && record(progress, world));
      if (coop.guest) { $('end-same').hidden = $('end-new').hidden = true; }
      if (e.type === 'won' && !coop.guest) setSpeed(0);
      save();
    }
  }
}
/** The first line the remove tool would take up, shown in red. */
function doomedRail() {
  const a = input.area(), n = world.size;
  const l = a && railsOf(world).find((o) => o.tiles.slice(INSIDE, 'at' in o ? -INSIDE : undefined).some((t) => t % n >= a.x0 && t % n <= a.x1 && Math.floor(t / n) >= a.y0 && Math.floor(t / n) <= a.y1));
  return l ? { tiles: l.tiles, ok: false, open: !('at' in l) } : null;
}
function send(c: Command) {
  if (coop.guest) { coop.ask(c); return; }
  handle(command(world, c));
  coop.ordered(c);
}
function applySpeed(s: number) { if (s) resumeSpeed = s; speed = s; }
/** In a co-op game, for both players. */
function setSpeed(s: number) {
  if (coop.together) { coop.setSpeed(s); return; }
  // Side by side nobody can stop the clock while they are still playing.
  if (!s && racing()) { hud.toast('No pausing in multiplayer tower defense'); return; }
  applySpeed(s);
}
/** Playing side by side, and not done yet. */
const racing = () => coop.race && coop.playing && !world.lost && !won(world);
const pickIdle = () => input.select(world.drones.filter((d) => !d.job).map((d) => d.id));
const pickAll = () => input.select(world.drones.map((d) => d.id));

const toggleAuto = () => send({ type: 'auto-load', on: !world.autoLoad });
const toggleRepair = () => send({ type: 'auto-repair', on: !world.autoRepair });
const SHOW_KEY = 'swarmline-show';
// Phones start with everything folded away.
if (SMALL.matches) hud.folded = hud.shut = true;
try { Object.assign(hud, JSON.parse(localStorage.getItem(SHOW_KEY) ?? '{}')); } catch { /* storage unavailable */ }
function keepShown() {
  const { folded, shut, showLabels } = hud;
  try { localStorage.setItem(SHOW_KEY, JSON.stringify({ folded, shut, showLabels })); } catch { /* storage unavailable */ }
}
const toggleLabels = () => { hud.showLabels = !hud.showLabels; keepShown(); };
/** The game waits while the research or swarm screen is open. */
let before = 1;
const show = (draw: () => void) => { if (!coop.together) { before = speed; setSpeed(0); } draw(); };
const drawTree = () => hud.research(world, (id, first) => { send({ type: 'research', id, first }); drawTree(); });
const drawShop = () => hud.shop(world, (good) => { send({ type: 'buy', good }); drawShop(); }, (relic) => { send({ type: 'relic', relic }); drawShop(); });
const drawSwarm = () => hud.swarm(world, (enemy, on) => { send({ type: 'use-enemy', enemy, on }); drawSwarm(); }, (enemy) => {
  // Close the screen, and make sure the game runs, so they can be watched.
  before = before || resumeSpeed;
  $<HTMLDialogElement>('swarm').close();
  send({ type: 'send-enemy', enemy });
});
const flip = () => { const b = input.building === null ? undefined : getBuilding(world, input.building); if (b) send({ type: 'switch', id: b.id, on: !!b.paused }); };
/** Upgrades the machine that is selected, or with `all` every one like it. */
const raise = (all = false) => { if (input.building !== null) send(getBuilding(world, input.building)?.type === 'gate' ? { type: 'charge', id: input.building } : { type: 'raise', id: input.building, all }); };
const demolish = () => { if (input.building !== null) send({ type: 'demolish', id: input.building }); };
function removeBelts(all: boolean) {
  if (input.line !== null) { send({ type: 'lift-rail', id: input.line }); input.line = null; return; }
  const picked = input.belt === null ? undefined : deckAt(world, input.belt) ?? beltAt(world, input.belt);
  if (!picked) return;
  send({ type: 'remove-belts', tiles: all ? wholeLine(world, picked) : [beltKey(world, picked)], exact: true });
  input.belt = null;
}

/** Keys that only make sense with drones, ore or research. */
/** Tower defense: upgrades the turret that is selected, if it has earned one. */
const UPGRADE_KEYS: Record<string, 'power' | 'rate' | 'range' | undefined> = { r: 'power', t: 'rate', y: 'range' };
const BASE_KEYS = ['tab', 'z', 't', 'n', 'o', 'v', 'r', 'f', 'g', 'b'];
/** Presses a button in the open part of the build menu. Each keeps its key, also while others are still missing. */
function pickSlot(at: number) {
  const b = document.querySelector<HTMLElement>(`[data-group=${hud.tab}]`)!.children[at] as HTMLElement | undefined;
  if (!b) return;
  if (!b.hidden) { b.click(); return; }
  const type = (b.id === 'rail' ? 'stop' : b.dataset.build) as BuildingType | undefined, name = b.querySelector('b')!.textContent;
  hud.toast(UPGRADES.some((u) => u.unlocks === type && allowed(world, 'lab') && !world.research.includes(u.id)) ? `${name}: not researched yet` : `${name}: not available here`);
}
/** Opens the next part of the build menu. */
function nextTab() {
  const tabs = [...document.querySelectorAll<HTMLElement>('[data-tab]')].filter((t) => !t.hidden), at = tabs.findIndex((t) => t.dataset.tab === hud.tab);
  hud.tab = tabs[(at + 1) % tabs.length].dataset.tab!;
  hud.shut = false;
  keepShown();
}
function onKey(k: string) {
  if (world.siege) {
    const type = k === '0' && world.siege.maze ? 'block' : TOWER_TYPES[+k - 1];
    if (type) { input.startPlacing(type); return; }
    if (k === 'b') { drawShop(); return; }
    const up = UPGRADE_KEYS[k];
    if (up && input.building !== null && !input.tool && !input.ghost) send({ type: 'upgrade', id: input.building, pick: up });
    if (BASE_KEYS.includes(k)) return;
  }
  if (!world.siege && SLOT_KEYS.includes(k)) pickSlot(SLOT_KEYS.indexOf(k));
  if (!world.siege && (k === '`' || k === '§')) nextTab();
  if ((k === 'j' || k === 'k') && !unlocked(world, 'stop')) hud.toast(allowed(world, 'lab') ? 'Trains have to be researched first' : 'There are no trains here');
  else if (k === 'j') input.startPlacing('stop');
  else if (k === 'k') input.use('rail');
  if (k === 'i' && unlocked(world, 'net')) input.startPlacing('net');
  if (k === 'p') { if (input.selected.size && world.zones && zones(world).length < 2) hud.toast('Build a network mast first'); else if (input.selected.size) input.pickZone(); else if (world.zones) hud.toast('Select some drones first'); }
  if (k === 'tab') input.flipDepot();
  if (k === 'z') {
    const have = UPGRADES.flatMap((u) => (u.unlocks && BUILDINGS[u.unlocks].turret && world.research.includes(u.id) ? [u.unlocks] : []));
    if (have.length) input.startPlacing(have[(have.indexOf(input.ghost?.type as BuildingType) + 1) % have.length]);
    else hud.toast('Research unlocks special turrets');
  }
  if (k === 't') show(drawTree);
  if (k === 'n') show(drawSwarm);
  if (k === 'l') toggleLabels();
  if (k === 'o') flip();
  if (k === 'u' && !world.siege && !input.tool && !input.ghost) raise();
  if (k === 'v') toggleRepair();
  if (k === 'r' && !input.turn() && !input.swapBridge()) toggleAuto();
  // X only ever picks up the remove tool, so it can't destroy whatever happens to be selected.
  if (k === 'x') input.use('remove');
  if (k === 'delete') {
    if (input.belt !== null || input.line !== null) removeBelts(true);
    else demolish();
  }
  if (k === 'f') pickIdle();
  if (k === 'g') pickAll();
  if (k === 'b') send({ type: 'queue-drone' });
  if (k === 'c') hud.goToCore(world);
  if (k === 'h') menu.open();
  if (k === 'm') { sound.set({ muted: !sound.muted }); hud.toast(sound.muted ? 'Sound off' : 'Sound on'); }
  if (k === ' ') setSpeed(speed ? 0 : resumeSpeed);
  if (k === 'escape') { if (!input.cancelTool()) input.reset(); }
}

/** Whether the map of the current game has been drawn. At first the menu covers it, so that can wait. */
let drawn = true;
function start(w: World, covered = false) {
  world = w;
  input.reset();
  hud.reset();
  // Whatever the menu showed is over.
  if (left) renderer.yaw = left.yaw;
  demo = left = null;
  document.body.classList.remove('splash');
  renderer.film();
  drawn = !covered;
  layOut(w);
  if (drawn) renderer.load(w);
  hud.openingView(w);
  renderer.distance = w.siege ? (innerWidth < innerHeight ? 105 : 92) : innerWidth < innerHeight ? 46 : 34;
  menu.hush();
  $('end-race').hidden = $('end-watch').hidden = true;
  sound.reset();
  for (const id of ['end', 'brief', 'menu', 'coop', 'research', 'swarm', 'shop', 'help']) $<HTMLDialogElement>(id).close();
  applySpeed(1);
  if (w.lost) menu.ending(w, false);
}
/** Has the demo play for as long as the menu is open. */
function behindMenu(dt: number): boolean {
  const open = $<HTMLDialogElement>('menu').open;
  if (!open) {
    if (demo && left) {
      const { x, y, far, yaw } = left;
      demo = left = null;
      document.body.classList.remove('splash');
      renderer.film();
      renderer.yaw = yaw;
      renderer.tone = coop.race && coop.playing ? COLOURS[coop.seat] : null;
      renderer.load(world);
      renderer.target.set(x, y);
      renderer.distance = far;
    } else if (!drawn) renderer.load(world);
    drawn = true;
    return false;
  }
  if (!demo || demo.done) {
    left ??= { x: renderer.target.x, y: renderer.target.y, far: renderer.distance, yaw: renderer.yaw };
    demo = new Demo();
    // Without motion there is one still picture, of the base at work.
    if (still.matches) demo.run(28, () => {}, () => {});
    document.body.classList.add('splash');
    renderer.tone = null;
    renderer.load(demo.world);
  }
  const d = demo, alpha = d.run(still.matches ? 0 : dt, () => renderer.beforeStep(d.world), (ev) => renderer.effects(ev, d.world.tick / TICKS_PER_SECOND));
  renderer.film(d.view());
  $('fade').style.opacity = still.matches ? '0' : d.dark.toFixed(2);
  renderer.watched = renderer.over = null;
  renderer.draw(d.world, alpha, d.world.tick / TICKS_PER_SECOND + alpha / TICKS_PER_SECOND, new Set(), null, null, null, true, null, null, null, null, null);
  drawPictures();
  return true;
}
const still = matchMedia('(prefers-reduced-motion: reduce)');
const fresh = (s: Slot): World => (s === 'open' ? createWide(newSeed()) : s === 'rail' ? createRail(newSeed()) : MISSIONS.some((m) => m.id === s) ? startMission(s as MissionId, menu.hard) : isSiege(s) ? createSiege(s, newSeed())
  : createWide(s === 'weekly' ? weekSeed(Date.now()) : newSeed(), s as ModeId));
/** Starts or goes on with a game. Returns false if the one it would replace can't be kept. `loaded`: it comes from the saved games, and then no kind of game is lost to it. */
function play(s: Slot, w: World, together = false, loaded = false): boolean {
  save();
  if (!coop.race && (loaded || long(s)) && !setAside(s, together, w)) {
    for (const id of ['end', 'brief', 'coop']) $<HTMLDialogElement>(id).close();
    menu.open();
    menu.saves(NO_ROOM);
    return false;
  }
  if (!together) coop.leave();
  slot = s;
  // Before the lobby closes, or it would take that for giving up.
  coop.playing = together;
  if (coop.race) { world = w; coop.begin(); return true; }
  start(w);
  if (together) coop.begin();
  save();
  return true;
}

$('idle').onclick = pickIdle;
$('all').onclick = pickAll;
$('drone').onclick = () => send({ type: 'queue-drone' });
$('cancel-drone').onclick = () => send({ type: 'cancel-drone' });
$('switch').onclick = flip;
$('raise').onclick = () => raise();
$('raise-all').onclick = () => raise(true);
for (const pick of ['power', 'rate', 'range'] as const) $(`up-${pick}`).onclick = () => { if (input.building !== null) send({ type: 'upgrade', id: input.building, pick }); };
$('demolish').onclick = demolish;
$('remove-line').onclick = () => removeBelts(true);
$('remove-tile').onclick = () => removeBelts(false);
for (const t of ['belt', 'shield', 'rail', 'remove'] as const) $(t).onclick = () => input.use(t);
$('p-turn').onclick = () => input.turn();
$('p-bridge').onclick = () => input.swapBridge();
$('p-zone').onclick = () => input.pickZone();
$('p-close').onclick = () => { if (!input.cancelTool()) input.reset(); };
$('build-open').onclick = () => { hud.open = !hud.open; };
$('more').onclick = () => { hud.more = !hud.more; };
$('goal').onclick = () => { hud.folded = !hud.folded; keepShown(); };
$('labels-on').onclick = toggleLabels;
$('auto').onclick = toggleAuto;
$('mend').onclick = toggleRepair;
$('tree-open').onclick = () => show(drawTree);
$('shop-open').onclick = drawShop;
$('swarm-open').onclick = () => show(drawSwarm);
for (const [id, close, key] of [['research', 'r-close', 't'], ['swarm', 'swarm-close', 'n'], ['shop', 'shop-close', 'b']]) {
  const d = $<HTMLDialogElement>(id);
  $(close).onclick = () => d.close();
  // The shop never stopped the game, so there is nothing to start again.
  if (id !== 'shop') d.addEventListener('close', () => { if (!coop.together) setSpeed(before); });
  // Other keys are ignored while a screen is open, so its own key closes it here, before it could open it again.
  addEventListener('keydown', (e) => {
    if (!d.open || e.key.toLowerCase() !== key || e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopImmediatePropagation();
    if (!e.repeat) d.close();
  }, true);
}
for (const r of RESOURCES) $(`holds-${r}`).onclick = () => input.assignDepot(r);
$('place-ok').onclick = () => (input.tool === 'rail' ? input.layPart() : input.confirmPlace());
$('place-no').onclick = () => { input.cancelTool(); };
$('menu-open').onclick = () => menu.open();
$('help-open').onclick = () => hud.help();
$('w-call').onclick = (e) => { e.stopPropagation(); send({ type: 'call-wave' }); };
$('g-show').onclick = (e) => { e.stopPropagation(); const p = hud.goalAt(world); if (p) renderer.target.set(p.x, p.y); };
$('help-close').onclick = () => $<HTMLDialogElement>('help').close();
$('end-go').onclick = () => { $<HTMLDialogElement>('end').close(); setSpeed(resumeSpeed); };
/** Whether another game would be with the same partner. */
const stays = () => coop.together || (coop.race && coop.partner);
$('end-same').onclick = () => {
  if (world.mission) menu.setHard(hardOf(world));
  play(slot!, slot === 'open' || slot === 'rail' ? createWorld(world.seed, undefined, world.size) : slot === 'maze' ? createSiege('maze', world.seed) : fresh(slot!), stays());
};
$('end-new').onclick = () => (slot === 'maze' ? play('maze', fresh('maze'), stays()) : slot === 'rail' ? play('rail', fresh('rail'), stays()) : play('open', fresh('open'), stays()));
$('end-menu').onclick = () => menu.open();
document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => { b.onclick = () => setSpeed(+b.dataset.speed!); });
document.querySelectorAll<HTMLElement>('[data-build]').forEach((b) => { b.onclick = () => input.startPlacing(b.dataset.build as BuildingType); });

document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => { b.onclick = () => {
  // A second tap on the open tab folds it away.
  hud.shut = !hud.shut && hud.tab === b.dataset.tab;
  hud.tab = b.dataset.tab!;
  keepShown();
}; });

const mini = $<HTMLCanvasElement>('mini');
const jump = (e: PointerEvent) => {
  if (!e.buttons) return;
  const r = mini.getBoundingClientRect();
  const p = hud.miniToMap(world, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  renderer.target.set(p.x, p.y);
};
mini.addEventListener('pointerdown', (e) => { mini.setPointerCapture(e.pointerId); jump(e); });
mini.addEventListener('pointermove', jump);

addEventListener('resize', () => renderer.resize());
addEventListener('pagehide', () => {
  save();
  // From here on nothing is saved, or the shared game would take the place of one played alone.
  if (coop.playing) slot = null;
  if (coop.role) coop.leave();
});
addEventListener('pageshow', (e) => { if (e.persisted && !slot) menu.open(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
setInterval(save, 5000);

try {
  const turn = parseFloat(localStorage.getItem(YAW_KEY) ?? '');
  if (Number.isFinite(turn)) renderer.yaw = turn;
} catch { /* storage unavailable */ }
renderer.resize();
const recent = menu.last();
if (recent) world = loadSave(recent)!;
start(world, true);
$<HTMLDialogElement>('end').close();
menu.open();
// An invite link leads straight to the game it is for.
const joinHash = () => {
  if (!/^#join=/.test(location.hash)) return;
  const code = location.hash;
  history.replaceState(null, '', location.href.split('#')[0]);
  if (coop.playing) return;
  lobby.open(null);
  lobby.join(code);
};
joinHash();
addEventListener('hashchange', joinHash);

/** What this player is doing, for the partner to see. */
function doing(): Spot | null {
  const p = input.pointer && !document.querySelector('dialog[open]') ? renderer.spotAt(input.pointer.x, input.pointer.y) : null;
  if (!p) return null;
  const g = input.ghost, t = input.tool, n = input.selected.size;
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2), doing: g ? `placing: ${BUILDINGS[g.type].name}` : t === 'belt' ? 'drawing belts' : t === 'rail' ? 'laying track' : t === 'shield' ? 'building walls' : t === 'remove' ? 'removing' : n ? `${n} ${n === 1 ? 'drone' : 'drones'}` : '' };
}
const glide = { x: 0, y: 0, on: false };
// ---- Side by side ----

function layOut(w: World) {
  const on = coop.race && coop.playing;
  renderer.tone = on ? COLOURS[coop.seat] : null;
  renderer.bounds = null;
  mine = null;
  settled = false;
  $('sides').hidden = $('signs').hidden = !on;
  if (!on) { for (const b of boards) b.unload(); return; }
  const at = [{ x: 0, y: 0 }, ...coop.views.map((v) => placeOf(v.seat, coop.seat, w.size))], n = w.size;
  renderer.bounds = { x0: Math.min(...at.map((p) => p.x)), y0: Math.min(...at.map((p) => p.y)), x1: Math.max(...at.map((p) => p.x)) + n, y1: Math.max(...at.map((p) => p.y)) + n };
  coop.views.forEach((v, k) => {
    const b = boards[k] ??= new Renderer(renderer.canvas, renderer);
    b.tone = COLOURS[v.seat];
    b.off.set(at[k + 1].x, at[k + 1].y);
    b.load(v.world!);
  });
  const go = (name: string, seat: number, x: number, y: number) => {
    const b = document.createElement('button');
    b.style.setProperty('--of', COLOURS[seat]);
    b.append(Object.assign(document.createElement('b'), { textContent: name }), document.createElement('i'));
    b.title = 'Look at this map';
    b.onclick = () => { renderer.target.set(x + n / 2, y + n / 2); };
    return b;
  };
  const whole = Object.assign(document.createElement('button'), { textContent: 'See all maps' }), all = renderer.bounds;
  whole.onclick = () => { renderer.target.set((all.x0 + all.x1) / 2, (all.y0 + all.y1) / 2); renderer.distance = 1e3; };
  $('sides').replaceChildren(go('You', coop.seat, 0, 0), ...coop.views.map((v, k) => go(v.name, v.seat, at[k + 1].x, at[k + 1].y)), whole);
  $('signs').replaceChildren(...[coop.seat, ...coop.views.map((v) => v.seat)].map((seat) => { const e = document.createElement('span'); e.style.setProperty('--of', COLOURS[seat]); return e; }));
}
/** The games of the others go on, also while this one is paused. */
function others(dt: number) {
  if (!mine?.done) mine = standing(world);
  coop.pass(mine);
  coop.views.forEach((v, k) => { if (v.run(dt, (w) => boards[k].beforeStep(w), (ev) => { if (shown[k] && !demo) boards[k].effects(ev, v.world!.tick / TICKS_PER_SECOND); })) coop.fetch(v.seat); });
  const all: Entry[] = [{ name: 'You', me: true, here: true, s: mine }, ...coop.views.map((v) => ({ name: v.name, me: false, here: v.here, s: v.s }))];
  const put = (e: Element, t: string) => { if (e.textContent !== t) e.textContent = t; };
  const how = (e: Entry) => (!e.s ? 'just started' : e.s.done ? `finished, ${got(e.s)}` : !e.here ? `left, ${got(e.s)}` : e.s.basin ? `wave ${e.s.wave}, ${got(e.s)}` : `wave ${e.s.wave}, ${e.s.lives} ${e.s.lives === 1 ? 'life' : 'lives'}`);
  all.forEach((e, k) => put($('sides').children[k].lastElementChild!, how(e)));
  const end = $('end-race');
  // Whoever was watching gets the results once the last one is done.
  if (!settled && mine!.done && allDone(all)) { settled = true; if (!document.querySelector('dialog[open]')) $<HTMLDialogElement>('end').showModal(); }
  if (!$<HTMLDialogElement>('end').open) return;
  end.hidden = false;
  put(end.firstElementChild!, verdict(all) + (allDone(all) && coop.partner && coop.role === 'guest' ? ' The host can start another round.' : ''));
  const list = ranked(all).map((e) => `${e.name}: ${how(e)}`), ol = end.lastElementChild!;
  if ([...ol.children].map((e) => e.textContent).join() !== list.join()) ol.replaceChildren(...list.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  // The next round starts for everybody, so it has to wait until all are done.
  const next = !coop.partner || (coop.role === 'host' && allDone(all));
  $('end-same').hidden = !next;
  $('end-new').hidden = !next || slot !== 'maze';
  $('end-watch').hidden = false;
}
function drawOthers(now: number) {
  const n = world.size;
  coop.views.forEach((v, k) => { if (v.world && (shown[k] = boards[k].seen)) boards[k].draw(v.world, v.between, now / 1000, new Set(), null, null, null, true, null, null, null, null); });
  // Each map has its player's name above its far edge.
  [...$('signs').children].forEach((e, k) => {
    const v = coop.views[k - 1], o = k ? boards[k - 1].off : { x: 0, y: 0 }, p = renderer.toScreen(o.x + n / 2, o.y - 1.5, 1);
    const t = k ? `${v.name}${v.here ? '' : ' (left)'}` : 'You';
    if (e.textContent !== t) e.textContent = t;
    (e as HTMLElement).style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,-100%)`;
  });
}
input.onAway = () => hud.toast('That is somebody else’s map. You can only look');
$('end-watch').onclick = () => { $<HTMLDialogElement>('end').close(); };
function drawPartner(dt: number) {
  const el = $('partner'), tag = $('co-tag'), at = coop.playing ? coop.at : null;
  tag.hidden = !coop.together;
  if (coop.together) {
    const says = coop.partner ? 'Co-op: go to partner' : `Partner away. Code ${coop.code}`;
    if (tag.textContent !== says) tag.textContent = says;
    tag.classList.toggle('away', !coop.partner);
  }
  el.hidden = !at;
  if (!at) { glide.on = false; return; }
  const k = glide.on ? 1 - Math.exp(-dt * 14) : 1;
  glide.x += (at.x - glide.x) * k; glide.y += (at.y - glide.y) * k; glide.on = true;
  const p = renderer.toScreen(glide.x, glide.y);
  el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
  const says = at.doing || 'Partner', name = el.lastElementChild!;
  if (name.textContent !== says) name.textContent = says;
}
$('co-tag').onclick = () => { if (coop.at) renderer.target.set(coop.at.x, coop.at.y); else hud.toast(coop.partner ? 'Your partner is not pointing at the map' : `Your partner can come back with the code ${coop.code}`); };
/** Screens that stay open while a co-op game runs are drawn again when something on them changes. */
let screens = '';
function freshen() {
  const tree = $<HTMLDialogElement>('research').open, swarm = $<HTMLDialogElement>('swarm').open;
  const now = tree || swarm ? JSON.stringify([tree, swarm, world.queue, world.research, world.leftOut]) : '';
  if (now !== screens && screens) { if (tree) drawTree(); if (swarm) drawSwarm(); }
  screens = now;
}

// Fixed-rate simulation, free-rate drawing.
let last = performance.now(), owed = 0;
/** Runs the game up to now. Returns whether it waits. */
function advance(now: number, most: number): boolean {
  const dt = Math.min(most, (now - last) / 1000);
  last = now;
  // The game waits while any screen covers it, except the shop. A co-op game never does.
  const waits = !coop.together && !racing() && !!document.querySelector('dialog[open]:not(#shop)');
  if (coop.guest) {
    if (speed) menu.update(dt);
    owed = coop.catchUp(dt, () => { if (!demo) renderer.beforeStep(world); });
    return false;
  }
  if (!waits) { owed += dt * speed * TICKS_PER_SECOND; if (speed) menu.update(dt); }
  while (owed >= 1) {
    if (!demo) renderer.beforeStep(world);
    handle(step(world));
    coop.stepped();
    owed--;
  }
  if (coop.host) coop.flush();
  return waits;
}
// Nothing is drawn while the page is in the background, but a co-op game has to go on for the partner.
pulse(() => { if (document.hidden && (coop.together || racing())) { advance(performance.now(), 1); if (racing()) others(1); else coop.tell(null); } });
const due = pacer();
function frame(now: number) {
  if (!due(now)) { requestAnimationFrame(frame); return; }
  const dt = Math.min(0.1, (now - last) / 1000);
  if (!demo) input.update(dt);
  const waits = advance(now, coop.together || racing() ? 1 : 0.1);
  if (coop.race && coop.playing) others(dt);
  if (coop.together) { freshen(); coop.tell(doing()); }
  if (behindMenu(dt)) { sound.update(false, true); sound.mood('menu'); requestAnimationFrame(frame); return; }
  const plan = input.trace?.belts() ?? null;
  const cost = plan ? beltCost(world, plan) : 0;
  renderer.watched = input.enemy;
  renderer.over = input.pointed();
  renderer.draw(world, owed, now / 1000, input.selected, input.building, input.ghost, plan, cost <= totalOre(world, 'blue') && !input.trace?.blocked && !input.trace?.steep, input.belt, input.plan(), input.area(), input.rail() ?? doomedRail(), input.net());
  hud.update(world, speed, now / 1000);
  $('pause').hidden = racing();
  drawPartner(dt);
  if (coop.race && coop.playing) drawOthers(now);
  sound.update(speed > 0 && !world.lost && !waits);
  if ($<HTMLDialogElement>('shop').open) { if (waits || !world.siege) $<HTMLDialogElement>('shop').close(); else drawShop(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For tests and tinkering in the browser console.
Object.assign(window, { swarmline: { get world() { return world; }, renderer, input, send, play, fresh, menu, sound, coop, sumOf, get demo() { return demo; }, boards, step: (n: number) => { for (; n > 0 && !world.lost && !over(world); n--) handle(step(world)); } } });
