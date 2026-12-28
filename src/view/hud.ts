import { BUILDINGS, DRONE, TICKS_PER_SECOND, type BuildingType } from '../sim/data';
import { OBJECTIVES } from '../sim/objectives';
import { crewOf, droneCap, getBuilding, getCore, storageCap, totalOre } from '../sim/sim';
import { centre, type DroneStatus, type World } from '../sim/world';
import type { Input } from './input';
import type { Renderer } from './renderer';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const text = (id: string, s: string) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };
const attr = (e: Element, k: string, v: boolean) => { if (e.getAttribute(k) !== `${v}`) e.setAttribute(k, `${v}`); };

const STATUS: Record<DroneStatus, string> = {
  idle: 'idle', moving: 'moving', mining: 'mining', delivering: 'delivering', building: 'building',
  ferrying: 'ferrying', 'storage-full': 'waiting, storage full', 'no-ore': 'waiting for ore',
};

const KEYS = {
  mouse: [
    ['Click or drag a box', 'Select drones. Hold Shift to add more'],
    ['Right-click', 'Send drones to ore, a site, a depot or open ground'],
    ['W A S D or arrows', 'Move the camera. Dragging with the middle button also works'],
    ['Scroll', 'Zoom'],
    ['1, 2', 'Place a building. Hold Shift to place several'],
    ['F, G', 'Select idle drones, or all drones'],
    ['B', 'Build a drone'],
    ['Space', 'Pause. You can still give orders'],
    ['C', 'Go to the Core'],
    ['Esc', 'Cancel'],
  ],
  touch: [
    ['Tap', 'Select a drone or building'],
    ['Tap with drones selected', 'Send them to ore, a site or a depot'],
    ['Drag', 'Move the camera'],
    ['Pinch', 'Zoom'],
    ['Place a building', 'Pick it below, tap a spot, then press Place here'],
  ],
};

export class Hud {
  private labels = new Map<number, HTMLElement>();
  private miniAt = 0;

  constructor(private r: Renderer, private input: Input) {
    for (const b of document.querySelectorAll<HTMLElement>('[data-build]')) {
      const d = BUILDINGS[b.dataset.build as BuildingType];
      b.querySelector('span')!.textContent = `${d.cost} ore`;
      b.title = d.blurb;
    }
  }

  reset() {
    this.miniAt = 0;
    this.labels.forEach((e) => e.remove());
    this.labels.clear();
  }

  toast(msg: string) {
    const box = $('toasts');
    if ([...box.children].some((c) => c.textContent === msg)) return;
    const e = document.createElement('div');
    e.textContent = msg;
    box.append(e);
    if (box.children.length > 3) box.firstElementChild!.remove();
    setTimeout(() => e.remove(), 4000);
  }

