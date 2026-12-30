import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/sim/sim';
import { canPlace, command, step } from '../src/sim/sim';
import { createSiege } from '../src/sim/siege';
import type { World } from '../src/sim/world';
import { allDone, placeOf, ranked, standing, verdict, type Entry, type Standing } from '../src/net/race';

/** Stands in for the connection: messages wait here until `pump`. */
const net = vi.hoisted(() => ({ mail: [] as (() => void)[], hosts: new Map<string, any>() }));
vi.mock('../src/net/link', () => ({
  readCode: (t: string) => t,
  Link: class {
    code = ''; ends = new Map<number, { other: any; who: number }>(); count = 0; closed = false;
    constructor(public on: any, public most: number) {}
    get up() { return this.ends.size > 0; }
    host() { this.code = 'GAME'; net.hosts.set('GAME', this); this.on.ready(); }
    join(code: string) {
      this.code = code;
      const h = net.hosts.get(code), a = ++this.count, b = ++h.count;
      if (h.ends.size >= h.most) { this.on.failed('full'); return; }
      this.ends.set(a, { other: h, who: b }); h.ends.set(b, { other: this, who: a });
      net.mail.push(() => { h.on.joined(b); this.on.joined(a); });
    }
    send(m: unknown, to?: number, but?: number) {
      const s = JSON.stringify(m);
      for (const [who, e] of this.ends) if ((to === undefined || to === who) && who !== but) net.mail.push(() => { if (e.other.ends.has(e.who)) e.other.on.message(JSON.parse(s), e.who); });
    }
    drop(who: number) { const e = this.ends.get(who); if (!e) return; this.ends.delete(who); this.on.lost(who); net.mail.push(() => e.other.drop(e.who)); }
    close() { for (const [who, e] of [...this.ends]) { net.mail.push(() => { this.ends.delete(who); e.other.drop(e.who); }); } this.closed = true; }
  },
}));
import { Coop } from '../src/net/coop';

const pump = () => { while (net.mail.length) net.mail.shift()!(); };
class Seat {
  world!: World; slot: any = 'maze'; toasts: string[] = [];
  coop: Coop;
  constructor(name: string, rules = 'r') {
    this.coop = new Coop({ slot: () => this.slot, world: () => this.world, speed: () => 1, play: (s, w) => { this.slot = s; this.world = w; }, swap: (w) => { this.world = w; }, events: () => {}, order: (c) => command(this.world, c), setSpeed: () => {}, toast: (t) => { this.toasts.push(t); }, changed: () => {}, ended: () => {} }, rules);
    this.coop.name = name;
  }
  play(n: number) { for (let k = 0; k < n; k++) { step(this.world); this.coop.stepped(); } this.coop.pass(); }
  build(nth: number) {
    const w = this.world, all: { x: number; y: number }[] = [];
    for (let y = 0; y < w.size; y++) for (let x = 0; x < w.size; x++) if (canPlace(w, 'turret', x, y)) all.push({ x, y });
    const c = { type: 'place', building: 'turret', ...all[(nth * 97) % all.length], drones: [] } as never;
    command(w, c); this.coop.ordered(c);
  }
  watch() { for (let k = 0; k < 400; k++) for (const v of this.coop.views) if (v.run(0.1, () => {}, () => {})) this.coop.fetch(v.seat); }
}
const flat = (w: World | null) => JSON.stringify(w);


