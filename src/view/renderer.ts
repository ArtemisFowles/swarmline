import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DX, DY, beltAt, destination, deckAt, inlet, merges, opposite, openings, rises, waysOut } from '../sim/belts';
import { bonus, current, maxShots, paceOf, reach, recipeOf } from '../sim/research';
import { isUp, pylons, shields } from '../sim/shields';
import { NEST, PORTALS, type SpotKind, QUAKE, BASIC, BUILDINGS, EFFECTS, ENEMIES, ENEMY, NOUN, ORES, RESOURCES, TICKS_PER_SECOND, PARTS, amounts, type BuildingType, type EnemyType, type Res, footprint } from '../sim/data';
import { placeOf, workersOf, billFor, canCharge, billOf, broughtTo, craftProgress, crewOf, getBuilding, haulers, inArea, isStore, leftovers, passesUnder, type GameEvent } from '../sim/sim';
import { LANE, PAD, canRank, groundOf, siegeMap } from '../sim/siege';
import { MAZE, cellAt, fillsPad, middleOf, stretches, wallAt } from '../sim/maze';
import { machine, noisy } from '../sim/story';
import { goalsOf } from '../sim/objectives';
import { missionOf, type Goal } from '../sim/missions';
import { burrow, crags, plateau, crystalMaterial, crystals, groundTexture, plants } from './land';
import { box, cyl, gaitTime, glossy, inkMany, inkOf, inkWalk, inkWidth, pane, boldWidth, shine, solid, surroundings } from './kit';
import { Rails } from './rails';
import { RAILS, linesAt, trackFrom } from '../sim/trains';
import { homeOf, reachOf, zones } from '../sim/zones';
import { bugGeometry } from './bugs';
import { missileModel, BED, C, ITEM_SHAPE, LIFT, M, ON_BELT, SMOKE, SPAN, beltPieces, deckHeight, rampHeight, droneModel, housing, mat, model as modelOf, podModel, shipModel } from './models';
import type { Motion } from './kit';
import { type Enemy, guarded, centre, rng, type Belt, type BeltItem, type Building, type Dir, type Drone, type World } from '../sim/world';

// Draws the world. Reads the simulation, never changes it.
// Sim (x, y) is ground (x, z) here; one tile is one unit.

