import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// The look of the base: pale panels in slate frames, amber edges, glowing strips, and an inked outline round every part.
// A model is put together from many small parts, then merged so that it costs only a few draws.

/** Bottom and top colour of each paint. The slight change makes flat faces look painted. */
const PAINT = {
  white: ['#b9b6cc', '#dcd9ea'], shade: ['#9c9cb4', '#c6c5d8'], steel: ['#6d7088', '#9a9db4'], slate: ['#34364a', '#5a5d75'], dark: ['#20212f', '#343648'],
  amber: ['#f08a00', '#ffc02e'], glass: ['#1450a8', '#4fc3ff'], blue: ['#1d5fc4', '#3f94f0'], pad: ['#4c4c60', '#5b5b70'],
  red: ['#c4203a', '#ff5a68'], orange: ['#c84a10', '#ff8a3c'], green: ['#1f8a48', '#6fe894'], violet: ['#6a35b8', '#c08aff'], teal: ['#0f8a80', '#6ff5e0'], pink: ['#b81c84', '#ff7ad4'], ice: ['#2fa4ee', '#a8eeff'],
} satisfies Record<string, [string, string]>;
export type Paint = keyof typeof PAINT;
/** Things that shine, whatever the light. */
export const LIGHT = { cyan: '#4fdcff', amber: '#ffc23c', fire: '#ff9a3c', red: '#ff4a52', green: '#6dff9a', violet: '#c99aff', teal: '#6ffff0', pink: '#ff7ad8', ice: '#d8f8ff' };
export type Light = keyof typeof LIGHT;

export const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
export const shine = new THREE.MeshBasicMaterial({ vertexColors: true });
/** How thick the outline is, in tiles. Set from the distance of the camera, so it looks the same from anywhere. */
export const inkWidth = { value: 0.03 };
export const ink = new THREE.MeshBasicMaterial({ color: '#191627', side: THREE.BackSide });
ink.onBeforeCompile = (s) => {
  s.uniforms.inkWidth = inkWidth;
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float inkWidth;')
    .replace('#include <begin_vertex>', 'vec3 transformed = position + normal * inkWidth;');
};

export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const cyl = (r1: number, r2: number, h: number, n = 8) => new THREE.CylinderGeometry(r1, r2, h, n);

// The shapes below all stand on y = 0.
/** A block with cut corners and a bevelled top. `lean` is how far each side leans in on the way up. */
export function block(w: number, h: number, d: number, cut = 0.08, bevel = 0.05, lean = 0): THREE.BufferGeometry {
  const ring = (y: number, inset: number) => {
    const x = w / 2 - inset, z = d / 2 - inset, c = Math.max(0.001, Math.min(cut, x * 0.9, z * 0.9));
    return [[x - c, z], [x, z - c], [x, c - z], [x - c, -z], [c - x, -z], [-x, c - z], [-x, z - c], [c - x, z]].map(([a, b]) => [a, y, b]);
  };
  const rings = [ring(0, 0), ring(h - bevel, lean), ring(h, lean + bevel)], out: number[] = [];
  const face = (...p: number[][]) => { for (let k = 1; k < p.length - 1; k++) out.push(...p[0], ...p[k], ...p[k + 1]); };
  for (let r = 0; r < 2; r++) for (let k = 0; k < 8; k++) { const j = (k + 1) % 8; face(rings[r][k], rings[r][j], rings[r + 1][j], rings[r + 1][k]); }
  face(...rings[2]);
  face(...[...rings[0]].reverse());
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  g.computeVertexNormals();
  return g;
}
export const tube = (top: number, bottom: number, h: number, n = 16) => cyl(top, bottom, h, n).translate(0, h / 2, 0);
export const dome = (r: number, tall = 1, n = 16) => new THREE.SphereGeometry(r, n, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, tall, 1);
/** Half a barrel lying along x. */
export const vault = (r: number, len: number, tall = 1) => new THREE.CylinderGeometry(r, r, len, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, tall, 1);
export const hoop = (r: number, thick: number) => new THREE.TorusGeometry(r, thick, 6, 22).rotateX(Math.PI / 2);
export const pipe = (r: number, ...p: [number, number, number][]) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p.map((v) => new THREE.Vector3(...v)), false, 'catmullrom', 0.15), p.length * 5, r, 8);
/** A barrel along -z, starting at the origin. */
export const barrel = (front: number, back: number, len: number) => cyl(front, back, len, 14).rotateX(-Math.PI / 2).translate(0, 0, -len / 2);