  help() {
    const dl = $('keys');
    dl.replaceChildren(...KEYS[this.input.touch ? 'touch' : 'mouse'].flatMap(([k, v]) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      return [dt, dd];
    }));
    $<HTMLDialogElement>('help').showModal();
  }

  update(w: World, speed: number, time: number) {
    const core = getCore(w), cap = droneCap(w), idle = w.drones.filter((d) => !d.job).length;
    text('s-core', `${core.ore}/${BUILDINGS.core.storage}`);
    text('s-total', `${totalOre(w)}/${storageCap(w)}`);
    text('s-drones', `${w.drones.length}/${cap}`);
    for (const b of document.querySelectorAll<HTMLElement>('[data-speed]')) attr(b, 'aria-pressed', +b.dataset.speed! === speed);
    for (const b of document.querySelectorAll<HTMLElement>('[data-build]')) attr(b, 'aria-pressed', this.input.ghost?.type === b.dataset.build);

    text('idle-n', `${idle} idle`);
    attr($('idle'), 'aria-disabled', idle === 0);
    const secs = Math.ceil(core.timer / TICKS_PER_SECOND);
    text('drone-n', core.queue ? (core.timer ? `${secs} s, ${core.queue} queued` : `waiting for ${DRONE.cost} ore`)
      : w.drones.length >= cap ? 'limit reached' : `${DRONE.cost} ore`);
    attr($('drone'), 'aria-disabled', w.drones.length + core.queue >= cap);

    this.goal(w);
    this.panel(w);
    this.drawLabels(w);
    if (time - this.miniAt > 0.15) { this.miniAt = time; this.minimap(w); }
  }

  private goal(w: World) {
    const o = OBJECTIVES[w.objective];
    if (!o) {
      const s = Math.floor((w.finishedTick ?? 0) / TICKS_PER_SECOND);
      text('g-title', 'All goals complete');
      text('g-count', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
      text('g-hint', 'That is the end of this version. Keep building, or start a new map from Controls.');
      $('g-bar').style.width = '100%';
      return;
    }
    const p = Math.min(o.goal, o.progress(w));
    text('g-title', o.title);
    text('g-count', `${p}/${o.goal}`);
    text('g-hint', (this.input.touch && o.touchHint) || o.hint);
    $('g-bar').style.width = `${(p / o.goal) * 100}%`;
  }

  private panel(w: World) {
    const { ghost, selected, building } = this.input;
    const b = building === null ? undefined : getBuilding(w, building);
    $('panel').hidden = !ghost && !selected.size && !b;
    $('place-ok').hidden = !ghost || !this.input.touch;
    $('place-no').hidden = !ghost;
    $('demolish').hidden = !!ghost || !b || b.type === 'core';
    $('cancel-drone').hidden = !!ghost || b?.type !== 'core' || !b.queue;
    if (ghost) {
      text('p-title', BUILDINGS[ghost.type].name);
      text('p-text', ghost.ok ? BUILDINGS[ghost.type].blurb : 'Blocked here. Find clear ground.');
    } else if (b) {
      const d = BUILDINGS[b.type];
      text('p-title', b.done ? d.name : `${d.name} site`);
      text('p-text', b.done ? d.blurb : `${b.delivered} of ${d.cost} ore delivered. Drones on it: ${crewOf(w, b.id)}`);
    } else if (selected.size) {
      const n = new Map<string, number>();
      for (const d of w.drones) if (selected.has(d.id)) n.set(STATUS[d.status], (n.get(STATUS[d.status]) ?? 0) + 1);
      text('p-title', `${selected.size} ${selected.size === 1 ? 'drone' : 'drones'}`);
      text('p-text', [...n].map(([s, k]) => (selected.size === 1 ? s : `${k} ${s}`)).join(' · '));
    }
  }

  private drawLabels(w: World) {
    const seen = new Set<number>();
    for (const l of this.r.labels(w)) {
      seen.add(l.id);
      let e = this.labels.get(l.id);
      if (!e) { e = document.createElement('span'); $('labels').append(e); this.labels.set(l.id, e); }
      if (e.textContent !== l.text) e.textContent = l.text;
      e.className = l.warn ? 'warn' : '';
      e.style.transform = `translate(${l.x.toFixed(1)}px,${l.y.toFixed(1)}px) translate(-50%,0)`;
    }
    for (const [id, e] of this.labels) if (!seen.has(id)) { e.remove(); this.labels.delete(id); }
  }

  private minimap(w: World) {
    const cv = $<HTMLCanvasElement>('mini'), g = cv.getContext('2d')!, k = cv.width / w.size;
    g.fillStyle = '#7a4f73';
    g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < w.ore.length; i++) {
      if (!w.rocks[i] && w.ore[i] <= 0) continue;
      g.fillStyle = w.rocks[i] ? '#523558' : '#3fe6cf';
      g.fillRect((i % w.size) * k, Math.floor(i / w.size) * k, k, k);
    }
    for (const b of w.buildings) {
      const d = BUILDINGS[b.type];
      g.fillStyle = b.done ? '#ffffff' : '#ffffff88';
      g.fillRect(b.x * k, b.y * k, d.w * k, d.h * k);
    }
    g.fillStyle = '#ff6f5c';
    for (const d of w.drones) g.fillRect(d.x * k - 2, d.y * k - 2, 4, 4);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.beginPath();
    for (const [x, y] of [[0, 0], [innerWidth, 0], [innerWidth, innerHeight], [0, innerHeight]]) {
      const p = this.r.groundAt(x, y);
      g.lineTo(p.x * k, p.y * k);
    }
    g.closePath();
    g.stroke();
  }

  goToCore(w: World) { const c = centre(getCore(w)); this.r.target.set(c.x, c.y); }

  /** Opening view: the Core, shifted toward the nearest ore so both are on screen. */
  openingView(w: World) {
    const c = centre(getCore(w));
    let best = c, bestD = Infinity;
    w.ore.forEach((o, i) => {
      if (o <= 0) return;
      const p = { x: (i % w.size) + 0.5, y: Math.floor(i / w.size) + 0.5 }, d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < bestD) { bestD = d; best = p; }
    });
    const k = bestD < 14 ? 0.5 : 0;
    this.r.target.set(c.x + (best.x - c.x) * k, c.y + (best.y - c.y) * k);
  }
}
