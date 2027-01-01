import { beltAt, cutBelts, deckAt } from './belts';
import { RAIL, TRAIN, NEST, QUAKE, BIG, COLD, RELIC, FOES, MATCH, RANKS, type HarmKind, AMMO, BELT, BUILDINGS, EFFECTS, ENEMIES, ENEMY, ENEMY_TYPES, REPAIR, SWARM, TICKS_PER_SECOND, WAVES, type EnemyType, footprint } from './data';
import { missionMix, missionOf } from './missions';
import { chillOf, bonus, isOpen, force, ranked, shotDamage, reach as turretReach, shotTicks } from './research';
import { winHeart, bounty, credit, follow, laneStart, siegeLanes, siegeMix, choice } from './siege';
import { isUp, pylons, shieldAt, shields, unlink } from './shields';
import type { GameEvent } from './sim';
import { centre, packOf, rng, stamp, type Building, type Enemy, type World } from './world';

// Waves, enemy movement, turrets and damage.

const secs = (s: number) => Math.round(s * TICKS_PER_SECOND);

// ---- Pathfinding ----
// Enemies follow shared maps of "effort to reach the goal" from every tile: one for calm enemies,
// where every building is a goal but some are preferred, and one per turret for those provoked by it.
// So the cost does not grow with the size of the swarm. Maps are rebuilt only when the base changes.

interface Field { dist: Float64Array }
interface Fields { stamp: string; key: string; owner: Int32Array; solid: Int32Array; maps: Map<number, Field> }
const cache = new WeakMap<World, Fields>();
/** Goals that are not a building: everything, any pylon, any belt, and everything as seen from underneath the shields. */
const CALM = -1, PYLONS = -2, BELTS = -3, TUNNEL = -4;

function fields(w: World): Fields {
  const now = stamp(w);
  let f = cache.get(w);
  if (f?.stamp === now) return f;
  const key = `${w.beltRev}:${w.buildings.map((b) => (b.done ? b.id : -b.id)).join()}`;
  if (f?.key === key) { f.stamp = now; return f; }
  const owner = new Int32Array(w.size * w.size);
  for (const b of w.buildings) {
    const d = footprint(b);
    for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) owner[y * w.size + x] = b.id;
  }
  const solid = owner.slice();
  // A standing shield blocks like a building.
  for (const s of shields(w)) if (isUp(w, s)) for (const t of s.tiles) if (!w.rocks[t]) owner[t] = s.a;
  f = { stamp: now, key, owner, solid, maps: new Map() };
  cache.set(w, f);
  return f;
}

function field(w: World, goal: number): Float64Array {
  const f = fields(w), known = f.maps.get(goal);
  if (known) return known.dist;
  if ((goal === PYLONS && !w.buildings.some((b) => b.type === 'pylon' && b.done)) || (goal === BELTS && !w.belts.length)) return field(w, CALM);
  const calm = goal === CALM || goal === TUNNEL, owner = goal === TUNNEL ? f.solid : f.owner;
  const n = w.size, dist = new Float64Array(n * n).fill(Infinity);
  // Efforts are whole numbers, so tiles can be sorted into one list per value.
  const lists: number[][] = [];
  const reach = (i: number, d: number) => {
    if (d >= dist[i]) return;
    dist[i] = d;
    (lists[d] ??= []).push(i);
  };
  const start = new Map(w.buildings.filter((b) => !BUILDINGS[b.type].neutral).filter((b) => calm || b.id === goal || (goal === PYLONS && b.type === 'pylon' && b.done))
    .map((b) => [b.id, !calm ? 0 : b.done ? SWARM.reluctance[b.type] : SWARM.site]));
  owner.forEach((id, i) => { const d = id ? start.get(id) : undefined; if (d !== undefined) reach(i, d); });
  if (calm || goal === BELTS) for (const b of w.belts) if (calm || !owner[b.tile]) reach(b.tile, calm ? SWARM.belt : 0);
  for (let d = 0; d < lists.length; d++) for (const i of lists[d] ?? []) {
    if (dist[i] !== d) continue;
    // Nothing climbs a cliff, only down. A building right at the edge can be bitten from below.
    const x = i % n, y = (i - x) / n, cliff = !!w.high?.[i] && !owner[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = ny * n + nx;
      if (nx < 0 || ny < 0 || nx >= n || ny >= n || w.rocks[j] || (cliff && !w.high![j])) continue;
      reach(j, d + (owner[j] ? SWARM.breakThrough : 1));
    }
  }
  f.maps.set(goal, { dist });
  return dist;
}

/** Whether a cliff is in the way from one tile to another. */
const steep = (w: World, owner: Int32Array, from: number, to: number) => !!w.high && !!w.high[to] && !w.high[from] && !owner[to];

/** Best neighbouring tile to step to. Diagonals may not cut past a rock or a building. */
function nextTile(w: World, dist: Float64Array, owner: Int32Array, x: number, y: number): number {
  const n = w.size;
  const open = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx < n && ty < n && dist[ty * n + tx] < Infinity && !steep(w, owner, y * n + x, ty * n + tx);
  const clear = (tx: number, ty: number) => open(tx, ty) && !owner[ty * n + tx];
  let best = -1, bestD = dist[y * n + x];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (dx && dy ? !(clear(x + dx, y + dy) && clear(x + dx, y) && clear(x, y + dy)) : !open(x + dx, y + dy)) continue;
    const j = (y + dy) * n + x + dx;
    if (dist[j] < bestD) { bestD = dist[j]; best = j; }
  }
  return best;
}

