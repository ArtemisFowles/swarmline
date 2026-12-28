import { beltAt } from './belts';
import { AMMO, BELT, BUILDINGS, ENEMY, REPAIR, SWARM, TICKS_PER_SECOND, WAVES } from './data';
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

function stepEnemy(w: World, e: Enemy, crowd: Crowd, ev: GameEvent[]) {
  if (e.target !== undefined && !w.buildings.some((b) => b.id === e.target)) e.target = undefined;
  const n = w.size, { owner } = fields(w), tx = Math.floor(e.x), ty = Math.floor(e.y);
  // Something may have been built on top of it. If that is a shield, it can simply step off.
  const next = owner[ty * n + tx] && !shieldAt(w, ty * n + tx) ? -1 : nextTile(w, field(w, e.target ?? CALM), owner, tx, ty);
  const belt = next < 0 && !owner[ty * n + tx] ? beltAt(w, ty * n + tx) : undefined;
  if (belt) {
    // Nothing better in reach than the belt it is standing on.
    if (++e.timer < secs(ENEMY.biteSeconds)) return;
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
      if (++e.timer >= secs(ENEMY.biteSeconds)) {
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
  const v = Math.hypot(vx, vy) || 1, s = ENEMY.speed / TICKS_PER_SECOND / Math.max(1, v);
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
  if (b.timer > 0) { b.timer--; return; }
  if (!b.ammo) return;
  const c = centre(b);
  let target: Enemy | undefined, best = turretReach(w, b.type);
  for (const e of w.enemies) {
    const d = Math.hypot(e.x - c.x, e.y - c.y);
    if (e.hp > 0 && d <= best) { best = d; target = e; }
  }
  if (!target) return;
  b.ammo--;
  const good = b.good > 0;
  if (good) b.good--;
  b.timer = shotTicks(w, b) - 1;
  let power = t.damage * bonus(w).damage * (good ? AMMO.damage : 1);
  ev.push({ type: 'shot', turret: b.id, x: target.x, y: target.y });
  provoke(w, target, b.id);
  for (let e: Enemy | undefined = target; e && power > 0;) {
    const dealt = Math.min(e.hp, power);
    e.hp -= dealt;
    power -= dealt;
    if (e.hp > 0) break;
    w.kills++;
    ev.push({ type: 'killed', x: e.x, y: e.y });
    const at: Enemy = e;
    e = good ? w.enemies.find((o) => o.hp > 0 && Math.hypot(o.x - at.x, o.y - at.y) < AMMO.carryRadius) : undefined;
  }
}

export function stepCombat(w: World, ev: GameEvent[]) {
  if (w.tick >= w.nextWave) launchWave(w, ev);
  for (const b of w.buildings) stepTurret(w, b, ev);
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
