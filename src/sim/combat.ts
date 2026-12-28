import { BUILDINGS, ENEMY, REPAIR, TICKS_PER_SECOND, WAVES } from './data';
import type { GameEvent } from './sim';
import { centre, rng, type Building, type Enemy, type World } from './world';

// Waves, enemy movement, turrets and damage.

const secs = (s: number) => Math.round(s * TICKS_PER_SECOND);

// ---- Pathfinding ----
// One shared map of "steps to the nearest building" serves every enemy, so the cost
// does not grow with the size of the swarm. It is rebuilt only when buildings change.

interface Field { key: string; dist: Float64Array; owner: Int32Array }
const fields = new WeakMap<World, Field>();

function field(w: World): Field {
  const key = w.buildings.map((b) => b.id).join();
  const old = fields.get(w);
  if (old?.key === key) return old;
  const n = w.size, dist = new Float64Array(n * n).fill(Infinity), owner = new Int32Array(n * n);
  const queue: number[] = [];
  for (const b of w.buildings) {
    const d = BUILDINGS[b.type];
    for (let y = b.y; y < b.y + d.h; y++) for (let x = b.x; x < b.x + d.w; x++) {
      dist[y * n + x] = 0;
      owner[y * n + x] = b.id;
      queue.push(y * n + x);
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % n, y = (i - x) / n;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = ny * n + nx;
      if (nx < 0 || ny < 0 || nx >= n || ny >= n || w.rocks[j] || dist[j] !== Infinity) continue;
      dist[j] = dist[i] + 1;
      queue.push(j);
    }
  }
  const f = { key, dist, owner };
  fields.set(w, f);
  return f;
}

/** Best neighbouring tile to step to. Diagonals may not cut past a rock. */
function nextTile(w: World, f: Field, x: number, y: number): number {
  const n = w.size, open = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx < n && ty < n && f.dist[ty * n + tx] < Infinity;
  let best = -1, bestD = f.dist[y * n + x];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!open(x + dx, y + dy) || (dx && dy && !(open(x + dx, y) && open(x, y + dy)))) continue;
    const j = (y + dy) * n + x + dx;
    if (f.dist[j] < bestD) { bestD = f.dist[j]; best = j; }
  }
  return best;
}

// ---- Waves ----

/** Directions a wave comes from, in radians. Fixed by the map seed, so it can be shown in advance. */
export function waveAngles(w: World, wave: number): number[] {
  const r = rng(w.seed * 131 + wave), a = r() * Math.PI * 2;
  return wave >= WAVES.twoSidesFrom ? [a, a + Math.PI * (0.6 + r() * 0.8)] : [a];
}

/** Where on the map edge a direction leads: the outermost open tile that can reach the base. */
export function spawnPoint(w: World, angle: number): { x: number; y: number } {
  const f = field(w), half = w.size / 2;
  for (let r = half * 1.42; r > 0; r -= 0.5) {
    const x = Math.floor(half + Math.cos(angle) * r), y = Math.floor(half + Math.sin(angle) * r);
    if (x < 1 || y < 1 || x >= w.size - 1 || y >= w.size - 1) continue;
    const d = f.dist[y * w.size + x];
    if (d > 0 && d < Infinity) return { x: x + 0.5, y: y + 0.5 };
  }
  return { x: 1.5, y: 1.5 };
}

function launchWave(w: World, ev: GameEvent[]) {
  w.wave++;
  w.nextWave = w.tick + secs(WAVES.everySeconds);
  const f = field(w), rand = rng(w.seed * 977 + w.wave), angles = waveAngles(w, w.wave), size = WAVES.size(w.wave);
  const points = angles.map((a) => spawnPoint(w, a));
  for (let k = 0; k < size; k++) {
    const p = points[k % points.length];
    let { x, y } = p;
    for (let tries = 0; tries < 8; tries++) {
      const tx = p.x + (rand() - 0.5) * 5, ty = p.y + (rand() - 0.5) * 5;
      if (tx < 0 || ty < 0 || tx >= w.size || ty >= w.size) continue;
      const d = f.dist[Math.floor(ty) * w.size + Math.floor(tx)];
      if (d > 0 && d < Infinity) { x = tx; y = ty; break; }
    }
    w.enemies.push({ id: w.nextId++, x, y, hp: ENEMY.hp, timer: 0 });
  }
  ev.push({ type: 'wave', wave: w.wave });
}