/** A shot enemy, and any calm ones around it, turn on the turret that fired. */
function provoke(w: World, victim: Enemy, turret: number) {
  if (w.siege) return;
  const alive = (id?: number) => id !== undefined && w.buildings.some((b) => b.id === id), way = field(w, turret);
  for (const e of w.enemies) {
    if (ENEMIES[e.type ?? 'crawler'].stubborn || Math.hypot(e.x - victim.x, e.y - victim.y) > SWARM.rallyRadius) continue;
    if (way[Math.floor(e.y) * w.size + Math.floor(e.x)] === Infinity) {
      // Up on high ground, out of reach. Guards of a nest don't just stand there: they go for the base instead.
      delete e.home;
      continue;
    }
    if (!alive(e.target)) e.target = turret;
    else if (e === victim && e.target !== turret) {
      // Already after another turret: switch only if this one is easier to reach.
      const i = Math.floor(e.y) * w.size + Math.floor(e.x);
      if (field(w, turret)[i] < field(w, e.target!)[i]) e.target = turret;
    }
  }
}

// ---- Waves ----

/** Directions a wave comes from, in radians. Fixed by the map seed, so it can be shown in advance. */
export function waveAngles(w: World, wave: number): number[] {
  const m = missionOf(w);
  if (m) return m.waves.from(wave, w);
  const r = rng(w.seed * 131 + wave), a = r() * Math.PI * 2;
  return wave >= (packOf(w) > 1 ? RAIL.twoSidesFrom : WAVES.twoSidesFrom) ? [a, a + Math.PI * (0.6 + r() * 0.8)] : [a];
}

/** Where on the map edge a direction leads: the outermost open tile that can reach the base. */
export function spawnPoint(w: World, angle: number): { x: number; y: number } {
  const dist = field(w, CALM), { owner } = fields(w), half = w.size / 2;
  for (let r = half * 1.42; r > 0; r -= 0.5) {
    const x = Math.floor(half + Math.cos(angle) * r), y = Math.floor(half + Math.sin(angle) * r);
    if (x < 1 || y < 1 || x >= w.size - 1 || y >= w.size - 1) continue;
    const i = y * w.size + x;
    if (!owner[i] && dist[i] < Infinity) return { x: x + 0.5, y: y + 0.5 };
  }
  return { x: 1.5, y: 1.5 };
}

/** The points a wave comes from. */
export const origins = (w: World, wave: number): { x: number; y: number }[] => {
  if (w.siege) return siegeLanes(w, wave).map((l) => laneStart(w, l));
  const angles = waveAngles(w, wave);
  if (!w.nests) return angles.map((a) => spawnPoint(w, a));
  // On maps with nests, one part comes out of the nest closest to the first direction and the other from the edge of
  // the map. Without nests only the edge is left, so a base never has more sides to watch for having cleared them.
  const nests = nestsOf(w), mid = w.size / 2, edge = angles[angles.length - 1];
  if (!nests.length) return [spawnPoint(w, edge)];
  return angles.map((a, k) => {
    if (k) return spawnPoint(w, a);
    const off = (e: Enemy) => { const d = Math.atan2(e.y - mid, e.x - mid) - a; return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); };
    const near = nests.reduce((p, q) => (off(q) < off(p) ? q : p));
    return { x: near.x, y: near.y };
  });
};
/** Nests that still stand. */
export const nestsOf = (w: World) => (w.nests ? w.enemies.filter((e) => e.type === 'nest' && e.hp > 0) : []);
/** Creatures on the attack, so not nests or whoever stays around them. */
export const attackers = (w: World) => (w.nests ? w.enemies.filter((e) => e.type !== 'nest' && e.home === undefined) : w.enemies);

/** Rail World: how much of its full size a wave has. Less than 1 only early on. */
export const easeOf = (wave: number) => { const { least, until, full } = RAIL.ease; return Math.min(1, Math.max(least, least + ((1 - least) * (wave - until)) / (full - until))); };

/** How big an ordinary wave is, before nests that are gone are taken off. */
export const sizeOf = (w: World, wave: number) => (isOpen(w) && wave > WAVES.goal ? WAVES.size(WAVES.goal) + (wave - WAVES.goal) * WAVES.later.more : WAVES.size(wave));

/** What a wave is made of, so it can be shown in advance. Depends only on the map, the wave, what is left out and how many nests are gone. */
export function waveMix(w: World, wave: number): { type: EnemyType; count: number }[] {
  const m = missionOf(w);
  if (w.siege) return siegeMix(w, wave);
  if (m) return missionMix(w, wave);
  const p = packOf(w), all = new Map<EnemyType, number>();
  for (let k = (wave - 1) * p + 1; k <= wave * p; k++) for (const o of ordinary(w, k)) all.set(o.type, (all.get(o.type) ?? 0) + o.count);
  return [...all].map(([type, count]) => ({ type, count }));
}
function ordinary(w: World, wave: number): { type: EnemyType; count: number }[] {
  const iron = w.iron && w.iron * packOf(w);
  const rand = rng(w.seed * 389 + wave * 17), share = 1 - NEST.share * ((w.nests ?? 0) - nestsOf(w).length), size = sizeOf(w, wave) * share * (packOf(w) > 1 ? easeOf(Math.ceil(wave / packOf(w))) : 1);
  const pool = ENEMY_TYPES.filter((t) => t !== 'crawler' && ENEMIES[t].from! <= wave && !w.leftOut.includes(t));
  const kinds: EnemyType[] = [];
  for (const most = Math.min(pool.length, WAVES.kinds, 1 + Math.floor(wave / 4)); kinds.length < most;) {
    // Whatever is new this wave comes first, so each one gets an entrance.
    const fresh = pool.findIndex((t) => ENEMIES[t].from === wave);
    kinds.push(...pool.splice(fresh >= 0 ? fresh : Math.floor(rand() * pool.length), 1));
  }
  let left = size;
  const mix = kinds.map((type) => {
    const count = Math.max(1, Math.floor((size * WAVES.special) / kinds.length / ENEMIES[type].worth));
    left -= count * ENEMIES[type].worth;
    return { type, count };
  });
  if (iron && wave >= iron && !w.leftOut.includes('ironback')) mix.push({ type: 'ironback', count: Math.max(1, Math.round((WAVES.iron.first + (wave - iron) * WAVES.iron.more) * share)) });
  return [{ type: 'crawler', count: Math.max(1, Math.round(left)) }, ...mix];
}

