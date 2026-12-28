import { beltAt } from './belts';
import { AMMO, BELT, BUILDINGS, EFFECTS, ENEMY, REPAIR, SWARM, TICKS_PER_SECOND, WAVES } from './data';
import { bonus, reach as turretReach, shotTicks } from './research';
import { isUp, pylons, shieldAt, shields, unlink } from './shields';
import type { GameEvent } from './sim';
import { centre, rng, stamp, type Building, type Enemy, type World } from './world';

// Waves, enemy movement, turrets and damage.

const secs = (s: number) => Math.round(s * TICKS_PER_SECOND);

// ---- Pathfinding ----
// Enemies follow shared maps of "effort to reach the goal" from every tile: one for calm enemies,
// where every building is a goal but some are preferred, and one per turret for those provoked by it.
// So the cost does not grow with the size of the swarm. Maps are rebuilt only when the base changes.

interface Field { dist: Float64Array }
interface Fields { stamp: string; key: string; owner: Int32Array; maps: Map<number, Field> }
const cache = new WeakMap<World, Fields>();
const CALM = -1;

function fields(w: World): Fields {
  const now = stamp(w);
  let f = cache.get(w);
  if (f?.stamp === now) return f;
  const key = `${w.beltRev}:${w.buildings.map((b) => (b.done ? b.id : -b.id)).join()}`;
  if (f?.key === key) { f.stamp = now; return f; }
  const owner = new Int32Array(w.size * w.size);
  for (const b of w.buildings) {
    const d = BUILDINGS[b.type];
    for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) owner[y * w.size + x] = b.id;
  }
  // A standing shield blocks like a building.
  for (const s of shields(w)) if (isUp(w, s)) for (const t of s.tiles) if (!w.rocks[t]) owner[t] = s.a;
  f = { stamp: now, key, owner, maps: new Map() };
  cache.set(w, f);
  return f;
}

function field(w: World, goal: number): Float64Array {
  const f = fields(w), known = f.maps.get(goal);
  if (known) return known.dist;
  const n = w.size, dist = new Float64Array(n * n).fill(Infinity);
  // Efforts are whole numbers, so tiles can be sorted into one list per value.
  const lists: number[][] = [];
  const reach = (i: number, d: number) => {
    if (d >= dist[i]) return;
    dist[i] = d;
    (lists[d] ??= []).push(i);
  };
  const start = new Map(w.buildings.filter((b) => goal === CALM || b.id === goal)
    .map((b) => [b.id, goal !== CALM ? 0 : b.done ? SWARM.reluctance[b.type] : SWARM.site]));
  f.owner.forEach((id, i) => { const d = id ? start.get(id) : undefined; if (d !== undefined) reach(i, d); });
  if (goal === CALM) for (const b of w.belts) reach(b.tile, SWARM.belt);
  for (let d = 0; d < lists.length; d++) for (const i of lists[d] ?? []) {
    if (dist[i] !== d) continue;
    const x = i % n, y = (i - x) / n;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = ny * n + nx;
      if (nx < 0 || ny < 0 || nx >= n || ny >= n || w.rocks[j]) continue;
      reach(j, d + (f.owner[j] ? SWARM.breakThrough : 1));
    }
  }
  f.maps.set(goal, { dist });
  return dist;
}