// ---- Fighting ----

function hit(w: World, b: Building, ev: GameEvent[]) {
  if (w.tick - b.hurt > secs(REPAIR.delaySeconds)) ev.push({ type: 'attacked', id: b.id });
  b.hurt = w.tick;
  b.hp -= ENEMY.damage;
  if (b.hp > 0) return;
  b.hp = 0;
  if (b.type === 'core') {
    w.lost = true;
    ev.push({ type: 'lost' });
    return;
  }
  w.buildings.splice(w.buildings.indexOf(b), 1);
  ev.push({ type: 'destroyed', building: b.type, ...centre(b) });
}

function stepEnemy(w: World, e: Enemy, ev: GameEvent[]) {
  const n = w.size, f = field(w), tx = Math.floor(e.x), ty = Math.floor(e.y);
  const next = nextTile(w, f, tx, ty);
  let gx = (next % n) + 0.5, gy = Math.floor(next / n) + 0.5;
  if (next < 0) {
    // Standing where a building was just placed: step outside it.
    const b = w.buildings.find((o) => o.id === f.owner[ty * n + tx]) ?? w.buildings[0], c = centre(b);
    gx = e.x + (e.x - c.x || 0.1);
    gy = e.y + (e.y - c.y || 0.1);
  } else if (f.dist[next] === 0) {
    const b = w.buildings.find((o) => o.id === f.owner[next])!, d = BUILDINGS[b.type];
    const nx = Math.max(b.x, Math.min(b.x + d.w, e.x)), ny = Math.max(b.y, Math.min(b.y + d.h, e.y));
    if (Math.hypot(nx - e.x, ny - e.y) < 0.45) {
      if (++e.timer >= secs(ENEMY.biteSeconds)) { e.timer = 0; hit(w, b, ev); }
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
  for (const o of w.enemies) {
    const dx = e.x - o.x, dy = e.y - o.y, dist = Math.hypot(dx, dy);
    if (o === e || dist >= 0.6) continue;
    const push = (0.6 - dist) * 2;
    vx += dist ? (dx / dist) * push : Math.cos(e.id);
    vy += dist ? (dy / dist) * push : Math.sin(e.id);
  }
  const v = Math.hypot(vx, vy) || 1, s = ENEMY.speed / TICKS_PER_SECOND / Math.max(1, v);
  const walk = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return false;
    const to = Math.floor(y) * n + Math.floor(x);
    if (w.rocks[to] || (f.dist[to] === 0 && next >= 0)) return false;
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
  let target: Enemy | undefined, best = t.range;
  for (const e of w.enemies) {
    const d = Math.hypot(e.x - c.x, e.y - c.y);
    if (e.hp > 0 && d <= best) { best = d; target = e; }
  }
  if (!target) return;
  b.ammo--;
  b.timer = secs(1 / t.shotsPerSecond) - 1;
  target.hp -= t.damage;
  ev.push({ type: 'shot', turret: b.id, x: target.x, y: target.y });
  if (target.hp <= 0) {
    w.kills++;
    ev.push({ type: 'killed', x: target.x, y: target.y });
  }
}

export function stepCombat(w: World, ev: GameEvent[]) {
  if (w.tick >= w.nextWave) launchWave(w, ev);
  for (const b of w.buildings) stepTurret(w, b, ev);
  w.enemies = w.enemies.filter((e) => e.hp > 0);
  for (const e of w.enemies) {
    stepEnemy(w, e, ev);
    if (w.lost) return;
  }
  for (const b of w.buildings) {
    const max = BUILDINGS[b.type].hp;
    if (b.hp < max && w.tick - b.hurt > secs(REPAIR.delaySeconds)) b.hp = Math.min(max, b.hp + REPAIR.hpPerSecond / TICKS_PER_SECOND);
  }
  if (!w.enemies.length) w.cleared = w.wave;
}