const MAX_BELTS = 4096, MAX_ITEMS = 8192;
/** Provoked creatures turn orange, so you can see them going for a turret. */
/** Yellow for ammo and blue for raw cyrium, as on the turret labels. */
const ROUND = { ammo: new THREE.Color('#ffe27a'), raw: new THREE.Color('#a8e0ff') };
const CALM_BUG = new THREE.Color('#ffffff'), ANGRY_BUG = new THREE.Color('#ff8a5a').multiplyScalar(1.5);
/** The colour of each thing a creature can suffer from, and of the turret that does it. */
const PIP = { burn: '#ff8a2a', poison: '#5fe08a', chill: '#8fe4ff', mark: '#ff6ad0' };
const PIPS = Object.entries(PIP).map(([k, c]) => [k as keyof typeof PIP, new THREE.Color(c)] as const);
const COLD_BUG = new THREE.Color(0.35, 0.75, 6);
/** The bar under a special turret has the colour of what it is loaded with. */
const TONE: Partial<Record<Res, string>> = { shell: '#ff8a66', chem: '#5fe08a', coil: '#e0a0ff', cell: '#7ff5e0', alloy: '#9fe0c4', warhead: '#ff7a5a' };
/** A frame around a map of `n` tiles. */
function border(n: number, color: string): THREE.Mesh {
  const t = 1, h = 0.7, long = n + 2 * t;
  const side = (w: number, d: number, x: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, h / 2 - 0.1, z);
  const m = new THREE.Mesh(mergeGeometries([side(long, t, n / 2, -t / 2), side(long, t, n / 2, n + t / 2), side(t, n, -t / 2, n / 2), side(t, n, n + t / 2, n / 2)])!,
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45, roughness: 0.5 }));
  m.receiveShadow = true;
  return m;
}
const DARK = new THREE.Color(C.dark), HAZE = new THREE.Color('#2a1535');
const TILT = THREE.MathUtils.degToRad(30); // camera angle away from straight down
/** How far the grid is turned on screen, in degrees. Q and E change it while playing. */
export const DEFAULT_YAW = 25;
const HOVER = 1.7;
const sum = (a: Record<Res, number>) => RESOURCES.reduce((n, r) => n + a[r], 0);
const TYPES = Object.keys(ENEMIES) as EnemyType[];
/** The colour of the light inside each building that works, and how bright it is. */
const LAMPS: Partial<Record<BuildingType, [string, number]>> = {
  smelter: ['#ff7a24', 1.25], factory: ['#ffb43c', 1], assembler: ['#ffd27a', 1], workshop: ['#ffe0a0', 0.9], lab: ['#b070ff', 1.2],
  fabricator: ['#c0a0ff', 1.2], rig: ['#ffb060', 0.8], drill: ['#ff9a3c', 0.8], resonator: ['#8fe0ff', 1], mast: ['#ffc86a', 0.8], lens: ['#ff7ad8', 1], heart: ['#6ffff0', 1.2], gate: ['#7fe9ff', 1.6], core: ['#4fc3ff', 0.55], bay: ['#4fdcff', 0.4],
};
const DARK_SIGN: Partial<Record<Res, THREE.Material>> = {};
/** What a building makes, on an unlit sign. */
const unlit = (r: Res) => DARK_SIGN[r] ??= Object.assign(M[r].clone(), { color: M[r].color.clone().multiplyScalar(0.3), emissiveIntensity: 0 });
/** A soft round patch of light. */
function softSpot(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [t, a] of [[0, 1], [0.25, 0.62], [0.5, 0.26], [0.75, 0.07], [1, 0]]) r.addColorStop(t, `rgba(255,255,255,${a})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const FLAT = new THREE.Quaternion(), GLOW_POS = new THREE.Vector3(), GLOW_SIZE = new THREE.Vector3(), FACE = new THREE.Vector3();
/** The colour each creature bursts in. */
const BLOOD: Record<EnemyType, string> = {
  crawler: C.bug, runner: '#ffd23c', splitter: '#35c9a8', brute: '#8fae50', beetle: '#6a88f0', spitter: '#c8f020', breaker: '#f0607a', raider: '#5cb8ff', bloater: '#d9e86a',
  nest: '#ff7ad9', burrower: '#d09060', brood: '#e09aff', splitling: '#35c9a8', hatchling: '#d8b0ee', ironback: '#ff8a3c', warden: '#b45ae0',
};
const HUE_DUST = new THREE.Color('#e0b48c');
/** Broken ground, one tile in radius: jagged cracks running out from the middle, joined by a few pieces of a ring. */
function cracks(): THREE.BufferGeometry {
  const p: number[] = [], strip = (pts: [number, number][], wide: number, tip: number) => pts.slice(1).forEach(([x1, z1], k) => {
    const [x0, z0] = pts[k], len = Math.hypot(x1 - x0, z1 - z0), nx = -(z1 - z0) / len, nz = (x1 - x0) / len, at = (i: number) => wide + ((tip - wide) * i) / (pts.length - 1), a = at(k), b = at(k + 1);
    p.push(x0 - nx * a, 0, z0 - nz * a, x0 + nx * a, 0, z0 + nz * a, x1 + nx * b, 0, z1 + nz * b, x0 - nx * a, 0, z0 - nz * a, x1 + nx * b, 0, z1 + nz * b, x1 - nx * b, 0, z1 - nz * b);
  });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, way = (r: number, off: number): [number, number] => [Math.cos(a + off) * r, Math.sin(a + off) * r];
    strip([way(0.04, 0), way(0.32, 0.22), way(0.55, -0.1), way(0.78, 0.12), way(1, i % 2 ? 0.02 : 0.2)], 0.06, 0.01);
    if (i % 2) strip([way(0.55, -0.1), way(0.62, 0.35), way(0.52, 0.75)], 0.03, 0.01);
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}
const CARGO: Partial<Record<Res, THREE.BufferGeometry>> = {};

interface DroneView { g: THREE.Group; cargo: THREE.Mesh; ring: THREE.Object3D; crate: THREE.Object3D; fans: THREE.Object3D[]; bank: number; hold: number; angle: number; ring0?: { x: number; y: number; r: number }; px: number; py: number; x: number; y: number; h: number }
interface BuildingView { mark?: number; trim?: THREE.Object3D; reach: number; type: BuildingType; g: THREE.Group; model: THREE.Group; ghost: THREE.Group; glow: THREE.Object3D[]; fill?: THREE.Mesh; signs: THREE.Mesh[]; head?: THREE.Object3D; aim: number; movers: THREE.Object3D[]; busy: number; open: number; work: number; holds?: Res; unlit?: boolean; heap?: Res; doomed?: THREE.Group; lift: number; housing?: THREE.Group; housingKey?: string; lit?: { power: number; pane: THREE.MeshStandardMaterial; shine: THREE.MeshBasicMaterial; body: THREE.MeshStandardMaterial } }
/** `hp` is what its health bar shows: damage counts when the bullet lands. `hit` is when the last one did. */
/** What shows that a machine has been upgraded: a lit band around its foot, amber for Mark 2 and blue for Mark 3, and a stud at the front for each upgrade. */
function trimOf(w: number, h: number, mark: number): THREE.Object3D {
  const g = new THREE.Group(), lit = new THREE.MeshBasicMaterial({ color: mark > 2 ? '#4fe3ff' : '#ffc93c' }), long = w - 0.1, deep = h - 0.1;
  const band = mergeGeometries([box(long, 0.09, 0.09).translate(0, 0.17, deep / 2), box(long, 0.09, 0.09).translate(0, 0.17, -deep / 2), box(0.09, 0.09, deep).translate(long / 2, 0.17, 0), box(0.09, 0.09, deep).translate(-long / 2, 0.17, 0)])!;
  g.add(new THREE.Mesh(band, lit));
  for (let k = 1; k < mark; k++) {
    const stud = new THREE.Mesh(new THREE.OctahedronGeometry(0.2).scale(1, 1.25, 0.6), lit);
    stud.position.set((k - mark / 2) * 0.46, 0.36, deep / 2 + 0.05);
    g.add(stud);
  }
  return g;
}
/** The size of a creature that bursts and comes back: it swells, then springs up again from nothing. Runs from 0 to 1. */
function popped(t: number): number {
  if (t >= 1 || t < 0) return 1;
  if (t < 0.22) return 1 + t * 2.4;
  const k = (t - 0.22) / 0.78 - 1;
  return 0.1 + 0.9 * (1 + 2.7 * k * k * k + 1.7 * k * k);
}
interface BugView { /** When it last burst and came back. */ pop?: number; /** How high the ground is under it. */ up?: number; x: number; y: number; px: number; py: number; turn: number; hp: number; coming: number; hit: number }
/** A bullet on its way. The rules decide the hit at the moment of firing, and this lets you see it get there. Times are game time. */
interface Bullet { from: THREE.Vector3; to: THREE.Vector3; enemy: number; hp: number; born: number; lands: number; kind: 'light' | 'heavy' | 'venom'; good: boolean }
/** Tiles a second. */
const BULLET_SPEED = { light: 26, heavy: 22, venom: 15 };
const BULLET_LOOK = { light: [0.42, 0.085], heavy: [0.6, 0.15], venom: [0.3, 0.22] } as const;
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; born: number; color: THREE.Color; life: number; fall: number }
/** A bright line that fades, and a ring that spreads out along the ground. */
interface Beam { from: THREE.Vector3; to: THREE.Vector3; width: number; color: THREE.Color; born: number; life: number }
interface Ring { x: number; y: number; reach: number; color: THREE.Color; born: number }
const RING_LIFE = 0.45;
const HUE = { rail: new THREE.Color('#5dffa8'), dirt: new THREE.Color('#8a6068'), acid: new THREE.Color('#8fd020'), bug: new THREE.Color(C.bug), fire: new THREE.Color('#ff7a1c'), ember: new THREE.Color('#d8480a'), hot: new THREE.Color('#ffdf7a'), toxic: new THREE.Color('#2fc060'), ice: new THREE.Color('#2f9fe0'), mark: new THREE.Color('#d0208a'), arc: new THREE.Color('#b070ff'), laser: new THREE.Color('#20e0c0') };

export interface Area { x0: number; y0: number; x1: number; y1: number }
type Label = { id: number; text: string; warn: boolean; health: number; meter?: number; good?: number; making?: boolean; tone?: string; x: number; y: number };
/** How high the high ground of tower defense is. */
const RISE = RAILS.high;
/** How deep chasms are. */
const PIT = 5;

export interface Ghost { /** In hand, but not to be drawn. */ unseen?: boolean; spot?: SpotKind; type: BuildingType; x: number; y: number; turned?: boolean; ok: boolean; holds: Res }

const DULL = new THREE.Color(0.36, 0.2, 0.36), CLEAR = new THREE.Color(1, 1, 1);
export class Renderer {
  readonly camera = new THREE.PerspectiveCamera(35, 1, 1, 420);
  target = new THREE.Vector2();
  distance = 30;
  yaw = THREE.MathUtils.degToRad(DEFAULT_YAW);
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private map = new THREE.Group();
  private things = new THREE.Group();
  private grid!: THREE.LineSegments;
  private oreMeshes: { mesh: THREE.InstancedMesh; slots: { tile: number; pos: THREE.Vector3; rot: number; size: number }[]; seen: number[]; res: Res }[] = [];
  private decor: { mesh: THREE.InstancedMesh; slots: { tile: number; at: THREE.Matrix4 }[] }[] = [];
  private decorKey = '';
  private bugs: Record<EnemyType, THREE.InstancedMesh>;
  /** Dirt pushed up by burrowers, health bars of the bigger creatures, and puddles of goo. */
  private mounds: THREE.InstancedMesh;
  private bars: THREE.InstancedMesh;
  private gooMesh: THREE.InstancedMesh;
  private quakeMesh: THREE.InstancedMesh;
  private bugViews = new Map<number, BugView>();
  private sparks: Spark[] = [];
  private sparkMesh: THREE.InstancedMesh;
  private bullets: Bullet[] = [];
  private bulletMesh: THREE.InstancedMesh;
  /** Creatures that are already dead, but whose last bullet has not reached them yet. */
  /** Creatures of the basin that burst and come straight back, once the bullet that did it lands. */
  private pops: { id: number; type: EnemyType; x: number; y: number; at: number }[] = [];
  private dying = new Map<number, { type: EnemyType; x: number; y: number; at: number }>();
  /** Told when a bullet lands and when a creature is seen to die, for the sounds. */
  onHit = (_x: number, _y: number) => {};
  onDeath = (_x: number, _y: number) => {};
  private beams: Beam[] = [];
  private rings: Ring[] = [];
  private beamMesh: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private fireMesh: THREE.InstancedMesh;
  private shellMesh: THREE.InstancedMesh;
  private rocketMesh: THREE.InstancedMesh;
  private rocketLights: THREE.InstancedMesh;
  private rocketFire: THREE.InstancedMesh;
  private pips: THREE.InstancedMesh;
  /** Patches of light, on the ground and in the air, gathered afresh for every picture. */
  private glowMesh: THREE.InstancedMesh;
  private glows = 0;
  /** The red lamps of buildings that are switched off. */
  private standby: THREE.InstancedMesh;
  private standbys = 0;
  /** Lines from drones to what they are repairing. */
  private welds: THREE.LineSegments;
  private range: THREE.LineLoop;
  private now = 0;
  private beltStraight: THREE.InstancedMesh;
  private beltCorner: THREE.InstancedMesh;
  private beltSplit: THREE.InstancedMesh;
  private beltMerge: THREE.InstancedMesh;
  private beltCap: THREE.InstancedMesh;
  private beltSlats: THREE.InstancedMesh;
  private beltArrow: THREE.InstancedMesh;
  private puffMesh: THREE.InstancedMesh;
  private puffs: { x: number; y: number; z: number; born: number; size: number }[] = [];
  private beltPlan: THREE.InstancedMesh;
  private items: Record<Res, THREE.InstancedMesh>;
  private itemAt = new WeakMap<BeltItem, { x: number; y: number; h: number }>();
  /** Seconds since the last picture. */
  private frame = 0;
  /** Seconds of game time since the last picture: none while paused, more at higher speeds. */
  private played = 0;
  private playedTo = 0;
  private beltKey = '';
  /** The sides on which belts lead onto or off a bridge. */
  private slopes = new Map<Belt, Dir[]>();
  /** Ramps, the ends of bridges, and level bridge between two of them. */
  private beltRises: THREE.InstancedMesh[];
  readonly rails = new Rails();
  private fields = new THREE.Group();
  private planPosts = new THREE.Group();
  private area = new THREE.Mesh(box(1, 0.06, 1), new THREE.MeshBasicMaterial({ color: C.bad, transparent: true, opacity: 0.32, depthWrite: false }));
  private drones = new Map<number, DroneView>();
  private buildings = new Map<number, BuildingView>();
  private ghosts = new Map<BuildingType, THREE.Group>();
  private routes: THREE.LineSegments;
  private outline: THREE.LineSegments;
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private still = matchMedia('(prefers-reduced-motion: reduce)');

  /** How far this map lies from the one of `lead`, whose camera it follows. */
  readonly off = new THREE.Vector2();
  /** Marks whose map it is, with a border and a touch of colour. */
  tone: string | null = null;
  /** Where the camera may go, if there is more to see than this map. */
  bounds: { x0: number; y0: number; x1: number; y1: number } | null = null;

  /** With `lead`, this is another map in the same picture. */
  constructor(readonly canvas: HTMLCanvasElement, private lead?: Renderer) {
    if (lead) this.gl = lead.gl;
    else {
      this.gl = new THREE.WebGLRenderer({ canvas, antialias: true });
      this.gl.shadowMap.enabled = true;
      this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
      this.scene.background = DARK;
    }
    this.nets.frustumCulled = false;
    this.scene.add(this.rails.group, this.nets, this.map, this.things);
    this.scene.add(new THREE.HemisphereLight('#eceaff', '#5a4a7a', 1.05));
    this.scene.environment = lead ? lead.scene.environment : surroundings(this.gl);
    this.scene.environmentIntensity = 0.52;
    this.routes = new THREE.LineSegments(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthTest: false }));
    this.routes.frustumCulled = false;
    this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(box(1, 0.02, 1)),
      new THREE.LineBasicMaterial({ color: '#ffffff', depthTest: false }));
    this.outline.renderOrder = 5;
    const many = (g: THREE.BufferGeometry, m: THREE.Material, max: number, shadow = false) => {
      const mesh = new THREE.InstancedMesh(g, m, max);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.castShadow = shadow;
      this.scene.add(mesh);
      return mesh;
    };
    /** The same, with an outline. */
    const inked = (g: THREE.BufferGeometry, m: THREE.Material, max: number) => { const mesh = many(g, m, max, true); this.scene.add(inkMany(mesh)); return mesh; };
    const pieces = beltPieces();
    const belt = (p: (typeof pieces)['cap']) => {
      const mesh = many(p.body, solid, MAX_BELTS, true);
      this.scene.add(inkMany(mesh, p.ink));
      if (p.light) { const l = inkMany(mesh, p.light); l.material = shine; this.scene.add(l); }
      return mesh;
    };
    this.beltStraight = belt(pieces.straight);
    this.beltCorner = belt(pieces.corner);
    this.beltSplit = belt(pieces.split);
    this.beltMerge = belt(pieces.merge);
    this.beltCap = belt(pieces.cap);
    this.beltRises = [belt(pieces.ramp), belt(pieces.arch), belt(pieces.level)];
    // The plates of the moving part are told apart by the dark lines between them.
    this.beltSlats = many(box(0.035, 0.01, 0.7), new THREE.MeshBasicMaterial({ color: '#12121c' }), MAX_BELTS * 2);
    const chevron = new THREE.Shape([[0.14, 0], [-0.04, 0.2], [-0.14, 0.2], [0.04, 0], [-0.14, -0.2], [-0.04, -0.2]].map(([x, y]) => new THREE.Vector2(x, y)));
    const arrow = new THREE.ShapeGeometry(chevron).rotateX(-Math.PI / 2).translate(0, BED, 0);
    this.beltArrow = many(arrow, new THREE.MeshBasicMaterial({ color: '#7d80a0' }), MAX_BELTS * 2);
    this.beltPlan = many(mergeGeometries([box(0.9, 0.04, 0.9).toNonIndexed().translate(0, 0.14, 0),
      new THREE.ShapeGeometry(chevron).toNonIndexed().rotateX(-Math.PI / 2).scale(1.6, 1, 1.6).translate(0, 0.2, 0)])!,
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false }), MAX_BELTS);
    this.items = Object.fromEntries(RESOURCES.map((r) => [r, inked(ITEM_SHAPE[r](), M[r], MAX_ITEMS)])) as typeof this.items;
    this.scene.add(this.fields, this.planPosts, this.area);
    this.bugs = Object.fromEntries(TYPES.map((t) => [t, inked(bugGeometry(t), M.bug, 600)])) as typeof this.bugs;
    // Their own shadows would only draw stripes on such small round shapes.
    for (const m of Object.values(this.bugs)) m.receiveShadow = false;
    this.sparkMesh = new THREE.InstancedMesh(box(0.13, 0.13, 0.13), M.spark, 600);
    // Light is added to what is behind it, so fading to black fades it out.
    const light = () => new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    this.beamMesh = many(box(1, 1, 1), light(), 500);
    this.ringMesh = many(new THREE.RingGeometry(0.93, 1, 56).rotateX(-Math.PI / 2), light(), 80);
    this.fireMesh = many(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2), light(), EFFECTS.flame.groundMost);
    const rocket = missileModel();
    this.rocketMesh = inked(rocket.body, solid, 24);
    this.rocketLights = many(rocket.light, shine, 24);
    this.rocketFire = many(rocket.flame, shine, 24);
    this.rocketLights.receiveShadow = this.rocketFire.receiveShadow = false;
    this.shellMesh = inked(ITEM_SHAPE.shell().scale(1.6, 1.6, 1.6), M.shell, 60);
    this.puffMesh = many(new THREE.IcosahedronGeometry(0.2, 1), new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#8a88a0', transparent: true, opacity: 0.55, depthWrite: false }), 300);
    this.mounds = many(new THREE.DodecahedronGeometry(0.36).scale(1, 0.55, 1), mat('#6b4a50', { roughness: 1 }), 200, true);
    this.bars = many(box(1, 0.03, 0.12), new THREE.MeshBasicMaterial(), 3000);
    this.quakeMesh = many(cracks(), new THREE.MeshBasicMaterial({ color: '#4a2030', side: THREE.DoubleSide }), 60);
    this.gooMesh = many(new THREE.CircleGeometry(1, 22).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8fbf2c', roughness: 0.15, transparent: true, opacity: 0.6, depthWrite: false }), 60);
    const spot = new THREE.MeshBasicMaterial({ map: softSpot(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    this.glowMesh = many(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), spot, 900);
    this.glowMesh.receiveShadow = false;
    this.glowMesh.renderOrder = 3;
    this.standby = many(mergeGeometries([new THREE.SphereGeometry(0.085, 10, 8), cyl(0.05, 0.06, 0.05).translate(0, -0.09, 0), cyl(0.02, 0.03, 0.6).translate(0, -0.38, 0)])!, new THREE.MeshBasicMaterial(), 300);
    this.pips = many(new THREE.OctahedronGeometry(0.14), new THREE.MeshBasicMaterial(), 2400);
    for (const m of [this.beamMesh, this.ringMesh, this.fireMesh, this.shellMesh, this.pips, this.bars]) m.receiveShadow = false;
    this.bulletMesh = many(new THREE.OctahedronGeometry(0.5, 1), new THREE.MeshBasicMaterial(), 1200);
    this.bulletMesh.receiveShadow = false;
    for (const m of [this.sparkMesh, this.bulletMesh]) m.frustumCulled = false;
    this.range = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 72 }, (_, i) => new THREE.Vector3(Math.cos((i / 72) * 6.2832), 0, Math.sin((i / 72) * 6.2832)))),
      new THREE.LineBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, opacity: 0.8 }));
    this.welds = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#c2f04a' }));
    this.welds.frustumCulled = false;
    this.wayMesh.frustumCulled = false;
    this.scene.add(this.wayMesh, this.welds, this.routes, this.outline, this.sparkMesh, this.range);
  }

  /** Builds everything that only changes with a new map. */
  private tilt = TILT;
  /** For the menu: the camera leans farther over, and the picture moves over to leave room for the menu. Without a view, back to normal. */
  film(v?: { x: number; y: number; far: number; turn: number }) {
    this.tilt = v ? THREE.MathUtils.degToRad(46) : TILT;
    const w = innerWidth, h = innerHeight, aside = v && w > 900;
    if (aside) this.camera.setViewOffset(w, h, -w * 0.17, h * 0.02, w, h); else if (v && w <= 760) this.camera.setViewOffset(w, h, 0, h * 0.2, w, h); else this.camera.clearViewOffset();
    // Haze swallows the far edge of the map.
    if (v) { const f = v.far * (w < h ? 1.25 : 1); this.scene.fog = new THREE.Fog('#2a1535', f * 1.05, f * 2.1); this.scene.background = HAZE; } else { this.scene.fog = null; this.scene.background = DARK; }
    if (v) { this.target.set(v.x, v.y); this.distance = v.far * (w < h ? 1.25 : 1); this.yaw = v.turn; }
  }
  /** Another copy of the same game takes over: only what is kept for each belt has to be made again. */
  swap() { this.beltKey = this.wallKey = this.wayKey = ''; }
  /** Forgets the map, to free its memory. */
  unload() {
    for (const g of [this.map, this.things]) {
      g.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
        if (o instanceof THREE.Mesh && o.material.map) { o.material.map.dispose(); o.material.dispose(); }
      });
      g.clear();
    }
    this.sun?.dispose();
  }
  load(w: World) {
    this.unload();
    this.auras.clear();
    this.dulled = -1;
    this.drones.clear();
    this.buildings.clear();
    this.ghosts.clear();
    this.bugViews.clear();
    this.beltKey = '';
    this.rails.load();
    this.sparks = [];
    this.bullets = [];
    this.dying.clear();
    this.pops = [];
    this.beams = [];
    this.rings = [];
    this.puffs = [];
    this.maze = !!w.siege?.maze;
    this.wallKey = this.wayKey = '';
    this.walls.clear();
    this.doors = [];
    this.map.add(this.walls);
    const n = w.size, rand = rng(w.seed + 99), site = siegeMap(w), high = this.high = site ? groundOf(site, n).high : null, land = this.land = w.high ?? null, chasm = land && w.rocks.map((r) => +(r !== 2));
    this.size = n;

    const sun = this.sun = new THREE.DirectionalLight('#fff0dc', 2.6);
    this.sunAt = '';
    sun.position.set(n / 2 - 22, 45, n / 2 - 14);
    sun.target.position.set(n / 2, 0, n / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(this.lead ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 140 });
    sun.shadow.normalBias = 0.05;
    this.map.add(sun, sun.target);

    // Phones get a smaller picture of the ground, to save memory.
    const coarse = matchMedia('(pointer: coarse)').matches, tex = groundTexture(w, this.lead ? (coarse ? 1024 : 1536) : (coarse ? 2048 : 3072) + (land ? 1024 : 0));
    const earth = new THREE.MeshStandardMaterial({ map: tex, roughness: 1 });
    if (this.tone) { earth.color.lerp(new THREE.Color(this.tone), 0.16); this.map.add(border(n, this.tone)); }
    if (land && chasm) {
      // The ground leaves out the chasms. Their walls go down into the dark.
      const p = plateau(chasm, n, 0, true, -PIT, ['#170a1d', '#7a5570']), floor = new THREE.Mesh(new THREE.PlaneGeometry(n, n).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#140819' }));
      const ground = new THREE.Mesh(p.top, earth), sides = new THREE.Mesh(p.sides, solid);
      floor.position.set(n / 2, -PIT, n / 2);
      ground.receiveShadow = sides.receiveShadow = true;
      p.rim.dispose();
      const h = plateau(land, n, RISE, true), top = new THREE.Mesh(h.top, new THREE.MeshStandardMaterial({ map: tex, color: '#ffeef0', emissive: '#a8808c', emissiveIntensity: 0.42, roughness: 1 })), cliffs = new THREE.Mesh(h.sides, solid);
      top.receiveShadow = cliffs.receiveShadow = cliffs.castShadow = top.castShadow = true;
      this.map.add(ground, sides, floor, top, cliffs, new THREE.LineSegments(h.rim, new THREE.LineBasicMaterial({ color: '#ffe0d4', transparent: true, opacity: 0.85 })));
    } else {
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(n, n), earth);
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(n / 2, 0, n / 2);
      ground.receiveShadow = true;
      this.map.add(ground);
    }
    this.vents = (w.vents ?? []).map((t) => {
      const mouth = new THREE.Mesh(burrow(), solid), core = new THREE.Mesh(new THREE.CircleGeometry(1.5, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff8a2a' }));
      core.position.y = 0.22;
      mouth.add(core);
      mouth.scale.setScalar(0.3);
      mouth.position.set((t % n) + 0.5, 0, Math.floor(t / n) + 0.5);
      mouth.castShadow = true;
      this.map.add(mouth);
      return mouth;
    });

    if (site && high) {
      const p = plateau(high, n, RISE);
      const top = new THREE.Mesh(p.top, new THREE.MeshStandardMaterial({ map: tex, color: '#e6d2e2', emissive: '#5a4660', emissiveIntensity: 0.55, roughness: 1 })), sides = new THREE.Mesh(p.sides, solid);
      top.receiveShadow = sides.receiveShadow = sides.castShadow = top.castShadow = true;
      this.map.add(top, sides, new THREE.LineSegments(p.rim, new THREE.LineBasicMaterial({ color: '#ffe3b0' })));
      for (const l of w.siege?.maze ? [[middleOf(w.siege.maze.start)]] : groundOf(site, n).lanes) {
        const hole = new THREE.Mesh(burrow(), solid);
        hole.position.set(l[0].x, 0, l[0].y);
        hole.castShadow = hole.receiveShadow = true;
        this.map.add(hole);
      }
    }

    if (site) {
      const at = groundOf(site, n).pads, disc = new THREE.InstancedMesh(new THREE.PlaneGeometry(PAD * 0.94, PAD * 0.94).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2a1730', transparent: true, opacity: 0.3, depthWrite: false }), at.length);
      at.forEach((p, k) => disc.setMatrixAt(k, new THREE.Matrix4().makeTranslation(p.x, RISE + 0.025, p.y)));
      disc.frustumCulled = false;
      this.map.add(disc);
    }
    const lines: number[] = [];
    if (this.maze) for (let i = MAZE.rim; i <= n - MAZE.rim; i += MAZE.cell) lines.push(i, 0.03, MAZE.rim, i, 0.03, n - MAZE.rim, MAZE.rim, 0.03, i, n - MAZE.rim, 0.03, i);
    // High ground shows its pads instead of a grid.
    else if (site) for (const p of groundOf(site, n).pads) for (let k = 0; k < 4; k++) for (const a of [k, k + 1]) lines.push(p.x + (a % 4 === 0 || a === 3 ? -1 : 1) * PAD * 0.47, RISE + 0.04, p.y + (a % 4 < 2 ? -1 : 1) * PAD * 0.47);
    else if (land) {
      // Only where the ground is level on both sides, in pieces as long as they get.
      const kind = (x: number, y: number) => (x < 0 || y < 0 || x >= n || y >= n || w.rocks[y * n + x] === 2 ? -1 : land[y * n + x]);
      for (const down of [false, true]) for (let i = 0; i <= n; i++) for (let k = 0, from = 0, was = -1; k <= n; k++) {
        const a = down ? kind(i - 1, k) : kind(k, i - 1), b = down ? kind(i, k) : kind(k, i), now = k < n && a === b ? a : -1;
        if (now === was) continue;
        if (was >= 0) { const y = was ? RISE + 0.03 : 0.02; if (down) lines.push(i, y, from, i, y, k); else lines.push(from, y, i, k, y, i); }
        was = now;
        from = k;
      }
    } else for (let i = 0; i <= n; i++) lines.push(i, 0.02, 0, i, 0.02, n, 0, 0.02, i, n, 0.02, i);
    this.grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)),
      new THREE.LineBasicMaterial({ color: site ? '#ffe3b0' : '#2a1730', transparent: true, opacity: site ? 0.4 : 0.16 }));
    this.map.add(this.grid);

    this.map.add(this.rocks);
    this.rockKey = -1;
    this.drawRocks(w);
    this.loads.clear();
    this.spots.clear();
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const onLane = (x: number, y: number) => groundOf(site!, n).lanes.some((l) => l.some((p) => Math.hypot(p.x - x, p.y - y) < LANE.half + 0.2));
    // Plants and stones stand on open ground only, and go when something is built on them.
    this.decorKey = '';
    this.decor = plants().flatMap((geo) => {
      const all: { tile: number; at: THREE.Matrix4 }[] = [];
      for (let k = 0; k < n * n * 0.026; k++) {
        const x = rand() * n, y = rand() * n, tile = Math.floor(y) * n + Math.floor(x), s = 0.8 + rand() * 0.7;
        if (w.rocks[tile] || w.oreMax[tile] || high?.[tile] || this.maze || (site && onLane(x, y))) continue;
        all.push({ tile, at: new THREE.Matrix4().compose(new THREE.Vector3(x, this.ground(x, y), y), q.setFromAxisAngle(up, rand() * 6.28), new THREE.Vector3(s, s, s)) });
      }
      return this.byRegion(all, (o) => o.tile).map(([slots, region]) => {
        const mesh = new THREE.InstancedMesh(geo, solid, Math.max(1, slots.length));
        this.keepTo(region, mesh);
        mesh.castShadow = mesh.receiveShadow = true;
        this.map.add(mesh);
        return { mesh, slots };
      });
    });

    // Each ore has crystals of its own shape, so that shape tells them apart as well as colour.
    this.oreMeshes = ORES.flatMap((res, kind) => {
      const all: (typeof this.oreMeshes)[number]['slots'] = [];
      w.oreMax.forEach((max, tile) => {
        if (!max || w.red[tile] !== kind) return;
        for (let k = 0; k < 3; k++) {
          const ang = (k / 3) * 6.28 + rand() * 1.5;
          all.push({
            tile, rot: rand() * 6, size: 0.65 + rand() * 0.5,
            pos: new THREE.Vector3((tile % n) + 0.5 + Math.cos(ang) * 0.25, 0, Math.floor(tile / n) + 0.5 + Math.sin(ang) * 0.25),
          });
        }
      });
      const geo = crystals(res), look = crystalMaterial(res), edge = inkOf(geo);
      return this.byRegion(all, (o) => o.tile).map(([slots, region]) => {
        const mesh = new THREE.InstancedMesh(geo, look, slots.length), lines = inkMany(mesh, edge);
        mesh.castShadow = true;
        this.keepTo(region, mesh, lines);
        this.map.add(mesh, lines);
        return { mesh, slots, seen: [], res };
      });
    });
  }

  /** Splits things on a wide map by region, so that those out of view cost nothing. The region is null when there is only one. */
  private byRegion<T>(all: T[], tile: (o: T) => number): [T[], THREE.Sphere | null][] {
    if (this.size <= 64) return [[all, null]];
    const n = this.size, out = new Map<number, [T[], THREE.Sphere]>(), far = 32;
    for (const o of all) {
      const x = Math.floor((tile(o) % n) / far), y = Math.floor(tile(o) / n / far), key = y * 100 + x;
      if (!out.has(key)) out.set(key, [[], new THREE.Sphere(new THREE.Vector3((x + 0.5) * far, 0, (y + 0.5) * far), far * 0.71 + 2)]);
      out.get(key)![0].push(o);
    }
    return [...out.values()];
  }
  private keepTo(region: THREE.Sphere | null, ...meshes: THREE.InstancedMesh[]) {
    for (const m of meshes) { m.frustumCulled = !!region; m.boundingSphere = region; }
  }

  /** Rocks, drawn again if a mission breaks some open. */
  private rocks = new THREE.Group();
  private rockKey = -1;
  private drawRocks(w: World) {
    const key = w.rocks.reduce((k, r) => k + r, 0);
    if (key === this.rockKey) return;
    this.rockKey = key;
    this.rocks.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.geometry.dispose(); });
    this.rocks.clear();
    const n = w.size, rand = rng(w.seed + 7), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const rocks = w.rocks.flatMap((r, i) => (r === 1 ? [i] : []));
    crags().forEach((geo, v, all) => this.byRegion(rocks.filter((i) => (i * 7 + Math.floor(i / n) * 3) % all.length === v), (i) => i).forEach(([mine, region]) => {
      const mesh = new THREE.InstancedMesh(geo, solid, Math.max(1, mine.length));
      mesh.count = mine.length;
      mine.forEach((i, k) => {
        // Rocks deep inside a group are taller, so groups look like small hills.
        const near = [1, -1, n, -n].filter((d) => w.rocks[i + d]).length, s = 0.92 + rand() * 0.2;
        mesh.setMatrixAt(k, m4.compose(new THREE.Vector3((i % n) + 0.5, 0, Math.floor(i / n) + 0.5), q.setFromAxisAngle(up, rand() * 6.28), new THREE.Vector3(s, s * (0.75 + near * 0.14 + rand() * 0.25), s)));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      const lines = inkMany(mesh);
      this.keepTo(region, mesh, lines);
      this.rocks.add(mesh, lines);
    }));
  }

  /** Story things: heavy loads, the places they belong, where the current goal is, and the ship. */
  private loads = new Map<number, { g: THREE.Group; x: number; y: number; h: number }>();
  private spots = new Map<string, THREE.Object3D>();
  private ship?: THREE.Group;
  private drawStory(w: World) {
    const m = missionOf(w), st = w.mission, calm = this.still.matches;
    for (const i of st?.items ?? []) {
      let v = this.loads.get(i.id);
      if (!v) { v = { g: i.what === 'pod' ? podModel() : modelOf(i.what), x: i.x, y: i.y, h: 0 }; this.things.add(v.g); this.loads.set(i.id, v); }
      const up = haulers(w, i).length >= i.crew ? 0.55 : 0;
      v.h += (up - v.h) * 0.1;
      v.x += (i.x - v.x) * 0.3;
      v.y += (i.y - v.y) * 0.3;
      v.g.position.set(v.x, v.h, v.y);
      v.g.scale.setScalar(i.what === 'pod' ? 1 : 0.8);
    }
    for (const [id, v] of this.loads) if (!st?.items.some((i) => i.id === id)) { this.things.remove(v.g); this.loads.delete(id); }
    const thing = (key: string, make: () => THREE.Object3D) => {
      let o = this.spots.get(key);
      if (!o) { this.spots.set(key, o = make()); this.things.add(o); }
      o.visible = true;
      return o;
    };
    for (const o of this.spots.values()) o.visible = false;
    if (this.ship) this.ship.visible = false;
    if (!m || !st) return;
    // Pale outlines where the special parts belong.
    for (const p of m.parts ?? []) {
      if (st.flags[p]) continue;
      const at = m.spots![p]!, g = thing(p, () => { const g = modelOf(p); this.paint(g, M.site); return g; });
      g.position.set(at.x + BUILDINGS[p].w / 2, 0.03, at.y + BUILDINGS[p].h / 2);
    }
    const circle = (color: string) => () => new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 90).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthTest: false }));
    // Where nothing may be mined.
    if (m.run?.quiet && (st.part || st.items.length)) {
      const p = m.parts![0], at = m.spots![p]!, loud = noisy(w), o = thing(loud ? 'loud' : 'quiet', circle(loud ? '#ff5a68' : '#c99aff'));
      o.position.set(at.x + 1, 0.08, at.y + 1);
      o.scale.setScalar(m.run.quiet);
    }
    const at = (goalsOf(w)[w.objective] as Goal | undefined)?.at?.(w);
    if (at && w.finishedTick === null) {
      const o = thing('goal', () => {
        const g = new THREE.Group(), gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.34).scale(0.8, 1.3, 0.8), new THREE.MeshBasicMaterial({ color: '#4fdcff' }));
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#4fdcff', transparent: true, opacity: 0.9, depthTest: false }));
        gem.name = 'gem';
        ring.name = 'ring';
        return g.add(gem, ring);
      });
      const beat = calm ? 0.5 : (this.now * 0.8) % 1;
      o.position.set(at.x, 0.1, at.y);
      o.getObjectByName('gem')!.position.y = 3.6 + (calm ? 0 : Math.sin(this.now * 3) * 0.2);
      o.getObjectByName('gem')!.rotation.y = calm ? 0 : this.now * 1.5;
      o.getObjectByName('ring')!.scale.setScalar(1.2 + beat * 1.2);
    }
    // The ship comes down through the last minute of the last mission.
    if (m.id === 'landing' && machine(w)) {
      const left = 1 - st.ran / (m.run!.seconds * TICKS_PER_SECOND);
      if (left < 0.2) {
        if (!this.ship) this.scene.add(this.ship = shipModel());
        const c = centre(w.buildings[0]), k = left / 0.2;
        this.ship.visible = true;
        this.ship.position.set(c.x + 9 + k * 10, 1.2 + k * k * 34, c.y - 10 - k * 12);
        this.ship.rotation.y = 0.6 + k * 0.3;
        if (!calm && this.played && this.puffs.length < 280) for (const x of [-3, 3]) this.puffs.push({ x: this.ship.position.x + x, y: this.ship.position.y - 0.6, z: this.ship.position.z + (Math.random() - 0.5) * 8, born: this.now, size: 2 });
      }
    }
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Remembers positions before a tick, so frames can glide between ticks. */
  beforeStep(w: World) {
    this.rails.before(w);
    for (const d of w.drones) {
      const v = this.drones.get(d.id);
      if (v) { v.px = d.x; v.py = d.y; }
    }
    for (const b of w.belts) for (const i of b.items) this.itemAt.set(i, this.itemSpot(w, b, i));
    for (const e of w.enemies) {
      const v = this.bugViews.get(e.id);
      if (v) { v.px = e.x; v.py = e.y; }
    }
  }

  private jolt = { force: 0, born: 0, half: 0.1 };
  /** The ground shakes: `force` is the share of the view it moves by, for something right in the middle of it. */
  shake(x: number, y: number, force: number, half: number) {
    if (this.still.matches) return;
    if (this.lead) { this.lead.shake(this.lead.target.x + x - this.target.x, this.lead.target.y + y - this.target.y, force, half); return; }
    const v = this.toView(x - this.target.x, y - this.target.y), d = Math.hypot(v.x, v.y) / (this.distance * 0.6), f = force / (1 + d * d);
    // A small blast never cuts a big one short.
    if (f > 0.0004 && f > this.jolt.force * 0.5 ** ((performance.now() / 1000 - this.jolt.born) / this.jolt.half)) this.jolt = { force: f, born: performance.now() / 1000, half };
  }
  private shiver() {
    const t = performance.now() / 1000 - this.jolt.born, f = this.jolt.force * 0.5 ** (t / this.jolt.half);
    return f < 0.0002 || t < 0 ? null : { x: Math.sin(t * 71) * f, y: Math.sin(t * 57 + 1.3) * f };
  }

  placeCamera(size: number) {
    if (this.lead) {
      const l = this.lead;
      this.distance = l.distance; this.yaw = l.yaw; this.tilt = l.tilt;
      this.target.copy(l.target).sub(this.off);
      this.camera.projectionMatrix.copy(l.camera.projectionMatrix);
      this.camera.projectionMatrixInverse.copy(l.camera.projectionMatrixInverse);
    } else {
      const b = this.bounds ?? { x0: 0, y0: 0, x1: size, y1: size };
      this.distance = Math.min((this.high ? 105 : this.land ? 150 : 75) * (this.bounds ? 2.6 : 1), Math.max(12, this.distance));
      this.moveSun();
      this.target.x = Math.min(b.x1, Math.max(b.x0, this.target.x));
      this.target.y = Math.min(b.y1, Math.max(b.y0, this.target.y));
    }
    const back = Math.sin(this.tilt) * this.distance;
    this.camera.position.set(this.target.x + Math.sin(this.yaw) * back, Math.cos(this.tilt) * this.distance, this.target.y + Math.cos(this.yaw) * back);
    this.camera.lookAt(this.target.x, 0, this.target.y);
    const s = (this.lead ?? this).shiver();
    if (s) { this.camera.translateX(s.x * this.distance); this.camera.translateY(s.y * this.distance); }
    this.camera.updateMatrixWorld();
    inkWidth.value = Math.min(0.042, this.distance * 0.0011);
  }

  /** Whether any of this map is in the picture. */
  get seen(): boolean {
    this.placeCamera(this.size);
    const n = this.size;
    return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse))
      .intersectsBox(new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(n + 1, 4, n + 1)));
  }
  private sun!: THREE.DirectionalLight;
  private sunAt = '';
  /** On a wide map the shadows are only worked out around the view, in jumps, so that their edges don't crawl. */
  private moveSun() {
    if (!this.land) return;
    const half = this.distance < 48 ? 40 : this.distance < 90 ? 64 : 96, x = Math.round(this.target.x / 8) * 8, z = Math.round(this.target.y / 8) * 8, key = `${half},${x},${z}`;
    if (key === this.sunAt) return;
    this.sunAt = key;
    const far = half > 40 ? 1.8 : 1, cam = this.sun.shadow.camera;
    this.sun.position.set(x - 22 * far, 45 * far, z - 14 * far);
    this.sun.target.position.set(x, 0, z);
    Object.assign(cam, { left: -half, right: half, top: half, bottom: -half, far: half > 40 ? 230 : 110 });
    cam.updateProjectionMatrix();
  }

  /** Turns a screen direction (right, down) into a ground direction. */
  toGround(right: number, down: number) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return { x: right * c + down * s, y: down * c - right * s };
  }

  /** Turns a ground direction into a screen direction (right, down). */
  toView(x: number, y: number) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return { x: x * c - y * s, y: x * s + y * c };
  }

  private glowAt = new THREE.Matrix4();
  private glowColor = new THREE.Color();
  /** Adds a patch of light. `facing`: towards the camera instead of flat on the ground. */
  private glow(x: number, y: number, z: number, r: number, color: THREE.Color | string, bright: number, facing = false) {
    if (this.glows >= 900 || bright <= 0.01) return;
    const q = facing ? this.toCamera : FLAT;
    this.glowMesh.setMatrixAt(this.glows, this.glowAt.compose(GLOW_POS.set(x, y, z), q, GLOW_SIZE.set(r, r, r)));
    this.glowMesh.setColorAt(this.glows++, this.glowColor.set(color).multiplyScalar(bright));
  }
  private toCamera = new THREE.Quaternion();
  private lampAt = new THREE.Color();

  /** The lights of a building: warm windows while it works, plain ones while it waits, and none at all once it is switched off. */
  private drawLights(b: Building, v: BuildingView) {
    const lamps = LAMPS[b.type];
    if (!lamps || !b.done) return;
    const at = v.g.position, def = BUILDINGS[b.type], off = !!b.off || (b.paused && !b.timer), on = b.type === 'core' || b.type === 'bay' || b.timer > 0;
    if (!v.lit) {
      const lit = v.lit = { power: off ? 0 : on ? 1 : 0.45, pane: glossy(pane.clone()), shine: shine.clone(), body: glossy(solid.clone()) };
      lit.pane.emissive.set(lamps[0]);
      v.model.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        if (o.material === pane) o.material = lit.pane;
        else if (o.material === shine) o.material = lit.shine;
        else if (o.material === solid) o.material = lit.body;
      });
    }
    const { lit } = v, want = off ? 0 : on ? 1 : 0.45;
    // Lamps warm up and die down over a moment, with a flicker on the way.
    lit.power += Math.sign(want - lit.power) * Math.min(Math.abs(want - lit.power), this.frame * 1.6);
    const changing = Math.abs(want - lit.power) > 0.02 && !this.still.matches, flicker = changing && Math.sin(this.now * 47 + b.id) > 0.3 ? 0.55 : 1;
    const breath = on && !this.still.matches ? 0.9 + 0.1 * Math.sin(this.now * (b.type === 'smelter' ? 7 : 2.2) + b.id) * (b.type === 'smelter' ? 0.6 + 0.4 * Math.sin(this.now * 17) : 1) : 1;
    const inside = Math.max(0, (lit.power - 0.45) / 0.55) * flicker * breath;
    lit.pane.emissiveIntensity = inside * 0.95;
    // Daylight on the glass gives way to the light behind it.
    lit.pane.color.setScalar((0.22 + 0.78 * Math.min(1, lit.power / 0.45)) * (1 - 0.7 * inside));
    lit.shine.color.setScalar(0.1 + 0.9 * Math.min(1, lit.power / 0.45 * 0.6 + inside * 0.4) * flicker);
    lit.body.color.setScalar(0.52 + 0.48 * Math.min(1, lit.power / 0.45));
    const big = Math.max(def.w, def.h), k = inside * lamps[1];
    this.glow(at.x, at.y + 0.13, at.z, big * 0.95 + 0.7, lamps[0], k * 0.5);
    // The Gate is so wide that this one would be cut off by its own floor.
    if (b.type !== 'gate') this.glow(at.x, at.y + 1.1, at.z, big * 0.72, lamps[0], k * 0.11, true);
    if (off && this.standbys < 300) {
      // One red lamp on a dark building.
      const blink = this.still.matches ? 1 : 0.45 + 0.55 * Math.max(0, Math.sin(this.now * 2.6)), x = at.x + footprint(b).w * 0.5 - 0.28, z = at.z + footprint(b).h * 0.5 - 0.28;
      this.standby.setMatrixAt(this.standbys, this.glowAt.makeTranslation(x, at.y + 0.75, z));
      this.standby.setColorAt(this.standbys++, this.lampAt.set('#ff3040').multiplyScalar(0.4 + blink));
      this.glow(x, at.y + 0.75, z, 0.75, '#ff2030', blink * 0.95, true);
      this.glow(x, at.y + 0.13, z, 1.1, '#ff2030', blink * 0.45);
    }
  }

  private faces?: Partial<Record<EnemyType, string>>;
  /** A small picture of every creature, drawn once. */
  portraits(): Partial<Record<EnemyType, string>> {
    if (this.faces) return this.faces;
    const px = 168, gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), scene = new THREE.Scene();
    gl.setPixelRatio(1);
    gl.setSize(px, px, false);
    const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 20), sun = new THREE.DirectionalLight('#fff0dc', 2.8);
    cam.position.set(-1.6, 1.8, -2.3);
    cam.lookAt(0, 0.32, 0);
    sun.position.set(-2, 5, -3);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), M.bug);
    const edge = new THREE.Mesh(new THREE.BufferGeometry(), inkWalk);
    inkWidth.value = 0.014;
    scene.environment = surroundings(gl);
    scene.environmentIntensity = 0.6;
    scene.add(new THREE.HemisphereLight('#fff1fb', '#6b4470', 1.2), sun, mesh, edge);
    this.faces = {};
    for (const t of TYPES) {
      mesh.geometry = this.bugs[t].geometry.clone();
      edge.geometry = inkOf(mesh.geometry);
      gl.render(scene, cam);
      edge.geometry.dispose();
      this.faces[t] = gl.domElement.toDataURL();
      mesh.geometry.dispose();
    }
    gl.dispose();
    gl.forceContextLoss();
    return this.faces;
  }

  /** Shows the shots and deaths a tick produced. */
  effects(events: GameEvent[], clock: number) {
    // When the bullet lands that caused whatever comes next.
    let landing: number | null = null;
    for (const e of events) {
      if (e.type === 'shot') {
        landing = null;
        const v = this.buildings.get(e.turret);
        if (!v) continue;
        const p = v.g.position;
        v.aim = Math.atan2(p.x - e.x, p.z - e.y);
        const kind = BUILDINGS[v.type].turret!.kind, raise = Math.max(0, v.lift) + p.y, big = v.g.scale.x;
        const muzzle = (out: number) => new THREE.Vector3(p.x - Math.sin(v.aim) * out * big, (v.head?.position.y ?? 0.5) * big + raise, p.z - Math.cos(v.aim) * out * big);
        const low = this.ground(e.x, e.y), hit = new THREE.Vector3(e.x, low + 0.3, e.y);
        if (kind === 'gun' || kind === 'venom') {
          const heavy = v.type === 'heavy', from = muzzle(heavy ? 1.4 : 0.8), side = (this.barrel = -this.barrel) * 0.25 * big;
          // The two barrels of a heavy turret take turns.
          if (heavy) { from.x += Math.cos(v.aim) * side; from.z -= Math.sin(v.aim) * side; }
          const look = kind === 'venom' ? 'venom' : heavy ? 'heavy' : 'light';
          landing = clock + from.distanceTo(hit) / BULLET_SPEED[look];
          this.bullets.push({ from, to: hit, enemy: e.enemy, hp: e.hp, born: clock, lands: landing, kind: look, good: e.good });
          const bug = this.bugViews.get(e.enemy);
          if (bug) bug.coming++;
          // A flash at the mouth of the barrel for every single shot.
          this.spark(from, 0, 0, 0, kind === 'venom' ? HUE.toxic : HUE.hot, 0.07, 0);
        }
        if (kind === 'flame') {
          const from = muzzle(0.6), d = Math.hypot(e.x - from.x, e.y - from.z);
          for (let i = 0; i < 9; i++) {
            const a = v.aim + (Math.random() - 0.5) * 0.9, go = (Math.max(1.2, d) * (0.7 + Math.random() * 0.5)) / 0.4;
            this.spark(from, -Math.sin(a) * go, 0.3 + Math.random(), -Math.cos(a) * go, i % 3 ? HUE.fire : HUE.hot, 0.4, 2);
          }
        }
        if (kind === 'cannon') {
          const from = muzzle(1.2);
          from.y += 1.2;
          for (let i = 0; i < 18; i++) this.spark(from, (Math.random() - 0.5) * 5 - Math.sin(v.aim) * 3, 1 + Math.random() * 4, (Math.random() - 0.5) * 5 - Math.cos(v.aim) * 3, i % 3 ? HUE.fire : HUE.hot, 0.5);
          for (let i = 0; i < 6; i++) this.puffs.push({ x: from.x + Math.random() - 0.5, y: from.y + Math.random() * 0.5, z: from.z + Math.random() - 0.5, born: this.now, size: 1.6 });
        }
        if (kind === 'venom') {
          this.rings.push({ x: e.x, y: e.y, reach: EFFECTS.venom.splash, color: HUE.toxic, born: this.now });
        }
        if (kind === 'frost' || kind === 'beacon') this.rings.push({ x: p.x, y: p.z, reach: v.reach, color: kind === 'frost' ? HUE.ice : HUE.mark, born: this.now });
        if (kind === 'laser') this.beams.push({ from: muzzle(1), to: new THREE.Vector3(e.x, low + 0.35, e.y), width: 0.16, color: HUE.laser, born: this.now, life: 0.14 });
        if (kind === 'rail') {
          const to = new THREE.Vector3(e.x, low + 0.35, e.y);
          this.beams.push({ from: muzzle(1.6), to, width: 0.5, color: HUE.rail, born: this.now, life: 0.35 }, { from: muzzle(1.6), to, width: 0.16, color: HUE.hot, born: this.now, life: 0.5 });
        }
        if (kind === 'arc') {
          let from = new THREE.Vector3(p.x, 1.25 * big + raise, p.z);
          for (const h of e.hits ?? []) {
            const to = new THREE.Vector3(h.x, this.ground(h.x, h.y) + 0.35, h.y);
            // Each jump is drawn as a few crooked pieces.
            let last = from;
            for (let k = 1; k <= 4; k++) {
              const next = from.clone().lerp(to, k / 4);
              if (k < 4) next.add(new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(0.6));
              this.beams.push({ from: last, to: next, width: 0.07, color: HUE.arc, born: this.now, life: 0.22 });
              last = next;
            }
            from = to;
          }
        }
      }
      if (e.type === 'spit') {
        const from = new THREE.Vector3(e.fromX, this.ground(e.fromX, e.fromY) + 0.8, e.fromY), to = new THREE.Vector3(e.x, this.ground(e.x, e.y) + 0.5, e.y), mid = from.clone().lerp(to, 0.5);
        mid.y += 1.75;
        this.beams.push({ from, to: mid, width: 0.1, color: HUE.acid, born: this.now, life: 0.3 }, { from: mid, to, width: 0.1, color: HUE.acid, born: this.now, life: 0.3 });
        for (let i = 0; i < 5; i++) this.spark({ x: e.x, y: to.y + 0.1, z: e.y }, (Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3, HUE.acid, 0.4);
      }
      if (e.type === 'ported') {
        // It is simply there: no sliding across the map.
        const v = this.bugViews.get(e.id);
        if (v) { v.px = v.x = e.toX; v.py = v.y = e.toY; }
        const color = new THREE.Color(PORTALS[e.pair]);
        for (const [x, y] of [[e.x, e.y], [e.toX, e.toY]]) {
          this.rings.push({ x, y, reach: 1.7, color, born: this.now });
          for (let i = 0; i < 6; i++) this.spark({ x, y: 0.3, z: y }, Math.random() * 2 - 1, 2 + Math.random() * 2, Math.random() * 2 - 1, color, 0.45);
        }
      }
      if (e.type === 'blast') {
        if (e.kind === 'warhead') this.shake(e.x, e.y, 0.02, 0.28); else if (e.kind === 'shell') this.shake(e.x, e.y, 0.0045, 0.1);
        if (e.kind === 'warhead') {
          const low = this.ground(e.x, e.y);
          for (const [k, c] of [[0.6, HUE.hot], [1, HUE.fire], [1.5, HUE.ember]] as const) this.rings.push({ x: e.x, y: e.y, reach: e.reach * k, color: c, born: this.now });
          for (let i = 0; i < 46; i++) { const a = Math.random() * 6.28, go = e.reach * (0.5 + Math.random() * 1.6); this.spark({ x: e.x, y: low + 0.4, z: e.y }, Math.cos(a) * go, 3 + Math.random() * 6, Math.sin(a) * go, i % 3 ? HUE.fire : HUE.hot, 0.9); }
          for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28, d = Math.random() * e.reach * 0.6; this.puffs.push({ x: e.x + Math.cos(a) * d, y: low + 0.5 + Math.random(), z: e.y + Math.sin(a) * d, born: this.now, size: 2 + Math.random() * 1.5 }); }
          continue;
        }
        const color = e.kind === 'shell' ? HUE.fire : e.kind === 'goo' ? HUE.acid : HUE.toxic;
        this.rings.push({ x: e.x, y: e.y, reach: e.reach, color, born: this.now });
        for (let i = 0; i < 16; i++) {
          const a = Math.random() * 6.28, go = e.reach * (0.8 + Math.random() * 1.4);
          this.spark({ x: e.x, y: this.ground(e.x, e.y) + 0.3, z: e.y }, Math.cos(a) * go, 1.5 + Math.random() * 3, Math.sin(a) * go, i % 3 ? color : HUE.hot, 0.55);
        }
      }
      if (e.type === 'killed') {
        if (e.back) this.pops.push({ id: e.id, type: e.enemy, x: e.x, y: e.y, at: landing ?? clock });
        else if (landing !== null) this.dying.set(e.id, { type: e.enemy, x: e.x, y: e.y, at: landing });
        else this.burst(e.enemy, e.x, e.y);
      }
      if (e.type === 'raised' || e.type === 'stage' || e.type === 'charging') {
        const v = this.buildings.get(e.id);
        if (v) {
          const { x, y, z } = v.g.position;
          this.rings.push({ x, y: z, reach: BUILDINGS[v.type].w * 0.95, color: HUE.hot, born: this.now });
          for (let i = 0; i < 22; i++) { const a = Math.random() * 6.28, s = 1.5 + Math.random() * 2; this.spark({ x, y: y + 0.6, z }, Math.cos(a) * s, 2 + Math.random() * 3, Math.sin(a) * s, HUE.hot, 0.7); }
        }
      }
      if (e.type === 'destroyed' || e.type === 'belt-cut') {
        const n = e.type === 'destroyed' ? 24 : 7;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * 6.28, s = 1 + Math.random() * 2.5;
          this.spark({ x: e.x, y: this.ground(e.x, e.y) + 0.4, z: e.y }, Math.cos(a) * s, 2 + Math.random() * 3, Math.sin(a) * s, HUE.bug);
        }
      }
    }
  }
  private barrel = 1;
  private burst(type: EnemyType, x: number, y: number) {
    const color = new THREE.Color(BLOOD[type]), low = this.ground(x, y);
    if (type === 'nest') this.rings.push({ x, y, reach: 5, color, born: this.now });
    for (let i = 0; i < (type === 'nest' ? 90 : 7); i++) {
      const a = Math.random() * 6.28, s = (1 + Math.random() * 2.5) * (type === 'nest' ? 2 : 1);
      this.spark({ x, y: low + 0.4, z: y }, Math.cos(a) * s, 2 + Math.random() * 3, Math.sin(a) * s, color, type === 'nest' ? 1.2 : 0.6);
    }
    this.onDeath(x, y);
  }
  /** Moves bullets along, and deals with the ones that arrive. */
  private flyBullets() {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3(), along = new THREE.Vector3(1, 0, 0), clock = this.playedTo;
    let n = 0;
    this.bullets = this.bullets.filter((b) => {
      const v = this.bugViews.get(b.enemy);
      // It follows its target, which keeps walking.
      if (v) b.to.set(v.x, (v.up ?? 0) + 0.3, v.y);
      if (clock >= b.lands) {
        if (v) { v.coming--; v.hp = Math.min(v.hp, b.hp); v.hit = this.now; }
        for (let i = 0; i < (b.kind === 'heavy' ? 3 : 1); i++) this.spark({ x: b.to.x, y: b.to.y + 0.1, z: b.to.z }, (Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3, b.kind === 'venom' ? HUE.toxic : HUE.hot, 0.18);
        this.onHit(b.to.x, b.to.z);
        return false;
      }
      if (n < 1200) {
        const [long, wide] = BULLET_LOOK[b.kind], t = Math.max(0, (clock - b.born) / (b.lands - b.born));
        q.setFromUnitVectors(along, size.subVectors(b.to, b.from).normalize());
        const tone = b.kind === 'venom' ? HUE.toxic : b.good ? ROUND.ammo : ROUND.raw;
        this.bulletMesh.setColorAt(n, tone);
        this.bulletMesh.setMatrixAt(n++, m4.compose(at.lerpVectors(b.from, b.to, t), q, size.set(long, wide, wide)));
        // It lights the ground it passes over.
        this.glow(at.x, this.ground(at.x, at.z) + 0.06, at.z, b.kind === 'heavy' ? 1 : 0.65, tone, 0.3);
      }
      return true;
    });
    this.bulletMesh.count = n;
    this.bulletMesh.instanceMatrix.needsUpdate = true;
    if (this.bulletMesh.instanceColor) this.bulletMesh.instanceColor.needsUpdate = true;
    let shown = 0;
    this.pops = this.pops.filter((d) => {
      if (clock < d.at) return true;
      const v = this.bugViews.get(d.id);
      if (v) { v.pop = this.now; v.hp = Infinity; }
      // Enough is enough when a whole crowd bursts at once.
      if (++shown > 12) return false;
      const x = v?.x ?? d.x, y = v?.y ?? d.y;
      this.burst(d.type, x, y);
      this.rings.push({ x, y, reach: 0.7 + ENEMIES[d.type].size * 0.5, color: new THREE.Color(BLOOD[d.type]), born: this.now });
      return false;
    });
    for (const [id, d] of this.dying) if (clock >= d.at) { this.dying.delete(id); this.bugViews.delete(id); this.burst(d.type, d.x, d.y); }
  }

  private spark(p: { x: number; y: number; z: number }, vx: number, vy: number, vz: number, color: THREE.Color, life = 0.6, fall = 7) {
    if (this.sparks.length < 600) this.sparks.push({ x: p.x, y: p.y, z: p.z, vx, vy, vz, born: this.now, color, life, fall });
  }

  /** Point on the ground under a screen position. */
  groundAt(sx: number, sy: number): { x: number; y: number } {
    this.ray.setFromCamera(new THREE.Vector2((sx / innerWidth) * 2 - 1, 1 - (sy / innerHeight) * 2), this.camera);
    const p = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3()) ?? new THREE.Vector3();
    return { x: p.x, y: p.z };
  }

  /** High ground of a tower defense map, one entry per tile. */
  private high: Uint8Array | null = null;
  /** Turrets are drawn larger in tower defense, to fill their pad. */
  private grown(b: { type: BuildingType }) { return this.high && b.type !== 'core' && b.type !== 'block' ? (BUILDINGS[b.type].w > 1 ? 1.45 : 2.2) : 1; }
  /** The creature whose figures are on show. */
  watched: number | null = null;
  /** The basin of tower defense: turrets and walls stand on the ground. */
  private maze = false;
  private walls = new THREE.Group();
  private wallKey = '';
  private wayMesh = new THREE.InstancedMesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0.45, 0, 0, -0.25, 0, -0.55, 0, 0, 0, 0.45, 0, 0, 0, 0, 0, -0.25, 0, 0.55], 3)), new THREE.MeshBasicMaterial({ color: '#ffe3b0', side: THREE.DoubleSide, transparent: true, opacity: 0.6, depthWrite: false }), 2000);
  /** The turning part of each portal. */
  private doors: THREE.Object3D[] = [];
  private wayKey = '';
  /** Walls are drawn all at once, since there can be hundreds, and arrows show the way creatures will take. */
  private drawMaze(w: World, ghost: Ghost | null) {
    this.wayMesh.visible = this.maze;
    if (!this.maze) return;
    const rev = w.siege!.maze!.rev, m4 = new THREE.Matrix4();
    if (this.wallKey !== `${rev}`) {
      this.wallKey = `${rev}`;
      this.walls.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
      this.walls.clear();
      const at = w.buildings.filter((b) => b.type === 'block').map((b) => centre(b));
      if (at.length) for (const part of modelOf('block').children as THREE.Mesh[]) {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, at.length);
        at.forEach((c, k) => mesh.setMatrixAt(k, m4.makeTranslation(c.x, 0, c.y)));
        mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = part.castShadow;
        this.walls.add(mesh);
      }
    }
    if (!this.doors.length) (w.siege!.maze!.portals ?? []).forEach((pair, k) => pair.forEach((cell) => {
      const g = new THREE.Group(), c = middleOf(cell), glow = new THREE.MeshBasicMaterial({ color: PORTALS[k] }), swirl = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(PORTALS[k]).multiplyScalar(0.22) }));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.13, 8, 36).rotateX(Math.PI / 2), glow);
      disc.position.y = 0.05;
      ring.position.y = 0.12;
      for (let a = 0; a < 3; a++) {
        // An arm that winds in towards the middle.
        const pts = Array.from({ length: 14 }, (_, i) => { const t = i / 13, r = 1.05 * (1 - t) + 0.08, turn = a * 2.094 + t * 3.6; return new THREE.Vector3(Math.cos(turn) * r, 0.09, Math.sin(turn) * r); });
        swirl.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.06, 5), glow));
      }
      g.add(disc, ring, swirl);
      g.position.set(c.x, 0, c.y);
      this.map.add(g);
      this.doors.push(swirl);
    }));
    if (!this.still.matches) for (const d of this.doors) d.rotation.y = this.now * 1.6;
    (w.siege!.maze!.portals ?? []).forEach((pair, k) => pair.forEach((cell) => { const c = middleOf(cell); this.glow(c.x, 0.07, c.y, 2.5, PORTALS[k], 0.55 + (this.still.matches ? 0 : 0.12 * Math.sin(this.now * 2.4 + k))); }));
    // With something in hand, the arrows already show the way around it.
    const c = ghost && centre(ghost), also = ghost?.ok && c && !wallAt(w, cellAt(c.x, c.y)) ? cellAt(c.x, c.y) : -1, key = `${w.seed},${rev},${also}`;
    if (key === this.wayKey) return;
    this.wayKey = key;
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    let k = 0;
    for (const way of stretches(w, also).map((l) => l.map(middleOf))) way.slice(1).forEach((b, i) => {
      const a = way[i], turn = q.setFromAxisAngle(up, -Math.atan2(b.y - a.y, b.x - a.x));
      for (const t of [0.25, 0.75]) if (k < 2000) this.wayMesh.setMatrixAt(k++, m4.compose(new THREE.Vector3(a.x + (b.x - a.x) * t, 0.07, a.y + (b.y - a.y) * t), turn, one));
    });
    this.wayMesh.count = k;
    this.wayMesh.instanceMatrix.needsUpdate = true;
  }
  private rise(b: { type: BuildingType; x: number; y: number }) { return this.land ? this.ground(b.x, b.y) : this.high && !this.maze && b.type !== 'core' ? RISE : 0; }
  /** The high ground of a wide map, one entry per tile, and how high the ground is at a point on one. */
  private land: number[] | null = null;
  private size = 64;
  private vents: THREE.Mesh[] = [];
  ground(x: number, y: number) { return this.land?.[Math.floor(y) * this.size + Math.floor(x)] ? RISE : 0; }
  private up = new THREE.Plane(new THREE.Vector3(0, 1, 0), -RISE);
  /** The place under a screen position, on top of high ground where there is some. `top`: as if it were high everywhere. */
  spotAt(sx: number, sy: number, top = false): { x: number; y: number } {
    const low = this.groundAt(sx, sy), high = this.high ?? this.land;
    if (!high || this.maze) return low;
    const p = this.ray.ray.intersectPlane(this.up, new THREE.Vector3());
    if (!p) return low;
    const n = this.size, x = Math.floor(p.x), y = Math.floor(p.z);
    return (top && this.high) || (x >= 0 && y >= 0 && x < n && y < n && high[y * n + x]) ? { x: p.x, y: p.z } : low;
  }

  toScreen(x: number, y: number, height = 0): { x: number; y: number } {
    const v = new THREE.Vector3(x, height, y).project(this.camera);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
  }

  droneOnScreen(d: Drone) {
    const v = this.drones.get(d.id);
    return this.toScreen(v?.x ?? d.x, v?.y ?? d.y, v?.h ?? HOVER);
  }

  draw(w: World, alpha: number, time: number, selected: Set<number>, selectedBuilding: number | null, ghost: Ghost | null, plan: { tile: number; dir: Dir }[] | null, planOk: boolean, selectedBelt: number | null,
    wall: { points: number[]; ok: boolean } | null, area: Area | null, rail: { tiles: number[]; ok: boolean; part?: boolean; open?: boolean } | null, zone?: number | null) {
    this.drawNets(w, zone);
    this.drawAuras(w);
    const inHand = !!ghost;
    if (ghost?.unseen) ghost = null;
    this.frame = Math.min(0.1, Math.max(0, time - this.now));
    this.now = time;
    const clock = (w.tick + alpha) / TICKS_PER_SECOND;
    this.played = Math.min(0.4, Math.max(0, clock - this.playedTo));
    this.playedTo = clock;
    this.placeCamera(w.size);
    // From high up, drones need a bolder line to be seen.
    boldWidth.value = Math.max(0.045, Math.min(0.07, this.distance * 0.0016));
    this.toCamera.setFromUnitVectors(FACE.set(0, 1, 0), GLOW_POS.set(Math.sin(this.yaw) * Math.sin(this.tilt), Math.cos(this.tilt), Math.cos(this.yaw) * Math.sin(this.tilt)));
    this.drawRocks(w);
    this.drawOre(w);
    this.drawStory(w);
    this.drawDecor(w);
    this.drawVents(w);
    this.drawBelts(w, alpha, plan, planOk);
    this.rails.draw(w, alpha, rail, (x, y, z) => this.glow(x, y, z, 1.5, '#7fd0ff', 0.5));
    this.drawShields(w, wall);
    this.drawArea(w, area);
    this.flyBullets();
    this.drawBugs(w, alpha);
    this.drawEffects(w, alpha);
    for (const b of w.buildings) if (b.type !== 'block') this.drawBuilding(w, b);
    this.drawMaze(w, ghost);
    for (const [id, v] of this.buildings) {
      if (!getBuilding(w, id)) { this.things.remove(v.g); this.buildings.delete(id); }
    }
    const lines: number[] = [];
    for (const d of w.drones) this.drawDrone(w, d, alpha, time, selected.has(d.id), lines);
    this.drawWorkers(w, selectedBuilding);
    const weld: number[] = [];
    for (const d of w.drones) {
      const v = this.drones.get(d.id);
      if (d.status !== 'repairing' || !v) continue;
      // Flickers around the spot under the drone.
      for (let k = 0; k < 3; k++) {
        const a = this.still.matches ? k * 2 : this.now * 9 + k * 2.1 + d.id;
        weld.push(v.x, v.h - 0.1, v.y, v.x + Math.cos(a) * 0.35, 0.55, v.y + Math.sin(a * 1.3) * 0.35);
      }
    }
    this.welds.geometry.dispose();
    this.welds.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(weld, 3));
    this.routes.geometry.dispose();
    this.routes.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));

    (this.grid.material as THREE.LineBasicMaterial).opacity = inHand || plan || wall || area || rail ? (w.siege ? 1 : 0.5) : w.siege ? 0.35 : 0.16;
    for (const g of this.ghosts.values()) g.visible = false;
    if (ghost) {
      let g = this.ghosts.get(ghost.type);
      if (!g) { g = modelOf(ghost.type); this.ghosts.set(ghost.type, g); this.things.add(g); }
      const c = centre(ghost);
      g.visible = true;
      const { w: gw, h: gh } = footprint(ghost);
      const over = w.belts.some((t) => { const x = (t.tile % w.size) - ghost.x, y = Math.floor(t.tile / w.size) - ghost.y; return x >= 0 && y >= 0 && x < gw && y < gh; });
      g.position.set(c.x, over && passesUnder(ghost.type) ? LIFT : 0.03 + this.rise(ghost), c.y);
      g.rotation.y = ghost.turned ? Math.PI / 2 : 0;
      g.scale.setScalar(this.grown(ghost));
      this.paint(g, ghost.ok ? M.ghostOk : M.ghostBad);
      // A depot shows its ore colour in solid, so blue and red cannot be confused.
      if (ghost.ok && ghost.type === 'depot') {
        g.traverse((o) => { if (o instanceof THREE.Mesh && (o.name === 'fill' || o.name === 'sign')) o.material = M[ghost.holds]; });
      }
    }
    const sel = selectedBuilding === null ? undefined : getBuilding(w, selectedBuilding);
    const onBelt = !ghost && !sel && selectedBelt !== null;
    this.outline.visible = !!(ghost || sel || onBelt);
    if (onBelt) {
      this.outline.position.set((selectedBelt % w.size) + 0.5, deckAt(w, selectedBelt) ? 0.75 : 0.25, Math.floor(selectedBelt / w.size) + 0.5);
      this.outline.scale.set(1.05, 1, 1.05);
    }
    const foe = ghost || sel || this.watched === null ? undefined : w.enemies.find((e) => e.id === this.watched), seen = foe && this.bugViews.get(foe.id);
    if (foe) {
      const s = ENEMIES[foe.type ?? 'crawler'].size + 0.5;
      this.outline.visible = true;
      this.outline.position.set(seen ? seen.px + (seen.x - seen.px) * alpha : foe.x, (seen?.up ?? 0) + 0.12, seen ? seen.py + (seen.y - seen.py) * alpha : foe.y);
      this.outline.scale.set(s, 1, s);
    }
    const o = ghost ?? sel;
    const mast = ghost?.type === 'net';
    this.range.visible = !!o && (!!BUILDINGS[o.type].turret || mast);
    if (o) {
      const c = centre(o), def = BUILDINGS[o.type];
      if (def.turret || mast) {
        this.range.position.set(c.x, 0.06 + (this.land ? this.rise(o) : 0), c.y);
        this.range.scale.setScalar(mast ? reachOf(w, o) : reach(w, o));
      }
      this.outline.position.set(c.x, 0.05 + this.rise(o), c.y);
      if (w.siege && fillsPad(o.type)) this.outline.scale.set(PAD, 1, PAD);
      else { const d = footprint(o); this.outline.scale.set(d.w + 0.15, 1, d.h + 0.15); }
    }
    for (const [m, n] of [[this.glowMesh, this.glows], [this.standby, this.standbys]] as const) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.glows = this.standbys = 0;
    this.gl.autoClear = !this.lead;
    this.gl.render(this.scene, this.camera);
    this.gl.autoClear = true;
  }

  /** The edges of the drone networks, shown while they matter. The one that `zone` names stands out. */
  private nets = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide }));
  private netKey = '';
  /** The ground that each nest guards: a pulsing circle, inside which no verdanite can be mined. */
  private auras = new Map<number, THREE.Mesh>();
  private auraLook = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    uniforms: { time: { value: 0 } },
    vertexShader: 'attribute float far; varying float r; void main() { r = far; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    // `r` is the distance in tiles. Waves run outward and fade in from the nest, and the rim is always there.
    fragmentShader: `uniform float time; varying float r;
      void main() {
        float w = fract(r / 4.7 - time * 0.22), wave = smoothstep(0.55, 1.0, w) * smoothstep(1.0, 0.94, w) * smoothstep(1.5, 5.0, r);
        float rim = smoothstep(${(NEST.wakes - 0.28).toFixed(2)}, ${(NEST.wakes - 0.16).toFixed(2)}, r), glow = smoothstep(${(NEST.wakes - 4).toFixed(1)}, ${NEST.wakes.toFixed(1)}, r);
        gl_FragColor = vec4(mix(vec3(0.95, 0.16, 0.62), vec3(1.0, 0.52, 0.86), rim), max(rim * 0.9, 0.13 + glow * 0.16 + wave * 0.24));
        #include <colorspace_fragment>
      }`,
  });
  private drawAuras(w: World) {
    this.auraLook.uniforms.time.value = this.still.matches ? 0 : this.now % 10000;
    const nests = w.nests ? w.enemies.filter((e) => e.type === 'nest' && e.hp > 0) : [];
    for (const [id, m] of this.auras) if (!nests.some((e) => e.id === id)) { m.geometry.dispose(); m.removeFromParent(); this.auras.delete(id); }
    for (const e of nests) {
      if (this.auras.has(e.id)) continue;
      // Follows the ground, which is not flat everywhere.
      const rings = NEST.wakes * 2, turns = 72, p: number[] = [], far: number[] = [], index: number[] = [];
      for (let i = 0; i <= rings; i++) for (let k = 0; k <= turns; k++) {
        const r = (i / rings) * NEST.wakes, a = (k / turns) * Math.PI * 2, x = e.x + Math.cos(a) * r, y = e.y + Math.sin(a) * r;
        p.push(x, this.ground(x, y) + 0.05, y);
        far.push(r);
        if (i && k) { const n = turns + 1, d = i * n + k; index.push(d, d - 1, d - n, d - 1, d - n - 1, d - n); }
      }
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)).setAttribute('far', new THREE.Float32BufferAttribute(far, 1));
      geo.setIndex(index);
      const m = new THREE.Mesh(geo, this.auraLook);
      m.renderOrder = 1;
      this.auras.set(e.id, m);
      this.map.add(m);
    }
  }

  private drawNets(w: World, zone: number | null | undefined) {
    const all = zone === undefined ? [] : zones(w), key = all.map((z) => [z.id, z.x, z.y, z.reach]).join() + `:${zone}`;
    this.nets.visible = all.length > 0;
    if (!all.length || key === this.netKey) return;
    this.netKey = key;
    const p: number[] = [], c: number[] = [], paint = new THREE.Color();
    const strip = (x0: number, y0: number, x1: number, y1: number, on: boolean) => {
      const len = Math.hypot(x1 - x0, y1 - y0), wide = on ? 0.16 : 0.1, nx = (-(y1 - y0) / len) * wide, ny = ((x1 - x0) / len) * wide;
      const h0 = this.ground(x0, y0) + 0.08, h1 = this.ground(x1, y1) + 0.08;
      p.push(x0 - nx, h0, y0 - ny, x1 - nx, h1, y1 - ny, x1 + nx, h1, y1 + ny, x0 - nx, h0, y0 - ny, x1 + nx, h1, y1 + ny, x0 + nx, h0, y0 + ny);
      paint.set(on ? '#7fe9ff' : '#cfc4ff');
      for (let k = 0; k < 6; k++) c.push(paint.r, paint.g, paint.b);
    };
    const pick = (id: number) => zone === null || id === zone;
    for (const z of all) {
      const n = Math.round(z.reach * 8);
      for (let k = 0; k < n; k++) {
        // Dashes. Every circle is drawn whole, so that it shows where they overlap.
        if (!pick(z.id) && k % 4 > 1) continue;
        const a = (k / n) * Math.PI * 2, b = ((k + 1) / n) * Math.PI * 2, r = z.reach;
        strip(z.x + Math.cos(a) * r, z.y + Math.sin(a) * r, z.x + Math.cos(b) * r, z.y + Math.sin(b) * r, pick(z.id));
      }
    }
    this.nets.geometry.dispose();
    this.nets.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)).setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  }

  private paint(g: THREE.Group, m: THREE.Material) {
    // First only the depth, so that a see-through model shows its outside and not everything inside it.
    const parts: THREE.Mesh[] = [];
    g.traverse((o) => { if (o instanceof THREE.Mesh && o.name !== 'ink' && o.name !== 'depth') parts.push(o); });
    if (!g.getObjectByName('depth')) for (const p of parts) {
      const d = new THREE.Mesh(p.geometry, M.depth);
      d.name = 'depth';
      d.renderOrder = 1;
      p.add(d);
    }
    g.traverse((o) => { if (o instanceof THREE.Mesh && o.name !== 'depth') { if (o.name === 'ink') o.renderOrder = 2; else o.material = m; o.castShadow = o.receiveShadow = false; } });
  }

  /** Where an item sits: in from one side to the middle, then out toward the belt's direction. */
  /** Where on its belt an item is, and how high up if that is a bridge or a ramp. */
  private itemSpot(w: World, b: Belt, i: BeltItem, dir = b.dir) {
    const x = (b.tile % w.size) + 0.5, y = Math.floor(b.tile / w.size) + 0.5, t = i.at;
    const d = t < 0.5 ? i.from : i.to ?? dir, k = Math.abs(t - 0.5);
    const side = this.slopes.get(b)?.includes(d);
    return { x: x + DX[d] * k, y: y + DY[d] * k, h: b.up ? (side ? SPAN.top : deckHeight(k)) : side ? rampHeight(k) : 0 };
  }

  private drawBelts(w: World, alpha: number, plan: { tile: number; dir: Dir; up?: boolean }[] | null, planOk: boolean) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const spot = (tile: number) => at.set((tile % w.size) + 0.5, 0, Math.floor(tile / w.size) + 0.5);
    const facing = (d: Dir) => q.setFromAxisAngle(up, -d * Math.PI / 2);
    // Things on a slope lean with it.
    const lean = new THREE.Quaternion(), side = new THREE.Vector3(0, 0, 1);
    const leaning = (b: Belt, t: number, from: Dir, dir: Dir) => {
      facing(t < 0.5 ? opposite(from) : dir);
      if (!this.slopes.has(b) && !b.up) return q;
      const at = (s: number) => this.itemSpot(w, b, { res: 'blue', at: s, from }, dir).h, a = Math.max(0, t - 0.04), z = Math.min(1, t + 0.04);
      return q.multiply(lean.setFromAxisAngle(side, Math.atan2(at(z) - at(a), z - a)));
    };
    const key = `${w.beltRev}:${w.belts.length}`;
    if (key !== this.beltKey) {
      this.beltKey = key;
      let s = 0, c = 0, x = 0, y = 0, ends = 0;
      const cap = (b: { tile: number }, d: Dir) => {
        const tx = (b.tile % w.size) + DX[d], ty = Math.floor(b.tile / w.size) + DY[d];
        if (tx >= 0 && ty >= 0 && tx < w.size && ty < w.size && beltAt(w, ty * w.size + tx)) return;
        if (ends < MAX_BELTS) this.beltCap.setMatrixAt(ends++, m4.compose(spot(b.tile), facing(d), one));
      };
      const count = [0, 0, 0];
      this.slopes = new Map();
      for (const b of w.belts) {
        const sides = rises(w, b);
        if (sides.length) this.slopes.set(b, sides);
        for (const d of b.up ? [b.dir, opposite(b.dir)] : sides) {
          const k = !b.up ? 0 : sides.includes(d) ? 2 : 1;
          if (count[k] < MAX_BELTS) this.beltRises[k].setMatrixAt(count[k]++, m4.compose(spot(b.tile), facing(d), one));
        }
      }
      this.beltRises.forEach((m, k) => { m.count = count[k]; m.instanceMatrix.needsUpdate = true; });
      for (const b of w.belts) {
        if (b.up) continue;
        const side = inlet(w, b);
        if (!b.split) { cap(b, b.dir); cap(b, side); }
        if (b.split) { this.beltSplit.setMatrixAt(x++, m4.compose(spot(b.tile), facing(0), one)); continue; }
        if (merges(w, b)) { this.beltMerge.setMatrixAt(y++, m4.compose(spot(b.tile), facing(0), one)); continue; }
        if (side === opposite(b.dir)) this.beltStraight.setMatrixAt(s++, m4.compose(spot(b.tile), facing(b.dir), one));
        else {
          // The corner piece joins +x and +z. Turn it so those two sides are the way in and the way out.
          const turn = ((side + 1) % 4 === b.dir ? side : b.dir) as Dir;
          this.beltCorner.setMatrixAt(c++, m4.compose(spot(b.tile), facing(turn), one));
        }
      }
      this.beltStraight.count = s;
      this.beltCorner.count = c;
      this.beltCap.count = ends;
      this.beltCap.instanceMatrix.needsUpdate = true;
      this.beltMerge.count = y;
      this.beltMerge.instanceMatrix.needsUpdate = true;
      this.beltSplit.count = x;
      this.beltSplit.instanceMatrix.needsUpdate = true;
      this.beltStraight.instanceMatrix.needsUpdate = this.beltCorner.instanceMatrix.needsUpdate = true;
    }
    // Arrows slide along with the belt while the game runs.
    const phase = this.still.matches ? 0.5 : (((w.tick + alpha) / 20) * 2 * bonus(w).belt) % 1;
    let k = 0;
    const arrow = (b: Belt, dir: Dir, from: Dir, t: number) => {
      if (k >= MAX_BELTS * 2) return;
      const p = this.itemSpot(w, b, { res: 'blue', at: t, from }, dir);
      this.beltArrow.setMatrixAt(k++, m4.compose(at.set(p.x, 0.02 + p.h, p.y), leaning(b, t, from, dir), one));
    };
    for (const b of w.belts) {
      // A splitter shows one arrow for each way out.
      if (b.split) for (const d of waysOut(b)) arrow(b, d, opposite(d), 0.8);
      else if (merges(w, b)) arrow(b, b.dir, opposite(b.dir), 0.8);
      else arrow(b, b.dir, inlet(w, b), phase);
    }
    this.beltArrow.count = k;
    let lines = 0;
    for (const b of w.belts) {
      if (b.split || merges(w, b)) continue;
      const from = inlet(w, b);
      for (const t of [(phase + 0.33) % 1, (phase + 0.67) % 1]) {
        const p = this.itemSpot(w, b, { res: 'blue', at: t, from });
        this.beltSlats.setMatrixAt(lines++, m4.compose(at.set(p.x, BED + 0.006 + p.h, p.y), leaning(b, t, from, b.dir), one));
      }
    }
    this.beltSlats.count = lines;
    this.beltSlats.instanceMatrix.needsUpdate = true;
    this.beltArrow.instanceMatrix.needsUpdate = true;

    const n = amounts();
    q.identity();
    for (const b of w.belts) for (const i of b.items) {
      if (n[i.res] >= MAX_ITEMS) continue;
      const now = this.itemSpot(w, b, i), was = this.itemAt.get(i) ?? now;
      this.items[i.res].setMatrixAt(n[i.res]++, m4.makeTranslation(was.x + (now.x - was.x) * alpha, ON_BELT + was.h + (now.h - was.h) * alpha, was.y + (now.y - was.y) * alpha));
    }
    for (const r of RESOURCES) { this.items[r].count = n[r]; this.items[r].instanceMatrix.needsUpdate = true; }

    (this.beltPlan.material as THREE.MeshBasicMaterial).color.set(planOk ? '#8fd0ff' : C.bad);
    plan?.forEach((b, k) => this.beltPlan.setMatrixAt(k, m4.compose(spot(b.tile).setY(b.up ? SPAN.top : 0), facing(b.dir), one)));
    this.beltPlan.count = plan?.length ?? 0;
    this.beltPlan.instanceMatrix.needsUpdate = true;
  }

  /** Shields glow blue-green and turn red as their pylons weaken. Unfinished ones show as a thin line. */
  private drawShields(w: World, plan: { points: number[]; ok: boolean } | null) {
    const list = shields(w);
    while (this.fields.children.length < list.length) {
      const m = new THREE.Mesh(box(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.renderOrder = 4;
      this.fields.add(m);
    }
    this.fields.children.forEach((o, i) => {
      const s = list[i], m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      m.visible = !!s;
      if (!s) return;
      const [p, q] = pylons(w, s), up = isUp(w, s), a = centre(p), b = centre(q);
      const health = Math.min(p.hp / BUILDINGS.pylon.hp, q.hp / BUILDINGS.pylon.hp), struck = w.tick - Math.max(p.hurt, q.hurt) < 6;
      const height = up ? 1.15 : 0.06;
      m.position.set((a.x + b.x) / 2, height / 2 + 0.05, (a.y + b.y) / 2);
      m.scale.set(Math.hypot(a.x - b.x, a.y - b.y), height, 0.1);
      m.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
      m.material.color.set(C.bad).lerp(new THREE.Color(C.shield), up ? health : 1);
      m.material.opacity = struck ? 0.75 : 0.42 + (this.still.matches ? 0 : Math.sin(this.now * 2.5 + i) * 0.06);
    });
    const spots = plan?.points ?? [], n = w.size;
    while (this.planPosts.children.length < spots.length * 2) {
      const k = this.planPosts.children.length;
      this.planPosts.add(new THREE.Mesh(k % 2 ? box(1, 0.7, 1) : cyl(0.3, 0.42, 1.2, 6), M.ghostOk));
    }
    this.planPosts.children.forEach((o, k) => {
      const i = k >> 1, t = spots[i], next = spots[i + 1], m = o as THREE.Mesh;
      m.visible = t !== undefined && (k % 2 === 0 || next !== undefined);
      if (!m.visible) return;
      m.material = plan!.ok ? M.ghostOk : M.ghostBad;
      const x = (t % n) + 0.5, y = Math.floor(t / n) + 0.5;
      if (k % 2 === 0) { m.position.set(x, 0.6, y); return; }
      const dx = (next % n) + 0.5 - x, dy = Math.floor(next / n) + 0.5 - y;
      m.position.set(x + dx / 2, 0.4, y + dy / 2);
      m.scale.set(Math.hypot(dx, dy), 1, 0.08);
      m.rotation.y = -Math.atan2(dy, dx);
    });
  }

  private marked: THREE.Group[] = [];
  /** The remove tool's area, with everything that would go shown in red. */
  private drawArea(w: World, a: Area | null) {
    this.area.visible = !!a;
    for (const g of this.marked) g.visible = false;
    if (!a) return;
    this.area.position.set((a.x0 + a.x1 + 1) / 2, 0.3, (a.y0 + a.y1 + 1) / 2);
    this.area.scale.set(a.x1 - a.x0 + 1, 1, a.y1 - a.y0 + 1);
    for (const b of inArea(w, a.x0, a.y0, a.x1, a.y1)) {
      const v = this.buildings.get(b.id);
      if (!v) continue;
      if (!v.doomed) { v.doomed = modelOf(b.type); v.doomed.scale.setScalar(1.04); this.paint(v.doomed, M.ghostBad); v.g.add(v.doomed); }
      v.doomed.visible = true;
      this.marked.push(v.doomed);
    }
    this.marked = this.marked.filter((g) => g.visible);
  }

  private drawBugs(w: World, alpha: number) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), size = new THREE.Vector3();
    const alive = new Set<number>();
    const n = Object.fromEntries(TYPES.map((t) => [t, 0])) as Record<EnemyType, number>, tint = new THREE.Color();
    let pip = 0, dirt = 0, bar = 0;
    // In a great crowd nobody misses their shadows, and slow machines are glad of it.
    for (const m of Object.values(this.bugs)) m.castShadow = w.enemies.length <= 150;
    if (!this.still.matches) gaitTime.value = (gaitTime.value + this.played) % 1000;
    // They stand still for their last moment.
    for (const [id, d] of this.dying) { const v = this.bugViews.get(id); if (v) { v.px = d.x; v.py = d.y; } }
    const waiting: Enemy[] = [...this.dying].map(([id, d]) => ({ id, type: d.type, x: d.x, y: d.y, hp: 0, timer: 0 }));
    for (const e of waiting.length ? w.enemies.concat(waiting) : w.enemies) {
      const type = e.type ?? 'crawler', def = ENEMIES[type], mesh = this.bugs[type], big = def.size, full = e.max ?? def.hp;
      if (n[type] >= 600) continue;
      alive.add(e.id);
      let v = this.bugViews.get(e.id);
      if (!v) this.bugViews.set(e.id, v = { x: e.x, y: e.y, px: e.x, py: e.y, turn: 0, hp: e.hp, coming: 0, hit: -1 });
      // With no bullet on its way, the bar shows the plain truth.
      if (v.coming <= 0) { v.coming = 0; if (e.hp > 0) v.hp = e.hp; }
      const dx = e.x - v.px, dy = e.y - v.py;
      if (Math.abs(dx) + Math.abs(dy) > 0.005) {
        const t = Math.atan2(-dx, -dy) - v.turn;
        v.turn += Math.atan2(Math.sin(t), Math.cos(t)) * 0.2;
      }
      v.x = v.px + dx * alpha;
      v.y = v.py + dy * alpha;
      // They climb up a cliff rather than jump.
      v.up = this.land ? (v.up ?? this.ground(v.x, v.y)) + (this.ground(v.x, v.y) - (v.up ?? 0)) * Math.min(1, this.played * 9) : 0;
      const low = v.up, hop = low + (this.still.matches || type === 'nest' ? 0 : Math.abs(Math.sin(this.now * 9 + e.id)) * 0.06);
      if (e.under) {
        if (dirt < 200) this.mounds.setMatrixAt(dirt++, m4.compose(at.set(v.x, low + 0.05, v.y), q.setFromAxisAngle(up, v.turn), one));
        if (!this.still.matches && Math.random() < this.frame * 12) this.spark({ x: v.x, y: low + 0.2, z: v.y }, Math.random() - 0.5, 1.5, Math.random() - 0.5, HUE.dirt, 0.4);
        continue;
      }
      // Ordinary crawlers turn orange. Others keep their own colours, so you can tell them apart.
      // A blink for every hit.
      const skin = e.chill ? COLD_BUG : e.target !== undefined && type === 'crawler' ? ANGRY_BUG : CALM_BUG;
      mesh.setColorAt(n[type], this.now - v.hit < 0.06 || (v.pop !== undefined && this.now - v.pop < 0.09) ? tint.copy(skin).multiplyScalar(2.2) : skin);
      mesh.setMatrixAt(n[type]++, m4.compose(at.set(v.x, hop, v.y), q.setFromAxisAngle(up, v.turn), size.setScalar(big * (v.pop === undefined || this.still.matches ? 1 : popped((this.now - v.pop) / 0.32)))));
      if (v.hp < full - 0.01 && bar < 2998) {
        // Small and thin on the small ones, so that a crowd stays readable.
        const len = Math.max(0.42, 0.5 * big), thin = def.hp >= 60 ? 1 : 0.62, share = Math.max(0.001, v.hp / full), shift = this.toGround((-len * (1 - share)) / 2, 0), top = low + 0.85 * big + 0.15;
        q.setFromAxisAngle(up, this.yaw);
        this.bars.setColorAt(bar, tint.set('#1a0d1f'));
        this.bars.setMatrixAt(bar++, m4.compose(at.set(v.x, top, v.y), q, size.set(len + 0.05, 1, thin * 1.5)));
        this.bars.setColorAt(bar, tint.set('#ff5468'));
        this.bars.setMatrixAt(bar++, m4.compose(at.set(v.x + shift.x, top + 0.02, v.y + shift.y), q, size.set(len * share, 1, thin)));
      }
      // A coloured gem over the creature for each thing it suffers from.
      const on = PIPS.filter(([key]) => e[key]);
      on.forEach(([, color], i) => {
        const side = this.toGround((i - (on.length - 1) / 2) * 0.3, 0);
        this.pips.setColorAt(pip, color);
        this.pips.setMatrixAt(pip++, m4.makeTranslation(v.x + side.x, low + 0.65 * big + (def.hp >= 60 ? 0.5 : 0.2), v.y + side.y));
      });
    }
    for (const [m, count] of [...TYPES.map((t) => [this.bugs[t], n[t]] as const), [this.mounds, dirt] as const, [this.bars, bar] as const]) {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.pips.count = pip;
    this.pips.instanceMatrix.needsUpdate = true;
    if (this.pips.instanceColor) this.pips.instanceColor.needsUpdate = true;
    for (const id of this.bugViews.keys()) if (!alive.has(id)) this.bugViews.delete(id);
  }

  private drawEffects(w: World, alpha: number) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3(), color = new THREE.Color(), along = new THREE.Vector3(1, 0, 0);
    const done = (m: THREE.InstancedMesh, count: number) => {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    };
    // Burning ground flickers and throws off a few sparks.
    w.fires.slice(0, EFFECTS.flame.groundMost).forEach((f, k) => {
      const calm = this.still.matches, wave = calm ? 0.8 : 0.7 + Math.sin(this.now * 13 + k * 2) * 0.15, left = Math.min(1, f.left / TICKS_PER_SECOND);
      this.fireMesh.setColorAt(k, color.copy(HUE.ember).multiplyScalar(wave * left));
      this.fireMesh.setMatrixAt(k, m4.compose(at.set(f.x, this.ground(f.x, f.y) + 0.05, f.y), q.identity(), size.setScalar(EFFECTS.flame.groundReach * wave)));
      if (!calm && Math.random() < this.frame * 14) {
        const a = Math.random() * 6.28, d = Math.random() * 0.6;
        this.spark({ x: f.x + Math.cos(a) * d, y: 0.1, z: f.y + Math.sin(a) * d }, 0, 1.6 + Math.random(), 0, Math.random() < 0.4 ? HUE.hot : HUE.fire, 0.5, 0);
      }
    });
    done(this.fireMesh, Math.min(w.fires.length, EFFECTS.flame.groundMost));

    const quakes = (w.quakes ?? []).slice(0, 60);
    quakes.forEach((o, k) => {
      const calm = this.still.matches, shake = calm ? 0 : Math.sin(this.now * 47 + k) * 0.05, fade = Math.min(1, o.left / 12);
      this.quakeMesh.setMatrixAt(k, m4.compose(at.set(o.x + shake, 0.06, o.y - shake), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.x * 7 + o.y), size.set(QUAKE.reach * fade, 1, QUAKE.reach * fade)));
      if (!calm && Math.random() < this.frame * 16) {
        const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * QUAKE.reach;
        this.spark({ x: o.x + Math.cos(a) * r, y: 0.1, z: o.y + Math.sin(a) * r }, 0, 1.4 + Math.random(), 0, HUE_DUST, 0.4, 4);
      }
    });
    q.identity();
    done(this.quakeMesh, quakes.length);

    w.goo.slice(0, 60).forEach((g, k) => {
      const age = ENEMY.goo.seconds * TICKS_PER_SECOND - g.left;
      this.gooMesh.setMatrixAt(k, m4.compose(at.set(g.x, this.ground(g.x, g.y) + 0.07 + k * 0.001, g.y), q.identity(), size.setScalar(ENEMY.goo.reach * Math.min(1, 0.3 + age / 8, g.left / 20))));
    });
    done(this.gooMesh, Math.min(60, w.goo.length));

    let n = 0, rockets = 0;
    for (const s of w.shells) {
      const from = this.buildings.get(s.turret)?.g.position;
      if (!from || (s.big ? rockets >= 24 : n >= 60)) continue;
      const total = (s.big ? EFFECTS.cannon : EFFECTS.mortar).flight * TICKS_PER_SECOND, t = Math.min(1, Math.max(0, 1 - (s.left - alpha) / total));
      const x = from.x + (s.x - from.x) * t, z = from.z + (s.y - from.z) * t;
      if (s.big) {
        // Out of the muzzle, up in a high arc and down on its nose.
        const dx = s.x - from.x, dz = s.y - from.z, far = Math.hypot(dx, dz) || 1, x0 = from.x + (dx / far) * 1.7, z0 = from.z + (dz / far) * 1.7, end = this.ground(s.x, s.y) + 0.3, start = from.y + 2.1;
        at.set(x0 + (s.x - x0) * t, start + (end - start) * t + Math.sin(t * Math.PI) * 11, z0 + (s.y - z0) * t);
        const way = new THREE.Vector3(s.x - x0, end - start + Math.cos(t * Math.PI) * Math.PI * 11, s.y - z0).normalize();
        q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way);
        const big = 1.35 * Math.min(1, 0.6 + t * 8), tail = at.clone().addScaledVector(way, -0.6 * big);
        m4.compose(at, q, size.setScalar(big));
        this.rocketMesh.setMatrixAt(rockets, m4);
        this.rocketLights.setMatrixAt(rockets, m4);
        const flicker = this.still.matches ? 1 : 0.8 + Math.random() * 0.45;
        this.rocketFire.setMatrixAt(rockets++, m4.compose(tail, q, size.set(big, big * flicker, big)));
        // Where it comes down, the ground lights up.
        this.glow(s.x, end - 0.22, s.y, 1 + t * 3, '#ff5a2a', 0.1 + t * t * 0.8);
        if (!this.still.matches && this.played) {
          if (this.puffs.length < 300) this.puffs.push({ x: tail.x - way.x * 0.7, y: tail.y - way.y * 0.7, z: tail.z - way.z * 0.7, born: this.now, size: 0.9 });
          if (Math.random() < 0.7) this.spark(tail, -way.x * 5 + Math.random() - 0.5, -way.y * 5 + Math.random() - 0.5, -way.z * 5 + Math.random() - 0.5, Math.random() < 0.5 ? HUE.fire : HUE.hot, 0.35);
        }
        continue;
      }
      this.shellMesh.setMatrixAt(n++, m4.makeTranslation(x, from.y * (1 - t) + 1 + Math.sin(t * Math.PI) * 4 - t * 0.8, z));
    }
    done(this.shellMesh, n);
    done(this.rocketMesh, rockets);
    done(this.rocketLights, rockets);
    done(this.rocketFire, rockets);

    this.sparks = this.sparks.filter((s) => this.now - s.born < s.life);
    this.sparks.forEach((s, k) => {
      const t = this.now - s.born, big = 1 - t / s.life;
      m4.makeScale(big, big, big).setPosition(s.x + s.vx * t, Math.max(0.05, s.y + s.vy * t - s.fall * t * t), s.z + s.vz * t);
      this.sparkMesh.setMatrixAt(k, m4);
      this.sparkMesh.setColorAt(k, s.color);
    });
    done(this.sparkMesh, this.sparks.length);

    // Smoke drifts up and away, swelling and then thinning out.
    this.puffs = this.puffs.filter((o) => this.now - o.born < 2);
    this.puffs.forEach((o, k) => {
      const t = (this.now - o.born) / 2;
      this.puffMesh.setMatrixAt(k, m4.compose(at.set(o.x + t * 0.5, o.y + t * 1.1, o.z - t * 0.25), q.identity(), size.setScalar(o.size * Math.min(1, t * 4 + 0.3) * (1 - t * t) * (0.7 + t))));
    });
    done(this.puffMesh, this.puffs.length);

    this.beams = this.beams.filter((b) => this.now - b.born < b.life).slice(-500);
    this.beams.forEach((b, k) => {
      const len = b.from.distanceTo(b.to) || 0.01, fade = 1 - (this.now - b.born) / b.life;
      q.setFromUnitVectors(along, size.subVectors(b.to, b.from).divideScalar(len));
      this.beamMesh.setColorAt(k, color.copy(b.color).multiplyScalar(0.3 + fade * 0.7));
      this.beamMesh.setMatrixAt(k, m4.compose(at.addVectors(b.from, b.to).multiplyScalar(0.5), q, size.set(len, b.width, b.width)));
    });
    done(this.beamMesh, this.beams.length);

    this.rings = this.rings.filter((o) => this.now - o.born < RING_LIFE).slice(-80);
    this.rings.forEach((o, k) => {
      const t = (this.now - o.born) / RING_LIFE;
      this.ringMesh.setColorAt(k, color.copy(o.color).multiplyScalar((1 - t) * 0.8));
      this.ringMesh.setMatrixAt(k, m4.compose(at.set(o.x, this.ground(o.x, o.y) + 0.12, o.y), q.identity(), size.setScalar(o.reach * (0.25 + 0.75 * Math.sqrt(t)))));
    });
    done(this.ringMesh, this.rings.length);

  }

  /** Vents breathe heat until something is built on them, and glow from under it then. */
  private drawVents(w: World) {
    this.vents.forEach((v, k) => {
      const { x, z } = v.position, calm = this.still.matches;
      v.visible = !w.buildings.some((b) => x > b.x && z > b.y && x < b.x + footprint(b).w && z < b.y + footprint(b).h);
      this.glow(x, 0.08, z, v.visible ? 1.8 : 2.6, '#ff7a1c', 0.6 + (calm ? 0 : 0.14 * Math.sin(this.now * 2.1 + k)));
      if (!v.visible || calm || !this.played || this.puffs.length > 240) return;
      if (Math.random() < this.played * 2) this.puffs.push({ x, y: 0.3, z, born: this.now, size: 0.9 + Math.random() * 0.5 });
      if (Math.random() < this.played * 3) this.spark({ x, y: 0.3, z }, Math.random() - 0.5, 1.5 + Math.random() * 1.5, Math.random() - 0.5, HUE.fire, 0.7, 1);
    });
  }

  private drawDecor(w: World) {
    const key = `${w.beltRev}:${w.belts.length}:${w.buildings.map((b) => b.id).join()}`;
    if (key === this.decorKey) return;
    this.decorKey = key;
    const used = new Set(w.belts.map((b) => b.tile));
    for (const b of w.buildings) for (let x = 0; x < footprint(b).w; x++) for (let y = 0; y < footprint(b).h; y++) used.add((b.y + y) * w.size + b.x + x);
    for (const { mesh, slots } of this.decor) {
      let k = 0;
      for (const s of slots) if (!used.has(s.tile)) mesh.setMatrixAt(k++, s.at);
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private dulled = 0;
  private drawOre(w: World) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(), under = new Set<number>();
    for (const b of w.buildings) if (b.type === 'rig') for (let i = 0; i < 9; i++) under.add((b.y + Math.floor(i / 3)) * w.size + b.x + (i % 3));
    // Guarded crystals look dull until their nest is gone.
    const nests = w.nests ? w.enemies.reduce((n, e) => n + +(e.type === 'nest' && e.hp > 0), 0) : 0;
    if (nests !== this.dulled) {
      this.dulled = nests;
      for (const { mesh, slots, res } of this.oreMeshes) {
        if (res !== 'green' || !slots.length) continue;
        slots.forEach((o, k) => mesh.setColorAt(k, guarded(w, o.tile) ? DULL : CLEAR));
        mesh.instanceColor!.needsUpdate = true;
        (mesh.material as THREE.Material).needsUpdate = true;
      }
    }
    for (const { mesh, slots, seen } of this.oreMeshes) {
      let changed = false;
      slots.forEach((o, k) => {
        // Crystals under a belt are flattened, but still there to mine.
        const left = beltAt(w, o.tile) || under.has(o.tile) ? 0 : w.ore[o.tile];
        if (seen[k] === left) return;
        seen[k] = left;
        changed = true;
        const f = left > 0 ? (0.45 + 0.55 * (left / w.oreMax[o.tile])) * o.size : 0;
        mesh.setMatrixAt(k, m4.compose(o.pos, q.setFromAxisAngle(up, o.rot), s.set(0.35 + f * 0.65, f, 0.35 + f * 0.65).multiplyScalar(f ? 1.05 : 0)));
      });
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * A turret with a belt underneath stands on a housing with a gap where the belt runs in and out.
   * It rises when the belt arrives and settles back on the ground when the belt goes.
   */
  private drawHousing(w: World, b: Building, v: BuildingView) {
    const open = [...openings(w, b.id)], key = open.join(), goal = open.length ? LIFT : 0;
    // Already raised when first seen, for example after loading a save.
    if (v.lift < 0 || this.still.matches) v.lift = goal;
    else v.lift += Math.sign(goal - v.lift) * Math.min(Math.abs(goal - v.lift), this.frame * LIFT / 0.35);
    if (open.length && v.housingKey !== key) {
      if (v.housing) { v.g.remove(v.housing); v.housing.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); }
      v.housingKey = key;
      const { w: bw, h: bh } = BUILDINGS[b.type], g = v.housing = housing(bw, bh, (x, y, s) => open.includes(`${(b.y + y) * w.size + b.x + x}:${s}`));
      v.g.add(g);
    }
    if (v.housing) {
      v.housing.visible = v.lift > 0.01;
      v.housing.scale.y = Math.max(0.01, v.lift / LIFT);
    }
    v.model.position.y = v.ghost.position.y = v.lift;
    if (v.doomed) v.doomed.position.y = v.lift;
  }

  /** Moves the machinery of a building that works. It winds up and down instead of starting with a jolt. */
  private drawWork(w: World, b: Building, v: BuildingView) {
    const on = b.done && b.timer > 0, calm = this.still.matches, pace = paceOf(w, b), progress = craftProgress(w, b) ?? 0;
    v.busy += Math.sign(+on - v.busy) * Math.min(Math.abs(+on - v.busy), this.played * 2.5);
    // The hatch opens for the last part of each craft. It never snaps shut.
    const shown = on && progress > 0.65 && progress < 0.93 ? 1 : 0;
    v.open += Math.sign(shown - v.open) * Math.min(Math.abs(shown - v.open), this.played * 5);
    const open = v.open * v.open * (3 - 2 * v.open), before = v.work;
    if (!calm) v.work += this.played * v.busy * pace;
    for (const o of v.movers) {
      const { how, rate, far = 0, late = 0 } = o.userData.motion as Motion, t = v.work * rate + late, turn = t * Math.PI * 2;
      if (how === 'spin') o.rotation.y = v.work * rate;
      if (how === 'sweep') o.rotation.y = Math.sin(v.work * rate) * far;
      if (how === 'slide') o.position.x = Math.sin(v.work * rate) * far;
      if (how === 'pump') o.position.y = (0.5 - 0.5 * Math.cos(turn)) * far;
      if (how === 'stamp') {
        // Rises slowly, then drops.
        const k = t % 1;
        o.position.y = -far * (k < 0.7 ? 1 - k / 0.7 : ((k - 0.7) / 0.3) ** 3);
        if (Math.floor(t) > Math.floor(before * rate + late) && on) for (let i = 0; i < 5; i++) {
          const p = o.getWorldPosition(new THREE.Vector3());
          this.spark({ x: p.x, y: 0.3, z: p.z }, (Math.random() - 0.5) * 2.5, 1 + Math.random() * 1.5, (Math.random() - 0.2) * 2.5, HUE.hot, 0.3);
        }
      }
      // Flaps on the right turn the other way.
      if (how === 'flap') o.rotation.z = -far * open;
      if (how === 'lift') { o.visible = v.open > 0; o.position.y = far * Math.max(0, open * 1.5 - 0.5); }
    }
    // The whole building breathes a little.
    if (b.done) v.model.scale.y = 1 + Math.sin(v.work * 7) * 0.012 * v.busy;
  }

  private drawBuilding(w: World, b: Building) {
    let v = this.buildings.get(b.id);
    if (!v) {
      const g = new THREE.Group(), model = modelOf(b.type), ghost = modelOf(b.type), c = centre(b);
      this.paint(ghost, M.site);
      g.position.set(c.x, this.rise(b), c.y);
      g.rotation.y = b.turned ? Math.PI / 2 : 0;
      g.scale.setScalar(this.grown(b));
      g.add(model, ghost);
      this.things.add(g);
      const signs: THREE.Mesh[] = [], glow: THREE.Object3D[] = [];
      model.traverse((o) => { if (o.name === 'sign') signs.push(o as THREE.Mesh); if (o.name === 'glow') glow.push(o); });
      v = { reach: 0, type: b.type, g, model, ghost, signs, glow, aim: 0, movers: [], busy: 0, open: 0, work: b.id * 0.37, lift: b.done ? -1 : 0, fill: model.getObjectByName('fill') as THREE.Mesh | undefined, head: model.getObjectByName('head') };
      model.traverse((o) => { if (o.userData.motion) v!.movers.push(o); });
      this.buildings.set(b.id, v);
    }
    if (passesUnder(b.type)) this.drawHousing(w, b, v);
    if (BUILDINGS[b.type].turret) v.reach = reach(w, b);
    const def = BUILDINGS[b.type];
    v.ghost.visible = !b.done;
    v.model.visible = b.done || sum(b.delivered) > 0;
    v.model.scale.y = b.done ? 1 : Math.max(0.05, sum(b.delivered) / sum(def.cost));
    for (const o of v.glow) o.visible = b.timer > 0;
    if (v.mark !== (b.mark ?? 1)) {
      v.mark = b.mark ?? 1;
      if (v.trim) v.g.remove(v.trim);
      if (v.mark > 1) v.g.add(v.trim = trimOf(def.w, def.h, v.mark));
    }
    if (b.type === 'gate') for (const o of v.model.children) {
      if (o.name.startsWith('stage')) o.visible = !b.done || (b.stage ?? 0) >= +o.name[5];
      const p = o.getObjectByName('portal');
      if (p) p.visible = (w.gate ?? 0) >= 4 || b.timer > 0;
    }
    if (v.movers.length) this.drawWork(w, b, v);
    this.drawLights(b, v);
    const dark = !!b.off || (b.paused && !b.timer);
    if (b.done && b.timer > 0 && !this.still.matches && this.played) for (const [x, y, z] of SMOKE[b.type] ?? []) {
      if (Math.random() < this.played * 2.5 && this.puffs.length < 300) this.puffs.push({ x: v.g.position.x + x, y: v.g.position.y + y, z: v.g.position.z + z, born: this.now, size: 0.7 + Math.random() * 0.6 });
    }
    if (v.head) {
      const t = v.aim - v.head.rotation.y;
      v.head.rotation.y += Math.atan2(Math.sin(t), Math.cos(t)) * 0.35;
    }
    const shows = b.type === 'stop' ? b.sends?.[0] ?? 'plate' : recipeOf(b)?.to ?? b.holds;
    if (v.signs.length && (v.holds !== shows || v.unlit !== dark)) {
      v.holds = shows;
      v.unlit = dark;
      for (const m of v.signs) m.material = dark ? unlit(shows) : M[shows];
    }
    if (v.fill) {
      // While old contents are moved out, the heap still shows those.
      const heap = leftovers(b)[0] ?? b.holds;
      if (v.heap !== heap) { v.heap = heap; v.fill.material = M[heap]; }
      const f = isStore(b) ? b.ore[heap] / def.storage[heap] : 0;
      v.fill.visible = f > 0;
      v.fill.scale.y = Math.max(0.02, f);
      v.fill.position.y = 0.2 + 0.3 * f;
    }
  }

  /** The building under the pointer. */
  over: number | null = null;
  private tags: THREE.Mesh[] = [];
  /** Rings the drones that work for the building pointed at, or else for the selected one. */
  private drawWorkers(w: World, selected: number | null) {
    const b = getBuilding(w, this.over ?? -1) ?? getBuilding(w, selected ?? -1), crew = b ? workersOf(w, b) : [];
    crew.forEach((d, k) => {
      const v = this.drones.get(d.id);
      if (!v) return;
      const t = this.tags[k] ??= new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.035, 6, 36).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd23c', depthTest: false, transparent: true }));
      if (!t.parent) { t.renderOrder = 6; this.scene.add(t); }
      t.position.copy(v.g.position);
      t.scale.setScalar(this.still.matches ? 1 : 1 + Math.sin(this.now * 5) * 0.06);
      this.glow(v.x, v.h - 0.15, v.y, 1.5, '#ffb020', 0.3);
    });
    this.tags.forEach((t, k) => { t.visible = k < crew.length; });
  }

  private drawDrone(w: World, d: Drone, alpha: number, time: number, selected: boolean, lines: number[]) {
    let v = this.drones.get(d.id);
    if (!v) {
      const g = droneModel();
      this.things.add(g);
      v = { g, cargo: g.getObjectByName('cargo') as THREE.Mesh, ring: g.getObjectByName('ring')!, crate: g.getObjectByName('crate')!, fans: g.children.filter((o) => o.name === 'fan'), bank: 0, hold: 0, angle: 0, px: d.x, py: d.y, x: d.x, y: d.y, h: HOVER };
      g.rotation.order = 'YXZ';
      this.drones.set(d.id, v);
    }
    const [ox, oy] = [v.x, v.y];
    let x = v.px + (d.x - v.px) * alpha, y = v.py + (d.y - v.py) * alpha;
    // A drone that waits circles the building, each on a ring of its own, and swoops in when its turn comes.
    const post = d.holding === undefined ? undefined : getBuilding(w, d.holding), near = post && Math.hypot(d.x - centre(post).x, d.y - centre(post).y) < 1.5;
    if (post && near && !this.still.matches) {
      const c = centre(post), big = Math.max(BUILDINGS[post.type].w, BUILDINGS[post.type].h);
      if (v.hold <= 0) v.angle = Math.atan2(v.g.position.z - c.y, v.g.position.x - c.x);
      v.ring0 = { x: c.x, y: c.y, r: big / 2 + 0.95 + (d.id % 3) * 0.4 };
      v.hold = Math.min(1, v.hold + this.played * 1.1);
    } else v.hold = Math.max(0, v.hold - this.played * 2.6);
    if (v.hold > 0 && v.ring0) {
      const c = v.ring0, k = v.hold * v.hold * (3 - 2 * v.hold);
      // Evenly spread: each eases towards its own place in the round.
      const crowd = w.drones.filter((o) => o.holding !== undefined && o.holding === d.holding), pace = 0.85;
      const place = ((w.tick + alpha) / TICKS_PER_SECOND) * pace + (Math.max(0, crowd.indexOf(d)) / Math.max(1, crowd.length)) * Math.PI * 2, off = Math.atan2(Math.sin(place - v.angle), Math.cos(place - v.angle));
      v.angle += this.played * (pace + (crowd.length ? Math.max(-0.5, Math.min(0.7, off)) : 0));
      x += (c.x + Math.cos(v.angle) * c.r - x) * k;
      y += (c.y + Math.sin(v.angle) * c.r - y) * k;
    }
    // How far it moved in a twentieth of a second, for where it points.
    const beat = this.played > 0.001 ? 0.05 / this.played : 0, dx = v.hold > 0 ? (x - ox) * beat : d.x - v.px, dy = v.hold > 0 ? (y - oy) * beat : d.y - v.py;
    if (Math.abs(dx) + Math.abs(dy) > 0.01) {
      const turn = Math.atan2(-dx, -dy) - v.g.rotation.y;
      const by = Math.atan2(Math.sin(turn), Math.cos(turn));
      v.g.rotation.y += by * 0.2;
      v.bank += (Math.max(-0.5, Math.min(0.5, by * 0.9 + (v.hold * 0.22))) - v.bank) * 0.1;
    } else v.bank *= 0.9;
    const go = Math.min(1, Math.hypot(dx, dy) * 4);
    v.g.rotation.z = v.bank;
    v.g.rotation.x += (-0.14 * go - v.g.rotation.x) * 0.1;
    // Drones that wait fly in layers, like planes over a busy airport.
    const goal = this.ground(x, y) + (d.status === 'mining' ? 0.85 : HOVER + v.hold * (0.5 + (d.id % 3) * 0.42));
    v.h += (goal - v.h) * 0.12;
    const bob = this.still.matches ? 0 : Math.sin(time * 3 + d.id) * 0.05;
    v.x = x;
    v.y = y;
    v.g.position.set(x, v.h + bob, y);
    v.crate.visible = d.cargo > 0;
    if (!this.still.matches) for (const f of v.fans) f.rotation.y = time * 14;
    if (v.cargo.material !== M[d.cargoType]) {
      v.cargo.material = M[d.cargoType];
      (v.crate.getObjectByName('band') as THREE.Mesh).material = M[d.cargoType];
      v.cargo.geometry = CARGO[d.cargoType] ??= ITEM_SHAPE[d.cargoType]().scale(1.3, 1.3, 1.3);
    }
    v.cargo.scale.setScalar(0.6 + d.cargo * 0.15);
    v.ring.visible = selected;
    if (!selected || !d.job) return;
    const j = d.job;
    let to: { x: number; y: number } | undefined;
    if (j.kind === 'move') to = j;
    else if (j.kind === 'mine') to = { x: (j.tile % w.size) + 0.5, y: Math.floor(j.tile / w.size) + 0.5 };
    else {
      const load = j.kind === 'haul' ? w.mission?.items.find((i) => i.id === j.item) : undefined;
      if (load) to = load;
      const at = placeOf(j), b = at === undefined ? undefined : getBuilding(w, at);
      if (b) to = centre(b);
    }
    if (to) lines.push(x, v.h, y, to.x, 0.2, to.y);
  }

  /** Text shown under buildings. `health` is 0 to 1. */
  private storyLabels(w: World) {
    return (w.mission?.items ?? []).map((i) => ({
      id: 1e6 + i.id, text: `${i.what === 'pod' ? 'Supply pod' : BUILDINGS[i.what].name}: ${haulers(w, i).length}/${i.crew} drones`, warn: haulers(w, i).length < i.crew, health: 1, ...this.toScreen(i.x, i.y + 0.9),
    }));
  }

  labels(w: World): Label[] {
    // Turrets never run dry here, so all they show is their rank.
    if (w.siege) { const c = centre(w.buildings[0]), maze = !!w.siege.maze; return [...w.buildings.flatMap((b) => {
      const up = canRank(b), ranks = b.ups?.length ?? 0, m = centre(b), down = this.toGround(0, PAD * 0.5 + 0.1);
      return up || ranks ? [{ id: b.id, text: up ? 'Upgrade' : '★'.repeat(ranks), warn: up, health: 1, ...this.toScreen(m.x + down.x, m.y + down.y, this.rise(b)) }] : [];
    }), { id: w.buildings[0].id, text: maze ? 'Way out' : `${w.siege.lives} ${w.siege.lives === 1 ? 'life' : 'lives'} left`, warn: !maze && w.siege.lives <= 5, health: 1, ...this.toScreen(c.x, c.y + 2.2) }]; }
    // The end of a line that leads nowhere gets a note, since it will not carry anything.
    const loose = w.belts.filter((b) => !b.up && !destination(w, b) && !beltAt(w, b.tile + DX[b.dir] + DY[b.dir] * w.size)).map((b) => ({
      id: -1 - b.tile, text: 'Leads nowhere', warn: true, health: 1,
      ...this.toScreen((b.tile % w.size) + 0.5, Math.floor(b.tile / w.size) + 0.9),
    }));
    return [...this.storyLabels(w), ...loose].concat(w.buildings.flatMap((b) => {
      const hands = b.id === this.over ? workersOf(w, b).length : 0;
      const c = centre(b), def = BUILDINGS[b.type], health = b.hp / def.hp;
      let text = '', warn = false, meter: number | undefined, good: number | undefined;
      const craft = craftProgress(w, b);
      if (b.done && b.type === 'gate') {
        const needs = billFor(b);
        warn = !!b.off || canCharge(b);
        text = b.off ? 'Broken: repair it' : b.timer ? `Powering up: ${Math.ceil(b.timer / TICKS_PER_SECOND)} s` : !needs ? 'The Gate is open' : canCharge(b) ? 'Ready to power up' : needs.filter(([r, n]) => b.ore[r] < n).map(([r, n]) => `${b.ore[r]}/${n} ${NOUN[r]}`).join(', ');
      } else if (!b.done) {
        const left = RESOURCES.filter((r) => b.delivered[r] < def.cost[r]);
        warn = crewOf(w, b.id) === 0;
        text = warn ? 'Needs a drone' : left.map((r) => `${b.delivered[r]}/${def.cost[r]} ${NOUN[r]}`).join(', ');
      } else if (b.type === 'cannon' && b.paused) text = 'Switched off';
      else if (def.turret) {
        meter = b.ammo / maxShots(w, b);
        if (def.turret.kind === 'gun') good = b.good / maxShots(w, b);
        warn = meter < 0.2;
        text = b.ammo ? `${b.ammo}/${maxShots(w, b)}` : `Needs ${NOUN[def.turret.feeds[0]]}`;
      } else if (b.paused) text = b.timer ? 'Finishing, then off' : 'Switched off';
      else if (def.makes) {
        const { needs, to, toCount } = recipeOf(b)!;
        const full = b.ore[to] + toCount > def.storage[to], short = needs.filter(([r, n]) => b.ore[r] < n).map(([r]) => NOUN[r]);
        warn = !b.timer;
        text = b.timer ? `${b.ore[to]} ${NOUN[to]} ready` : full ? 'Output full' : short.length ? `Needs ${short.join(', ').replace(/, ([^,]*)$/, ' and $1')}` : '';
      } else if (def.lab) {
        const tech = current(w), short = RESOURCES.filter((r) => b.asks?.[r]);
        warn = !b.timer;
        text = !tech ? (w.queue.length ? 'Waits for a nest to fall' : 'Pick some research') : b.timer || !short.length ? tech.name : `Needs ${short.map((r) => NOUN[r]).join(' and ')}`;
      } else if (b.type === 'rig') {
        warn = !b.timer;
        text = b.timer ? `${b.ore[b.holds]} ${NOUN[b.holds]} ready` : b.ore[b.holds] >= def.storage[b.holds] ? 'Output full' : 'Nothing left to dig';
      } else if (b.type === 'workshop') {
        const short = b.part ? PARTS[b.part].needs.filter(([r, n]) => b.ore[r] < n) : [];
        text = !b.part ? 'All parts made' : b.timer ? 'Putting it together' : short.map(([r, n]) => `${b.ore[r]}/${n} ${NOUN[r]}`).join(', ');
      } else if (def.device) {
        const all = machine(w);
        warn = !!b.off || (!!all && !b.timer);
        text = b.off ? 'Broken: repair it' : b.timer ? 'Running' : !all ? 'In place' : noisy(w) ? 'Too loud: drones are mining here' : 'Waiting';
      } else if (b.type === 'net') {
        const n = w.drones.filter((d) => homeOf(w, d) === b.id).length;
        warn = !n;
        text = n ? `${n} ${n === 1 ? 'drone' : 'drones'} in this network` : 'No drones assigned';
      } else if (b.type === 'stop') {
        const off = b.sends ?? [], here = RESOURCES.filter((r) => b.ore[r] && !off.includes(r)), lines = linesAt(w, b).length;
        warn = !lines;
        text = !lines ? (trackFrom(w, b) ? 'Its track isn’t finished' : 'Needs track to another station') : [...off.map((r) => `${b.ore[r]} ${NOUN[r]} to send`), ...here.map((r) => `${b.ore[r]} ${NOUN[r]}`)].slice(0, 3).join(', ') || 'Empty';
      } else if (b.type === 'station') text = def.name;
      else if (leftovers(b).length) text = leftovers(b).map((r) => `Clearing ${b.ore[r]} ${NOUN[r]}`).join(', ');
      else if (b.type === 'core') text = BASIC.filter((r) => def.storage[r] && (b.ore[r] || r === 'blue' || r === 'red')).map((r) => `${b.ore[r]}/${def.storage[r]} ${NOUN[r]}`).join(', ');
      else if (b.type === 'depot') text = `${b.ore[b.holds]}/${def.storage[b.holds]} ${NOUN[b.holds]}`;
      // An upgrade under way matters more than what is in stock.
      if (b.raise) {
        const bill = billOf(b), here = broughtTo(b);
        text = `Upgrade: ${RESOURCES.filter((r) => here[r] < (bill[r] ?? 0)).map((r) => `${here[r]}/${bill[r]} ${NOUN[r]}`).join(', ')}`;
        warn = false;
      }
      if (craft !== undefined) meter = craft;
      if (!text && (health < 1 || craft !== undefined)) text = def.name;
      if (hands && b.type !== 'net') text = [text, `${hands} ${hands === 1 ? 'drone' : 'drones'}`].filter(Boolean).join(' · ');
      if (!text) return [];
      const down = this.toGround(0, footprint(b).h * 0.68 + 0.35);
      return [{ id: b.id, text, warn, health, meter, good, making: craft !== undefined, tone: def.turret && TONE[def.turret.feeds[0]], ...this.toScreen(c.x + down.x, c.y + down.y, this.land ? this.rise(b) : 0) }];
    }));
  }
}
