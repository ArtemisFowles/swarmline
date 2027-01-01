import { describe, expect, it } from 'vitest';
import { type BuildingType } from '../src/sim/data';
import { canPlace, command, getCore, step, type Command } from '../src/sim/sim';
import { centre, createRail, createWide, createWorld, migrate, rng, type World } from '../src/sim/world';
import { createSiege, onPad } from '../src/sim/siege';
import { readCode, newCode } from '../src/net/link';
import { Feed, Follow, sumOf, type Token } from '../src/net/sync';

const copy = (w: World) => migrate(JSON.parse(JSON.stringify(w)))!;
/** Somebody who builds, sends drones about and lays belts without much sense. */
function fiddle(w: World, rand: () => number): Command | null {
  const c = centre(getCore(w)), near = (r: number) => ({ x: Math.floor(c.x + (rand() - 0.5) * r), y: Math.floor(c.y + (rand() - 0.5) * r) });
  const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)], roll = rand();
  if (w.siege) for (;;) {
    const building = pick<BuildingType>(['turret', 'heavy', 'frost', 'mortar']), p = onPad(building, { x: rand() * w.size, y: rand() * w.size });
    if (canPlace(w, building, p.x, p.y) || rand() < 0.002) return { type: 'place', building, ...p, drones: [] };
  }
  if (roll < 0.45) {
    const building = pick<BuildingType>(['depot', 'turret', 'turret', 'heavy', 'smelter', 'factory', 'lab', 'bay']);
    for (let k = 0; k < 20; k++) { const p = near(24); if (canPlace(w, building, p.x, p.y)) return { type: 'place', building, ...p, drones: w.drones.slice(0, 2).map((d) => d.id) }; }
  }
  if (roll < 0.7) { const t = w.ore.map((o, i) => [o, i]).filter(([o]) => o > 0); return { type: 'order', drones: w.drones.filter(() => rand() < 0.6).map((d) => d.id), target: { kind: 'ore', tile: pick(t)[1] } as never }; }
  if (roll < 0.85) { const p = near(20); return { type: 'lay-belt', belts: [0, 1, 2, 3, 4].map((k) => ({ tile: p.y * w.size + p.x + k, dir: 0 as const })) }; }
  if (roll < 0.9) return { type: 'queue-drone' };
  return w.buildings.length > 4 ? { type: 'demolish', id: pick(w.buildings.slice(1)).id } : null;
}
/** Plays on a host's game with orders from both sides, and hands the feed to a guest in uneven portions. */
function together(host: World, ticks: number, seed: number) {
  const rand = rng(seed), feed = new Feed(), follow = new Follow(), guest = copy(host);
  let mine = 0;
  const all: Token[] = [];
  host = copy(host);
  for (let t = 0; t < ticks; t++) {
    if (rand() < 0.08) { const c = fiddle(host, rand); if (c) { command(host, c); feed.ordered(c, rand() < 0.5 ? 'host' : 'guest'); } }
    step(host); feed.stepped(host);
    if (rand() < 0.2) { const f = JSON.parse(JSON.stringify(feed.take())); all.push(...f); follow.add(f); }
    if (rand() < 0.3) while (follow.next(guest, () => {}, () => { mine++; }));
  }
  follow.add(feed.take());
  while (follow.next(guest, () => {}, () => { mine++; }));
  return { host, guest, follow, all };
}

describe('a co-op game', () => {
  const rich = (w: World) => { getCore(w).ore.blue = 150; getCore(w).ore.red = 50; getCore(w).ore.plate = 50; w.nextWave = 400; return w; };
  for (const [name, make] of [['a small map', () => rich(createWorld(7))], ['the open map', () => rich(createWide(7))], ['Rail World', () => rich(createRail(7))], ['a tower defense map', () => { const w = createSiege('fork', 3); w.siege!.cash = 3000; w.nextWave = 50; return w; }]] as const) {
    it(`stays the same for both on ${name}`, () => {
      const { host, guest, follow, all } = together(make(), 5000, 5);
      expect(all.some((t) => typeof t === 'object' && 'c' in t && t.by === 'guest')).toBe(true);
      expect(host.buildings.length).toBeGreaterThan(3);
      expect(host.wave).toBeGreaterThan(0);
      expect(follow.astray).toBe(false);
      expect(JSON.stringify(guest)).toBe(JSON.stringify(host));
    }, 30000);
  }
  it('can be joined in the middle', () => {
    const { host } = together(rich(createWorld(3)), 3000, 9), later = together(host, 3000, 10);
    expect(JSON.stringify(later.guest)).toBe(JSON.stringify(later.host));
  }, 30000);
  it('notices when the two are no longer the same', () => {
    const w = rich(createWorld(4)), other = copy(w), feed = new Feed(), follow = new Follow();
    other.buildings[0].ore.blue += 1;
    for (let k = 0; k < 120; k++) { step(w); feed.stepped(w); }
    follow.add(feed.take());
    while (follow.next(other, () => {}, () => {}));
    expect(follow.astray).toBe(true);
    expect(sumOf(w)).not.toBe(sumOf(other));
  });
  it('finds codes in links and in what people type', () => {
    const code = newCode();
    expect(readCode(code)).toBe(code);
    expect(readCode(` ${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `)).toBe(code);
    expect(readCode(`Join me! https://example.com/game/#join=${code}`)).toBe(code);
    for (const bad of ['', 'hello', 'ABC', `${code}Q`]) expect(readCode(bad), bad).toBeNull();
  });
});
