import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnemyType } from '../sim/data';

// The swarm. One merged shape per kind of creature, drawn many times, so big swarms stay cheap. All face -z.
// Legs carry a `gait` that the material uses to make them walk (see kit.ts).

type Spot = [number, number, number];
/** Gloss, metal, and own light. */
type Surface = [number, number, number];
const SKIN: Surface = [0.35, 0, 0], SHELL: Surface = [0.95, 0.05, 0], WET: Surface = [1, 0, 0.12], HORN: Surface = [0.7, 0, 0], METAL: Surface = [1, 0.8, 0];
const glow = (k: number): Surface => [0.6, 0, k];
const { PI } = Math;

class Creature {
  private parts: THREE.BufferGeometry[] = [];
  /** Adds a shape that goes from the `low` colour at its underside to `high` on its back. */
  add(geo: THREE.BufferGeometry, low: string, high: string, surf: Surface, at: Spot = [0, 0, 0], turn: Spot = [0, 0, 0], walk?: { phase: number; hip: number; far: number }) {
    const g = (geo.index ? geo.toNonIndexed() : geo).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(...at));
    g.deleteAttribute('uv');
    g.computeBoundingBox();
    const p = g.attributes.position, { min, max } = g.boundingBox!, lo = new THREE.Color(low), hi = new THREE.Color(high), c = new THREE.Color();
    const color = new Float32Array(p.count * 3), shine = new Float32Array(p.count * 3), gait = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      c.copy(lo).lerp(hi, (p.getY(i) - min.y) / Math.max(0.02, max.y - min.y)).toArray(color, i * 3);
      shine.set(surf, i * 3);
      if (walk) { gait[i * 2] = walk.phase; gait[i * 2 + 1] = Math.min(1, Math.max(0, (Math.abs(p.getX(i)) - walk.hip) / walk.far)); }
    }
    g.setAttribute('color', new THREE.BufferAttribute(color, 3)).setAttribute('surf', new THREE.BufferAttribute(shine, 3)).setAttribute('gait', new THREE.BufferAttribute(gait, 2));
    this.parts.push(g);
    return this;
  }
  /** An egg shape. */
  ball(r: Spot, low: string, high: string, surf: Surface, at: Spot, turn?: Spot, fine = 9) {
    return this.add(new THREE.SphereGeometry(1, fine, Math.max(3, Math.round(fine * 0.55))).scale(...r), low, high, surf, at, turn);
  }
  /** A tapering limb or horn from one point to another. */
  limb(a: Spot, b: Spot, r1: number, r2: number, low: string, high: string, surf: Surface, walk?: { phase: number; hip: number; far: number }, sides = 4) {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), way = to.clone().sub(from), len = way.length();
    const g = new THREE.CylinderGeometry(r2, r1, len, sides, 1, r2 > 0.03 || !walk ? false : true).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    return this.add(g, low, high, surf, [0, 0, 0], [0, 0, 0], walk);
  }
  /** A curved horn, tusk or tail through several points. */
  curve(points: Spot[], r1: number, r2: number, low: string, high: string, surf: Surface) {
    points.slice(1).forEach((p, k) => { const n = points.length - 1, r = (i: number) => r1 + ((r2 - r1) * i) / n; this.limb(points[k], p, r(k), r(k + 1), low, high, surf); });
    return this;
  }
  /** Bent legs on both sides, which step in turns. */
  legs(at: number[], o: { hip?: number; up?: number; out?: number; thick?: number; high?: number; splay?: number; dark: string; pale: string; claw?: string }) {
    const { hip = 0.16, up = 0.26, out = 0.6, thick = 0.045, high = 0.42, splay = 0.55, dark, pale, claw } = o, mid = hip + (out - hip) * 0.5;
    for (const s of [-1, 1]) at.forEach((z, k) => {
      const walk = { phase: ((k + (s > 0 ? 1 : 0)) % 2) * PI, hip, far: out - hip }, lean = z * splay;
      const knee: Spot = [s * mid, high, z + lean * 0.5], foot: Spot = [s * out, 0.01, z + lean];
      this.limb([s * hip, up, z], knee, thick * 1.1, thick * 0.85, dark, pale, SHELL, walk);
      this.limb(knee, foot, thick, thick * 0.35, dark, pale, SHELL, walk);
      if (claw) this.limb(foot, [s * (out + 0.03), 0.015, z + lean - 0.12], thick * 0.9, 0.005, claw, claw, HORN, walk, 4);
    });
    return this;
  }
  eyes(x: number, y: number, z: number, r: number, color: string, k = 1.6) {
    for (const s of [-1, 1]) this.ball([r, r, r], color, color, glow(k), [s * x, y, z], undefined, 6);
    return this;
  }
  done() { return mergeGeometries(this.parts)!; }
}

