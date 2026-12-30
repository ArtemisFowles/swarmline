import { cellAt, spotAt } from '../sim/maze';
import { onPad, padNear } from '../sim/siege';
import { options, recipeOf, unlocked } from '../sim/research';
import { beltAt, deckAt } from '../sim/belts';
import { lostStation } from '../sim/trains';
import { BUILDINGS, type BuildingType, type Res, canTurn, footprint } from '../sim/data';
import { buildingAt, canPlace, nearestPatch, totalOre, type Command, type Target } from '../sim/sim';
import { planShield } from '../sim/shields';
import { NOWHERE, homeOf, zoneAt, zones } from '../sim/zones';
import { planRail, stationAt, trackAt, type RailPlan } from '../sim/trains';
import { centre, type World } from '../sim/world';
import type { Ghost, Renderer } from './renderer';
import { Trace } from './trace';

/** How long a finger rests, in milliseconds, before it draws instead of moving the map. */
const REST = 320;

/** What the player has selected or is doing. Not part of the simulation and not saved. */
export class Input {
  selected = new Set<number>();
  building: number | null = null;
  /** The creature that was clicked. */
  enemy: number | null = null;
  ghost: Ghost | null = null;
  /** The drawing tool in hand, the tile under the pointer, and the belt path being drawn. */
  tool: 'belt' | 'shield' | 'rail' | 'remove' | 'zone' | null = null;
  hover: number | null = null;
  /** Where a mouse without a tool in hand points, in pixels. */
  over: { x: number; y: number } | null = null;
  /** The building there. */
  pointed(): number | null {
    if (!this.over || this.tool || this.ghost) return null;
    const t = this.tileAt(this.over.x, this.over.y), n = this.world().size;
    return t < 0 ? null : buildingAt(this.world(), t % n, Math.floor(t / n))?.id ?? null;
  }
  trace: Trace | null = null;
  /** Belts drawn across others go over them on a bridge. Otherwise they make a splitter. */
  bridge = true;
  /** Shield tool: the last corner placed. */
  corner: number | null = null;
  /** Remove tool: where the drag began. */
  private areaFrom: number | null = null;
  /** Track tool: the points placed so far, the first of them in a station. */
  private points: number[] = [];
  private planned: { key: string; plan: RailPlan } | null = null;
  /** Selected train line. */
  line: number | null = null;
  /** Selected belt tile. */
  belt: number | null = null;
  /** Which ore new depots hold, once the player has chosen with Tab. */
  private depotFor: Res | null = null;
  touch = matchMedia('(pointer: coarse)').matches;
  /** Where the pointer is on the screen, if it is over the map. */
  pointer: { x: number; y: number } | null = null;
  private keys = new Set<string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private start = { x: 0, y: 0 };
  private mode: 'none' | 'click' | 'hold' | 'box' | 'pan' | 'paint' | 'belt' | 'rail' | 'area' = 'none';
  private pinched = false;
  /** The middle button is down and has not been dragged: letting go picks what is under it. */
  private picking = false;