const flat = (g: THREE.BufferGeometry) => {
  const o = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(o.attributes)) if (name !== 'position' && name !== 'normal') o.deleteAttribute(name);
  return o;
};
/** The outline of a shape: the same faces, with normals averaged at each corner so that pushing them out leaves no gaps. */
export function inkOf(geo: THREE.BufferGeometry, still?: (x: number, y: number, z: number, n: THREE.Vector3) => void): THREE.BufferGeometry {
  const src = flat(geo.clone()), p = src.attributes.position, sums = new Map<string, THREE.Vector3>(), keys: string[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    for (const v of [a, b, c]) {
      const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
      keys.push(key);
      sums.set(key, (sums.get(key) ?? new THREE.Vector3()).add(n));
    }
  }
  const out = new Float32Array(p.count * 3);
  keys.forEach((key, i) => {
    const n = sums.get(key)!.clone().normalize();
    still?.(p.getX(i), p.getY(i), p.getZ(i), n);
    n.toArray(out, i * 3);
  });
  return new THREE.BufferGeometry().setAttribute('position', p.clone()).setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

/** An outline that follows a mesh which is drawn many times. */
export function inkMany(mesh: THREE.InstancedMesh, geo = inkOf(mesh.geometry)): THREE.InstancedMesh {
  const o = new THREE.InstancedMesh(geo, ink, 1);
  o.instanceMatrix = mesh.instanceMatrix;
  Object.defineProperty(o, 'count', { get: () => mesh.count });
  o.frustumCulled = false;
  return o;
}

/**
 * How a part moves while its building works.
 * spin: turns round, `rate` radians a second. sweep: turns to and fro by `far`. slide: goes to and fro along x by `far`.
 * stamp: comes down by `far` with a bang, `rate` times a second. pump: goes up and down by `far`.
 * out: slides out by `far` along z at the end of each craft, in the colour of what is made.
 */
export interface Motion { how: 'spin' | 'sweep' | 'slide' | 'stamp' | 'pump' | 'out'; rate: number; far?: number; late?: number }

export class Kit {
  private movers: THREE.Group[] = [];
  private at = new THREE.Matrix4();
  private solids: THREE.BufferGeometry[] = [];
  private lights: THREE.BufferGeometry[] = [];
  private inks: THREE.BufferGeometry[] = [];
  private named = new Map<string, { geo: THREE.BufferGeometry[]; m: THREE.Material }>();

  /** Everything built in `make` is moved and turned together. */
  put(x: number, y: number, z: number, turn: number, make: () => void) {
    const old = this.at;
    this.at = old.clone().multiply(new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z));
    make();
    this.at = old;
    return this;
  }
  private place(g: THREE.BufferGeometry, x: number, y: number, z: number, turn: [number, number, number]) {
    const e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(x, y, z);
    return flat(g).applyMatrix4(this.at.clone().multiply(e));
  }
  private colour(g: THREE.BufferGeometry, low: string, high: string) {
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!, p = g.attributes.position, a = new Float32Array(p.count * 3), lo = new THREE.Color(low), hi = new THREE.Color(high), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) c.copy(lo).lerp(hi, Math.min(1, (p.getY(i) - min.y) / Math.max(0.12, max.y - min.y))).toArray(a, i * 3);
    return g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  add(geo: THREE.BufferGeometry, paint: Paint, x = 0, y = 0, z = 0, turn: [number, number, number] = [0, 0, 0], outline = true) {
    const g = this.place(geo, x, y, z, turn);
    if (outline) this.inks.push(inkOf(g));
    this.solids.push(this.colour(g, ...(PAINT[paint] as [string, string])));
    return this;
  }
  light(geo: THREE.BufferGeometry, light: Light, x = 0, y = 0, z = 0, turn: [number, number, number] = [0, 0, 0]) {
    this.lights.push(this.colour(this.place(geo, x, y, z, turn), LIGHT[light], LIGHT[light]));
    return this;
  }
  /** A part that moves while the building works, built around its own origin. */
  move(motion: Motion, x: number, y: number, z: number, make: (k: Kit) => void, turn = 0) {
    const k = new Kit(), pivot = new THREE.Group(), inner = new THREE.Group();
    make(k);
    inner.add(...k.done().children);
    inner.userData = { motion };
    // Products only show once something is being made.
    inner.visible = motion.how !== 'out';
    this.at.clone().multiply(new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z)).decompose(pivot.position, pivot.quaternion, pivot.scale);
    this.movers.push(pivot.add(inner));
    return this;
  }
  /** Parts the game shows, hides or recolours by name. */
  name(name: string, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, turn: [number, number, number] = [0, 0, 0]) {
    const n = this.named.get(name) ?? { geo: [], m };
    n.geo.push(this.place(geo, x, y, z, turn));
    this.named.set(name, n);
    return this;
  }
  done(): THREE.Group {
    const g = new THREE.Group();
    const mesh = (parts: THREE.BufferGeometry[], m: THREE.Material, name: string, shadow: boolean) => {
      if (!parts.length) return;
      const o = new THREE.Mesh(mergeGeometries(parts)!, m);
      o.name = name;
      o.castShadow = o.receiveShadow = shadow;
      g.add(o);
    };
    mesh(this.solids, solid, '', true);
    mesh(this.lights, shine, 'shine', false);
    mesh(this.inks, ink, 'ink', false);
    for (const [name, n] of this.named) mesh(n.geo, n.m, name, false);
    if (this.movers.length) g.add(...this.movers);
    return g;
  }
  /** One geometry with colours, for things drawn many times. */
  merged(): THREE.BufferGeometry { return mergeGeometries(this.solids)!; }
  shining(): THREE.BufferGeometry { return mergeGeometries(this.lights)!; }
}