export function makeEnemy(w: World, type: EnemyType, x: number, y: number): Enemy {
  const e: Enemy = { id: w.nextId++, x, y, hp: ENEMIES[type].hp, timer: 0 };
  if (type !== 'crawler') e.type = type;
  w.enemies.push(e);
  return e;
}

/** Places a group around the points it comes from. */
function arrive(w: World, types: EnemyType[], points: { x: number; y: number }[], rand: () => number, wave?: number, raid?: number, target?: number) {
  const dist = field(w, CALM), { owner } = fields(w);
  types.forEach((type, k) => {
    const p = points[k % points.length];
    let { x, y } = p;
    for (let tries = 0; tries < 8; tries++) {
      const tx = p.x + (rand() - 0.5) * 5, ty = p.y + (rand() - 0.5) * 5;
      if (tx < 0 || ty < 0 || tx >= w.size || ty >= w.size) continue;
      const i = Math.floor(ty) * w.size + Math.floor(tx);
      if (!owner[i] && dist[i] < Infinity) { x = tx; y = ty; break; }
    }
    const e = makeEnemy(w, type, x, y);
    if (wave) e.wave = wave;
    if (raid) e.raid = raid;
    if (target) e.target = target;
  });
}

function launchWave(w: World, ev: GameEvent[]) {
  const wave = w.wave + 1, mix = waveMix(w, wave), points = origins(w, wave);
  w.wave = wave;
  const m = missionOf(w), p = packOf(w);
  let wait = m?.waves.every ?? 0;
  if (!m) for (let k = wave * p; k < (wave + 1) * p; k++) wait += isOpen(w) && k >= WAVES.goal ? WAVES.later.everySeconds : WAVES.everySeconds;
  w.nextWave = w.tick + secs(wait);
  arrive(w, mix.flatMap((m) => Array<EnemyType>(m.count).fill(m.type)), points, rng(w.seed * 977 + wave), wave);
  ev.push({ type: 'wave', wave });
  // Games that were further along already when this was added get the same notice.
  const first = Math.ceil(WAVES.iron.from / p), notice = Math.ceil(WAVES.iron.notice / p);
  if (!w.mission && !w.siege && !w.iron && wave >= first - notice) {
    w.iron = Math.max(first, wave + notice);
    if (!w.leftOut.includes('ironback')) ev.push({ type: 'notice', text: `Ironbacks come from wave ${w.iron}. Bullets bounce off: build other kinds of turrets` });
  }
}

/** A handful of one kind, about as strong as six crawlers. Returns how many. */
export function sendGroup(w: World, type: EnemyType): number {
  const n = Math.max(1, Math.round(6 / ENEMIES[type].worth));
  arrive(w, Array<EnemyType>(n).fill(type), origins(w, w.wave + 1).slice(0, 1), rng(w.nextId));
  return n;
}

/** An attack outside the usual waves, set off by a mission. */
export function sendRaid(w: World, raid: number, mix: Partial<Record<EnemyType, number>>, angles: number[]) {
  const types = (Object.keys(mix) as EnemyType[]).flatMap((t) => Array<EnemyType>(mix[t]!).fill(t));
  arrive(w, types, angles.map((a) => spawnPoint(w, a)), rng(w.seed * 71 + raid), undefined, raid);
}

/** The Gate wakes the whole swarm: every nest at once, or every side where there are none, and all of them go for it. */
export function surge(w: World, gate: Building, force: number) {
  const nests = nestsOf(w), points = nests.length ? nests : [0, 1, 2, 3].map((k) => spawnPoint(w, (k * Math.PI) / 2 + w.seed));
  const types = ordinary(w, w.wave * packOf(w) + 1).flatMap((m) => Array<EnemyType>(Math.max(1, Math.round(m.count * force))).fill(m.type));
  arrive(w, types, points, rng(w.seed * 71 + 900 + gate.stage!), undefined, 900 + gate.stage!, gate.id);
}

// ---- Fighting ----

function hit(w: World, b: Building, damage: number, ev: GameEvent[]) {
  if (BUILDINGS[b.type].neutral) return;
  if (w.tick - b.hurt > secs(REPAIR.delaySeconds)) ev.push({ type: 'attacked', id: b.id });
  b.hurt = w.tick;
  b.hp -= damage;
  if (b.hp > 0) return;
  b.hp = 0;
  if (BUILDINGS[b.type].device) {
    if (!b.off) ev.push({ type: 'broken', building: b.type });
    b.off = true;
    return;
  }
  if (w.mission) w.mission.losses++;
  if (b.type === 'core') {
    w.lost = true;
    ev.push({ type: 'lost' });
    return;
  }
  w.buildings.splice(w.buildings.indexOf(b), 1);
  unlink(w, b.id);
  ev.push({ type: 'destroyed', building: b.type, ...centre(b) });
}