describe('playing side by side', () => {
  let a: Seat, b: Seat, c: Seat, d: Seat;
  beforeEach(() => {
    net.mail.length = 0;
    [a, b, c, d] = [new Seat('Ann'), new Seat(''), new Seat('Cy'), new Seat('Di')];
    a.coop.open('The Basin', true);
    for (const s of [b, c, d]) { s.coop.join('GAME'); pump(); }
  });
  const begin = () => { a.world = createSiege('maze', 4242); a.coop.begin(); pump(); };

  it('seats up to four, with names', () => {
    expect(d.coop.all.map((p) => p.name)).toEqual(['Ann', 'Player 2', 'Cy', 'Di']);
    expect([a, b, c, d].map((s) => s.coop.seat)).toEqual([0, 1, 2, 3]);
    const e = new Seat('E');
    e.coop.join('GAME');
    expect(e.coop.trouble).toBe('full');
    c.coop.rename('Cyd'); pump();
    expect(b.coop.all[2].name).toBe('Cyd');
    c.coop.leave(); pump();
    expect(a.coop.all.map((p) => p.seat)).toEqual([0, 1, 3]);
    e.coop.join('GAME'); pump();
    expect(e.coop.seat).toBe(2);
  });
  it('gives everybody the same basin: rocks, portals, bonus squares and the way in and out', () => {
    begin();
    for (const s of [b, c, d]) { expect(flat(s.world)).toBe(flat(a.world)); expect(s.world.siege!.maze).toEqual(a.world.siege!.maze); }
    expect(a.world.siege!.maze!.spots.length).toBeGreaterThan(0);
  });
  it('shows everybody what each of the others does on their own map', () => {
    begin();
    [a, b, c, d].forEach((s, k) => { s.build(k + 1); s.play(200 + k * 150); s.build(k + 7); s.play(300); });
    pump();
    for (const s of [a, b, c, d]) s.watch();
    pump();
    const all = [a, b, c, d];
    for (const s of all) for (const v of s.coop.views) expect(flat(v.world)).toBe(flat(all[v.seat].world));
    expect(new Set(all.map((s) => flat(s.world))).size).toBe(4);
  });
  it('puts a copy right that has gone astray', () => {
    begin();
    d.coop.views[1].world!.kills = 99;
    b.play(300); pump(); d.watch(); pump(); b.play(50); pump(); d.watch();
    expect(flat(d.coop.views[1].world)).toBe(flat(b.world));
  });
  it('goes on when somebody leaves, and even without the host', () => {
    begin();
    c.coop.leave(); pump();
    expect(b.toasts).toContain('Cy has left');
    expect(b.coop.views.map((v) => v.here)).toEqual([true, false, true]);
    b.play(100); pump(); d.watch();
    expect(d.coop.views[1].world!.tick).toBe(100);
    a.coop.leave(); pump();
    expect(b.coop.playing).toBe(true);
    expect(b.coop.partner || b.coop.views.some((v) => v.here)).toBe(false);
  });
  it('lets nobody in once it has started, or with other rules', () => {
    c.coop.leave(); pump();
    const odd = new Seat('Odd', 'other'); odd.coop.join('GAME'); pump();
    expect(odd.coop.trouble).toMatch(/versions/);
    begin();
    const late = new Seat('Late'); late.coop.join('GAME'); pump();
    expect(late.coop.trouble).toMatch(/already started/);
  });
  it('can be played again', () => {
    begin(); b.play(40); pump();
    a.world = createSiege('maze', 5); a.coop.begin(); pump();
    expect(b.world.seed).toBe(a.world.seed);
    expect(b.world.tick).toBe(0);
    b.play(60); pump(); a.watch();
    expect(a.coop.views[0].world!.tick).toBe(60);
  });
});

describe('the result', () => {
  const s = (o: Partial<Standing> = {}): Standing => ({ wave: 5, score: 1200, lives: 20, basin: true, done: true, ...o });
  const e = (name: string, o: Partial<Standing> = {}, here = true): Entry => ({ name, me: name === 'You', here, s: s(o) });
  it('goes by points in the basin', () => {
    expect(verdict([e('You'), e('Bo', { score: 1300 })])).toBe('Bo wins.');
    expect(verdict([e('You'), e('Bo')])).toBe('A draw between you and Bo.');
    expect(ranked([e('You'), e('Bo', { score: 9 }), e('Cy', { score: 5000 })]).map((x) => x.name)).toEqual(['Cy', 'You', 'Bo']);
  });
  it('goes by waves elsewhere, and then by lives', () => {
    const o = { basin: false, score: 30 };
    expect(verdict([e('You', { ...o, lives: 9 }), e('Bo', { ...o, lives: 8 })])).toBe('You win!');
    expect(verdict([e('You', o), e('Bo', { ...o, score: 31, lives: 1 })])).toBe('Bo wins.');
  });
  it('waits for everybody who is still there', () => {
    expect(allDone([e('You'), e('Bo', { done: false })])).toBe(false);
    expect(allDone([e('You'), e('Bo', { done: false }, false)])).toBe(true);
  });
  it('reads the standing from the game', () => {
    const w = createSiege('maze', 7);
    expect(standing(w)).toMatchObject({ wave: 0, score: 0, basin: true, done: false });
    w.lost = true;
    expect(standing(w).done).toBe(true);
  });
  it('lays the maps out the same for everyone', () => {
    expect(placeOf(3, 0, 40)).toEqual({ x: 47, y: 47 });
    expect(placeOf(0, 3, 40)).toEqual({ x: -47, y: -47 });
    expect(placeOf(1, 2, 40)).toEqual({ x: 47, y: -47 });
  });
});