  constructor(private r: Renderer, private world: () => World, private send: (c: Command) => void,
    private boxEl: HTMLElement, onKey: (key: string) => void) {
    const c = r.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    // Without this, some browsers start scrolling on a middle click.
    c.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointerleave', () => { this.hover = this.pointer = this.over = null; });
    c.addEventListener('pointercancel', (e) => this.cancel(e));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const px = e.deltaMode ? e.deltaY * 30 : e.deltaY;
      this.zoom(Math.exp(Math.max(-150, Math.min(150, px)) * 0.0015), e.clientX, e.clientY);
    }, { passive: false });
    addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'enter' && this.partial()) { e.preventDefault(); if (!e.repeat) this.layPart(); return; }
      if (k.startsWith('arrow') || k === ' ' || (k === 'tab' && this.ghost)) e.preventDefault();
      this.keys.add(k);
      if (!e.repeat) onKey(k);
    });
    // Space would otherwise also press whichever button was clicked last.
    addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
      if (e.key === ' ' && !document.querySelector('dialog[open]')) e.preventDefault();
    });
    addEventListener('blur', () => this.keys.clear());
  }

  /** Drops the current tool, or the selection if no tool is out. */
  cancelTool(): boolean {
    const had = !!this.ghost || !!this.tool;
    this.ghost = this.trace = this.tool = this.corner = this.areaFrom = null;
    this.points = [];
    return had;
  }

  /** Passes on an order from a button. */
  tell(c: Command) { this.send(c); }

  reset() { this.cancelTool(); this.selected.clear(); this.building = this.belt = this.enemy = this.line = null; }

  select(ids: number[]) { this.selected = new Set(ids); this.building = this.belt = this.enemy = this.line = null; }

  /** Lets the player choose another network for the selected drones. */
  pickZone() {
    if (this.tool === 'zone') { this.tool = null; return; }
    if (!this.selected.size || !this.world().zones) return;
    this.cancelTool();
    this.tool = 'zone';
  }
  /** The drone network to point out: null to show them all alike, undefined for none. */
  net(): number | null | undefined {
    const w = this.world();
    if (!w.zones) return undefined;
    if (this.tool === 'zone' && this.hover !== null && this.hover >= 0) return zoneAt(w, (this.hover % w.size) + 0.5, Math.floor(this.hover / w.size) + 0.5);
    if (this.ghost || this.tool === 'zone') return null;
    if (this.selected.size) {
      const homes = new Set(w.drones.filter((d) => this.selected.has(d.id)).map((d) => homeOf(w, d)));
      return homes.size === 1 ? [...homes][0] : null;
    }
    const b = this.building === null ? undefined : w.buildings.find((o) => o.id === this.building);
    return b && (b.type === 'net' || b.type === 'core') ? b.id : undefined;
  }

  /** Picks up a drawing tool, or puts it away if it is already in hand. */
  use(tool: 'belt' | 'shield' | 'rail' | 'remove') {
    const on = this.tool !== tool;
    this.reset();
    if (on) this.tool = tool;
  }

  /** The stretch of shield a click would place now. */
  plan() {
    return this.tool === 'shield' && this.hover !== null && this.hover >= 0 ? planShield(this.world(), this.corner, this.hover) : null;
  }

  /** The track that would be laid now, as far as the pointer. Null before the first station has been picked. */
  rail(): RailPlan | null {
    if (this.tool !== 'rail' || !this.points.length) return null;
    const w = this.world(), last = this.points[this.points.length - 1];
    const all = this.hover !== null && this.hover >= 0 && this.hover !== last ? [...this.points, this.hover] : this.points;
    const key = `${all}:${w.beltRev}:${w.nextId}:${w.buildings.length}`;
    if (this.planned?.key !== key) this.planned = { key, plan: planRail(w, all) };
    return this.planned.plan;
  }
  /** The track up to the last point that was picked, if it can be laid like that and finished later. */
  partial(): RailPlan | null {
    if (this.tool !== 'rail' || this.points.length < 2) return null;
    const w = this.world(), key = `${this.points}:${w.beltRev}:${w.nextId}:${w.buildings.length}`;
    if (this.partly?.key !== key) this.partly = { key, plan: planRail(w, this.points) };
    return this.partly.plan.part ? this.partly.plan : null;
  }
  private partly: { key: string; plan: RailPlan } | null = null;
  /** Lays the track as far as it has been picked. */
  layPart() {
    const plan = this.partial();
    if (plan) this.layRail(this.points, plan);
  }
  private layRail(points: number[], plan: RailPlan) {
    const paid = totalOre(this.world(), 'plate') >= plan.cost;
    this.send({ type: 'lay-rail', points, ...(plan.part ? { part: true } : {}) });
    if (paid && (plan.ok || plan.part)) this.points = [];
  }
  /** Track tool: the next point of the track. In another station, that finishes it. The same point again lays it that far. */
  private point(t: number) {
    const w = this.world(), n = this.points.length;
    if (t < 0) return;
    if (t === this.points[n - 1]) { this.layPart(); return; }
    if (!n) { if (stationAt(w, t) || trackAt(w, t)) this.points = [t]; else this.send({ type: 'lay-rail', points: [t] }); return; }
    const from = stationAt(w, this.points[0]), to = stationAt(w, t);
    if (to && to === from) return;
    const points = [...this.points, t], plan = planRail(w, points);
    if (plan.open && !plan.why) this.points = points; else this.layRail(points, plan);
  }

  /** The area being dragged with the remove tool, or the tile under the pointer. */
  area() {
    if (this.tool !== 'remove' || this.hover === null || this.hover < 0) return null;
    const n = this.world().size, a = this.areaFrom ?? this.hover, b = this.hover;
    return {
      x0: Math.min(a % n, b % n), x1: Math.max(a % n, b % n),
      y0: Math.min(Math.floor(a / n), Math.floor(b / n)), y1: Math.max(Math.floor(a / n), Math.floor(b / n)),
    };
  }

  /** Changes what the depot being placed will hold. The choice sticks for later depots. */
  flipDepot() {
    const g = this.ghost, list = g ? options(this.world(), g.type) : [];
    if (!g || !list.length) return;
    // A machine that has not been set starts with the first in its list.
    this.depotFor = g.holds = list[(Math.max(0, list.indexOf(g.holds)) + 1) % list.length];
  }

  private tileAt(sx: number, sy: number): number {
    const p = this.r.spotAt(sx, sy), n = this.world().size, x = Math.floor(p.x), y = Math.floor(p.y);
    return x < 0 || y < 0 || x >= n || y >= n ? -1 : y * n + x;
  }

  /** With belts in hand, chooses between going over other belts and splitting into them. */
  swapBridge(): boolean {
    if (this.tool !== 'belt') return false;
    this.bridge = !this.bridge;
    if (this.trace) this.trace.bridge = this.bridge;
    return true;
  }
  /** Kinds of buildings that were last placed turned. The next one of that kind starts out the same. */
  private turned = new Set<BuildingType>();
  /** Turns the building in hand by a quarter around its middle, if that makes any difference. */
  turn(): boolean {
    const g = this.ghost;
    if (!g || !canTurn(g.type)) return false;
    const c = centre(g), n = this.world().size;
    if (this.turned.has(g.type)) this.turned.delete(g.type); else this.turned.add(g.type);
    g.turned = this.turned.has(g.type);
    const d = footprint(g);
    g.x = Math.max(0, Math.min(n - d.w, Math.round(c.x - d.w / 2)));
    g.y = Math.max(0, Math.min(n - d.h, Math.round(c.y - d.h / 2)));
    g.ok = canPlace(this.world(), g.type, g.x, g.y, g.turned);
    return true;
  }

  startPlacing(type: BuildingType) {
    const same = this.ghost?.type === type;
    this.cancelTool();
    if (same) return;
    this.depotFor = null;
    this.ghost = { type, x: 0, y: 0, ok: false, holds: 'blue', turned: this.turned.has(type) };
    this.moveGhost(innerWidth / 2, innerHeight / 2);
  }

  /** Takes the kind of thing under the pointer in hand, to build another one set to the same item. */
  private pick(sx: number, sy: number) {
    const w = this.world(), t = this.tileAt(sx, sy), b = t < 0 ? undefined : buildingAt(w, t % w.size, Math.floor(t / w.size));
    if (b?.type === 'pylon' || (!b && t >= 0 && (beltAt(w, t) || deckAt(w, t)))) {
      const tool = b ? 'shield' : 'belt';
      if (this.tool !== tool) this.use(tool);
      this.hover = t;
      return;
    }
    if (!b || !BUILDINGS[b.type].buildable || !unlocked(w, b.type)) return;
    if (this.ghost?.type !== b.type) this.startPlacing(b.type);
    if (this.ghost && !!this.ghost.turned !== !!b.turned) this.turn();
    this.building = this.belt = this.enemy = null;
    this.depotFor = options(w, b.type).length ? recipeOf(b)?.to ?? b.holds : null;
    this.moveGhost(sx, sy);
  }

  /** Chooses what the depot in hand, or the selected one, holds. */
  assignDepot(holds: Res) {
    const b = this.building === null ? undefined : this.world().buildings.find((o) => o.id === this.building);
    if (!this.ghost && b?.type === 'stop') { this.send({ type: 'ship', id: b.id, res: holds, on: !b.sends?.includes(holds) }); return; }
    if (this.ghost) this.depotFor = this.ghost.holds = holds;
    else if (this.building !== null) this.send({ type: 'assign-depot', id: this.building, holds });
  }

  confirmPlace(keep = false) {
    const g = this.ghost;
    if (!g) return;
    if (this.away) { this.onAway(); return; }
    this.send({ type: 'place', building: g.type, x: g.x, y: g.y, turned: g.turned, drones: [...this.selected], holds: g.holds });
    if (g.ok && !keep) this.ghost = null;
  }

  /** Keyboard panning and ghost validity, once per frame. */
  update(dt: number) {
    const held = (...k: string[]) => (k.some((n) => this.keys.has(n)) ? 1 : 0);
    const s = this.r.distance * 0.5 * dt;
    const go = this.r.toGround((held('d', 'arrowright') - held('a', 'arrowleft')) * s, (held('s', 'arrowdown') - held('w', 'arrowup')) * s);
    this.r.target.x += go.x;
    this.r.target.y += go.y;
    this.r.yaw += (held('e') - held('q')) * 0.6 * dt;
    if (this.ghost) {
      this.ghost.ok = !this.away && canPlace(this.world(), this.ghost.type, this.ghost.x, this.ghost.y, this.ghost.turned);
      // Without a mouse there is no place a wall is about to go, until a finger draws one.
      this.ghost.unseen = this.away || this.touch && this.ghost.type === 'block' && this.mode !== 'paint';
    }
  }

  /** The pointer is over somebody else's map. */
  private away = false;
  /** Told when somebody tries to build there. */
  onAway = () => {};
  private moveGhost(sx: number, sy: number) {
    const g = this.ghost;
    if (!g) return;
    const p = this.r.spotAt(sx, sy, true), n = this.world().size;
    this.away = !!this.r.bounds && (p.x < -1 || p.y < -1 || p.x > n + 1 || p.y > n + 1);
    if (this.away) { g.ok = false; g.unseen = true; return; }
    // A station jumps to where a lost one was, to take over its track.
    const lost = g.type === 'stop' ? lostStation(this.world(), p.x, p.y) : undefined;
    g.turned = lost ? lost.turned : this.turned.has(g.type);
    const d = footprint(g);
    g.x = Math.max(0, Math.min(n - d.w, Math.round(p.x - d.w / 2)));
    g.y = Math.max(0, Math.min(n - d.h, Math.round(p.y - d.h / 2)));
    if (lost) Object.assign(g, lost);
    // In tower defense turrets jump to the nearest pad.
    const pad = this.world().siege && padNear(this.world(), p.x, p.y);
    if (pad) Object.assign(g, onPad(g.type, pad), { spot: BUILDINGS[g.type].turret && spotAt(this.world(), pad.x, pad.y) });
    g.ok = canPlace(this.world(), g.type, g.x, g.y, g.turned);
    const c = centre(g);
    g.holds = this.depotFor ?? (g.type === 'depot' ? nearestPatch(this.world(), c.x, c.y) : 'blue');
  }

  /** Zooms while keeping the point under the cursor in place. */
  private zoom(f: number, sx: number, sy: number) {
    const n = this.world().size, a = this.r.groundAt(sx, sy);
    this.r.distance *= f;
    this.r.placeCamera(n);
    const b = this.r.groundAt(sx, sy);
    this.r.target.x += a.x - b.x;
    this.r.target.y += a.y - b.y;
    this.r.placeCamera(n);
  }

  private pan(x0: number, y0: number, x1: number, y1: number) {
    const a = this.r.groundAt(x0, y0), b = this.r.groundAt(x1, y1);
    this.r.target.x += a.x - b.x;
    this.r.target.y += a.y - b.y;
    this.r.placeCamera(this.world().size);
  }

  private down(e: PointerEvent) {
    this.touch = e.pointerType === 'touch';
    try { this.r.canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.start = { x: e.clientX, y: e.clientY };
    clearTimeout(this.waiting);
    if (this.pointers.size > 1) { this.pinched = true; this.trace = this.areaFrom = null; return; }
    this.pinched = false;
    this.picking = e.button === 1;
    if (e.button === 1) { e.preventDefault(); this.mode = 'pan'; }
    else if (e.button === 2) {
      this.mode = 'none';
      if (this.trace) this.trace = null;
      else if (this.points.length) this.points.pop();
      else if (this.corner !== null) this.corner = null;
      else if (!this.cancelTool()) this.order(e.clientX, e.clientY);
    } else if (this.touch && (this.tool === 'remove' || this.ghost?.type === 'block')) {
      // A finger that drags moves the map. One that rests first draws a row, or an area to clear.
      this.mode = 'hold';
      const { clientX: x, clientY: y } = e;
      this.since = e.timeStamp;
      this.waiting = window.setTimeout(() => {
        if (this.mode !== 'hold' || this.pinched) return;
        navigator.vibrate?.(15);
        if (this.tool === 'remove') { this.mode = 'area'; this.hover = this.areaFrom = this.tileAt(x, y); }
        else if (this.ghost) { this.mode = 'paint'; this.painted = -1; this.moveGhost(x, y); }
      }, REST);
    } else if (this.tool === 'remove') {
      this.hover = this.areaFrom = this.tileAt(e.clientX, e.clientY);
      this.mode = 'area';
    } else if (this.tool === 'rail' && !this.touch) {
      // From station to station in one drag, or a click for each point.
      this.mode = 'rail';
      this.hover = this.tileAt(e.clientX, e.clientY);
      this.point(this.hover);
    } else if (this.tool === 'belt') {
      const t = this.tileAt(e.clientX, e.clientY);
      this.mode = 'belt';
      this.trace = t < 0 ? null : new Trace(this.world(), t, this.bridge);
    } else if (this.ghost?.type === 'block') {
      // Walls go down as the mouse is drawn along.
      this.mode = 'paint';
      this.painted = -1;
      this.paint(e.clientX, e.clientY);
    } else this.mode = 'click';
  }

  /** Counts down while a finger rests on the map. */
  private waiting = 0;
  /** When that finger came down, until it has moved. */
  private since = 0;
  /** The square a wall was drawn on last. */
  private painted = -1;
  private paint(sx: number, sy: number) {
    this.moveGhost(sx, sy);
    const g = this.ghost, c = g && centre(g), cell = c ? cellAt(c.x, c.y) : -1;
    if (!g || cell === this.painted) return;
    this.painted = cell;
    if (g.ok) this.confirmPlace(true);
  }

  private move(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    this.pointer = { x: e.clientX, y: e.clientY };
    this.hover = this.tool ? this.tileAt(e.clientX, e.clientY) : null;
    this.over = this.tool || this.ghost || e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY };
    if (!p) { if (e.pointerType !== 'touch') this.moveGhost(e.clientX, e.clientY); return; }
    const x0 = p.x, y0 = p.y;
    if (this.pointers.size === 2) {
      const o = [...this.pointers].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(x0 - o.x, y0 - o.y), after = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      this.pan((x0 + o.x) / 2, (y0 + o.y) / 2, (e.clientX + o.x) / 2, (e.clientY + o.y) / 2);
      if (after > 10) this.zoom(before / after, (e.clientX + o.x) / 2, (e.clientY + o.y) / 2);
    } else if (!this.pinched) {
      const far = Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) > (this.touch ? 10 : 5);
      if (this.mode === 'hold' && far) this.mode = 'pan';
      // On a slow screen the news of a quick drag arrives after the wait is over. It was a drag all the same.
      if (far && this.since) {
        if ((this.mode === 'paint' || this.mode === 'area') && e.timeStamp - this.since < REST) { this.mode = 'pan'; this.areaFrom = null; }
        this.since = 0;
      }
      if (this.mode === 'click' && far) this.mode = this.touch ? 'pan' : this.ghost ? 'click' : 'box';
      if (this.mode === 'belt' && this.trace && this.hover !== null && this.hover >= 0) this.trace.to(this.hover);
      if (far) this.picking = false;
      if (this.mode === 'pan' && !this.picking) this.pan(x0, y0, e.clientX, e.clientY);
      if (this.mode === 'box') this.showBox(e.clientX, e.clientY);
      if (this.mode === 'paint') {
        // In small steps, so that a quick stroke leaves no gaps.
        const steps = Math.ceil(Math.hypot(e.clientX - x0, e.clientY - y0) / 8);
        for (let k = 1; k <= steps; k++) this.paint(x0 + ((e.clientX - x0) * k) / steps, y0 + ((e.clientY - y0) * k) / steps);
      }
      if (!this.touch) this.moveGhost(e.clientX, e.clientY);
    }
    p.x = e.clientX;
    p.y = e.clientY;
  }

  private up(e: PointerEvent) {
    if (!this.pointers.delete(e.pointerId)) return;
    const mode = this.mode;
    clearTimeout(this.waiting);
    if (this.pointers.size || this.pinched) { this.mode = 'none'; return; }
    this.mode = 'none';
    this.boxEl.hidden = true;
    if (mode === 'click') this.click(e);
    if (mode === 'rail' && Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) > 5) {
      const t = this.tileAt(e.clientX, e.clientY);
      // A drag always begins in a station.
      if (this.points.length && t !== this.points[this.points.length - 1] && !(stationAt(this.world(), t) && stationAt(this.world(), this.points[0]) === stationAt(this.world(), t))) this.point(t);
    }
    if (mode === 'paint' && this.touch) this.paint(e.clientX, e.clientY);
    if (mode === 'hold') {
      if (this.tool === 'remove') {
        this.hover = this.tileAt(e.clientX, e.clientY);
        const a = this.area();
        if (a) this.send({ type: 'remove-area', ...a });
        this.hover = null;
      } else if (this.ghost) {
        this.moveGhost(e.clientX, e.clientY);
        // Sent even where it cannot go, to be told why.
        this.confirmPlace(true);
      }
    }
    if (mode === 'pan' && this.picking) this.pick(e.clientX, e.clientY);
    if (mode === 'area') {
      const a = this.area();
      this.areaFrom = null;
      if (a) this.send({ type: 'remove-area', ...a });
      if (this.touch) this.hover = null;
    }
    if (mode === 'belt') {
      const belts = this.trace?.belts() ?? [];
      this.trace = null;
      if (belts.length) this.send({ type: 'lay-belt', belts });
    }
    if (mode === 'box') {
      const [x0, x1] = [this.start.x, e.clientX].sort((a, b) => a - b);
      const [y0, y1] = [this.start.y, e.clientY].sort((a, b) => a - b);
      const hit = this.world().drones.filter((d) => {
        const s = this.r.droneOnScreen(d);
        return s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
      }).map((d) => d.id);
      this.select(e.shiftKey ? [...this.selected, ...hit] : hit);
    }
  }

  private cancel(e: PointerEvent) {
    this.pointers.delete(e.pointerId);
    clearTimeout(this.waiting);
    this.mode = 'none';
    this.trace = this.areaFrom = null;
    this.boxEl.hidden = true;
  }

  private showBox(x: number, y: number) {
    this.boxEl.hidden = false;
    Object.assign(this.boxEl.style, {
      left: `${Math.min(x, this.start.x)}px`, top: `${Math.min(y, this.start.y)}px`,
      width: `${Math.abs(x - this.start.x)}px`, height: `${Math.abs(y - this.start.y)}px`,
    });
  }

  private click(e: PointerEvent) {
    const w = this.world(), x = e.clientX, y = e.clientY;
    if (this.ghost) {
      // Touch: a tap moves the outline, and the Place button confirms. Mouse: a click places.
      this.moveGhost(x, y);
      if (!this.touch) this.confirmPlace(e.shiftKey);
      return;
    }
    if (this.tool === 'shield') {
      this.hover = this.tileAt(x, y);
      const plan = this.plan();
      if (!plan) return;
      this.send({ type: 'place-shield', points: plan.points, drones: [...this.selected] });
      if (plan.ok) this.corner = plan.points[plan.points.length - 1];
      if (this.touch) this.hover = null;
      return;
    }
    if (this.tool === 'zone') {
      // The mast itself, or any place in its network.
      const p = this.r.spotAt(x, y), at = zoneAt(w, p.x, p.y);
      if (at === NOWHERE || !zones(w).length) this.send({ type: 'order', drones: [...this.selected], target: { kind: 'ground', x: p.x, y: p.y } });
      else { this.send({ type: 'assign-zone', drones: [...this.selected], zone: at }); this.tool = null; }
      return;
    }
    if (this.tool === 'rail') { this.point(this.tileAt(x, y)); this.hover = null; return; }
    let drone: number | null = null, best = this.touch ? 30 : 22;
    for (const d of w.drones) {
      const s = this.r.droneOnScreen(d), dist = Math.hypot(s.x - x, s.y - y);
      if (dist < best) { best = dist; drone = d.id; }
    }
    const p = this.r.spotAt(x, y), b = buildingAt(w, Math.floor(p.x), Math.floor(p.y));
    if (this.touch && this.selected.size) {
      // No right button on touch: with drones selected, tapping something useful is an order.
      const ore = w.ore[Math.floor(p.y) * w.size + Math.floor(p.x)] > 0;
      if (ore || this.loadAt(x, y) || (b && (b.type !== 'core' || w.zones))) { this.order(x, y); return; }
    }
    if (drone !== null) {
      if (e.shiftKey) {
        const s = new Set(this.selected);
        if (!s.delete(drone)) s.add(drone);
        this.select([...s]);
      } else this.select([drone]);
      return;
    }
    this.selected.clear();
    // Creatures are small and on the move, so close is good enough.
    const foe = w.enemies.map((e) => { const s = this.r.toScreen(e.x, e.y, 0.3); return { e, far: Math.hypot(s.x - x, s.y - y) }; }).filter((o) => !o.e.under && o.far < (o.e.type === 'nest' ? 60 : this.touch ? 34 : 24)).sort((m, n) => m.far - n.far)[0]?.e;
    this.enemy = foe?.id ?? null;
    this.line = null;
    if (foe) { this.building = this.belt = null; return; }
    this.building = b?.id ?? null;
    const t = this.tileAt(x, y);
    this.belt = !b && t >= 0 && (beltAt(w, t) || deckAt(w, t)) ? t : null;
    if (!b && this.belt === null) this.line = this.r.rails.lineAt(w, p.x, p.y);
  }

  /** A heavy load near a point on the screen. */
  private loadAt(sx: number, sy: number) {
    return this.world().mission?.items.find((i) => { const s = this.r.toScreen(i.x, i.y, 0.4); return Math.hypot(s.x - sx, s.y - sy) < 44; });
  }

  private order(sx: number, sy: number) {
    if (!this.selected.size) return;
    const w = this.world(), p = this.r.spotAt(sx, sy), tx = Math.floor(p.x), ty = Math.floor(p.y);
    if (tx < 0 || ty < 0 || tx >= w.size || ty >= w.size) return;
    const b = buildingAt(w, tx, ty), tile = ty * w.size + tx, load = this.loadAt(sx, sy);
    const target: Target = load ? { kind: 'item', id: load.id } : b ? { kind: 'building', id: b.id }
      : w.ore[tile] > 0 ? { kind: 'ore', tile } : { kind: 'ground', x: p.x, y: p.y };
    this.send({ type: 'order', drones: [...this.selected], target });
  }
}