/** Enemies sorted by tile, so each one only looks at others close by. */
type Crowd = Map<number, Enemy[]>;
function sortByTile(w: World): Crowd {
  const c: Crowd = new Map();
  for (const e of w.enemies) {
    const t = Math.floor(e.y) * w.size + Math.floor(e.x), list = c.get(t);
    if (list) list.push(e); else c.set(t, [e]);
  }
  return c;
}

/** Whether anything can hit it. Burrowers are safe underground. */
const open = (e: Enemy) => e.hp > 0 && !e.under;

/** Hurts a creature. Returns how much of the damage was used up. Armour is ignored with `through`. */
/** Which turret does the harm, and with what. */
interface Source { id?: number; kind: HarmKind }
/** How the swarm heart changes what one creature takes. */
function boon(w: World, e: Enemy): number {
  const relic = w.siege?.relic;
  if (relic === 'freeze') return e.chill ? RELIC.brittle : 1;
  if (relic === 'finish') return e.hp < (e.max ?? e.hp) * RELIC.hurt ? RELIC.finish : RELIC.fresh;
  if (relic === 'hunter') return BIG.includes(e.type ?? 'crawler') ? RELIC.big : RELIC.small;
  return 1;
}
function harm(w: World, e: Enemy, full: number, ev: GameEvent[], through = false, by?: Source): number {
  if (by && w.siege?.relic === 'toxic') { by = { id: by.id, kind: 'venom' }; through = true; }
  if (e.hp <= 0 || full <= 0) return 0;
  const type = e.type ?? 'crawler', armour = through ? 0 : ENEMIES[type].armour ?? 0;
  const damage = Math.max(full * 0.2, full - armour), stopped = full - damage;
  const foe = w.siege && by ? FOES[type] : undefined, suits = !foe ? 1 : foe.weak === by!.kind ? MATCH.weak : foe.resists === by!.kind && !armour ? MATCH.resists : 1;
  const hide = by ? ENEMIES[type].hide : undefined, skin = !hide ? 1 : by!.kind === 'gun' ? hide.bullets : hide.others;
  const more = skin * (e.mark ? EFFECTS.mark.damage + (e.by?.mark?.power ?? 0) : 1) * suits * boon(w, e), dealt = Math.min(e.hp, damage * more);
  if (w.siege && by?.id !== undefined && dealt > 0 && !e.hit?.includes(by.id)) (e.hit ??= []).push(by.id);
  e.hp = e.hp - dealt < 1e-6 ? 0 : e.hp - dealt;
  const trial = !!w.siege?.maze;
  if (trial) w.siege!.dealt = (w.siege!.dealt ?? 0) + dealt;
  if (e.hp > 0) return full;
  w.kills++;
  if (w.siege) { w.siege.cash += bounty(w, type); credit(w, e, ev); if (type === 'warden') winHeart(w, ev); }
  ev.push({ type: 'killed', id: e.id, enemy: type, x: e.x, y: e.y, ...(trial ? { back: true, pay: bounty(w, type) } : {}) });
  if (type === 'nest') {
    const left = nestsOf(w).length;
    for (const o of w.enemies) if (o.home === e.id) delete o.home;
    ev.push({ type: 'notice', text: left ? `Nest destroyed, ${left} left. Every wave is smaller now` : 'The last nest is gone. What is left of the swarm comes from beyond the map' });
  }
  if (type === 'splitter' && !trial) {
    for (let k = 0; k < ENEMY.splitsInto; k++) {
      if (w.siege) { follow(w, makeEnemy(w, 'splitling', e.x, e.y), e, k); continue; }
      // Only onto open ground, so none is pushed inside a rock or through a wall.
      const a = e.id + (k / ENEMY.splitsInto) * Math.PI * 2, x = e.x + Math.cos(a) * 0.4, y = e.y + Math.sin(a) * 0.4, t = Math.floor(y) * w.size + Math.floor(x);
      const free = x > 0 && y > 0 && x < w.size && y < w.size && !w.rocks[t] && !fields(w).owner[t];
      const small = makeEnemy(w, 'splitling', free ? x : e.x, free ? y : e.y);
      if (e.target !== undefined) small.target = e.target;
      if (e.wave) small.wave = e.wave;
      if (e.raid) small.raid = e.raid;
    }
  }
  if (type === 'bloater' && !trial) {
    w.goo.push({ x: e.x, y: e.y, left: secs(ENEMY.goo.seconds) });
    ev.push({ type: 'blast', x: e.x, y: e.y, reach: ENEMY.goo.reach, kind: 'goo' });
  }
  if (e.poison) for (const o of around(w, e, EFFECTS.venom.jump)) { o.poison = Math.max(o.poison ?? 0, e.poison); if (e.by?.poison) (o.by ??= {}).poison ??= e.by.poison; }
  if (trial) {
    // Back at full health on the same spot, rid of whatever was eating at it. Cold and marks stay.
    e.hp = e.max ?? ENEMIES[type].hp;
    e.pops = (e.pops ?? 0) + 1;
    delete e.hit; delete e.burn; delete e.poison;
  }
  return stopped + dealt / more;
}
/** A train at speed runs over whatever is on the track. `at`: where its cars are. */
export function ram(w: World, at: { x: number; y: number }[], ev: GameEvent[]) {
  for (const e of w.enemies) {
    if (!open(e) || e.type === 'nest') continue;
    const n = at.reduce((k, p) => k + +(Math.hypot(e.x - p.x, e.y - p.y) < 0.75), 0);
    if (n) harm(w, e, n * TRAIN.ram, ev, true);
  }
}
const around = (w: World, p: { x: number; y: number }, reach: number) => w.enemies.filter((e) => open(e) && Math.hypot(e.x - p.x, e.y - p.y) <= reach);