/** Best neighbouring tile to step to. Diagonals may not cut past a rock or a building. */
function nextTile(w: World, dist: Float64Array, owner: Int32Array, x: number, y: number): number {
  const n = w.size;
  const open = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx < n && ty < n && dist[ty * n + tx] < Infinity;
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
  const alive = (id?: number) => id !== undefined && w.buildings.some((b) => b.id === id);
  for (const e of w.enemies) {
    if (Math.hypot(e.x - victim.x, e.y - victim.y) > SWARM.rallyRadius) continue;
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
  const r = rng(w.seed * 131 + wave), a = r() * Math.PI * 2;
  return wave >= WAVES.twoSidesFrom ? [a, a + Math.PI * (0.6 + r() * 0.8)] : [a];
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

function launchWave(w: World, ev: GameEvent[]) {
  w.wave++;
  w.nextWave = w.tick + secs(WAVES.everySeconds);
  const dist = field(w, CALM), { owner } = fields(w), rand = rng(w.seed * 977 + w.wave), angles = waveAngles(w, w.wave), size = WAVES.size(w.wave);
  const points = angles.map((a) => spawnPoint(w, a));
  for (let k = 0; k < size; k++) {
    const p = points[k % points.length];
    let { x, y } = p;
    for (let tries = 0; tries < 8; tries++) {
      const tx = p.x + (rand() - 0.5) * 5, ty = p.y + (rand() - 0.5) * 5;
      if (tx < 0 || ty < 0 || tx >= w.size || ty >= w.size) continue;
      const i = Math.floor(ty) * w.size + Math.floor(tx);
      if (!owner[i] && dist[i] < Infinity) { x = tx; y = ty; break; }
    }
    w.enemies.push({ id: w.nextId++, x, y, hp: ENEMY.hp, timer: 0 });
  }
  ev.push({ type: 'wave', wave: w.wave });
}

// ---- Fighting ----

function hit(w: World, b: Building, damage: number, ev: GameEvent[]) {
  if (w.tick - b.hurt > secs(REPAIR.delaySeconds)) ev.push({ type: 'attacked', id: b.id });
  b.hurt = w.tick;
  b.hp -= damage;
  if (b.hp > 0) return;
  b.hp = 0;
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

/** Hurts a creature. Returns how much of the damage was used up. */
function harm(w: World, e: Enemy, damage: number, ev: GameEvent[]): number {
  if (e.hp <= 0 || damage <= 0) return 0;
  const more = e.mark ? EFFECTS.mark.damage : 1, dealt = Math.min(e.hp, damage * more);
  e.hp = e.hp - dealt < 1e-6 ? 0 : e.hp - dealt;
  if (e.hp > 0) return damage;
  w.kills++;
  ev.push({ type: 'killed', x: e.x, y: e.y });
  if (e.poison) for (const o of around(w, e, EFFECTS.venom.jump)) o.poison = Math.max(o.poison ?? 0, e.poison);
  return dealt / more;
}
const around = (w: World, p: { x: number; y: number }, reach: number) => w.enemies.filter((e) => e.hp > 0 && Math.hypot(e.x - p.x, e.y - p.y) <= reach);

function ignite(w: World, e: Enemy, ev: GameEvent[]) {
  e.chill = 0;
  e.burn = secs(EFFECTS.flame.seconds);
  if (!e.poison) return;
  const { damage, reach } = EFFECTS.toxicBlast;
  e.poison = 0;
  ev.push({ type: 'blast', x: e.x, y: e.y, reach, kind: 'toxic' });
  for (const o of around(w, e, reach)) harm(w, o, damage * bonus(w).toxic, ev);
}

/** Shells in the air, burning ground, and whatever each creature is suffering from. */
function stepEffects(w: World, ev: GameEvent[]) {
  for (const s of w.shells) {
    const e = w.enemies.find((o) => o.id === s.to);
    if (e) { s.x = e.x; s.y = e.y; }
    if (--s.left > 0) continue;
    const reach = EFFECTS.mortar.blast * bonus(w).blast;
    ev.push({ type: 'blast', x: s.x, y: s.y, reach, kind: 'shell' });
    const struck = around(w, s, reach);
    for (const o of struck) harm(w, o, BUILDINGS.mortar.turret!.damage * bonus(w).damage, ev);
    if (struck[0]) provoke(w, struck[0], s.turret);
  }
  if (w.shells.length) w.shells = w.shells.filter((s) => s.left > 0);
  for (const f of w.fires) {
    f.left--;
    for (const e of around(w, f, EFFECTS.flame.groundReach)) ignite(w, e, ev);
  }
  if (w.fires.length) w.fires = w.fires.filter((f) => f.left > 0);
  const toxic = bonus(w).toxic / TICKS_PER_SECOND;
  for (const e of w.enemies) {
    if (e.hp <= 0) continue;
    if (e.burn) { harm(w, e, EFFECTS.flame.perSecond * toxic, ev); e.burn--; }
    if (e.poison) { harm(w, e, EFFECTS.venom.perSecond * toxic, ev); e.poison--; }
    if (e.chill) e.chill--;
    if (e.mark) e.mark--;
  }
}

function stepEnemy(w: World, e: Enemy, crowd: Crowd, ev: GameEvent[]) {
  const pace = e.chill ? EFFECTS.chill.pace : 1;
  if (e.target !== undefined && !w.buildings.some((b) => b.id === e.target)) e.target = undefined;
  const n = w.size, { owner } = fields(w), tx = Math.floor(e.x), ty = Math.floor(e.y);
  // Something may have been built on top of it. If that is a shield, it can simply step off.
  const next = owner[ty * n + tx] && !shieldAt(w, ty * n + tx) ? -1 : nextTile(w, field(w, e.target ?? CALM), owner, tx, ty);
  const belt = next < 0 && !owner[ty * n + tx] ? beltAt(w, ty * n + tx) : undefined;
  if (belt) {
    // Nothing better in reach than the belt it is standing on.
    if ((e.timer += pace) < secs(ENEMY.biteSeconds)) return;
    e.timer = 0;
    belt.worn = (belt.worn ?? 0) + ENEMY.damage;
    if (belt.worn >= BELT.hp) {
      w.belts.splice(w.belts.indexOf(belt), 1);
      w.beltRev++;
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
    const shield = shieldAt(w, next);
    // For a shield, the thing to reach is the piece of it on that tile.
    const b = shield ? { x: next % n, y: Math.floor(next / n) } : w.buildings.find((o) => o.id === owner[next])!;
    const d = shield ? { w: 1, h: 1 } : BUILDINGS[(b as Building).type];
    const nx = Math.max(b.x, Math.min(b.x + d.w, e.x)), ny = Math.max(b.y, Math.min(b.y + d.h, e.y));
    if (Math.hypot(nx - e.x, ny - e.y) < 0.45) {
      if ((e.timer += pace) >= secs(ENEMY.biteSeconds)) {
        e.timer = 0;
        if (shield) for (const p of pylons(w, shield)) hit(w, p, (ENEMY.damage / 2) * bonus(w).shield, ev);
        else hit(w, b as Building, ENEMY.damage, ev);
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
      const o = near[i], dx = e.x - o.x, dy = e.y - o.y, dist = Math.hypot(dx, dy);
      if (o === e || dist >= 0.6) continue;
      const push = (0.6 - dist) * 2;
      vx += dist ? (dx / dist) * push : Math.cos(e.id);
      vy += dist ? (dy / dist) * push : Math.sin(e.id);
    }
  }
  const v = Math.hypot(vx, vy) || 1, s = (ENEMY.speed * pace) / TICKS_PER_SECOND / Math.max(1, v);
  const walk = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return false;
    const to = Math.floor(y) * n + Math.floor(x);
    if (w.rocks[to] || (owner[to] && next >= 0)) return false;
    e.x = x;
    e.y = y;
    return true;
  };
  // Slide along an obstacle rather than stopping dead.
  if (!walk(e.x + vx * s, e.y + vy * s) && !walk(e.x + vx * s, e.y)) walk(e.x, e.y + vy * s);
}

function stepTurret(w: World, b: Building, ev: GameEvent[]) {
  const t = BUILDINGS[b.type].turret;
  if (!t || !b.done) return;
  // The timer may hold part of a tick, so that any rate of fire comes out right on average.
  if (b.timer >= 1) { b.timer--; return; }
  if (!b.ammo) return;
  const c = centre(b), range = turretReach(w, b.type), far = (e: Enemy) => Math.hypot(e.x - c.x, e.y - c.y);
  let target: Enemy | undefined, best = Infinity;
  for (const e of w.enemies) {
    const d = far(e);
    if (e.hp <= 0 || d > range || (t.kind === 'mortar' && d < EFFECTS.mortar.closest)) continue;
    // Venom looks for one that is not poisoned yet.
    const rank = d + (t.kind === 'venom' && e.poison ? 100 : 0);
    if (rank < best) { best = rank; target = e; }
  }
  if (!target) return;
  b.ammo--;
  const good = b.good > 0;
  if (good) b.good--;
  b.timer += shotTicks(w, b) - 1;
  const damage = t.damage * bonus(w).damage;
  if (t.kind !== 'mortar') provoke(w, target, b.id);
  const shot: GameEvent = { type: 'shot', turret: b.id, x: target.x, y: target.y };
  ev.push(shot);

  switch (t.kind) {
    case 'gun': {
      let power = damage * (good ? AMMO.damage : 1);
      for (let e: Enemy | undefined = target; e && power > 1e-6;) {
        power -= harm(w, e, power, ev);
        if (e.hp > 0) break;
        const at: Enemy = e;
        e = good ? w.enemies.find((o) => o.hp > 0 && Math.hypot(o.x - at.x, o.y - at.y) < AMMO.carryRadius) : undefined;
      }
      break;
    }
    case 'mortar':
      w.shells.push({ x: target.x, y: target.y, to: target.id, turret: b.id, left: secs(EFFECTS.mortar.flight) });
      break;
    case 'flame': {
      const f = EFFECTS.flame, aim = Math.atan2(target.y - c.y, target.x - c.x);
      for (const e of around(w, c, range)) {
        const off = Math.atan2(e.y - c.y, e.x - c.x) - aim;
        if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) > f.spread) continue;
        harm(w, e, damage, ev);
        if (e.hp > 0) ignite(w, e, ev);
      }
      const lit = w.fires.find((o) => Math.hypot(o.x - shot.x, o.y - shot.y) < f.groundReach);
      if (lit) lit.left = secs(f.groundSeconds);
      else if (w.fires.length < f.groundMost) w.fires.push({ x: shot.x, y: shot.y, left: secs(f.groundSeconds) });
      break;
    }
    case 'venom':
      for (const e of around(w, target, EFFECTS.venom.splash)) {
        e.poison = secs(EFFECTS.venom.seconds);
        harm(w, e, damage, ev);
      }
      break;
    case 'frost':
      for (const e of around(w, c, range)) {
        e.chill = secs(EFFECTS.chill.seconds);
        e.burn = 0;
        harm(w, e, damage, ev);
      }
      break;
    case 'beacon':
      for (const e of around(w, c, range)) e.mark = secs(EFFECTS.mark.seconds);
      break;
    case 'arc': {
      const a = EFFECTS.arc, struck = new Set<Enemy>();
      shot.hits = [];
      let power = damage;
      for (let e: Enemy | undefined = target; e && struck.size <= a.jumps; power *= a.keeps) {
        const at: Enemy = e;
        struck.add(at);
        shot.hits.push({ x: at.x, y: at.y });
        harm(w, at, power * (at.chill ? a.chilled : 1), ev);
        e = undefined;
        let near = a.reach;
        for (const o of w.enemies) {
          const d = Math.hypot(o.x - at.x, o.y - at.y);
          if (o.hp > 0 && !struck.has(o) && d <= near) { near = d; e = o; }
        }
      }
      break;
    }
    case 'laser': {
      const d = far(target) || 1, dx = (target.x - c.x) / d, dy = (target.y - c.y) / d;
      for (const e of around(w, c, range)) {
        const along = (e.x - c.x) * dx + (e.y - c.y) * dy, off = Math.abs((e.x - c.x) * dy - (e.y - c.y) * dx);
        if (along > 0 && off <= EFFECTS.laser.width) harm(w, e, damage, ev);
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
  }
  const mend = bonus(w).mend / TICKS_PER_SECOND;
  if (mend) for (const b of w.buildings) if (b.type === 'pylon' && b.done) b.hp = Math.min(BUILDINGS.pylon.hp, b.hp + mend);
  if (!w.enemies.length) w.cleared = w.wave;
}
