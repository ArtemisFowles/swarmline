import './style.css';
import { beltAt, wholeLine } from './sim/belts';
import { BELT, BUILDINGS, RESOURCES, TICKS_PER_SECOND, type BuildingType, type SpecialTurret } from './sim/data';
import { UPGRADES } from './sim/research';
import { OBJECTIVES } from './sim/objectives';
import { command, getBuilding, step, totalOre, type Command, type GameEvent } from './sim/sim';
import { createWorld, migrate, type World } from './sim/world';
import { $, Hud } from './view/hud';
import { Input } from './view/input';
import { Renderer } from './view/renderer';

const SAVE_KEY = 'swarmline-save', YAW_KEY = 'swarmline-view-turn';

function loadSave(): World | null {
  try {
    return migrate(JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null'));
  } catch { return null; }
}
function save() {
  try {
    localStorage.setItem(YAW_KEY, String(renderer.yaw));
    localStorage.setItem(SAVE_KEY, JSON.stringify(world)); } catch { /* storage unavailable: play without saving */ }
}

const newSeed = () => 1 + Math.floor(Math.random() * 1e6);
let world = loadSave() ?? createWorld(newSeed());
let speed = 1, resumeSpeed = 1;

const renderer = new Renderer($<HTMLCanvasElement>('view'));
const input = new Input(renderer, () => world, send, $('box'), onKey);
const hud = new Hud(renderer, input);

function handle(events: GameEvent[]) {
  renderer.effects(events);
  for (const e of events) {
    if (e.type === 'notice') hud.toast(e.text);
    if (e.type === 'objective') hud.toast(`Done: ${OBJECTIVES[e.index].title}`);
    if (e.type === 'wave') hud.toast(`Wave ${e.wave} is on its way`);
    if (e.type === 'attacked') hud.toast(`${BUILDINGS[getBuilding(world, e.id)!.type].name} under attack`);
    if (e.type === 'belt-cut') hud.toast('The swarm cut a belt');
    if (e.type === 'destroyed') hud.toast(`${BUILDINGS[e.building].name} destroyed`);
    if (e.type === 'won' || e.type === 'lost') { hud.ending(world); if (e.type === 'won') setSpeed(0); save(); }
  }
}
function send(c: Command) { handle(command(world, c)); }
function setSpeed(s: number) { if (s) hud.resume = resumeSpeed = s; speed = s; }
const pickIdle = () => input.select(world.drones.filter((d) => !d.job).map((d) => d.id));
const pickAll = () => input.select(world.drones.map((d) => d.id));

const toggleAuto = () => send({ type: 'auto-load', on: !world.autoLoad });
const toggleRepair = () => send({ type: 'auto-repair', on: !world.autoRepair });
const SHOW_KEY = 'swarmline-show';
try { Object.assign(hud, JSON.parse(localStorage.getItem(SHOW_KEY) ?? '{}')); } catch { /* storage unavailable */ }
function keepShown() {
  const { folded, shut, showLabels } = hud;
  try { localStorage.setItem(SHOW_KEY, JSON.stringify({ folded, shut, showLabels })); } catch { /* storage unavailable */ }
}
const toggleLabels = () => { hud.showLabels = !hud.showLabels; keepShown(); };
/** The game waits while one of the big screens is open. */
let before = 1;
const show = (draw: () => void) => { before = speed; setSpeed(0); draw(); };
const drawTree = () => hud.research(world, (id) => { send({ type: 'research', id }); drawTree(); });
const drawSwarm = () => hud.swarm(world, (enemy, on) => { send({ type: 'use-enemy', enemy, on }); drawSwarm(); }, (enemy) => {
  // Close the screen, and make sure the game runs, so they can be watched.
  before = before || resumeSpeed;
  $<HTMLDialogElement>('swarm').close();
  send({ type: 'send-enemy', enemy });
});
const demolish = () => { if (input.building !== null) send({ type: 'demolish', id: input.building }); };
function removeBelts(all: boolean) {
  if (input.belt === null) return;
  send({ type: 'remove-belts', tiles: all ? wholeLine(world, input.belt) : [input.belt] });
  input.belt = null;
}

function onKey(k: string) {
  if (k === '1') input.startPlacing('depot');
  if (k === '2') input.startPlacing('bay');
  if (k === '3') input.startPlacing('turret');
  if (k === '4') input.startPlacing('heavy');
  if (k === '5') input.use('belt');
  if (k === '6') input.use('shield');
  if (k === '7') input.startPlacing('smelter');
  if (k === '8') input.startPlacing('factory');
  if (k === 'tab') input.flipDepot();
  if (k === '9') input.startPlacing('lab');
  if (k === '0') input.startPlacing('assembler');
  if (k === 'z') {
    const have = UPGRADES.flatMap((u) => (u.unlocks && world.research.includes(u.id) ? [u.unlocks] : []));
    if (have.length) input.startPlacing(have[(have.indexOf(input.ghost?.type as SpecialTurret) + 1) % have.length]);
    else hud.toast('Research unlocks special turrets');
  }
  if (k === 't') show(drawTree);
  if (k === 'n') show(drawSwarm);
  if (k === 'l') toggleLabels();
  if (k === 'v') toggleRepair();
  if (k === 'r') toggleAuto();
  if (k === 'x' || k === 'delete') {
    if (input.belt !== null) removeBelts(true);
    else if (input.building !== null) demolish();
    else input.use('remove');
  }
  if (k === 'f') pickIdle();
  if (k === 'g') pickAll();
  if (k === 'b') send({ type: 'queue-drone' });
  if (k === 'c') hud.goToCore(world);
  if (k === 'h') hud.help();
  if (k === ' ') setSpeed(speed ? 0 : resumeSpeed);
  if (k === 'escape') { if (!input.cancelTool()) input.reset(); }
}

function start(w: World) {
  world = w;
  input.reset();
  hud.reset();
  renderer.load(w);
  hud.openingView(w);
  renderer.distance = innerWidth < innerHeight ? 46 : 34;
  $<HTMLDialogElement>('end').close();
  if (w.lost) hud.ending(w);
}

$('idle').onclick = pickIdle;
$('all').onclick = pickAll;
$('drone').onclick = () => send({ type: 'queue-drone' });
$('cancel-drone').onclick = () => send({ type: 'cancel-drone' });
$('demolish').onclick = demolish;
$('remove-line').onclick = () => removeBelts(true);
$('remove-tile').onclick = () => removeBelts(false);
for (const t of ['belt', 'shield', 'remove'] as const) $(t).onclick = () => input.use(t);
$('goal').onclick = () => { hud.folded = !hud.folded; keepShown(); };
$('labels-on').onclick = toggleLabels;
// Phones have one speed button. It starts a paused game, and otherwise goes to the next speed.
$('speed-next').onclick = () => setSpeed(speed ? { 1: 2, 2: 4, 4: 1 }[speed]! : resumeSpeed);
$('auto').onclick = toggleAuto;
$('mend').onclick = toggleRepair;
$('tree-open').onclick = () => show(drawTree);
$('swarm-open').onclick = () => show(drawSwarm);
for (const [id, close, key] of [['research', 'r-close', 't'], ['swarm', 'swarm-close', 'n']]) {
  const d = $<HTMLDialogElement>(id);
  $(close).onclick = () => d.close();
  d.addEventListener('close', () => setSpeed(before));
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
$('help-open').onclick = () => hud.help();
$('help-close').onclick = () => $<HTMLDialogElement>('help').close();
$('new-map').onclick = () => { $<HTMLDialogElement>('help').close(); start(createWorld(newSeed())); save(); };
$('end-go').onclick = () => { $<HTMLDialogElement>('end').close(); setSpeed(resumeSpeed); };
$('end-same').onclick = () => { start(createWorld(world.seed)); setSpeed(1); save(); };
$('end-new').onclick = () => { start(createWorld(newSeed())); setSpeed(1); save(); };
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
start(world);

// Fixed-rate simulation, free-rate drawing.
let last = performance.now(), owed = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  input.update(dt);
  owed += dt * speed * TICKS_PER_SECOND;
  while (owed >= 1) {
    renderer.beforeStep(world);
    handle(step(world));
    owed--;
  }
  const plan = input.trace?.belts() ?? null;
  const cost = plan ? plan.filter((b) => !beltAt(world, b.tile)).length * BELT.cost : 0;
  renderer.draw(world, owed, now / 1000, input.selected, input.building, input.ghost, plan, cost <= totalOre(world, 'blue'), input.belt, input.plan(), input.area());
  hud.update(world, speed, now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For tests and tinkering in the browser console.
Object.assign(window, { swarmline: { get world() { return world; }, renderer, input, send } });