/** Notes which turret made a creature suffer, so that it gets its share of the credit. Only used in tower defense. */
function blame(w: World, e: Enemy, what: 'burn' | 'poison' | 'chill' | 'mark', b: { id: number; power: number } | undefined) {
  if (!w.siege || !b) return;
  const old = e[what] ? e.by?.[what] : undefined;
  if (!old || b.power >= old.power) (e.by ??= {})[what] = b;
}
const strength = (e: Enemy, what: 'burn' | 'poison') => 1 + (e.by?.[what]?.power ?? 0);

function ignite(w: World, e: Enemy, ev: GameEvent[], by?: { id: number; power: number }) {
  blame(w, e, 'burn', by);
  e.chill = 0;
  e.burn = secs(EFFECTS.flame.seconds);
  if (!e.poison) return;
  const { damage, reach } = EFFECTS.toxicBlast;
  e.poison = 0;
  ev.push({ type: 'blast', x: e.x, y: e.y, reach, kind: 'toxic' });
  for (const o of around(w, e, reach)) harm(w, o, damage * bonus(w).toxic, ev, true, { id: by?.id, kind: 'flame' });
}

/** Shells in the air, burning ground, and whatever each creature is suffering from. */
export function stepEffects(w: World, ev: GameEvent[]) {
  for (const s of w.shells) {
    const e = w.enemies.find((o) => o.id === s.to);
    if (e) { s.x = e.x; s.y = e.y; }
    if (--s.left > 0) continue;
    if (s.big) {
      ev.push({ type: 'blast', x: s.x, y: s.y, reach: EFFECTS.cannon.blast, kind: 'warhead' });
      for (const o of around(w, s, EFFECTS.cannon.blast)) harm(w, o, s.big, ev, true, { id: s.turret, kind: 'cannon' });
      continue;
    }
    const reach = EFFECTS.mortar.blast * bonus(w).blast;
    ev.push({ type: 'blast', x: s.x, y: s.y, reach, kind: 'shell' });
    const struck = around(w, s, reach);
    const gun = w.siege && w.buildings.find((b) => b.id === s.turret), full = gun ? shotDamage(w, gun) : BUILDINGS.mortar.turret!.damage * bonus(w).damage;
    for (const o of struck) harm(w, o, full, ev, false, { id: s.turret, kind: 'mortar' });
    if (struck[0]) provoke(w, struck[0], s.turret);
    if (!gun) continue;
    const near = (w.quakes ??= []).find((q) => Math.hypot(q.x - s.x, q.y - s.y) < QUAKE.reach / 2), quake = { left: secs(QUAKE.seconds), id: gun.id, perSecond: QUAKE.perSecond * ranked(gun, 'power') };
    if (near) Object.assign(near, quake);
    else w.quakes.push({ x: s.x, y: s.y, ...quake });
  }
  if (w.shells.length) w.shells = w.shells.filter((s) => s.left > 0);
  for (const f of w.fires) {
    f.left--;
    for (const e of around(w, f, EFFECTS.flame.groundReach)) ignite(w, e, ev, f.by);
  }
  if (w.fires.length) w.fires = w.fires.filter((f) => f.left > 0);
  for (const q of w.quakes ?? []) {
    q.left--;
    for (const e of around(w, q, QUAKE.reach)) harm(w, e, (q.perSecond * force(w)) / TICKS_PER_SECOND, ev, true, { id: q.id, kind: 'mortar' });
  }
  if (w.quakes?.length) w.quakes = w.quakes.filter((q) => q.left > 0);
  for (const g of w.goo) g.left--;
  if (w.goo.length) w.goo = w.goo.filter((g) => g.left > 0);
  const toxic = bonus(w).toxic / TICKS_PER_SECOND;
  for (const e of w.enemies) {
    if (e.hp <= 0) continue;
    if (e.under) e.under--;
    if (e.burn) { harm(w, e, EFFECTS.flame.perSecond * toxic * strength(e, 'burn') * force(w), ev, true, { id: e.by?.burn?.id, kind: 'flame' }); e.burn--; }
    if (e.poison) { harm(w, e, EFFECTS.venom.perSecond * toxic * strength(e, 'poison') * force(w), ev, true, { id: e.by?.poison?.id, kind: 'venom' }); e.poison--; }
    if (e.chill) { if (!--e.chill && w.siege) e.thaw = secs(COLD.rest); } else if (e.thaw) e.thaw--;
    if (e.mark) e.mark--;
  }
}

const size = (e: Enemy) => ENEMIES[e.type ?? 'crawler'].size;
/** Distance from a creature to the edge of a building. */
const gap = (e: Enemy, b: Building) => {
  const d = footprint(b);
  return Math.hypot(Math.max(b.x - e.x, 0, e.x - b.x - d.w), Math.max(b.y - e.y, 0, e.y - b.y - d.h));
};

