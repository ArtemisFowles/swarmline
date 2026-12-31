import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// The look of the base: pale panels in slate frames, amber edges, glowing strips, and an inked outline round every part.
// A model is put together from many small parts, then merged so that it costs only a few draws.

/** Bottom and top colour of each paint. The slight change makes flat faces look painted. */
const PAINT = {
  white: ['#b9b6cc', '#dcd9ea'], shade: ['#9c9cb4', '#c6c5d8'], steel: ['#6d7088', '#9a9db4'], slate: ['#34364a', '#5a5d75'], dark: ['#20212f', '#343648'],
  amber: ['#f08a00', '#ffc02e'], glass: ['#1450a8', '#4fc3ff'], blue: ['#1d5fc4', '#3f94f0'], pad: ['#4c4c60', '#5b5b70'],
  plum: ['#4a2490', '#b88cff'], red: ['#c4203a', '#ff5a68'], orange: ['#c84a10', '#ff8a3c'], green: ['#1f8a48', '#6fe894'], violet: ['#6a35b8', '#c08aff'], teal: ['#0f8a80', '#6ff5e0'], pink: ['#b81c84', '#ff7ad4'], ice: ['#2fa4ee', '#a8eeff'],
  gun: ['#1f2230', '#626880'], silver: ['#767b90', '#b9bdcc'], rust: ['#5a3a30', '#96694f'], grit: ['#54505f', '#7f7a8a'],
} satisfies Record<string, [string, string]>;
export type Paint = keyof typeof PAINT | 'plum';
/** How glossy and how metallic each paint is, from 0 to 1. */
const FINISH: Partial<Record<Paint, [gloss: number, metal: number]>> = {
  white: [0.62, 0], shade: [0.45, 0.1], steel: [0.95, 0.75], slate: [0.6, 0.45], dark: [0.35, 0.3], amber: [0.8, 0.12], pad: [0.22, 0.1], glass: [1, 0], plum: [1, 0], ice: [1, 0], gun: [1, 0.5], silver: [0.9, 0.6], rust: [0.6, 0.4], grit: [0.1, 0],
};
/** Paints that are windows: they light up from inside while the building works. */
const PANES: Paint[] = ['glass', 'plum'];
/** Things that shine, whatever the light. */
export const LIGHT = { cyan: '#4fdcff', amber: '#ffc23c', fire: '#ff9a3c', red: '#ff4a52', green: '#6dff9a', violet: '#c99aff', teal: '#6ffff0', pink: '#ff7ad8', ice: '#d8f8ff', azure: '#35b2ff' };
export type Light = keyof typeof LIGHT;

/** Seconds of game time, for legs that walk. */
export const gaitTime = { value: 0 };
const GAIT = `
uniform float gaitTime;
attribute vec2 gait;
vec3 walked(vec3 p) {
  float turn = gaitTime * 13.0 + gait.x + float(gl_InstanceID) * 1.7;
  return p + vec3(0.0, max(0.0, cos(turn)) * 0.16, sin(turn) * 0.13) * gait.y;
}
`;
/**
 * Surfaces that shine. Each corner may carry a `surf`: how glossy it is, how metallic, and how much it glows by itself.
 * Glossy parts mirror long soft lights high above the ground, so reflections slide over them as the camera moves.
 */
