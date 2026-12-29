import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SPOTS, type Res } from '../sim/data';
import { middleOf } from '../sim/maze';
import { LANE, groundOf, siegeMap, squeeze } from '../sim/siege';
import { rng, type World } from '../sim/world';

// The alien landscape: painted ground, crags, minerals and small plants. All of it follows from the map's seed.

type Rand = () => number;
const smooth = (t: number) => t * t * (3 - 2 * t);
const step = (a: number, b: number, x: number) => smooth(Math.min(1, Math.max(0, (x - a) / (b - a))));

/** Soft random hills, from 0 to 1. */
function noise(rand: Rand) {
  const N = 64, v = Float32Array.from({ length: N * N }, rand);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = smooth(x - xi), fy = smooth(y - yi), at = (a: number, b: number) => v[(b & 63) * N + (a & 63)];
    const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * fx, low = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * fx;
    return top + (low - top) * fy;
  };
}

/** Paints the ground: layered patches of soil with crisp edges, then cracks, stones and craters. */
export function groundTexture(w: World, px: number): THREE.CanvasTexture {
  const n = w.size, rand = rng(w.seed + 99), f = noise(rand), R = n > 64 ? 10 : 16, side = n * R;
  const small = document.createElement('canvas');
  small.width = small.height = side;
  const g = small.getContext('2d')!, img = g.createImageData(side, side), d = img.data;
  const rgb = (c: string) => { const v = parseInt(c.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; };
  const layers = ['#73506b', '#7d5672', '#875d79', '#916782'].map(rgb), rust = rgb('#94645f'), soil = rgb('#463150'), blue = rgb('#3f5f9a'), red = rgb('#8a2f4c'), green = rgb('#2f7a5c');
  // How much ore or rock there is around a point, blended between tiles so that edges are rounded.
  const field = (of: (i: number) => number) => (x: number, y: number) => {
    const X = x - 0.5, Y = y - 0.5, xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi;
    const at = (a: number, b: number) => (a < 0 || b < 0 || a >= n || b >= n ? 0 : of(b * n + a));
    return (at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx) * (1 - fy) + (at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx) * fy;
  };
  const ore = field((i) => (w.oreMax[i] ? 1 : 0)), redOre = field((i) => (w.oreMax[i] && w.red[i] === 1 ? 1 : 0)), greenOre = field((i) => (w.oreMax[i] && w.red[i] === 2 ? 1 : 0)), rock = field((i) => (w.rocks[i] ? 1 : 0));
  const c = [0, 0, 0], mix = (to: number[], t: number) => { for (let k = 0; k < 3; k++) c[k] += (to[k] - c[k]) * t; };
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const x = i / R, y = j / R, fine = f(x * 2.3 + 9, y * 2.3), mid = f(x * 0.7, y * 0.7 + 30);
    const h = f(x * 0.19 + 5, y * 0.19 + 7) * 0.55 + mid * 0.3 + fine * 0.15;
    c[0] = layers[0][0]; c[1] = layers[0][1]; c[2] = layers[0][2];
    let line = 0;
    [0.36, 0.49, 0.61].forEach((e, k) => { mix(layers[k + 1], step(e - 0.008, e + 0.008, h)); line = Math.max(line, 1 - Math.abs(h - e + 0.012) / 0.012); });
    mix(rust, step(0.56, 0.78, f(x * 0.13 + 40, y * 0.13 + 20) * 0.75 + fine * 0.25) * 0.4);
    const o = ore(x, y) + (fine - 0.5) * 0.45;
    if (o > 0.2) {
      const share = redOre(x, y) / Math.max(0.01, ore(x, y));
      mix(soil, step(0.3, 0.36, o));
      mix(greenOre(x, y) > ore(x, y) / 2 ? green : share > 0.5 ? red : blue, step(0.5, 1.1, o) * (0.1 + mid * 0.2));
      line = Math.max(line * (1 - step(0.3, 0.36, o)), 1 - Math.abs(o - 0.32) / 0.05);
    }
    // Darker at the foot of rocks.
    const dark = 1 - Math.max(0, line) * 0.08 - step(0.05, 0.8, rock(x, y)) * 0.35 + (fine - 0.5) * 0.07, k = (j * side + i) * 4;
    d[k] = c[0] * dark; d[k + 1] = c[1] * dark; d[k + 2] = c[2] * dark; d[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);

  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const p = cv.getContext('2d')!;
  p.imageSmoothingQuality = 'high';
  p.drawImage(small, 0, 0, px, px);
  p.scale(px / n, px / n);
  p.lineCap = p.lineJoin = 'round';
  const line = (pts: number[][], width: number, color: string, dx = 0, dy = 0) => {
    p.strokeStyle = color;
    p.lineWidth = width;
    p.beginPath();
    pts.forEach(([x, y], i) => (i ? p.lineTo(x + dx, y + dy) : p.moveTo(x + dx, y + dy)));
    p.stroke();
  };
  // Lanes: a trodden band with a dark edge, and chevrons that show which way they run.
  const site = siegeMap(w), maze = w.siege?.maze;
  if (maze) {
    // Squares with something special about them, and a worn patch where creatures come out.
    const tint = { range: '#4fdcff', power: '#ff6a5a', rate: '#ffc93c', learn: '#a8f05a' }, m = middleOf(maze.start);
    const glow = p.createRadialGradient(m.x, m.y, 1, m.x, m.y, 4.5);
    glow.addColorStop(0, '#d6ab92'); glow.addColorStop(1, '#d6ab9200');
    p.fillStyle = glow;
    p.fillRect(m.x - 5, m.y - 5, 10, 10);
    for (const s of maze.spots) {
      const { x, y } = middleOf(s.cell);
      p.fillStyle = '#2a1730cc';
      p.fillRect(x - 1.44, y - 1.44, 2.88, 2.88);
      p.fillStyle = `${tint[s.kind]}40`;
      p.fillRect(x - 1.44, y - 1.44, 2.88, 2.88);
      line([[x - 1.36, y - 1.36], [x + 1.36, y - 1.36], [x + 1.36, y + 1.36], [x - 1.36, y + 1.36], [x - 1.36, y - 1.36]], 0.15, tint[s.kind]);
      p.fillStyle = '#ffffff';
      p.textAlign = 'center';
      p.textBaseline = 'middle';
      const words = SPOTS[s.kind].short.split(' '), last = words.pop()!;
      // Canvas text below a few pixels is unreliable, so it is drawn big and scaled down.
      p.save();
      p.translate(x, y);
      p.scale(0.01, 0.01);
      p.font = '700 58px "Saira Semi Condensed", system-ui, sans-serif';
      p.fillText(words.join(' '), 0, -42, 250);
      p.font = '700 88px "Saira Semi Condensed", system-ui, sans-serif';
      p.fillText(last, 0, 38, 250);
      p.restore();
    }
  }
  if (site) {
    const lanes = groundOf(site, n).lanes.map((l) => l.map((q) => [q.x, q.y]));
    for (const [width, color] of [[LANE.half * 2 + 0.5, '#4c3349'], [LANE.half * 2, '#c79a84'], [LANE.half * 2 - 0.5, '#d6ab92']] as [number, string][]) for (const l of lanes) {
      // In short pieces, because the lane narrows at the chokes.
      for (let k = 0; k < l.length - 1; k += 2) line(l.slice(k, k + 4), width * (0.25 + 0.75 * squeeze(site, l[k][0], l[k][1])), color);
    }
    lanes.forEach((l) => {
      for (let k = 24; k < l.length - 12; k += 14) {
        const [x, y] = l[k], [ax, ay] = l[k + 2], d = Math.hypot(ax - x, ay - y) || 1, ux = (ax - x) / d, uy = (ay - y) / d;
        line([[x - ux * 0.35 - uy * 0.45, y - uy * 0.35 + ux * 0.45], [x, y], [x - ux * 0.35 + uy * 0.45, y - uy * 0.35 - ux * 0.45]], 0.16, '#a9785f');
      }
    });
  }
  // Cracks, each with a lit lower edge and a few branches.
  const crack = (x: number, y: number, a: number, len: number, width: number) => {
    const pts = [[x, y]];
    for (let s = 0; s < len; s++) {
      a += (rand() - 0.5) * 1.3;
      x += Math.cos(a) * 0.32;
      y += Math.sin(a) * 0.32;
      pts.push([x, y]);
      if (width > 0.035 && rand() < 0.22) crack(x, y, a + (rand() < 0.5 ? 1 : -1), 3, width * 0.6);
    }
    line(pts, width, '#c79ab03a', 0.03, 0.04);
    line(pts, width, '#3c243c88');
  };
  for (let k = 0; k < n * 1.6; k++) crack(rand() * n, rand() * n, rand() * 6.28, 4 + rand() * 9, 0.04 + rand() * 0.03);
  const oval = (x: number, y: number, r: number, color: string, flat = 0.8) => { p.fillStyle = color; p.beginPath(); p.ellipse(x, y, r, r * flat, 0, 0, 6.2832); p.fill(); };
  for (let k = 0; k < n * 0.7; k++) {
    const x = rand() * n, y = rand() * n, r = 0.25 + rand() * rand() * 1.1;
    oval(x + r * 0.08, y + r * 0.1, r * 1.12, '#c99db22e');
    oval(x, y, r, '#4b2f4a66');
    oval(x + r * 0.1, y + r * 0.13, r * 0.8, '#7a516e99');
  }
  for (let k = 0; k < n * 26; k++) {
    const x = rand() * n, y = rand() * n, r = 0.025 + rand() * rand() * 0.07;
    oval(x + r * 0.35, y + r * 0.45, r * 1.15, '#38213866');
    oval(x, y, r, ['#b48ba0', '#a67a86', '#8c6684', '#c4a3ab'][k & 3]);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Colours each face by height, with a little difference from face to face. */
function facets(g: THREE.BufferGeometry, low: string, high: string, top: number, vary: number, rand: Rand) {
  const o = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(o.attributes)) if (name !== 'position') o.deleteAttribute(name);
  o.computeVertexNormals();
  const p = o.attributes.position, a = new Float32Array(p.count * 3), lo = new THREE.Color(low), hi = new THREE.Color(high), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    if (i % 3 === 0) c.setScalar(1 + (rand() - 0.5) * vary);
    const v = lo.clone().lerp(hi, Math.min(1, Math.max(0, p.getY(i) / top))).multiply(c);
    v.toArray(a, i * 3);
  }
  return o.setAttribute('color', new THREE.BufferAttribute(a, 3));
}
/** Walls and a lid through rings of points. */
function loft(rings: number[][][]) {
  const out: number[] = [], n = rings[0].length;
  for (let r = 0; r + 1 < rings.length; r++) for (let k = 0; k < n; k++) {
    const j = (k + 1) % n, a = rings[r][k], b = rings[r][j], c = rings[r + 1][j], d = rings[r + 1][k];
    out.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  const lid = rings[rings.length - 1];
  for (let k = 1; k + 1 < n; k++) out.push(...lid[0], ...lid[k], ...lid[k + 1]);
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
}
/** Points around a circle, in the order that makes walls face out. */
const ring = (n: number, r: (k: number) => number, y: (k: number) => number, x0 = 0, z0 = 0) =>
  Array.from({ length: n }, (_, k) => { const a = (-k / n) * Math.PI * 2; return [x0 + Math.cos(a) * r(k), y(k), z0 + Math.sin(a) * r(k)]; });

/** High ground: flat tops that carry on the painted ground, worn cliffs around them, and a bright line along the edge. */
export function plateau(high: ArrayLike<number>, n: number, rise: number, worn = false, base = 0, shades = ['#4b3350', '#a07c90']) {
  const is = (a: number, b: number) => a >= 0 && b >= 0 && a < n && b < n && !!high[b * n + a];
  /** Where a corner of a tile is drawn. Worn edges are rounded off and a little uneven. */
  const corner = (x: number, y: number): [number, number] => {
    if (!worn || x <= 0 || y <= 0 || x >= n || y >= n) return [x, y];
    const [a, b, c, d] = [is(x - 1, y - 1), is(x, y - 1), is(x - 1, y), is(x, y)], count = +a + +b + +c + +d;
    if (count === 0 || count === 4) return [x, y];
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453, u = h - Math.floor(h), g = Math.sin(x * 269.5 + y * 183.3) * 43758.5453, v = g - Math.floor(g);
    // The odd one out of the four tiles gets its corner cut.
    const odd = count === 1 || count === 3 ? [a, b, c, d].indexOf(count === 1) : -1, cut = 0.3;
    return [x + (u - 0.5) * 0.26 + (odd < 0 ? 0 : odd % 2 ? cut : -cut), y + (v - 0.5) * 0.26 + (odd < 0 ? 0 : odd > 1 ? cut : -cut)];
  };
  /** Which way the foot of the wall leans at a corner. Shared by the walls that meet there, so that there is no gap between them. */
  const lean = (x: number, y: number, ox: number, oy: number): [number, number] => {
    if (!worn) return [ox, oy];
    let dx = 0, dy = 0;
    for (const [sx, sy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) if (!is(x + sx, y + sy)) { dx += sx + 0.5; dy += sy + 0.5; }
    const d = Math.hypot(dx, dy);
    return d ? [dx / d, dy / d] : [ox, oy];
  };
  const top: number[] = [], uv: number[] = [], sides: number[] = [], tint: number[] = [], rim: number[] = [], rand = rng(311);
  const low = new THREE.Color(shades[0]), hi = new THREE.Color(shades[1]), tall = rise - base;
  const wall = (x0: number, y0: number, x1: number, y1: number, ox: number, oy: number) => {
    const [ax, ay] = corner(x0, y0), [bx, by] = corner(x1, y1), [px, py] = lean(x0, y0, ox, oy), [qx, qy] = lean(x1, y1, ox, oy);
    // Two layers, the lower one standing out a little, like the ledges of the crags.
    const steps = [[base, worn ? 0.3 : 0.22 + rand() * 0.12], [base + tall * 0.55, 0.14], [base + tall * 0.6, 0.03], [rise, 0]];
    for (let k = 0; k + 1 < steps.length; k++) {
      const [y0, o0] = steps[k], [y1, o1] = steps[k + 1], light = 0.9 + rand() * 0.2;
      const a = [ax + px * o0, y0, ay + py * o0], b = [bx + qx * o0, y0, by + qy * o0], c = [bx + qx * o1, y1, by + qy * o1], d = [ax + px * o1, y1, ay + py * o1];
      sides.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (const y of [y0, y0, y1, y0, y1, y1]) low.clone().lerp(hi, (y - base) / tall).multiplyScalar(light).toArray(tint, tint.length);
    }
    rim.push(ax, rise + 0.03, ay, bx, rise + 0.03, by);
  };
  for (let i = 0; i < n * n; i++) {
    if (!high[i]) continue;
    const x = i % n, y = Math.floor(i / n), at = is, p = corner(x, y), q = corner(x + 1, y + 1);
    for (const [px, py] of [p, corner(x, y + 1), q, p, q, corner(x + 1, y)]) { top.push(px, rise, py); uv.push(px / n, 1 - py / n); }
    if (!at(x, y + 1)) wall(x, y + 1, x + 1, y + 1, 0, 1);
    if (!at(x, y - 1)) wall(x + 1, y, x, y, 0, -1);
    if (!at(x + 1, y)) wall(x + 1, y + 1, x + 1, y, 1, 0);
    if (!at(x - 1, y)) wall(x, y, x, y + 1, -1, 0);
  }
  const geo = (p: number[]) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const t = geo(top).setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)), s = geo(sides).setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  t.computeVertexNormals();
  s.computeVertexNormals();
  return { top: t, sides: s, rim: geo(rim) };
}

/** Where creatures climb out: a ring of broken rock around a dark hole. */
export function burrow(): THREE.BufferGeometry {
  const rand = rng(808), n = 14, r = Array.from({ length: n }, () => 0.9 + rand() * 0.25), h = Array.from({ length: n }, () => 0.35 + rand() * 0.45);
  const rim = facets(loft([ring(n, (k) => 2.3 * r[k], () => 0), ring(n, (k) => 1.85 * r[k], (k) => h[k]), ring(n, (k) => 1.5 * r[k], (k) => h[k] * 0.9), ring(n, () => 1.2, () => 0.06)]), '#3a2440', '#b08d9c', 0.8, 0.2, rand);
  const hole = facets(new THREE.CircleGeometry(1.45, n).rotateX(-Math.PI / 2).translate(0, 0.1, 0), '#120816', '#120816', 1, 0, rand);
  return mergeGeometries([rim, hole])!;
}

/** A few shapes of rock: a leaning crag of worn layers, with smaller stones at its foot. */
export function crags(): THREE.BufferGeometry[] {
  return [0, 1, 2, 3].map((v) => {
    const rand = rng(500 + v * 31), parts: THREE.BufferGeometry[] = [];
    const crag = (x: number, z: number, r: number, h: number) => {
      const n = 7, wide = Array.from({ length: n }, () => 0.78 + rand() * 0.4), lean = [(rand() - 0.5) * 0.25, (rand() - 0.5) * 0.25];
      const at = (t: number, s: number, rough: number) => { const up = Array.from({ length: n }, () => (rand() - 0.5) * rough); return ring(n, (k) => r * s * wide[k], (k) => Math.max(0, h * t + up[k] * h), x + lean[0] * t * h, z + lean[1] * t * h); };
      // Ledges: each layer steps in a little.
      parts.push(facets(loft([at(0, 1, 0), at(0.34, 0.98, 0.08), at(0.4, 0.84, 0.06), at(0.7, 0.76, 0.08), at(0.76, 0.6, 0.06), at(1, 0.42, 0.16)]), '#4b3350', '#b08d9c', h * 1.05, 0.16, rand));
    };
    crag(0, 0, 0.56, [0.95, 0.7, 1.25, 0.8][v]);
    if (v !== 2) crag(0.32, 0.26, 0.27, 0.42);
    crag(-0.36, 0.3, 0.2, 0.26);
    if (v === 1) crag(-0.2, -0.32, 0.34, 0.95);
    return mergeGeometries(parts)!;
  });
}

/** Low colour, high colour and glow of each ore's crystals. */
const GEMS: Partial<Record<Res, [string, string, string]>> = { blue: ['#0d3f96', '#9adcff', '#0a4a9c'], red: ['#6a0c2c', '#ff8a8e', '#7a0a20'], green: ['#04502c', '#a4ffc4', '#046a34'] };
/** A cluster of crystals growing out of one spot. Blue is short and thick, red tall and thin, green a fan of broad blades. */
export function crystals(res: Res): THREE.BufferGeometry {
  const rand = rng(res === 'red' ? 71 : res === 'green' ? 47 : 23), parts: THREE.BufferGeometry[] = [], red = res === 'red', green = res === 'green', [low, high] = GEMS[res]!;
  const shard = (r: number, h: number, turn: number, tilt: number) => {
    const n = green ? 4 : red ? 5 : 6, tip = green ? 0.6 : red ? 0.5 : 0.7, flat = () => 0, wide = Array.from({ length: n }, () => 0.85 + rand() * 0.3);
    const g = loft([ring(n, (k) => r * 0.8 * wide[k], flat), ring(n, (k) => r * wide[k], (k) => h * (tip + (k % 2) * 0.07)), ring(n, () => r * 0.05, () => h, r * 0.15, 0)]);
    if (green) g.scale(1, 1, 0.45);
    parts.push(facets(g, low, high, h, 0.35, rand).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, turn, -tilt, 'YXZ'))));
  };
  if (red) { shard(0.1, 0.95, 0, 0.06); shard(0.075, 0.6, 1.2, 0.38); shard(0.065, 0.45, 3.6, 0.5); }
  else if (green) { shard(0.19, 0.7, 0, 0); shard(0.15, 0.56, 0, 0.55); shard(0.15, 0.56, 0, -0.55); shard(0.12, 0.4, 1.3, 0.7); }
  else { shard(0.125, 0.68, 0, 0.08); shard(0.09, 0.44, 1, 0.5); shard(0.08, 0.36, 3.4, 0.6); }
  return mergeGeometries(parts)!;
}
export const crystalMaterial = (res: Res) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18, metalness: 0.05, emissive: GEMS[res]![2], emissiveIntensity: 0.55 });