/** Special behaviour. Returns true if the creature stays where it is. */
function stepSpecial(w: World, e: Enemy, pace: number, ev: GameEvent[]): boolean {
  if (e.type === 'nest') {
    if (e.hp < (e.was ?? ENEMIES.nest.hp)) e.hurt = w.tick;
    const calm = e.hurt === undefined || w.tick - e.hurt > secs(REPAIR.delaySeconds);
    if (calm) e.hp = Math.min(ENEMIES.nest.hp, e.hp + NEST.mendsPerSecond / TICKS_PER_SECOND);
    e.was = e.hp;
    if (e.timer > 0) { e.timer -= pace; return true; }
    if (w.tick % 10 || (calm && !w.buildings.some((b) => gap(e, b) <= NEST.wakes)) || w.enemies.reduce((n, o) => n + +(o.home === e.id), 0) >= NEST.guards) return true;
    // Tougher guards as the game goes on.
    const n = (e.count = (e.count ?? 0) + 1), type: EnemyType = w.wave * packOf(w) >= 9 && n % 4 === 0 ? 'beetle' : w.wave * packOf(w) >= 4 && n % 2 === 0 ? 'runner' : 'crawler', a = n * 2.4;
    const x = e.x + Math.cos(a) * 2, y = e.y + Math.sin(a) * 2, free = !w.rocks[Math.floor(y) * w.size + Math.floor(x)];
    makeEnemy(w, type, free ? x : e.x, free ? y : e.y).home = e.id;
    e.timer = secs(NEST.everySeconds);
    return true;
  }
  if (e.type === 'spitter') {
    const { reach, everySeconds, times } = ENEMY.spit;
    if ((e.count ?? 0) >= times) return false;
    let at: Building | undefined, best = Infinity;
    for (const b of w.buildings) {
      if (BUILDINGS[b.type].neutral) continue;
      const d = gap(e, b) - (b.id === e.target ? 100 : 0);
      if (gap(e, b) <= reach && d < best) { best = d; at = b; }
    }
    if (!at) return false;
    if ((e.timer += pace) >= secs(everySeconds)) {
      const c = centre(at);
      e.timer = 0;
      e.count = (e.count ?? 0) + 1;
      ev.push({ type: 'spit', fromX: e.x, fromY: e.y, x: c.x, y: c.y });
      hit(w, at, ENEMIES.spitter.damage, ev);
    }
    return true;
  }
  if (e.type === 'brood') {
    const { waitsAt, young, everySeconds } = ENEMY.brood;
    if ((e.count ?? 0) >= young || !w.buildings.some((b) => !BUILDINGS[b.type].neutral && gap(e, b) <= waitsAt)) return false;
    if ((e.timer += pace) >= secs(everySeconds)) {
      e.timer = 0;
      e.count = (e.count ?? 0) + 1;
      const young = makeEnemy(w, 'hatchling', e.x, e.y);
      if (e.wave) young.wave = e.wave;
      if (e.raid) young.raid = e.raid;
    }
    return true;
  }
  return false;
}