export function glossy<T extends THREE.MeshStandardMaterial>(m: T, walks = false): T {
  m.onBeforeCompile = (s) => {
    s.uniforms.gaitTime = gaitTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec3 surf;\nvarying vec3 vSurf;\nvarying vec3 vAt;${walks ? GAIT : ''}`)
      .replace('#include <begin_vertex>', walks ? 'vec3 transformed = walked(position);' : '#include <begin_vertex>')
      .replace('#include <project_vertex>', `#include <project_vertex>
vSurf = surf;
vec4 at4 = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
at4 = instanceMatrix * at4;
#endif
vAt = (modelMatrix * at4).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSurf;\nvarying vec3 vAt;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.16, clamp(vSurf.x, 0.0, 1.0) * 0.85);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = max(metalnessFactor, vSurf.y);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vSurf.z;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  vec3 wn = inverseTransformDirection(normal, viewMatrix), wv = normalize(vAt - cameraPosition), r = reflect(wv, wn);
  vec2 sky = vAt.xz * 1.6 + r.xz / max(r.y, 0.12) * 5.0;
  float a = dot(sky, vec2(0.82, 0.57)), b = dot(sky, vec2(-0.57, 0.82));
  float panel = smoothstep(0.0, 0.1, fract(a / 5.2)) * smoothstep(0.42, 0.3, fract(a / 5.2)) * smoothstep(0.0, 0.12, fract(b / 11.0)) * smoothstep(0.86, 0.7, fract(b / 11.0));
  float edge = 0.3 + 0.7 * pow(1.0 - clamp(dot(-wv, wn), 0.0, 1.0), 3.0);
  reflectedLight.indirectSpecular += mix(vec3(1.0, 0.95, 0.9), diffuseColor.rgb * 1.6, vSurf.y) * panel * edge * vSurf.x * vSurf.x * smoothstep(0.05, 0.4, r.y) * 1.15;
}`);
  };
  m.customProgramCacheKey = () => `glossy${walks}`;
  return m;
}
export const solid = glossy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
/** Windows, seen from outside in daylight. */
export const pane = glossy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }));
/** The outline of things that walk. */
export const walking = (m: THREE.MeshBasicMaterial) => {
  m.onBeforeCompile = (s) => {
    s.uniforms.inkWidth = inkWidth;
    s.uniforms.gaitTime = gaitTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nuniform float inkWidth;${GAIT}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = walked(position) + normal * inkWidth;');
  };
  m.customProgramCacheKey = () => 'walking';
  return m;
};
/** What shiny things mirror: a pale sky over dusky hills, with a warm sun and a few cool lights. */
export function surroundings(gl: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene(), g = new THREE.SphereGeometry(50, 24, 16), p = g.attributes.position, a = new Float32Array(p.count * 3), c = new THREE.Color();
  const deep = new THREE.Color('#3d2a48'), far = new THREE.Color('#b58aa8'), high = new THREE.Color('#c3cdf5');
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 50; (y < 0 ? c.copy(far).lerp(deep, Math.min(1, -y * 3)) : c.copy(far).lerp(high, Math.min(1, y * 1.6))).toArray(a, i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, z, r, color, k] of [[-22, 36, -14, 6, '#fff0d0', 14], [20, 34, -20, 5, '#bfe0ff', 5], [8, 30, 30, 6, '#ffd6f0', 3], [-34, 16, 24, 5, '#9fd8ff', 4]] as const) {
    const o = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) }));
    o.position.set(x, y, z);
    s.add(o);
  }
  const make = new THREE.PMREMGenerator(gl), out = make.fromScene(s, 0.02).texture;
  make.dispose();
  return out;
}
export const shine = new THREE.MeshBasicMaterial({ vertexColors: true });
/** How thick the outline is, in tiles. Set from the distance of the camera, so it looks the same from anywhere. */
export const inkWidth = { value: 0.03 };
export const ink = new THREE.MeshBasicMaterial({ color: '#191627', side: THREE.BackSide });
ink.onBeforeCompile = (s) => {
  s.uniforms.inkWidth = inkWidth;
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float inkWidth;')
    .replace('#include <begin_vertex>', 'vec3 transformed = position + normal * inkWidth;');
};

/** A second outline around the first, in a pale color, for what has to stand out from everything below it. */
export const rimWidth = { value: 0.08 };
function around(color: string, more: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.rimWidth = rimWidth;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float rimWidth;')
      .replace('#include <begin_vertex>', `vec3 transformed = position + normal * rimWidth * ${more.toFixed(2)};`);
  };
  m.customProgramCacheKey = () => `around ${more}`;
  return m;
}
export const rim = around('#f2fdff', 1);
/** A thin dark edge outside that, for where what is below is pale as well. */
export const rimEdge = around('#191627', 1.4);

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
  const g = new THREE.BufferGeometry().setAttribute('position', p.clone()).setAttribute('normal', new THREE.BufferAttribute(out, 3));
  // Things that walk take their outline with them.
  if (!geo.index && geo.attributes.gait) g.setAttribute('gait', geo.attributes.gait.clone());
  return g;
}
/** The outline for things that walk. */
export const inkWalk = walking(new THREE.MeshBasicMaterial({ color: '#191627', side: THREE.BackSide }));

/** An outline that follows a mesh which is drawn many times. */
export function inkMany(mesh: THREE.InstancedMesh, geo = inkOf(mesh.geometry)): THREE.InstancedMesh {
  const o = new THREE.InstancedMesh(geo, geo.attributes.gait ? inkWalk : ink, 1);
  o.instanceMatrix = mesh.instanceMatrix;
  Object.defineProperty(o, 'count', { get: () => mesh.count });
  o.frustumCulled = false;
  return o;
}

/**
 * How a part moves while its building works.
 * spin: turns round, `rate` radians a second. sweep: turns to and fro by `far`. slide: goes to and fro along x by `far`.
 * stamp: comes down by `far` with a bang, `rate` times a second. pump: goes up and down by `far`.
 * flap: a lid that swings open by `far` at the end of each craft, and shuts again. lift: what was made, in its colour, comes up by `far` meanwhile.
 */
export interface Motion { how: 'spin' | 'sweep' | 'slide' | 'stamp' | 'pump' | 'flap' | 'lift'; rate: number; far?: number; late?: number }

export class Kit {
  private movers: THREE.Group[] = [];
  private at = new THREE.Matrix4();
  private solids: THREE.BufferGeometry[] = [];
  private lights: THREE.BufferGeometry[] = [];
  private panes: THREE.BufferGeometry[] = [];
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
    const [gloss, metal] = FINISH[paint] ?? [0.8, 0.05], n = g.attributes.position.count, f = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { f[i * 3] = gloss; f[i * 3 + 1] = metal; }
    g.setAttribute('surf', new THREE.BufferAttribute(f, 3));
    (PANES.includes(paint) ? this.panes : this.solids).push(this.colour(g, ...(PAINT[paint] as [string, string])));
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
    inner.visible = motion.how !== 'lift';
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
    mesh(this.panes, pane, 'pane', true);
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
