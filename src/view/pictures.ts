import * as THREE from 'three';
import type { BuildingType, EnemyType } from '../sim/data';
import { bugGeometry } from './bugs';
import { inkOf, inkWalk, inkWidth, surroundings } from './kit';
import { M, droneModel, model, shipModel } from './models';

// Small pictures of the game's own models, for the menu. All are drawn once, the first time they are needed.

export type Art = BuildingType | EnemyType | 'drone' | 'ship';
const BUGS = new Set<Art>(['crawler', 'runner', 'beetle', 'brute', 'brood', 'splitter']);
const made = new Map<Art, string>(), wanted = new Set<Art>();

/** A picture of this. It appears as soon as it has been drawn. */
export function picture(art: Art): HTMLImageElement {
  const e = new Image();
  e.alt = '';
  e.className = 'art';
  e.dataset.art = art;
  const src = made.get(art);
  if (src) e.src = src; else { e.hidden = true; wanted.add(art); }
  return e;
}

/** Draws whatever has been asked for and is not there yet. */
export function drawPictures() {
  if (!wanted.size) return;
  const gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), scene = new THREE.Scene(), width = inkWidth.value;
  gl.setPixelRatio(1);
  gl.setSize(256, 256, false);
  const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 80), sun = new THREE.DirectionalLight('#fff0dc', 2.8), rim = new THREE.DirectionalLight('#ffc93c', 1.6);
  sun.position.set(-3, 6, 4);
  rim.position.set(4, 2, -4);
  scene.environment = surroundings(gl);
  scene.environmentIntensity = 0.65;
  scene.add(new THREE.HemisphereLight('#fff1fb', '#6b4470', 1.2), sun, rim);
  for (const art of wanted) {
    const bug = BUGS.has(art), own: THREE.BufferGeometry[] = [];
    let thing: THREE.Object3D;
    if (bug) {
      const g = bugGeometry(art as EnemyType), edge = inkOf(g);
      own.push(g, edge);
      thing = new THREE.Group().add(new THREE.Mesh(g, M.bug), new THREE.Mesh(edge, inkWalk));
      thing.rotation.y = Math.PI;
    } else thing = art === 'drone' ? droneModel() : art === 'ship' ? shipModel() : model(art as BuildingType);
    scene.add(thing);
    const box = new THREE.Box3().setFromObject(thing), mid = box.getCenter(new THREE.Vector3()), far = box.getSize(new THREE.Vector3()).length() * 2.15;
    cam.position.set(mid.x + far * 0.42, mid.y + far * 0.5, mid.z + far * 0.76);
    cam.lookAt(mid);
    inkWidth.value = far * 0.0035;
    gl.render(scene, cam);
    made.set(art, gl.domElement.toDataURL('image/webp', 0.9));
    scene.remove(thing);
    for (const g of own) g.dispose();
  }
  wanted.clear();
  inkWidth.value = width;
  gl.dispose();
  gl.forceContextLoss();
  for (const e of document.querySelectorAll<HTMLImageElement>('img.art[hidden]')) { e.src = made.get(e.dataset.art as Art) ?? ''; e.hidden = !e.src; }
}