function stepEnemy(w: World, e: Enemy, crowd: Crowd, ev: GameEvent[]) {
  const pace = e.chill ? EFFECTS.chill.pace : 1;
  if (e.target !== undefined && !w.buildings.some((b) => b.id === e.target)) e.target = undefined;
  if (e.hp <= 0 || stepSpecial(w, e, pace, ev)) return;
  if (e.home !== undefined && e.target === undefined) {
    // Guards go for whatever stands close to their nest, and wait when there is nothing.
    const nest = w.tick % 10 ? undefined : w.enemies.find((o) => o.id === e.home);
    let best: number = NEST.wakes;
    for (const b of nest ? w.buildings : []) { const d = gap(nest!, b); if (d <= best && !BUILDINGS[b.type].neutral && field(w, b.id)[Math.floor(e.y) * w.size + Math.floor(e.x)] < Infinity) { best = d; e.target = b.id; } }
    if (e.target === undefined) return;
  }
  const type = e.type ?? 'crawler', def = ENEMIES[type], digs = type === 'burrower', eats = type === 'raider';
  const n = w.size, all = fields(w), owner = digs ? all.solid : all.owner, tx = Math.floor(e.x), ty = Math.floor(e.y);
  let goal = type === 'breaker' ? PYLONS : eats ? BELTS : digs ? TUNNEL : e.target ?? CALM;
  // Out of reach: do what the others do.
  if (goal !== CALM && field(w, goal)[ty * n + tx] === Infinity) goal = CALM;
  if (digs) {
    // Look a few steps ahead for a shield to go under.
    let t = ty * n + tx;
    for (let k = 0; k <= ENEMY.burrow.ahead && t >= 0; k++) {
      if (all.owner[t] && !all.solid[t]) { e.under = secs(ENEMY.burrow.seconds); break; }
      t = nextTile(w, field(w, goal), owner, t % n, Math.floor(t / n));
    }
  }
  // Something may have been built on top of it. If that is a shield, it can simply step off.
  const next = owner[ty * n + tx] && !shieldAt(w, ty * n + tx) ? -1 : nextTile(w, field(w, goal), owner, tx, ty);
  const belt = next < 0 && !owner[ty * n + tx] ? beltAt(w, ty * n + tx) ?? deckAt(w, ty * n + tx) : undefined;
  if (belt && eats && (e.count ?? 0) < ENEMY.raid.items && belt.items.length) {
    if ((e.timer += pace) < secs(ENEMY.raid.everySeconds)) return;
    e.timer = 0;
    e.count = (e.count ?? 0) + 1;
    belt.items.pop();
    return;
  }
  if (belt) {
    // Nothing better in reach than the belt it is standing on.
    if ((e.timer += pace) < secs(ENEMY.biteSeconds)) return;
    e.timer = 0;
    belt.worn = (belt.worn ?? 0) + def.damage;
    if (belt.worn >= BELT.hp) {
      cutBelts(w, [belt]);
      e.count = 0;
      ev.push({ type: 'belt-cut', x: tx + 0.5, y: ty + 0.5 });
    }
    return;
  }
  let gx = (next % n) + 0.5, gy = Math.floor(next / n) + 0.5;
  if (next < 0) {
    // Standing where a building was just placed: step outside it.
    const b = w.buildings.find((o) => o.id === owner[ty * n + tx]) ?? w.buildings[0], c = centre(b);
    gx = e.x + (e.x - c.x || 0.1);
    gy = e.y + (e.y - c.y || 0.1);
  } else if (owner[next]) {
    const shield = digs ? undefined : shieldAt(w, next);
    // For a shield, the thing to reach is the piece of it on that tile.
    const b = shield ? { x: next % n, y: Math.floor(next / n) } : w.buildings.find((o) => o.id === owner[next])!;
    const d = shield ? { w: 1, h: 1 } : footprint(b as Building);
    const nx = Math.max(b.x, Math.min(b.x + d.w, e.x)), ny = Math.max(b.y, Math.min(b.y + d.h, e.y));
    if (Math.hypot(nx - e.x, ny - e.y) < 0.35 + def.size * 0.1) {
      // It has to come up to bite.
      if (e.under) e.under = 0;
      if ((e.timer += pace) >= secs(ENEMY.biteSeconds)) {
        e.timer = 0;
        if (shield) for (const p of pylons(w, shield)) hit(w, p, (def.damage / 2) * bonus(w).shield, ev);
        else hit(w, b as Building, def.damage, ev);
      }
      return;
    }
    gx = nx;
    gy = ny;
  }
  // Head for the goal while nudging away from close neighbours, so the swarm spreads out.
  let vx = gx - e.x, vy = gy - e.y;
  const len = Math.hypot(vx, vy) || 1;
  vx /= len;
  vy /= len;
  for (let ty2 = ty - 1; ty2 <= ty + 1; ty2++) for (let tx2 = tx - 1; tx2 <= tx + 1; tx2++) {
    const near = crowd.get(ty2 * n + tx2);
    // In a packed crowd a few neighbours are enough to push against.
    for (let i = 0; near && i < near.length && i < 6; i++) {
      const o = near[i], dx = e.x - o.x, dy = e.y - o.y, dist = Math.hypot(dx, dy), apart = 0.3 * (def.size + size(o));
      // They can walk right over their nest. Pushed away by it, some would never get past.
      if (o === e || dist >= apart || o.type === 'nest') continue;
      const push = (apart - dist) * 2;
      vx += dist ? (dx / dist) * push : Math.cos(e.id);
      vy += dist ? (dy / dist) * push : Math.sin(e.id);
    }
  }
  const v = Math.hypot(vx, vy) || 1, s = (def.speed * pace) / TICKS_PER_SECOND / Math.max(1, v);
  const walk = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return false;
    const to = Math.floor(y) * n + Math.floor(x);
    if (w.rocks[to] || (owner[to] && next >= 0) || steep(w, owner, Math.floor(e.y) * n + Math.floor(e.x), to)) return false;
    e.x = x;
    e.y = y;
    return true;
  };
  // Slide along an obstacle rather than stopping dead.
  if (!walk(e.x + vx * s, e.y + vy * s) && !walk(e.x + vx * s, e.y)) walk(e.x, e.y + vy * s);
}

/** Turrets covered in goo fire slowly. */
export const inGoo = (w: World, b: Building) => {
  const c = centre(b);
  return w.goo.some((g) => Math.hypot(g.x - c.x, g.y - c.y) <= ENEMY.goo.reach + BUILDINGS[b.type].w / 2);
};