const MAKE: Record<EnemyType, (c: Creature) => void> = {
  // A heap of hardened slime with a glowing mouth, egg sacs around it and ribs that close over the top.
  nest(c) {
    c.add(new THREE.SphereGeometry(1, 14, 5, 0, PI * 2, 0, PI / 2).scale(0.6, 0.26, 0.6), '#3a1838', '#8a4a80', SKIN).ball([0.42, 0.26, 0.4], '#5a2450', '#b86aa4', SHELL, [0, 0.18, 0.04], [0.2, 0.4, 0], 11);
    c.add(new THREE.TorusGeometry(0.17, 0.055, 6, 14).rotateX(PI / 2), '#6a2a5c', '#e09ac8', WET, [0, 0.4, 0]).ball([0.16, 0.05, 0.16], '#ff5ac8', '#ffc0f0', glow(1.5), [0, 0.4, 0]);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * PI * 2 + 0.3, r = 0.47 + (k % 3) * 0.05, s = 0.09 + (k % 3) * 0.025;
      c.ball([s, s * 1.25, s], '#a8e02a', '#f4ffb0', glow(0.7), [Math.cos(a) * r, 0.12 + s * 0.5, Math.sin(a) * r], undefined, 8);
      const b = a + 0.42, x = Math.cos(b), z = Math.sin(b);
      c.curve([[x * 0.56, 0.02, z * 0.56], [x * 0.52, 0.34, z * 0.52], [x * 0.36, 0.56, z * 0.36], [x * 0.2, 0.6 + (k % 2) * 0.08, z * 0.2]], 0.05, 0.008, '#2a1430', '#d8b0c8', HORN);
      c.curve([[x * 0.5, 0.05, z * 0.5], [x * 0.7, 0.04, z * 0.68], [x * 0.84, 0.01, z * 0.78]], 0.05, 0.012, '#3a1838', '#7a3c70', SKIN);
    }
  },
  // The common soldier: a striped abdomen, a narrow waist, sickle jaws.
  crawler(c) {
    c.ball([0.27, 0.22, 0.34], '#6f9a1c', '#cdfa58', SHELL, [0, 0.33, 0.24]);
    for (const z of [0.1, 0.25, 0.4]) c.add(new THREE.TorusGeometry(0.245 - Math.abs(z - 0.22) * 0.32, 0.022, 3, 8, PI).scale(1, 0.86, 1), '#33401a', '#47581c', SHELL, [0, 0.33, z]);
    c.ball([0.18, 0.15, 0.17], '#5d8518', '#b4e23e', SHELL, [0, 0.33, -0.12], undefined, 8);
    c.ball([0.15, 0.12, 0.15], '#8fae38', '#efffa8', SHELL, [0, 0.33, -0.36], undefined, 8).eyes(0.09, 0.39, -0.45, 0.036, '#ff5a3c');
    for (const s of [-1, 1]) {
      c.curve([[s * 0.08, 0.27, -0.46], [s * 0.17, 0.25, -0.58], [s * 0.06, 0.24, -0.7]], 0.035, 0.008, '#2b1d33', '#5c4468', HORN);
      c.curve([[s * 0.05, 0.43, -0.42], [s * 0.13, 0.6, -0.55], [s * 0.2, 0.6, -0.7]], 0.014, 0.006, '#2b1d33', '#5c4468', SKIN);
    }
    c.legs([-0.2, -0.05, 0.12], { dark: '#231629', pale: '#5a4270' });
  },
  // All speed: a wasp's waist, blades swept back, long legs.
  runner(c) {
    c.ball([0.12, 0.12, 0.3], '#c07a08', '#ffdc4a', SHELL, [0, 0.4, 0.2], [-0.12, 0, 0], 8).limb([0, 0.37, 0.44], [0, 0.44, 0.78], 0.06, 0.004, '#4a2a10', '#7a4a1c', HORN);
    c.ball([0.13, 0.12, 0.17], '#c07a08', '#ffe886', SHELL, [0, 0.42, -0.14], undefined, 8).ball([0.09, 0.08, 0.17], '#d99a1c', '#fff2b0', SHELL, [0, 0.42, -0.4], [0.15, 0, 0], 8).eyes(0.065, 0.46, -0.45, 0.034, '#ff3030');
    for (const z of [0.1, 0.24, 0.36]) c.add(new THREE.TorusGeometry(0.115 - z * 0.05, 0.016, 3, 6, PI), '#4a2a10', '#4a2a10', SHELL, [0, 0.41, z]);
    // Blades that lie along the body.
    for (const s of [-1, 1]) {
      c.add(new THREE.ConeGeometry(0.07, 0.62, 3).scale(1, 1, 0.22).rotateX(PI / 2 - 0.3), '#fff0a0', '#fffbe0', [1, 0, 0.35], [s * 0.13, 0.58, 0.2], [0, s * 0.35, s * 0.5]);
      c.curve([[s * 0.04, 0.5, -0.48], [s * 0.1, 0.62, -0.36], [s * 0.13, 0.66, -0.12]], 0.013, 0.005, '#4a2a10', '#7a4a1c', SKIN);
    }
    c.legs([-0.16, 0.08], { hip: 0.1, up: 0.36, out: 0.5, high: 0.56, thick: 0.034, splay: 1.4, dark: '#4a2a10', pale: '#9a6420' });
  },
  // Three jelly bodies about to come apart, each with a glowing core.
  splitter(c) {
    for (const [x, z, r] of [[0, -0.16, 0.22], [-0.19, 0.2, 0.22], [0.19, 0.2, 0.22]]) {
      c.ball([r, r * 0.92, r], '#117a6a', '#5ff0d0', WET, [x, 0.33, z]).ball([0.075, 0.05, 0.075], '#e8fff8', '#e8fff8', glow(0.9), [x, 0.51, z], undefined, 7);
      c.add(new THREE.TorusGeometry(r * 0.98, 0.014, 3, 10).rotateX(PI / 2), '#0c5548', '#0c5548', SKIN, [x, 0.3, z]);
    }
    c.ball([0.1, 0.09, 0.1], '#2aa890', '#c8fff0', WET, [0, 0.32, -0.43], undefined, 8).eyes(0.055, 0.37, -0.5, 0.028, '#ffe14a');
    for (const s of [-1, 1]) c.curve([[s * 0.05, 0.27, -0.5], [s * 0.12, 0.22, -0.6], [s * 0.05, 0.2, -0.68]], 0.028, 0.008, '#0c3a34', '#2a7a6c', HORN);
    c.legs([-0.2, 0.05, 0.24], { hip: 0.2, up: 0.24, out: 0.56, high: 0.34, thick: 0.038, dark: '#0c3a34', pale: '#2a8a78' });
  },
  splitling(c) {
    c.ball([0.27, 0.25, 0.29], '#117a6a', '#5ff0d0', WET, [0, 0.32, 0.06]).ball([0.1, 0.07, 0.1], '#e8fff8', '#e8fff8', glow(0.9), [0, 0.54, 0.06], undefined, 7);
    c.ball([0.12, 0.1, 0.12], '#2aa890', '#c8fff0', WET, [0, 0.32, -0.27], undefined, 8).eyes(0.07, 0.38, -0.35, 0.036, '#ffe14a');
    c.legs([-0.1, 0.16], { hip: 0.18, up: 0.24, out: 0.52, high: 0.36, splay: 1, dark: '#0c3a34', pale: '#2a8a78' });
  },
  // A walking hill: mossy hump, tusks, a ridge of spines and feet like pillars.
  brute(c) {
    c.ball([0.38, 0.32, 0.42], '#2c3a18', '#7d9c48', SKIN, [0, 0.42, 0.14]).ball([0.3, 0.2, 0.22], '#3a4a1e', '#a4c060', SKIN, [0, 0.56, -0.08], undefined, 8);
    for (const [x, z, r] of [[-0.24, 0.28, 0.12], [0.26, 0.2, 0.13], [0.12, 0.42, 0.11], [-0.12, 0.46, 0.1]]) c.ball([r, r * 0.45, r], '#4a5c28', '#c2d878', SHELL, [x, 0.42 + Math.sqrt(Math.max(0, 1 - (x / 0.38) ** 2 - ((z - 0.14) / 0.42) ** 2)) * 0.3, z], undefined, 7);
    c.ball([0.19, 0.17, 0.2], '#33431a', '#8fae50', SKIN, [0, 0.36, -0.4], undefined, 8).ball([0.17, 0.06, 0.1], '#222c10', '#4a5c28', SHELL, [0, 0.49, -0.46], undefined, 7).eyes(0.09, 0.42, -0.57, 0.026, '#ff9a2a', 2);
    for (const s of [-1, 1]) c.curve([[s * 0.13, 0.28, -0.5], [s * 0.27, 0.26, -0.64], [s * 0.24, 0.42, -0.8]], 0.06, 0.01, '#a08c5c', '#fff4d8', HORN);
    for (const [z, h] of [[-0.12, 0.2], [0.04, 0.26], [0.2, 0.24], [0.36, 0.18]]) c.limb([0, 0.68 - Math.abs(z) * 0.18, z], [0, 0.72 + h - Math.abs(z) * 0.18, z + 0.1], 0.06, 0.006, '#22300f', '#e0d4a8', HORN);
    c.legs([-0.22, 0.34], { hip: 0.24, up: 0.34, out: 0.5, high: 0.34, thick: 0.11, splay: 0.35, dark: '#1c260c', pale: '#5a7030', claw: '#e8dcb0' });
  },
  // Polished wing cases with spots, and a rhinoceros horn.
  beetle(c) {
    for (const s of [-1, 1]) {
      c.add(new THREE.SphereGeometry(1, 9, 5, s < 0 ? -PI / 2 : PI / 2, PI, 0, PI / 2).scale(0.38, 0.4, 0.46), '#1d2c78', '#6f90ff', SHELL, [s * 0.012, 0.2, 0.12]);
      for (const [x, z, r] of [[0.17, 0.0, 0.06], [0.22, 0.24, 0.07], [0.1, 0.38, 0.045]]) c.ball([r, r * 0.35, r], '#dff0ff', '#dff0ff', [1, 0, 0.25], [s * x, 0.2 + Math.sqrt(1 - (x / 0.38) ** 2 - ((z - 0.12) / 0.46) ** 2) * 0.4, z], [0, 0, s * -x * 1.8], 7);
      c.curve([[s * 0.1, 0.3, -0.5], [s * 0.18, 0.36, -0.6], [s * 0.22, 0.32, -0.7]], 0.014, 0.022, '#1a2040', '#4a5aa0', SKIN);
    }
    c.add(new THREE.CylinderGeometry(0.39, 0.4, 0.05, 16).scale(1, 1, 1.18), '#131a3c', '#34458c', SHELL, [0, 0.19, 0.12]);
    c.ball([0.25, 0.16, 0.15], '#1d2c78', '#8aa6ff', SHELL, [0, 0.28, -0.32], undefined, 9).ball([0.14, 0.1, 0.12], '#1a2040', '#5068b8', SHELL, [0, 0.25, -0.47], undefined, 8).eyes(0.1, 0.29, -0.54, 0.03, '#7ff0ff');
    c.curve([[0, 0.32, -0.5], [0, 0.4, -0.68], [0, 0.6, -0.76]], 0.055, 0.008, '#8fa8e8', '#f0f6ff', HORN);
    c.legs([-0.16, 0.08, 0.32], { hip: 0.26, up: 0.18, out: 0.54, high: 0.24, thick: 0.04, dark: '#121834', pale: '#3a4a90' });
  },
  // Steel plates over a body that glows like a forge.
  ironback(c) {
    c.ball([0.3, 0.24, 0.46], '#b03010', '#ffa040', glow(0.75), [0, 0.3, 0.12]);
    for (const [z, w, h] of [[-0.18, 0.33, 0.5], [0.06, 0.38, 0.57], [0.3, 0.35, 0.51], [0.5, 0.25, 0.4]]) {
      for (const s of [-1, 1]) c.add(new THREE.BoxGeometry(w, 0.06, 0.21), '#59636f', '#c4cfdd', METAL, [s * w * 0.46, h - w * 0.2, z], [-0.2, 0, s * -0.6]);
      c.limb([0, h, z], [0, h + 0.17, z + 0.1], 0.045, 0.005, '#39424e', '#aab6c6', METAL);
    }
    c.ball([0.19, 0.15, 0.18], '#4a525e', '#aab6c6', METAL, [0, 0.29, -0.42], undefined, 8).add(new THREE.BoxGeometry(0.4, 0.05, 0.22), '#59636f', '#d4deea', METAL, [0, 0.42, -0.46], [0.4, 0, 0]).eyes(0.09, 0.32, -0.57, 0.032, '#ffb040', 2);
    for (const s of [-1, 1]) c.curve([[s * 0.13, 0.22, -0.52], [s * 0.22, 0.2, -0.66], [s * 0.08, 0.2, -0.76]], 0.045, 0.01, '#39424e', '#aab6c6', METAL);
    c.legs([-0.2, 0.08, 0.36], { hip: 0.24, up: 0.24, out: 0.58, high: 0.36, thick: 0.06, dark: '#2b2f3a', pale: '#7d8898', claw: '#c4cfdd' });
  },
  // The mini boss: a crowned hulk, with the swarm heart beating in its back.
  warden(c) {
    c.ball([0.38, 0.3, 0.46], '#2a0f40', '#8a48b4', SHELL, [0, 0.38, 0.14], undefined, 14).ball([0.3, 0.22, 0.24], '#34144c', '#a060cc', SHELL, [0, 0.44, -0.18], undefined, 12);
    c.ball([0.18, 0.18, 0.18], '#ff2f62', '#ff8ab0', glow(1.5), [0, 0.68, 0.2], undefined, 12).add(new THREE.TorusGeometry(0.2, 0.035, 6, 16).rotateX(PI / 2), '#8a5a10', '#ffd85a', METAL, [0, 0.62, 0.2]);
    for (let k = 0; k < 6; k++) { const a = (k / 6) * PI * 2 + 0.3; c.curve([[Math.cos(a) * 0.2, 0.6, 0.2 + Math.sin(a) * 0.2], [Math.cos(a) * 0.25, 0.8, 0.2 + Math.sin(a) * 0.25], [Math.cos(a) * 0.13, 0.95, 0.2 + Math.sin(a) * 0.13]], 0.035, 0.006, '#9a6a14', '#ffe48a', METAL); }
    c.ball([0.2, 0.17, 0.19], '#34144c', '#a868d4', SHELL, [0, 0.38, -0.46], undefined, 10).eyes(0.1, 0.42, -0.6, 0.032, '#ffe14a', 2).eyes(0.05, 0.47, -0.62, 0.02, '#ffe14a', 2);
    for (const [x, h] of [[-0.14, 0.18], [-0.07, 0.25], [0, 0.32], [0.07, 0.25], [0.14, 0.18]]) c.limb([x, 0.5, -0.45], [x * 1.4, 0.52 + h, -0.4], 0.032, 0.005, '#b07c18', '#ffe48a', METAL);
    for (const s of [-1, 1]) {
      c.curve([[s * 0.14, 0.3, -0.56], [s * 0.3, 0.26, -0.72], [s * 0.26, 0.3, -0.92], [s * 0.1, 0.32, -0.98]], 0.07, 0.01, '#b07c18', '#ffe48a', METAL);
      for (const z of [0, 0.2, 0.42]) c.limb([s * 0.32, 0.44, z], [s * 0.52, 0.66, z + 0.1], 0.05, 0.006, '#b07c18', '#ffe48a', METAL);
    }
    c.legs([-0.26, 0.0, 0.26, 0.46], { hip: 0.28, up: 0.32, out: 0.72, high: 0.5, thick: 0.065, dark: '#1c0a2a', pale: '#6a3a8a', claw: '#ffd85a' });
  },
  // A scorpion's build: the glowing acid sac hangs over its back and feeds the snout.
  spitter(c) {
    c.ball([0.24, 0.17, 0.3], '#3a5a10', '#a8e04a', SHELL, [0, 0.28, 0.12]);
    for (const z of [0, 0.14, 0.28]) c.add(new THREE.BoxGeometry(0.34, 0.03, 0.1), '#4a7014', '#d0f078', SHELL, [0, 0.45 - Math.abs(z - 0.12) * 0.25, z], [-0.15, 0, 0]);
    c.curve([[0, 0.34, 0.38], [0, 0.56, 0.56], [0, 0.8, 0.48], [0, 0.88, 0.26]], 0.1, 0.07, '#4a7014', '#b8ea5a', SHELL).ball([0.17, 0.17, 0.2], '#c8f020', '#faffa0', glow(1), [0, 0.86, 0.14], undefined, 10).limb([0, 0.82, 0], [0, 0.72, -0.2], 0.06, 0.012, '#2b3a10', '#5a7a20', HORN);
    c.ball([0.15, 0.13, 0.17], '#4a7014', '#c0ec60', SHELL, [0, 0.32, -0.28], undefined, 8).add(new THREE.CylinderGeometry(0.05, 0.085, 0.2, 8, 1).rotateX(-PI / 2), '#2b3a10', '#6a8a28', HORN, [0, 0.31, -0.48]).ball([0.045, 0.045, 0.03], '#e8ff60', '#e8ff60', glow(1.4), [0, 0.31, -0.585], undefined, 6).eyes(0.1, 0.4, -0.36, 0.03, '#ff4ad0');
    c.legs([-0.16, 0.04, 0.24], { hip: 0.18, out: 0.6, high: 0.36, dark: '#24300c', pale: '#64862a' });
  },
  // A living battering ram: everything is behind the plate.
  breaker(c) {
    c.ball([0.24, 0.2, 0.34], '#8a1c34', '#ff7a90', SHELL, [0, 0.33, 0.22]).ball([0.32, 0.22, 0.2], '#9a2038', '#ff94a6', SHELL, [0, 0.4, -0.12], undefined, 9);
    c.add(new THREE.CylinderGeometry(0.42, 0.42, 0.34, 10, 1, false, PI * 0.72, PI * 0.56).scale(1, 1, 0.62), '#a8a0a8', '#fff0f2', METAL, [0, 0.34, -0.24]).add(new THREE.BoxGeometry(0.66, 0.07, 0.1), '#6a1024', '#c0304c', SHELL, [0, 0.53, -0.4]).add(new THREE.BoxGeometry(0.6, 0.06, 0.08), '#6a1024', '#c0304c', SHELL, [0, 0.17, -0.42]);
    for (const x of [-0.24, -0.08, 0.08, 0.24]) c.limb([x, 0.34, -0.46 + Math.abs(x) * 0.25], [x, 0.34, -0.62 + Math.abs(x) * 0.3], 0.05, 0.008, '#6a1024', '#ffd0d8', HORN);
    for (const s of [-1, 1]) c.curve([[s * 0.27, 0.5, -0.12], [s * 0.42, 0.6, -0.2], [s * 0.46, 0.62, -0.4]], 0.06, 0.008, '#a89098', '#fff4f0', HORN);
    c.eyes(0.15, 0.6, -0.24, 0.032, '#ffe14a', 1.8);
    for (const z of [0.1, 0.26, 0.42]) c.add(new THREE.TorusGeometry(0.22 - Math.abs(z - 0.22) * 0.3, 0.025, 4, 10, PI), '#5a1020', '#7a1830', SHELL, [0, 0.35, z]);
    c.legs([-0.14, 0.12, 0.36], { hip: 0.22, up: 0.28, out: 0.58, high: 0.38, thick: 0.058, dark: '#3a0c18', pale: '#8a2c44' });
  },
  // A thief: long pincers in front, a sack of loot on its back.
  raider(c) {
    c.ball([0.19, 0.15, 0.3], '#1c5a90', '#6ccaff', SHELL, [0, 0.28, 0.1]).ball([0.12, 0.11, 0.14], '#2470ac', '#c8ecff', SHELL, [0, 0.32, -0.27], undefined, 8).add(new THREE.BoxGeometry(0.22, 0.04, 0.06), '#0e1c2c', '#0e1c2c', SKIN, [0, 0.36, -0.37]).eyes(0.055, 0.365, -0.4, 0.026, '#fff27a', 2);
    c.ball([0.24, 0.21, 0.24], '#543c26', '#a8835a', SKIN, [0, 0.54, 0.2], undefined, 9).add(new THREE.TorusGeometry(0.13, 0.03, 5, 10).rotateX(PI / 2), '#3a2818', '#d8b080', SKIN, [0, 0.72, 0.16]);
    for (const [x, z, t] of [[0, 0.16, 0], [-0.08, 0.2, 0.5], [0.08, 0.12, -0.5]]) c.add(new THREE.OctahedronGeometry(0.08).scale(0.7, 1.5, 0.7), '#2a90ff', '#a0e0ff', [1, 0, 0.7], [x, 0.8, z], [0, 0, t]);
    for (const s of [-1, 1]) {
      c.limb([s * 0.12, 0.44, -0.08], [s * 0.2, 0.62, 0.34], 0.02, 0.02, '#3a2818', '#6a4a2c', SKIN);
      c.curve([[s * 0.13, 0.28, -0.2], [s * 0.36, 0.36, -0.38], [s * 0.26, 0.26, -0.62]], 0.045, 0.035, '#16304a', '#3f86b8', SHELL);
      for (const q of [-1, 1]) c.curve([[s * 0.26, 0.26, -0.6], [s * 0.26 + q * 0.09, 0.26, -0.7], [s * 0.26 + q * 0.02, 0.26, -0.84]], 0.03, 0.006, '#9ac8e8', '#f0faff', HORN);
    }
    c.legs([-0.04, 0.12, 0.3], { hip: 0.13, up: 0.24, out: 0.52, high: 0.38, thick: 0.036, dark: '#10243a', pale: '#3a78a8' });
  },
  // A swollen gasbag with glowing boils and hanging feelers, dragged along on stubs.
  bloater(c) {
    c.ball([0.42, 0.38, 0.42], '#8a7424', '#f8ec9c', WET, [0, 0.46, 0.06], undefined, 14);
    for (const y of [0.32, 0.5, 0.66]) c.add(new THREE.TorusGeometry(Math.sqrt(1 - ((y - 0.46) / 0.38) ** 2) * 0.42, 0.013, 4, 18).rotateX(PI / 2), '#9a8230', '#b89c40', SKIN, [0, y, 0.06]);
    for (const [a, h, r] of [[0.4, 0.75, 0.1], [1.9, 0.6, 0.12], [3.2, 0.8, 0.08], [4.3, 0.55, 0.1], [5.4, 0.7, 0.11], [2.6, 0.35, 0.08], [0.9, 0.4, 0.08]]) {
      const q = Math.sqrt(1 - h * h), at: Spot = [Math.cos(a) * q * 0.42, 0.46 + h * 0.38, 0.06 + Math.sin(a) * q * 0.42];
      c.ball([r, r * 0.8, r], '#6aa81c', '#c8ff4a', glow(0.65), at, undefined, 7);
    }
    c.add(new THREE.CylinderGeometry(0.07, 0.1, 0.1, 8), '#6a5818', '#b89c40', SKIN, [0, 0.86, 0.06]).ball([0.13, 0.11, 0.11], '#8a7424', '#fff4b8', WET, [0, 0.36, -0.38], undefined, 8).eyes(0.075, 0.41, -0.46, 0.034, '#ff4a4a');
    for (const s of [-1, 1]) for (const [k, z] of [-0.22, 0.06, 0.32].entries()) c.add(new THREE.CylinderGeometry(0.07, 0.1, 0.2, 7), '#4a4010', '#9a8230', SKIN, [s * 0.27, 0.1, z], [0, 0, s * 0.2], { phase: ((k + (s > 0 ? 1 : 0)) % 2) * PI, hip: 0.05, far: 0.6 });
    for (const x of [-0.1, 0, 0.1]) c.curve([[x, 0.28, -0.42], [x * 1.5, 0.16, -0.5], [x * 1.2, 0.08, -0.56]], 0.022, 0.008, '#6a5818', '#b89c40', SKIN);
  },
  // Half mole, half drill: a spiral snout, spades for hands, a ringed body.
  burrower(c) {
    for (const [z, r] of [[-0.08, 0.25], [0.12, 0.25], [0.31, 0.21], [0.47, 0.16], [0.6, 0.1]]) c.ball([r, r * 0.84, 0.15], '#6a3c1c', '#e0a068', SKIN, [0, 0.3 - z * 0.05, z], undefined, 9).ball([r * 0.62, 0.06, 0.1], '#8a5028', '#ffd0a0', SHELL, [0, 0.28 + r * 0.78, z], undefined, 7);
    c.add(new THREE.ConeGeometry(0.2, 0.52, 10).rotateX(-PI / 2), '#8a8078', '#fff8ec', METAL, [0, 0.29, -0.44]);
    for (let k = 0; k < 5; k++) c.add(new THREE.TorusGeometry(0.18 - k * 0.034, 0.02, 4, 12), '#5a4a40', '#a89888', METAL, [0, 0.29, -0.24 - k * 0.09], [0.28, 0.12, 0]);
    c.eyes(0.17, 0.42, -0.18, 0.026, '#ffb040');
    for (const s of [-1, 1]) {
      c.limb([s * 0.2, 0.28, -0.1], [s * 0.38, 0.22, -0.26], 0.08, 0.06, '#5a3218', '#c08850', SKIN);
      for (const q of [-0.35, 0, 0.35]) c.limb([s * 0.38, 0.2, -0.26], [s * (0.42 + q * 0.3), 0.08, -0.54 + Math.abs(q) * 0.15], 0.045, 0.01, '#a89888', '#fff8ec', HORN);
    }
    c.legs([0.16, 0.38], { hip: 0.18, up: 0.2, out: 0.46, high: 0.26, thick: 0.05, dark: '#3a2010', pale: '#8a5a30' });
  },
  // The mother: a clear sac full of glowing eggs, a crest, and eight thin legs.
  brood(c) {
    c.ball([0.36, 0.3, 0.42], '#8a50b0', '#fbeaff', WET, [0, 0.42, 0.34], undefined, 13);
    for (const [a, h, r] of [[0.3, 0.75, 0.085], [1.5, 0.7, 0.1], [2.7, 0.8, 0.08], [3.9, 0.6, 0.09], [5.0, 0.85, 0.085], [5.8, 0.5, 0.08], [2.1, 0.45, 0.08], [0.8, 0.4, 0.07]]) {
      const q = Math.sqrt(1 - h * h); c.ball([r, r, r], '#e04aff', '#ffc0ff', glow(0.8), [Math.cos(a) * q * 0.35, 0.42 + h * 0.29, 0.34 + Math.sin(a) * q * 0.41], undefined, 7);
    }
    c.ball([0.17, 0.14, 0.2], '#5a2a7a', '#d8a8f4', SHELL, [0, 0.36, -0.14], undefined, 9).ball([0.13, 0.12, 0.13], '#6a3a8a', '#f0d8ff', SHELL, [0, 0.4, -0.38], undefined, 8).eyes(0.075, 0.44, -0.47, 0.032, '#7fffea').eyes(0.035, 0.5, -0.47, 0.018, '#7fffea');
    for (const [x, h] of [[-0.12, 0.16], [0, 0.24], [0.12, 0.16]]) c.limb([x * 0.6, 0.48, -0.34], [x * 1.5, 0.5 + h, -0.18], 0.035, 0.006, '#8a50b0', '#ffe4ff', SHELL);
    for (const s of [-1, 1]) c.curve([[s * 0.06, 0.33, -0.48], [s * 0.13, 0.28, -0.58], [s * 0.05, 0.24, -0.66]], 0.028, 0.006, '#4a2a5a', '#b080cc', HORN);
    c.legs([-0.26, -0.14, -0.02, 0.1], { hip: 0.13, up: 0.34, out: 0.7, high: 0.58, thick: 0.034, splay: 1.8, dark: '#38204a', pale: '#9a64b8' });
  },
  hatchling(c) {
    c.ball([0.2, 0.18, 0.23], '#a070c0', '#ffeeff', WET, [0, 0.32, 0.1], undefined, 9).ball([0.19, 0.17, 0.18], '#b088cc', '#fff4ff', WET, [0, 0.34, -0.18], undefined, 9).eyes(0.09, 0.4, -0.31, 0.05, '#7fffea', 1.2);
    // It still wears a piece of its egg.
    c.add(new THREE.ConeGeometry(0.19, 0.14, 7, 1, true), '#e8d8c8', '#fffaf0', SHELL, [0, 0.55, -0.12], [-0.15, 0, 0.12]);
    c.legs([-0.12, 0.02, 0.16], { hip: 0.12, up: 0.28, out: 0.48, high: 0.42, thick: 0.028, splay: 1.1, dark: '#4a2a5a', pale: '#a878c4' });
  },
};

export function bugGeometry(type: EnemyType): THREE.BufferGeometry {
  const c = new Creature();
  MAKE[type](c);
  return c.done();
}
