import { BUILDINGS, type BuildingType } from '../sim/data';
import { buildingAt, canPlace, type Command, type Target } from '../sim/sim';
import type { World } from '../sim/world';
import type { Ghost, Renderer } from './renderer';

/** What the player has selected or is doing. Not part of the simulation and not saved. */
export class Input {
  selected = new Set<number>();
  building: number | null = null;
  ghost: Ghost | null = null;
  touch = matchMedia('(pointer: coarse)').matches;
  private keys = new Set<string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private start = { x: 0, y: 0 };
  private mode: 'none' | 'click' | 'box' | 'pan' = 'none';
  private pinched = false;

  constructor(private r: Renderer, private world: () => World, private send: (c: Command) => void,
    private boxEl: HTMLElement, onKey: (key: string) => void) {
    const c = r.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.cancel(e));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const px = e.deltaMode ? e.deltaY * 30 : e.deltaY;
      this.zoom(Math.exp(Math.max(-150, Math.min(150, px)) * 0.0015), e.clientX, e.clientY);
    }, { passive: false });
    addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k.startsWith('arrow') || k === ' ') e.preventDefault();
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

  reset() { this.selected.clear(); this.building = null; this.ghost = null; }

  select(ids: number[]) { this.selected = new Set(ids); this.building = null; }

  startPlacing(type: BuildingType) {
    if (this.ghost?.type === type) { this.ghost = null; return; }
    this.ghost = { type, x: 0, y: 0, ok: false };
    this.moveGhost(innerWidth / 2, innerHeight / 2);
  }

  confirmPlace(keep = false) {
    const g = this.ghost;
    if (!g) return;
    this.send({ type: 'place', building: g.type, x: g.x, y: g.y, drones: [...this.selected] });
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
    if (this.ghost) this.ghost.ok = canPlace(this.world(), this.ghost.type, this.ghost.x, this.ghost.y);
  }

  private moveGhost(sx: number, sy: number) {
    const g = this.ghost;
    if (!g) return;
    const p = this.r.groundAt(sx, sy), d = BUILDINGS[g.type], n = this.world().size;
    g.x = Math.max(0, Math.min(n - d.w, Math.round(p.x - d.w / 2)));
    g.y = Math.max(0, Math.min(n - d.h, Math.round(p.y - d.h / 2)));
    g.ok = canPlace(this.world(), g.type, g.x, g.y);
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
    if (this.pointers.size > 1) { this.pinched = true; return; }
    this.pinched = false;
    if (e.button === 1) { e.preventDefault(); this.mode = 'pan'; }
    else if (e.button === 2) {
      this.mode = 'none';
      if (this.ghost) this.ghost = null;
      else this.order(e.clientX, e.clientY);
    } else this.mode = 'click';
  }

  private move(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    if (!p) { if (e.pointerType !== 'touch') this.moveGhost(e.clientX, e.clientY); return; }
    const x0 = p.x, y0 = p.y;
    if (this.pointers.size === 2) {
      const o = [...this.pointers].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(x0 - o.x, y0 - o.y), after = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      this.pan((x0 + o.x) / 2, (y0 + o.y) / 2, (e.clientX + o.x) / 2, (e.clientY + o.y) / 2);
      if (after > 10) this.zoom(before / after, (e.clientX + o.x) / 2, (e.clientY + o.y) / 2);
    } else if (!this.pinched) {
      const far = Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) > (this.touch ? 10 : 5);
      if (this.mode === 'click' && far) this.mode = this.touch ? 'pan' : this.ghost ? 'click' : 'box';
      if (this.mode === 'pan') this.pan(x0, y0, e.clientX, e.clientY);
      if (this.mode === 'box') this.showBox(e.clientX, e.clientY);
      if (!this.touch) this.moveGhost(e.clientX, e.clientY);
    }
    p.x = e.clientX;
    p.y = e.clientY;
  }

  private up(e: PointerEvent) {
    if (!this.pointers.delete(e.pointerId)) return;
    const mode = this.mode;
    if (this.pointers.size || this.pinched) { this.mode = 'none'; return; }
    this.mode = 'none';
    this.boxEl.hidden = true;
    if (mode === 'click') this.click(e);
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
    this.mode = 'none';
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
    let drone: number | null = null, best = this.touch ? 30 : 22;
    for (const d of w.drones) {
      const s = this.r.droneOnScreen(d), dist = Math.hypot(s.x - x, s.y - y);
      if (dist < best) { best = dist; drone = d.id; }
    }
    const p = this.r.groundAt(x, y), b = buildingAt(w, Math.floor(p.x), Math.floor(p.y));
    if (this.touch && this.selected.size) {
      // No right button on touch: with drones selected, tapping something useful is an order.
      const ore = w.ore[Math.floor(p.y) * w.size + Math.floor(p.x)] > 0;
      if (ore || (b && b.type !== 'core')) { this.order(x, y); return; }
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
    this.building = b?.id ?? null;
  }

  private order(sx: number, sy: number) {
    if (!this.selected.size) return;
    const w = this.world(), p = this.r.groundAt(sx, sy), tx = Math.floor(p.x), ty = Math.floor(p.y);
    if (tx < 0 || ty < 0 || tx >= w.size || ty >= w.size) return;
    const b = buildingAt(w, tx, ty), tile = ty * w.size + tx;
    const target: Target = b ? { kind: 'building', id: b.id }
      : w.ore[tile] > 0 ? { kind: 'ore', tile } : { kind: 'ground', x: p.x, y: p.y };
    this.send({ type: 'order', drones: [...this.selected], target });
  }
}
