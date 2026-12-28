import './style.css';
import { TICKS_PER_SECOND, type BuildingType } from './sim/data';
import { OBJECTIVES } from './sim/objectives';
import { command, step, type Command, type GameEvent } from './sim/sim';
import { createWorld, WORLD_VERSION, type World } from './sim/world';
import { $, Hud } from './view/hud';
import { Input } from './view/input';
import { Renderer } from './view/renderer';

const SAVE_KEY = 'swarmline-save';

function loadSave(): World | null {
  try {
    const w = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null');
    return w?.version === WORLD_VERSION ? w : null;
  } catch { return null; }
}
function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(world)); } catch { /* storage unavailable: play without saving */ }
}

const newSeed = () => 1 + Math.floor(Math.random() * 1e6);
let world = loadSave() ?? createWorld(newSeed());
let speed = 1, resumeSpeed = 1;

const renderer = new Renderer($<HTMLCanvasElement>('view'));
const input = new Input(renderer, () => world, send, $('box'), onKey);
const hud = new Hud(renderer, input);

function handle(events: GameEvent[]) {
  for (const e of events) {
    if (e.type === 'notice') hud.toast(e.text);
    if (e.type === 'objective') hud.toast(`Done: ${OBJECTIVES[e.index].title}`);
  }
}
function send(c: Command) { handle(command(world, c)); }
function setSpeed(s: number) { if (s) resumeSpeed = s; speed = s; }
const pickIdle = () => input.select(world.drones.filter((d) => !d.job).map((d) => d.id));
const pickAll = () => input.select(world.drones.map((d) => d.id));

function onKey(k: string) {
  if (k === '1') input.startPlacing('depot');
  if (k === '2') input.startPlacing('bay');
  if (k === 'f') pickIdle();
  if (k === 'g') pickAll();
  if (k === 'b') send({ type: 'queue-drone' });
  if (k === 'c') hud.goToCore(world);
  if (k === 'h') hud.help();
  if (k === ' ') setSpeed(speed ? 0 : resumeSpeed);
  if (k === 'escape') { if (input.ghost) input.ghost = null; else input.reset(); }
}

function start(w: World) {
  world = w;
  input.reset();
  hud.reset();
  renderer.load(w);
  hud.openingView(w);
  renderer.distance = innerWidth < innerHeight ? 44 : 32;
}

$('idle').onclick = pickIdle;
$('all').onclick = pickAll;
$('drone').onclick = () => send({ type: 'queue-drone' });
$('cancel-drone').onclick = () => send({ type: 'cancel-drone' });
$('demolish').onclick = () => { if (input.building !== null) send({ type: 'demolish', id: input.building }); };
$('place-ok').onclick = () => input.confirmPlace();
$('place-no').onclick = () => { input.ghost = null; };
$('help-open').onclick = () => hud.help();
$('help-close').onclick = () => $<HTMLDialogElement>('help').close();
$('new-map').onclick = () => { $<HTMLDialogElement>('help').close(); start(createWorld(newSeed())); save(); };
document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => { b.onclick = () => setSpeed(+b.dataset.speed!); });
document.querySelectorAll<HTMLElement>('[data-build]').forEach((b) => { b.onclick = () => input.startPlacing(b.dataset.build as BuildingType); });

const mini = $<HTMLCanvasElement>('mini');
const jump = (e: PointerEvent) => {
  if (!e.buttons) return;
  const r = mini.getBoundingClientRect();
  renderer.target.set(((e.clientX - r.left) / r.width) * world.size, ((e.clientY - r.top) / r.height) * world.size);
};
mini.addEventListener('pointerdown', (e) => { mini.setPointerCapture(e.pointerId); jump(e); });
mini.addEventListener('pointermove', jump);

addEventListener('resize', () => renderer.resize());
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
setInterval(save, 5000);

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
  renderer.draw(world, owed, now / 1000, input.selected, input.building, input.ghost);
  hud.update(world, speed, now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For tests and tinkering in the browser console.
Object.assign(window, { swarmline: { get world() { return world; }, renderer, input, send } });
