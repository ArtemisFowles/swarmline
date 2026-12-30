import './style.css';
import { beltAt, beltCost, beltKey, deckAt, wholeLine } from './sim/belts';
import { GATE, BUILDINGS, RESOURCES, TICKS_PER_SECOND, TOWER_TYPES, type BuildingType } from './sim/data';
import { UPGRADES, allowed, unlocked } from './sim/research';
import { zones } from './sim/zones';
import { INSIDE, linesOf } from './sim/trains';
import { goalsOf } from './sim/objectives';
import { MISSIONS, hardOf, startMission, type MissionId } from './sim/missions';
import { command, getBuilding, step, totalOre, type Command, type GameEvent } from './sim/sim';
import { LAST_SEED, loadProgress, onClock, record, weekSeed } from './progress';
import { createSiege, isSiege } from './sim/siege';
import { createWide, createWorld, migrate, type ModeId, type World } from './sim/world';
import { $, Hud, SMALL } from './view/hud';
import { Sound } from './audio/sound';
import { Input } from './view/input';
import { Menu, type Slot } from './view/menu';
import { Renderer } from './view/renderer';

const YAW_KEY = 'swarmline-view-turn';

/** Each kind of game has its own saved game, so that starting one never loses another. */
const saveKey = (s: Slot) => (s === 'open' ? 'swarmline-save' : `swarmline-save-${s}`);
const LAST_KEY = 'swarmline-last';
const progress = loadProgress();

function loadSave(s: Slot): World | null {
  try {
    const w = migrate(JSON.parse(localStorage.getItem(saveKey(s)) ?? 'null'));
    // The basin used to be another game.
    if (w?.siege?.maze && w.siege.dealt === undefined) return null;
    // Last week's map is over.
    return w && s === 'weekly' && w.seed !== weekSeed(Date.now()) ? null : w;
  } catch { return null; }
}
// Tower defense can be played on after it is won, except for the trial in the basin.
const over = (w: World) => w.lost || (w.finishedTick !== null && !!(w.mission || w.mode) && (!w.siege || !!w.siege.maze));
function save() {
  try {
    localStorage.setItem(YAW_KEY, String(renderer.yaw));
    if (!slot) return;
    localStorage.setItem(LAST_KEY, slot);
    // A finished mission or scored game leaves nothing to go back to.
    if (slot !== 'open' && over(world)) localStorage.removeItem(saveKey(slot));
    else localStorage.setItem(saveKey(slot), JSON.stringify(world));
  } catch { /* storage unavailable: play without saving */ }
}

const newSeed = () => 1 + Math.floor(Math.random() * LAST_SEED);
/** The kind of game being played, or null while the menu is waiting for a choice. */
let slot: Slot | null = null;
let world = createWorld(newSeed());
let speed = 1, resumeSpeed = 1;

const renderer = new Renderer($<HTMLCanvasElement>('view'));
const input = new Input(renderer, () => world, send, $('box'), onKey);
const hud = new Hud(renderer, input);
const sound = new Sound(renderer, () => world);
renderer.onHit = (x, y) => sound.play('hit', { x, y });
renderer.onDeath = (x, y) => sound.play('splat', { x, y });
const menu = new Menu(progress, sound, {
  saved: (s) => { const w = s === slot ? world : loadSave(s); return w && !over(w) ? w : null; },
  resume: (s) => { if (s === slot) { for (const id of ['end', 'brief', 'menu']) $<HTMLDialogElement>(id).close(); } else { const w = loadSave(s); play(s, w ?? fresh(s)); } },
  begin: (s, seed) => {
    // A scored game given up partway still counts for the waves it beat.
    const old = s === slot ? world : loadSave(s);
    if (old?.mode && !onClock(old.mode)) record(progress, old);
    play(s, s === 'maze' && seed ? createSiege('maze', seed) : fresh(s));
  },
  close: () => $<HTMLDialogElement>('menu').close(),
  slot: () => slot,
  basin: () => (slot === 'maze' ? world.seed : null),
});