/** Small things that only decorate: tufts of alien grass, stones, and pods. */
export function plants(): THREE.BufferGeometry[] {
  const rand = rng(77);
  const tuft = (n: number, low: string, high: string) => mergeGeometries(Array.from({ length: n }, (_, k) => {
    const a = (k / n) * 6.28 + rand(), h = 0.16 + rand() * 0.16;
    return facets(new THREE.ConeGeometry(0.032, h, 4).translate(0, h / 2, 0).rotateZ(0.35 + rand() * 0.5).rotateY(a).translate(Math.cos(a) * -0.05, 0, Math.sin(a) * 0.05), low, high, 0.24, 0.1, rand);
  }))!;
  const stones = mergeGeometries([[0, 0, 0.11], [0.17, 0.07, 0.07], [-0.1, 0.14, 0.05]].map(([x, z, r]) => facets(new THREE.DodecahedronGeometry(r).scale(1, 0.7, 1).rotateY(x * 9).translate(x, r * 0.35, z), '#5b4058', '#b591a2', 0.12, 0.15, rand)))!;
  const pods = mergeGeometries([[0, 0, 0.09, 0.2], [0.13, 0.05, 0.06, 0.13], [-0.07, 0.11, 0.05, 0.1]].flatMap(([x, z, r, h]) => [
    facets(new THREE.CylinderGeometry(0.018, 0.03, h, 5).translate(x, h / 2, z), '#4a3148', '#8d6a80', h, 0, rand),
    facets(new THREE.SphereGeometry(r, 7, 3, 0, 6.2832, 0, Math.PI / 2).scale(1, 0.75, 1).translate(x, h, z), '#a5566e', '#e0a088', h + r * 0.75, 0.08, rand)]))!;
  return [tuft(7, '#4d2f4c', '#b77f8f'), tuft(5, '#3f3350', '#9a86b8'), stones, pods];
}
