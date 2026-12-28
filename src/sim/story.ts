import { beltAt } from './belts';
import { BUILDINGS, PARTS, TICKS_PER_SECOND, type PartType } from './data';
import { missionOf, type Line } from './missions';
import type { GameEvent } from './sim';
import { centre, makeBuilding, makeDrone, type Building, type Item, type World } from './world';

// Runs a story mission: its script, its special machine, and what happens when something heavy arrives.

const say = (ev: GameEvent[], lines: Line[]) => { if (lines.length) ev.push({ type: 'say', lines }); };

/** The special machine and its pieces, once all of them are in place. */
export function machine(w: World): Building[] | null {
  const m = missionOf(w);
  if (!m?.run) return null;
  const all = m.parts!.map((p) => w.buildings.find((b) => b.type === p));
  return all.every((b) => b) ? (all as Building[]) : null;
}
/** Whether something is being mined too close to a machine that needs quiet. */
export function noisy(w: World): boolean {
  const reach = missionOf(w)?.run?.quiet, at = machine(w)?.[0];
  if (!reach || !at) return false;
  const c = centre(at), n = w.size, near = (x: number, y: number) => Math.hypot(x - c.x, y - c.y) <= reach;
  return w.drones.some((d) => d.status === 'mining' && near(d.x, d.y))
    || w.belts.some((b) => near((b.tile % n) + 0.5, Math.floor(b.tile / n) + 0.5) && [0, 1, -1, n, -n].some((o) => w.ore[b.tile + o] > 0 && !beltAt(w, b.tile + o)));
}

export function stepMission(w: World, ev: GameEvent[]) {
  const m = missionOf(w), s = w.mission;
  if (!m || !s || w.finishedTick !== null) return;
  // Whoever has something to say about a new goal says it once.
  while ((s.flags.told ?? -1) < w.objective) {
    s.flags.told = (s.flags.told ?? -1) + 1;
    say(ev, m.goals[s.flags.told]?.start ?? []);
  }
  const parts = machine(w);
  if (parts) {
    const broken = parts.some((b) => b.off), loud = noisy(w), on = !broken && !loud && s.ran < m.run!.seconds * TICKS_PER_SECOND;
    if (broken) s.flags.broke = 1;
    if (loud && !s.flags.loud) say(ev, [{ who: 'quill', text: 'It has lost the note. Something is mining too close to it.' }]);
    s.flags.loud = loud ? 1 : 0;
    if (on) s.ran++;
    // Anything above zero shows it working.
    for (const b of parts) b.timer = on ? 1 : 0;
  }
  m.tick?.(w, (...lines) => say(ev, lines));
}

/** The workshop has finished a part: it waits outside to be carried. */
export function partDone(w: World, shop: Building, part: PartType, ev: GameEvent[]) {
  const at = missionOf(w)!.spots![part]!, d = BUILDINGS[part];
  w.mission!.part++;
  w.mission!.items.push({ id: w.nextId++, what: part, x: shop.x + 1.5, y: shop.y + 3.9, tx: at.x + d.w / 2, ty: at.y + d.h / 2, crew: PARTS[part].crew });
  ev.push({ type: 'notice', text: `${d.name} finished. Send drones to carry it` });
}

/** Something heavy has reached the place it was carried to. */
export function landed(w: World, i: Item, ev: GameEvent[]) {
  const s = w.mission!;
  s.flags[i.what] = w.tick;
  if (i.what === 'pod') {
    s.cap += 2;
    for (const side of [-1, 1]) {
      const d = makeDrone(w.nextId++, i.x + side * 0.6, i.y);
      d.job = { kind: 'move', x: i.x + side * 1.4, y: i.y + 1 };
      w.drones.push(d);
      ev.push({ type: 'drone-built', id: d.id });
    }
    return;
  }
  const at = missionOf(w)!.spots![i.what]!, d = BUILDINGS[i.what], b = makeBuilding(w.nextId++, i.what, at.x, at.y);
  b.done = true;
  w.belts = w.belts.filter((o) => { const x = (o.tile % w.size) - at.x, y = Math.floor(o.tile / w.size) - at.y; return x < 0 || y < 0 || x >= d.w || y >= d.h; });
  w.beltRev++;
  w.buildings.push(b);
  ev.push({ type: 'built', id: b.id });
}