function handle(events: GameEvent[]) {
  renderer.effects(events, world.tick / TICKS_PER_SECOND);
  sound.events(events);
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
      menu.ending(world, record(progress, world));
      if (e.type === 'won') setSpeed(0);
      save();
    }
  }
}
/** The first line the remove tool would take up, shown in red. */
function doomedRail() {
  const a = input.area(), n = world.size;
  const l = a && linesOf(world).find((o) => o.tiles.slice(INSIDE, -INSIDE).some((t) => t % n >= a.x0 && t % n <= a.x1 && Math.floor(t / n) >= a.y0 && Math.floor(t / n) <= a.y1));
  return l ? { tiles: l.tiles, ok: false } : null;
}
function send(c: Command) { handle(command(world, c)); }
function setSpeed(s: number) { if (s) resumeSpeed = s; speed = s; }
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
const show = (draw: () => void) => { before = speed; setSpeed(0); draw(); };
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
const BASE_KEYS = ['0', 'tab', 'z', 't', 'n', 'o', 'v', 'r', 'f', 'g', 'b'];
function onKey(k: string) {
  if (world.siege) {
    const type = k === '0' && world.siege.maze ? 'block' : TOWER_TYPES[+k - 1];
    if (type) { input.startPlacing(type); return; }
    if (k === 'b') { drawShop(); return; }
    const up = UPGRADE_KEYS[k];
    if (up && input.building !== null && !input.tool && !input.ghost) send({ type: 'upgrade', id: input.building, pick: up });
    if (BASE_KEYS.includes(k)) return;
  }
  if (k === '1') input.startPlacing('depot');
  if (k === '2') input.startPlacing('bay');
  if (k === '3') input.startPlacing('turret');
  if (k === '4') input.startPlacing('heavy');
  if (k === '5') input.use('belt');
  if (k === '6') input.use('shield');
  if ((k === 'j' || k === 'k') && !unlocked(world, 'stop')) hud.toast(allowed(world, 'lab') ? 'Trains have to be researched first' : 'There are no trains here');
  else if (k === 'j') input.startPlacing('stop');
  else if (k === 'k') input.use('rail');
  if (k === 'i' && unlocked(world, 'net')) input.startPlacing('net');
  if (k === 'p') { if (input.selected.size && world.zones && zones(world).length < 2) hud.toast('Build a network mast first'); else if (input.selected.size) input.pickZone(); else if (world.zones) hud.toast('Select some drones first'); }
  if (k === '7') input.startPlacing('smelter');
  if (k === '8') input.startPlacing('factory');
  if (k === 'tab') input.flipDepot();
  if (k === '9') input.startPlacing('lab');
  if (k === '0') input.startPlacing('assembler');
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

function start(w: World) {
  world = w;
  input.reset();
  hud.reset();
  renderer.load(w);
  hud.openingView(w);
  renderer.distance = w.siege ? (innerWidth < innerHeight ? 105 : 92) : innerWidth < innerHeight ? 46 : 34;
  menu.hush();
  sound.reset();
  for (const id of ['end', 'brief', 'menu']) $<HTMLDialogElement>(id).close();
  setSpeed(1);
  if (w.lost) menu.ending(w, false);
}
const fresh = (s: Slot): World => (s === 'open' ? createWide(newSeed()) : MISSIONS.some((m) => m.id === s) ? startMission(s as MissionId, menu.hard) : isSiege(s) ? createSiege(s, newSeed())
  : createWide(s === 'weekly' ? weekSeed(Date.now()) : newSeed(), s as ModeId));
function play(s: Slot, w: World) {
  save();
  slot = s;
  start(w);
  save();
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
  if (id !== 'shop') d.addEventListener('close', () => setSpeed(before));
  // Other keys are ignored while a screen is open, so its own key closes it here, before it could open it again.
  addEventListener('keydown', (e) => {
    if (!d.open || e.key.toLowerCase() !== key || e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopImmediatePropagation();
    if (!e.repeat) d.close();
  }, true);
}
for (const r of RESOURCES) $(`holds-${r}`).onclick = () => input.assignDepot(r);
$('place-ok').onclick = () => input.confirmPlace();
$('place-no').onclick = () => { input.cancelTool(); };
$('menu-open').onclick = () => menu.open();
$('help-open').onclick = () => hud.help();
$('w-call').onclick = (e) => { e.stopPropagation(); send({ type: 'call-wave' }); };
$('g-show').onclick = (e) => { e.stopPropagation(); const p = hud.goalAt(world); if (p) renderer.target.set(p.x, p.y); };
$('help-close').onclick = () => $<HTMLDialogElement>('help').close();
$('end-go').onclick = () => { $<HTMLDialogElement>('end').close(); setSpeed(resumeSpeed); };
$('end-same').onclick = () => {
  if (world.mission) menu.setHard(hardOf(world));
  play(slot!, slot === 'open' ? createWorld(world.seed, undefined, world.size) : slot === 'maze' ? createSiege('maze', world.seed) : fresh(slot!));
};
$('end-new').onclick = () => (slot === 'maze' ? play('maze', fresh('maze')) : play('open', fresh('open')));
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
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
setInterval(save, 5000);

try {
  const turn = parseFloat(localStorage.getItem(YAW_KEY) ?? '');
  if (Number.isFinite(turn)) renderer.yaw = turn;
} catch { /* storage unavailable */ }
renderer.resize();
const recent = menu.last();
if (recent) world = loadSave(recent)!;
start(world);
$<HTMLDialogElement>('end').close();
menu.open();

// Fixed-rate simulation, free-rate drawing.
let last = performance.now(), owed = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  input.update(dt);
  // The game waits while any screen covers it, except the shop.
  const waits = !!document.querySelector('dialog[open]:not(#shop)');
  if (!waits) { owed += dt * speed * TICKS_PER_SECOND; if (speed) menu.update(dt); }
  while (owed >= 1) {
    renderer.beforeStep(world);
    handle(step(world));
    owed--;
  }
  const plan = input.trace?.belts() ?? null;
  const cost = plan ? beltCost(world, plan) : 0;
  renderer.watched = input.enemy;
  renderer.draw(world, owed, now / 1000, input.selected, input.building, input.ghost, plan, cost <= totalOre(world, 'blue') && !input.trace?.blocked, input.belt, input.plan(), input.area(), input.rail() ?? doomedRail(), input.net());
  hud.update(world, speed, now / 1000);
  sound.update(speed > 0 && !world.lost && !waits);
  if ($<HTMLDialogElement>('shop').open) { if (waits || !world.siege) $<HTMLDialogElement>('shop').close(); else drawShop(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For tests and tinkering in the browser console.
Object.assign(window, { swarmline: { get world() { return world; }, renderer, input, send, play, fresh, menu, sound, step: (n: number) => { for (; n > 0 && !world.lost && !over(world); n--) handle(step(world)); } } });