export function stepTurret(w: World, b: Building, ev: GameEvent[]) {
  const t = BUILDINGS[b.type].turret;
  if (!t || !b.done) return;
  // The timer may hold part of a tick, so that any rate of fire comes out right on average.
  if (b.timer >= 1) { b.timer--; return; }
  if (!b.ammo || (t.kind === 'cannon' && b.paused)) return;
  const c = centre(b), range = turretReach(w, b), far = (e: Enemy) => Math.hypot(e.x - c.x, e.y - c.y);
  let target: Enemy | undefined, best = Infinity;
  for (const e of w.enemies) {
    const d = far(e);
    if (!open(e) || d > range || (t.kind === 'mortar' && d < EFFECTS.mortar.closest)) continue;
    // Warheads are for nests, and the first to go is the one that is already hurt.
    if (t.kind === 'cannon' && (e.type !== 'nest' || d < EFFECTS.cannon.closest)) continue;
    // Venom looks for one that is not poisoned yet.
    // In tower defense the player can say which creatures matter most.
    const rank = (w.siege ? choice(w, b, e) : d) + (t.kind === 'venom' && e.poison ? 1e12 : 0) + (t.kind === 'cannon' ? e.hp : 0);
    if (rank < best) { best = rank; target = e; }
  }
  if (!target) return;
  b.ammo--;
  const good = b.good > 0;
  if (good) b.good--;
  b.timer += shotTicks(w, b) / (inGoo(w, b) ? ENEMY.goo.slows : 1) - 1;
  const more = t.kind === 'frost' ? chillOf(b) : ranked(b, 'power', t.kind === 'beacon' ? RANKS.half : 1) - 1, damage = shotDamage(w, b), by = { id: b.id, kind: t.kind }, mine = { id: b.id, power: more };
  if (t.kind !== 'mortar' && t.kind !== 'cannon') provoke(w, target, b.id);
  const shot: GameEvent = { type: 'shot', turret: b.id, x: target.x, y: target.y, enemy: target.id, hp: target.hp, good };
  ev.push(shot);

  switch (t.kind) {
    case 'gun': {
      let power = damage * (good ? AMMO.damage : 1);
      for (let e: Enemy | undefined = target; e && power > 1e-6;) {
        power -= harm(w, e, power, ev, false, by);
        if (e.hp > 0) break;
        const at: Enemy = e;
        e = good ? w.enemies.find((o) => open(o) && Math.hypot(o.x - at.x, o.y - at.y) < AMMO.carryRadius) : undefined;
      }
      shot.hp = target.hp;
      break;
    }
    case 'mortar':
      w.shells.push({ x: target.x, y: target.y, to: target.id, turret: b.id, left: secs(EFFECTS.mortar.flight) });
      break;
    case 'cannon':
      w.shells.push({ x: target.x, y: target.y, to: target.id, turret: b.id, left: secs(EFFECTS.cannon.flight), big: damage });
      break;
    case 'flame': {
      const f = EFFECTS.flame, aim = Math.atan2(target.y - c.y, target.x - c.x);
      for (const e of around(w, c, range)) {
        const off = Math.atan2(e.y - c.y, e.x - c.x) - aim;
        if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) > f.spread) continue;
        harm(w, e, damage, ev, false, by);
        if (e.hp > 0) ignite(w, e, ev, mine);
      }
      const lit = w.fires.find((o) => Math.hypot(o.x - shot.x, o.y - shot.y) < f.groundReach);
      if (lit) lit.left = secs(f.groundSeconds);
      else if (w.fires.length < f.groundMost) w.fires.push({ x: shot.x, y: shot.y, left: secs(f.groundSeconds), ...(w.siege ? { by: mine } : {}) });
      break;
    }
    case 'venom':
      for (const e of around(w, target, EFFECTS.venom.splash)) {
        blame(w, e, 'poison', mine);
        e.poison = secs(EFFECTS.venom.seconds);
        harm(w, e, damage, ev, false, by);
      }
      break;
    case 'frost':
      for (const e of around(w, c, range)) {
        if (!w.siege || !(e.chill || e.thaw)) {
          blame(w, e, 'chill', mine);
          e.chill = secs(w.siege ? COLD.seconds - (w.siege.relic === 'freeze' ? RELIC.brief : 0) : EFFECTS.chill.seconds);
          e.burn = 0;
        }
        harm(w, e, damage, ev, false, by);
      }
      break;
    case 'beacon':
      for (const e of around(w, c, range)) { blame(w, e, 'mark', mine); e.mark = secs(EFFECTS.mark.seconds); }
      break;
    case 'arc': {
      const a = EFFECTS.arc, struck = new Set<Enemy>();
      shot.hits = [];
      let power = damage;
      for (let e: Enemy | undefined = target; e && struck.size <= a.jumps; power *= a.keeps) {
        const at: Enemy = e;
        struck.add(at);
        shot.hits.push({ x: at.x, y: at.y });
        harm(w, at, power * (at.chill ? a.chilled : 1), ev, false, by);
        e = undefined;
        let near = a.reach;
        for (const o of w.enemies) {
          const d = Math.hypot(o.x - at.x, o.y - at.y);
          if (open(o) && !struck.has(o) && d <= near) { near = d; e = o; }
        }
      }
      break;
    }
    case 'rail':
    case 'laser': {
      const d = far(target) || 1, dx = (target.x - c.x) / d, dy = (target.y - c.y) / d;
      for (const e of around(w, c, range)) {
        const along = (e.x - c.x) * dx + (e.y - c.y) * dy, off = Math.abs((e.x - c.x) * dy - (e.y - c.y) * dx);
        if (along > 0 && off <= EFFECTS[t.kind as 'laser' | 'rail'].width + size(e) * 0.2) harm(w, e, damage, ev, true, by);
      }
      shot.x = c.x + dx * range;
      shot.y = c.y + dy * range;
      break;
    }
  }
}

export function stepCombat(w: World, ev: GameEvent[]) {
  if (w.tick >= w.nextWave) launchWave(w, ev);
  for (const b of w.buildings) stepTurret(w, b, ev);
  stepEffects(w, ev);
  w.enemies = w.enemies.filter((e) => e.hp > 0);
  const crowd = sortByTile(w);
  for (const e of w.enemies) {
    stepEnemy(w, e, crowd, ev);
    if (w.lost) return;
  }
  for (const b of w.buildings) {
    const max = BUILDINGS[b.type].hp;
    if (b.done && b.hp < max && w.tick - b.hurt > secs(REPAIR.delaySeconds)) b.hp = Math.min(max, b.hp + REPAIR.hpPerSecond / TICKS_PER_SECOND);
    if (b.off && b.hp >= max / 2) b.off = false;
  }
  const mend = bonus(w).mend / TICKS_PER_SECOND;
  if (mend) for (const b of w.buildings) if (b.type === 'pylon' && b.done) b.hp = Math.min(BUILDINGS.pylon.hp, b.hp + mend);
  // A wave is beaten once all of its own creatures are dead, even if the next one has already arrived.
  const oldest = w.enemies.reduce((n, e) => (e.hp > 0 ? Math.min(n, e.wave ?? Infinity) : n), w.wave + 1);
  w.cleared = Math.max(w.cleared, oldest - 1);
}
