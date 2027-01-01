import { beltAt, beltCost, deckAt, destination, merges } from '../sim/belts';
import { attackers, inGoo, origins, waveMix } from '../sim/combat';
import { UPGRADES, bayCap, partOf, before as comesAfter, reach, nextMark, onHigh, onVent, asksFor, beltRate, current, given, maxShots, options, pathTo, rates, recipeOf, shareOf, stateOf, stepOf, upgrade, allowed, unlocked, type Upgrade } from '../sim/research';
import { shields } from '../sim/shields';
import { C } from './models';
import { NEST, WAVES, TRAIN, EFFECTS, GATE, MARKS, RECIPES, BUILDINGS, DRONE, ENEMIES, ENEMY_TYPES, NOUN, RES_NAMES, PARTS, RESOURCES, TICKS_PER_SECOND, HARD, GOODS, RELICS, SHOP, SIEGE, TOWERS, TOWER_TYPES, FOES, HARM_NAMES, AIMS, PORTALS, SPOTS, canAim, wareOf, type Aim, type SpotKind, upgradesFor, type Upgrade3, type BuildingType, type EnemyType, type GoodId, type RelicId, type Res, points, canTurn, footprint } from '../sim/data';
import { locked, middleOf, whyNot } from '../sim/maze';
import { hasHeart, scoreOf, wavesOf, lastStand, factsOf, foeFacts, offered, canRank, earlyPay, goodPrice, nextRank, groundOf, sellPrice, siegeMap } from '../sim/siege';
import { hardOf, type Goal } from '../sim/missions';
import { goalsOf } from '../sim/objectives';
import { billFor, canCharge, isFixed, billOf, broughtTo, crewOf, droneCap, getBuilding, getCore, inArea, leftovers, lostBySwitch, switchable, totalOre, underRig, workersOf } from '../sim/sim';
import { centre, guarded, packOf, type Building, type Drone, type DroneStatus, type World } from '../sim/world';
import { homeOf, inReach, zones } from '../sim/zones';
import { CLIMB, railsOf, trackFrom, tracksOf, pointOn, cargoText, endOf, freight, trainStats, linesAt, linesOf } from '../sim/trains';
import type { Input } from './input';
import type { Renderer } from './renderer';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const text = (id: string, s: string) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };
const attr2 = (e: Element, k: string, v: string) => { if (e.getAttribute(k) !== v) e.setAttribute(k, v); };
const attr = (e: Element, k: string, v: boolean) => { if (e.getAttribute(k) !== `${v}`) e.setAttribute(k, `${v}`); };

const STATUS: Record<DroneStatus, string> = {
  idle: 'idle', moving: 'moving', mining: 'mining', delivering: 'delivering', building: 'building',
  ferrying: 'ferrying', supplying: 'bringing supplies', 'standing-by': 'standing by, nothing needed', 'storage-full': 'waiting, storage full', 'no-ore': 'waiting for ore', repairing: 'repairing', hauling: 'carrying',
};

/** A wave in words. In tower defense, with what each creature fears. */
const inWords = (w: World, wave: number) => waveMix(w, wave).map((m) => {
  const foe = w.siege && FOES[m.type];
  const health = w.siege ? ` (${Math.round(ENEMIES[m.type].hp * SIEGE.tough(wave, siegeMap(w)!.growth))} health)` : '';
  if (m.type === 'warden') return `1 hive warden${health}: kill it for the swarm heart`;
  return `${m.count} ${ENEMIES[m.type].name.toLowerCase()}${m.count === 1 ? '' : 's'}${health}${foe && foe.weak ? `: weak to ${HARM_NAMES[foe.weak]}${foe.resists ? `, ${m.count === 1 ? 'resists' : 'resist'} ${HARM_NAMES[foe.resists]}` : ''}` : ''}`;
}).join(w.siege ? '\n' : ', ');

const KEYS = {
  siege: [
    ['1 to 9', 'Pick a turret, then click a square patch on high ground to place it. Hold Shift to place several'],
    ['0', 'In the Basin: walls. Drag to draw a row, and put turrets on top of walls whenever you like'],
    ['Portals', 'In the Basin: a creature that walks into one comes out of the other of the same colour. Each portal works once for each creature'],
    ['Click a creature', 'See its health, what it is weak to and what it resists'],
    ['Click a turret', 'See its figures and kills, choose which creatures it shoots at, pick an upgrade once it has earned one, or sell it'],
    ['R, T, Y', 'Upgrade the selected turret, once it has earned it: damage, fire rate or range'],
    ['Middle-click a turret', 'Build another one like it'],
    ['Delete', 'Sell the selected turret'],
    ['X', 'Sell tool: click a turret, or drag over several'],
    ['W A S D or arrows', 'Move the camera. Dragging with the middle button also works'],
    ['Scroll', 'Zoom'],
    ['Q, E', 'Turn the view'],
    ['B', 'The shop: upgrades for all turrets. The game goes on while you look'],
    ['Space', 'Pause. You can still build'],
    ['M', 'Sound on or off'],
    ['Esc', 'Cancel'],
  ],
  siegeTouch: [
    ['Place a turret', 'Press Build, pick one, tap a square patch on high ground, then press Place here'],
    ['Walls', 'In the Basin: tap to place one. Hold a finger still for a moment, then drag, to draw a row'],
    ['Sell', 'Tap what you want to sell. Hold, then drag, to sell everything in an area'],
    ['Tap a creature', 'See its health, what it is weak to and what it resists'],
    ['Tap a turret', 'See its figures and kills, pick an upgrade once it has earned one, or sell it. The signs down the side choose which creatures it shoots at'],
    ['Drag', 'Move the camera'],
    ['Pinch', 'Zoom'],
  ],
  mouse: [
    ['Click or drag a box', 'Select drones. Hold Shift to add more'],
    ['Right-click', 'Send drones to ore, a site, a depot, a turret, a machine or open ground. Sent to a pylon or drone bay, they stay and repair everything around it'],
    ['W A S D or arrows', 'Move the camera. Dragging with the middle button also works'],
    ['Middle-click', 'On a building or belt: build another one like it, set to the same item'],
    ['Scroll', 'Zoom'],
    ['Q, E', 'Turn the view'],
    ['1 to 9', 'Pick from the open part of the build menu, in the order of its buttons. 0, - and = pick the three after that. Hold Shift to place several'],
    ['Z, F, G, V', 'Open a part of the build menu: Units, Storage, Production or Defense. So Z then 1 selects idle drones, and V then 1 places a turret'],
    ['`', 'Open the next part of the build menu'],
    ['Tab', 'While placing a depot, lab or machine, change what it holds or makes'],
    ['Belts', 'Hold the button and trace the path. Trace back to undo. Draw into a belt to merge, off its side to split, along it backwards to turn it around, across it to go over on a bridge. R makes crossings split instead'],
    ['Drone bays', 'Each allows 4 more drones. You can have 4 bays at first, 2 more with Bigger holds and 2 more with Better engines. More drones raises every bay from 4 to 6'],
    ['Drone networks', 'Drones only work inside their own network: the circle around the Core, or around a mast. Where circles overlap, drones of both work. Use belts or trains to move things between them'],
    ['P, I', 'P: move the selected drones to another network, then click its mast. I: place a network mast'],
    ['J, K', 'Train station and track, once researched. Click one station, then another. Click in between to steer the track, or press Enter to stop there and finish it later'],
    ['Shield wall', 'Click each corner in turn, at any angle. Click a pylon to join it. Right-click to end'],
    ['X', 'Remove tool: click something, or drag over an area, to clear it'],
    ['Delete', 'Remove the selected building or belt line'],
    ['U', 'Upgrade the selected machine, once the next version has been researched'],
    ['High ground', 'The swarm can’t climb it, so it works as a wall. Nothing can be built on it except train track'],
    ['Heat vents', 'A machine built over one works 50% faster'],
    ['Nests', 'Where waves come from. Each one you destroy makes every wave smaller. A siege cannon does it from far away'],
    ['The Gate', 'Research it, build it, and bring it what each stage needs. Powering up a stage calls the whole swarm'],
    ['O', 'Switch the selected machine or lab off or on. Off, it uses nothing'],
    ['L', 'Show or hide the labels with ammo and stock. What you select keeps its own'],
    ['N', 'The swarm: see every creature, try it out, and choose which ones come'],
    ['T', 'The research screen'],
    ['Y', 'Select idle drones'],
    ['R', 'Auto-load turrets, on or off'],
    ['B', 'Build a drone'],
    ['Space', 'Pause. You can still give orders'],
    ['M', 'Sound on or off'],
    ['C', 'Go to the Core'],
    ['Esc', 'Cancel'],
  ],
  touch: [
    ['Tap', 'Select a drone or building'],
    ['Tap with drones selected', 'Send them to ore, a site, a depot or a turret'],
    ['Drag', 'Move the camera'],
    ['Pinch', 'Zoom'],
    ['Belt', 'Open Storage, pick Belt, then drag along the path with one finger. Two fingers move the map'],
    ['Drone networks', 'Drones only work inside their own network: the circle around the Core, or around a mast. Where circles overlap, drones of both work. To move some, select them and tap another mast'],
    ['Trains', 'Build two stations, pick Track, then tap one and the other. Tap in between to steer the track. Then choose what each station sends'],
    ['Shield', 'Open Defense, pick Shield wall, then tap each corner'],
    ['Remove', 'Pick Remove below, then tap things. Hold a finger still for a moment, then drag, to clear an area'],
    ['Upgrade', 'Tap a machine, then Mark 2 or Mark 3, once that has been researched'],
    ['High ground', 'The swarm can’t climb it, so it works as a wall. Nothing can be built on it except train track'],
    ['Heat vents', 'A machine built over one works 50% faster'],
    ['Nests', 'Where waves come from. Each one you destroy makes every wave smaller. A siege cannon does it from far away'],
    ['The Gate', 'Research it, build it, and bring it what each stage needs. Powering up a stage calls the whole swarm'],
    ['Switch off', 'Tap a machine or lab, then Switch off, to stop it using anything'],
    ['Labels', 'Shows or hides ammo and stock on every building'],
    ['More room', 'Tap the wave timer to shrink it, and tap an open menu tab to fold it away'],
    ['Place a building', 'Pick it below, tap a spot, then press Place here'],
  ],
};

const per = (n: number) => String(+n.toFixed(2));
const some = (n: number, r: Res) => `${per(n)} ${n === 1 ? NOUN[r].replace(/s$/, '') : NOUN[r]}`;
/** Rates at full speed, for planning. */
function rateText(w: World, b: Building): string {
  const { uses, makes } = rates(w, b);
  const heat = onVent(w, b) && MARKS.cost[b.type] ? 'On a heat vent: 50% faster. ' : '';
  if (!uses.length) return heat + (makes ? `Digs up to ${some(makes.perSecond, makes.res)} a second. ` : '');
  const used = uses.map((u) => some(u.perSecond, u.res)).join(' and ');
  if (!makes) return `Firing uses ${used} a second. `;
  return `${heat}Uses ${used} a second, makes ${some(makes.perSecond, makes.res)} a second. `;
}

/** What a turret fires, how that is made, and its colour. The first one it takes is the one worth making. */
export function ammoFor(type: BuildingType): { res: Res; name: string; how: string } | null {
  const t = BUILDINGS[type].turret, res = t?.feeds[0], recipe = res && RECIPES[res];
  if (!res || !recipe) return null;
  const from = recipe.needs.map(([r]) => NOUN[r]).join(', ').replace(/, ([^,]*)$/, ' and $1');
  const maker = (Object.keys(BUILDINGS) as BuildingType[]).find((b) => BUILDINGS[b].makes?.includes(res))!, article = /^[aeiou]/i.test(BUILDINGS[maker].name) ? 'an' : 'a';
  return { res, name: NOUN[res], how: `made from ${from} in ${article} ${BUILDINGS[maker].name.toLowerCase()}${t!.feeds.includes('blue') ? `. Raw ${NOUN.blue} works too, but hits half as hard` : ''}` };
}

const handedIn = (w: World, u: Upgrade) => asksFor(u).map((r) => `${given(w, u, r)} of ${u.cost[r]} ${NOUN[r]}`).join(', ');
function rigText(w: World, b: Building): string {
  const under = underRig(w, b.x, b.y);
  return `${b.ore[b.holds]} ${NOUN[b.holds]} ready for a belt or drones. ${under ? `${under.left} ${NOUN[under.res]} left in the ground here.` : guarded(w, (b.y + 1) * w.size + b.x + 1) ? 'A nest guards the verdanite here.' : 'The ground here is empty.'}`;
}

/** What is in a depot, and what changing its type would cost. */
function depotText(w: World, b: Building): string {
  const old = leftovers(b), have = b.ore[b.holds];
  if (old.length) return `Drones are moving out ${old.map((r) => `${b.ore[r]} ${NOUN[r]}`).join(' and ')}.`;
  const lost = have ? lostBySwitch(w, b, b.holds === 'blue' ? 'red' : 'blue') : 0;
  return `${have} of ${BUILDINGS.depot.storage[b.holds]} ${NOUN[b.holds]}. ` + (!have ? '' : lost
    ? `If you change it, ${lost} will be lost: storage elsewhere is too full.` : 'If you change it, drones move these to other storage.');
}

/** What a train station has and does. */
function stopText(w: World, b: Building): string {
  const list = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0]);
  const off = b.sends ?? [], here = RESOURCES.filter((r) => b.ore[r] && !off.includes(r)), lines = linesAt(w, b);
  const says = off.length ? `Sends ${list(off.map((r) => NOUN[r]))}: ${list(off.map((r) => String(b.ore[r])))} ready.` : 'Sends nothing yet. Choose below what goes on the train.';
  return `${says} ${here.length ? `Arrived: ${list(here.map((r) => `${b.ore[r]} ${NOUN[r]}`))}. ` : ''}${lines.length ? '' : trackFrom(w, b) ? 'Its track isn’t finished. Pick Track and click here to go on.' : 'Lay track from here to another station.'}`;
}
/** Who works around a mast. */
function netText(w: World, b: Building): string {
  const n = w.drones.filter((d) => homeOf(w, d) === b.id).length;
  return n ? `${n} ${n === 1 ? 'drone works' : 'drones work'} here.` : SMALL.matches ? 'No drones yet. Select some, then tap this mast.' : 'No drones yet. Select some, then right-click this mast.';
}
/** What the train of a line is up to. */
function lineText(w: World, id: number): string {
  const l = linesOf(w).find((o) => o.id === id);
  if (!l) return 'It doesn’t reach another station yet. Pick Track and click it to go on from where it stops.';
  const here = endOf(w, l, l.way < 0), there = endOf(w, l, l.way > 0);
  if (!here?.done || !there?.done) return 'A station is missing. Build one where the track ends, and the train goes on.';
  const load = cargoText(l);
  if (!l.wait && !l.speed) return 'Waiting for another train to clear the crossing.';
  if (!l.wait) return load ? `On its way with ${load}.` : 'On its way, empty, to fetch something.';
  if (load) return `Unloading ${load}. The station is full of it.`;
  return freight(here, there) + freight(there, here) ? `At a station. It leaves with ${TRAIN.worth} items or more, or after a short wait, and has room for ${trainStats(w).holds}.` : 'Nothing to carry. Choose at each station what it sends.';
}

/** Which networks these drones belong to, once there is more than one. */
function homes(w: World, ds: Drone[]): string {
  const all = zones(w);
  if (all.length < 2) return '';
  const core = ds.filter((d) => homeOf(w, d) === all[0].id).length;
  return core === ds.length ? ' · Core network' : core ? ` · ${core} in the Core network, ${ds.length - core} elsewhere` : ' · Mast network';
}

function gateText(w: World, b: Building): string {
  const needs = billFor(b), n = (b.stage ?? 0) + (b.timer ? 0 : 1), s = GATE.stages[n - 1];
  if (b.off) return 'Broken down. Drones have to repair it before it can go on.';
  if (b.timer) return `Stage ${n} is powering up. Keep it in one piece for ${Math.ceil(b.timer / TICKS_PER_SECOND)} more seconds.`;
  if (!needs) return 'The Gate is open. You did it.';
  if (canCharge(b)) return `Stage ${n} has everything. Powering it up takes ${GATE.seconds} seconds and brings the swarm from every side at once. After that, ${s.gives}.`;
  return `Stage ${n} of ${GATE.stages.length}, ${s.name}: ${needs.map(([r, k]) => `${Math.min(k, b.ore[r])} of ${k} ${NOUN[r]}`).join(', ')}. By belt, or send drones to it.`;
}
/** How many nests a siege cannon would reach from where it stands. */
function nestText(w: World, b: { type: BuildingType; x: number; y: number }): string {
  const c = centre(b), far = reach(w, b), all = w.enemies.filter((e) => e.type === 'nest'), n = all.filter((e) => { const d = Math.hypot(e.x - c.x, e.y - c.y); return d <= far && d >= EFFECTS.cannon.closest; }).length;
  return !all.length ? 'No nests are left. ' : n ? `${n} ${n === 1 ? 'nest' : 'nests'} in reach. ` : 'No nest in reach from here. ';
}

function shopText(b: Building): string {
  if (!b.part) return 'It has made every part this mission needs.';
  const list = PARTS[b.part].needs.map(([r, n]) => `${b.ore[r]} of ${n} ${NOUN[r]}`).join(', ');
  return `${BUILDINGS[b.part].name}: ${b.timer ? 'putting it together.' : `${list}. Feed it by belt, or send drones to it.`}`;
}

/** Phones and small tablets, which get a layout of their own: see `.small` in the styles. */
export const SMALL = matchMedia('(max-width:620px),(max-height:500px),(pointer:coarse) and (max-width:1000px)');

/** Signs for which creature a turret shoots at, for screens without room for words. Each has its own colour. */
const AIM_SIGNS: Record<Aim, [colour: string, drawing: string]> = {
  first: ['#5fe08a', '<path d="M3 12h11M9.5 7l5 5-5 5M20 4v16"/>'],
  last: ['#5cc8ff', '<path d="M4 4v16M9 12h11M15.500 7l5 5-5 5"/>'],
  strong: ['#ff6b7d', '<path fill="currentColor" d="M12 20C5 15 3 11.500 3 8.500a4.500 4.500 0 0 1 9-1 4.500 4.500 0 0 1 9 1c0 3-2 6.500-9 11.500z"/>'],
  weak: ['#ff9d4d', '<path d="M12 20C5 15 3 11.500 3 8.500a4.500 4.500 0 0 1 9-1 4.500 4.500 0 0 1 9 1c0 3-2 6.500-9 11.500zM12 7.500l-2 4 4 1.500-2 4"/>'],
  fast: ['#ffd84a', '<path fill="currentColor" d="M13.500 2L5 13.500h5.500L9 22l9-12h-6z"/>'],
  slow: ['#c79bff', '<path d="M6 3h12M6 21h12M7.500 3c0 5 9 6 9 9s-9 4-9 9M16.500 3c0 5-9 6-9 9s9 4 9 9"/>'],
};
/** A figure in as few letters as possible. */
const brief = (v: string) => v.replace(/ \([^)]*\)/g, '').replace(/ a (hit|shell|bolt)\b/, '').replace(/ a second/g, '/s').replace(/ seconds?\b/g, ' s').replace(/ tiles?\b/g, '').replace(/ times the damage/, 'x').replace(/ times$/, 'x').replace(/ gets through/, '').replace(/ to each/, ' each').replace(/every /, '');
/** Figures left out on small screens. They never change, or are told elsewhere. */
const SKIP = ['Hits', 'Then', 'If slowed', 'Stands on', 'Costs you', 'Pays'];

/** The keys that pick something from the open part of the build menu, in the order of its buttons. */
export const SLOT_KEYS = '1234567890-=';
/** The keys that open each part of the build menu. */
export const TAB_KEYS: Record<string, string> = { z: 'drones', f: 'belts', g: 'production', v: 'defense' };

export class Hud {
  /** Small screens: the turrets to buy are unfolded, and so are the lesser buttons of the build menu. */
  open = false;
  more = false;
  /** Small screens: something is in hand or selected, which takes the place of the build menu. */
  private busy = false;
  private get tight() { return this.folded || this.busy; }
  private labels = new Map<number, HTMLElement>();
  private miniAt = 0;
  /** The open part of the build menu. */
  tab = 'drones';
  private inHand = '';
  private wasCore = false;

  constructor(private r: Renderer, private input: Input) {
    for (const g of document.querySelectorAll<HTMLElement>('[data-group]')) [...g.children].forEach((b, k) => { b.querySelector('kbd')!.textContent = SLOT_KEYS[k] ?? ''; });
    for (const [k, tab] of Object.entries(TAB_KEYS)) document.querySelector(`[data-tab=${tab}] kbd`)!.textContent = k.toUpperCase();
    this.price(false);
    this.steerTree();
    $('aims').append(...(Object.keys(AIMS) as Aim[]).map((aim) => {
      const b = document.createElement('button');
      b.id = `aim-${aim}`;
      const [colour, drawing] = AIM_SIGNS[aim], name = document.createElement('span');
      b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing}</svg>`;
      b.style.setProperty('--sign', colour);
      b.setAttribute('aria-label', AIMS[aim]);
      name.textContent = AIMS[aim];
      b.append(name);
      b.onclick = () => {
        if (this.input.building === null) return;
        this.input.tell({ type: 'aim', id: this.input.building, aim });
        // The sign alone does not say what it means.
        if (SMALL.matches) this.toast(`Target: ${AIMS[aim].toLowerCase()}`);
      };
      return b;
    }));
  }

  private siege = false;
  /** Writes what everything costs: items from the base, or credits in tower defense, where keys also differ. */
  private price(siege: boolean) {
    for (const b of document.querySelectorAll<HTMLElement>('[data-build]')) {
      const type = b.dataset.build as BuildingType, d = BUILDINGS[type], t = siege ? wareOf(type) : undefined, key = b.querySelector('kbd');
      // What a turret fires, under what it costs. In tower defense they never run out.
      const fires = siege ? null : ammoFor(type);
      b.querySelector('small')?.remove();
      if (fires) { const e = document.createElement('small'); e.className = 'fires'; e.style.setProperty('--c', C[fires.res]); e.textContent = `Uses ${fires.name}`; b.append(e); }
      if (key) { key.dataset.key ??= key.textContent!; key.textContent = !t ? key.dataset.key : type === 'block' ? '0' : `${TOWER_TYPES.indexOf(type) + 1}`; }
      b.style.order = t ? `${TOWER_TYPES.indexOf(type)}` : '';
      if (t) { const i = document.createElement('i'), em = document.createElement('em'); i.className = 'cost coin'; em.textContent = ' credits'; i.append(`${t.cost}`, em); b.querySelector('span')!.replaceChildren(i); b.title = t.text; b.setAttribute('aria-disabled', 'false'); continue; }
      b.removeAttribute('aria-disabled');
      // Phones show a coloured gem in place of each name.
      b.querySelector('span')!.replaceChildren(...RESOURCES.filter((r) => d.cost[r]).map((r) => {
        const e = document.createElement('i'), name = document.createElement('em');
        e.className = `cost ${r}`;
        name.textContent = ` ${NOUN[r]}`;
        e.append(`${d.cost[r]}`, name);
        return e;
      }));
      b.title = d.blurb;
    }
  }

  reset() {
    this.miniAt = 0;
    this.labels.forEach((e) => e.remove());
    this.labels.clear();
  }

  /** Makes the lives blink when one is lost. */
  leaked() {
    const e = $('s-lives').parentElement!;
    e.classList.remove('hit');
    void e.offsetWidth;
    e.classList.add('hit');
  }

  toast(msg: string) {
    const box = $('toasts');
    if ([...box.children].some((c) => c.textContent === msg)) return;
    const e = document.createElement('div');
    e.textContent = msg;
    box.append(e);
    if (box.children.length > 3) box.firstElementChild!.remove();
    setTimeout(() => e.remove(), 4000);
  }

  help() {
    const dl = $('keys');
    dl.replaceChildren(...KEYS[this.siege ? (this.input.touch ? 'siegeTouch' : 'siege') : this.input.touch ? 'touch' : 'mouse'].flatMap(([k, v]) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      return [dt, dd];
    }));
    $<HTMLDialogElement>('help').showModal();
  }

  /** Draws the list of creatures, to try them out and choose which ones come. */
  swarm(w: World, use: (t: EnemyType, on: boolean) => void, send: (t: EnemyType) => void) {
    const el = (tag: string, cls: string, txt = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = txt; return e; };
    const faces = this.r.portraits();
    $('beasts').replaceChildren(...[...ENEMY_TYPES, ...(w.mission && !HARD[hardOf(w)].ironbacks ? [] : ['ironback' as const])].map((t) => {
      const d = ENEMIES[t], on = !w.leftOut.includes(t), card = el('div', `beast${on ? '' : ' out'}`), img = document.createElement('img'), text = el('div', 'about');
      img.src = faces[t] ?? '';
      img.alt = '';
      text.append(el('b', '', d.name), el('span', '', d.text), el('i', '', `Health ${d.hp}${d.armour ? `, armour ${d.armour}` : ''}. Speed ${d.speed}. Bite ${d.damage}.${d.from ? ` From wave ${Math.ceil(d.from / packOf(w))}` : t === 'ironback' && !w.mission ? ` From wave ${w.iron ?? Math.ceil(WAVES.iron.from / packOf(w))}` : ''}`));
      const keep = el('button', '', on ? 'In the waves' : 'Left out') as HTMLButtonElement, go = el('button', '', 'Send a few now') as HTMLButtonElement;
      attr(keep, 'aria-pressed', on);
      keep.setAttribute('aria-label', `${d.name}: in the waves`);
      go.setAttribute('aria-label', `Send a few now: ${d.name}`);
      keep.hidden = t === 'crawler';
      keep.onclick = () => use(t, !on);
      go.onclick = () => send(t);
      const row = el('div', 'do');
      row.append(keep, go);
      card.append(img, text);
      // Story missions and scored games decide for themselves what comes.
      if (!w.mission && !w.mode) card.append(row);
      return card;
    }));
    const dialog = $<HTMLDialogElement>('swarm');
    if (!dialog.open) dialog.showModal();
  }

  /** The figures of the turret that is selected or in hand, and what each upgrade on offer would make of them. */
  private facts(w: World, b: { type: BuildingType; ups?: Upgrade3[]; spot?: SpotKind } | undefined, ups: Upgrade3[]) {
    const box = $('facts'), small = SMALL.matches, foe = b ? undefined : w.enemies.find((e) => e.id === this.input.enemy), on = !!foe || (!!w.siege && !!b && !!TOWERS[b.type]);
    document.body.classList.toggle('told', on);
    if (box.hidden !== (!on || small)) box.hidden = !on || small;
    if ($('p-stats').hidden !== (!on || !small)) $('p-stats').hidden = !on || !small;
    if (!on) { this.factKey = ''; return; }
    const now = foe ? foeFacts(w, foe) : factsOf(w, b!), then = foe ? [] : ups.map((u) => factsOf(w, { type: b!.type, spot: b!.spot, ups: [...(b!.ups ?? []), u] }));
    // The total changes with more than one of the choices, so it only shows what it is now.
    const rows = now.map((f, k) => [f.name, f.value, f.name === 'Total' ? '' : then.map((t) => t[k].value).find((v) => v !== f.value) ?? '']);
    const name = foe ? ENEMIES[foe.type ?? 'crawler'].name : BUILDINGS[b!.type].name, key = JSON.stringify([small, name, rows]);
    if (key !== this.factKey) {
      this.factKey = key;
      if (small) $('p-stats').replaceChildren(...rows.filter(([n]) => !SKIP.includes(n)).map(([n, value, next]) => {
        const e = document.createElement('span'), i = document.createElement('i');
        i.textContent = n;
        e.append(i, ` ${brief(value)}`);
        if (next) { const u = document.createElement('u'); u.textContent = ` ${brief(next)}`; e.append(u); }
        return e;
      }));
      text('f-name', name);
      $('f-list').replaceChildren(...rows.flatMap(([name, value, next]) => {
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = name;
        dd.textContent = value;
        if (next) { const i = document.createElement('i'); i.textContent = `Upgrade: ${next}`; dd.append(i); }
        return [dt, dd];
      }));
    }
    const top = `${Math.round($('goal').getBoundingClientRect().bottom + 8)}px`;
    if (box.style.top !== top) box.style.top = top;
  }
  private factKey = '';

  /** Draws the shop of tower defense. The game runs on behind it, so buttons are changed in place: a new one would lose a click under way. */
  shop(w: World, buy: (g: GoodId) => void, take: (r: RelicId) => void) {
    const s = w.siege!, card = (id: string, name: string, lines: [string, string][], foot: string, off: boolean, go: () => void) => {
      const old = document.getElementById(id) as HTMLButtonElement | null;
      if (old) {
        const i = old.querySelector('i')!;
        if (i.textContent !== foot) i.textContent = foot;
        if (old.disabled !== off) old.disabled = off;
        old.onclick = go;
        return old;
      }
      const b = document.createElement('button'), head = document.createElement('b'), low = document.createElement('i');
      b.className = 'card';
      b.id = id;
      head.textContent = name;
      low.textContent = foot;
      b.append(head, ...lines.map(([cls, t]) => { const e = document.createElement('span'); e.className = cls; e.textContent = t; return e; }), low);
      b.disabled = off;
      b.onclick = go;
      return b;
    };
    // Taking a button out and putting it back would also lose the click.
    const fill = (id: string, cards: HTMLElement[]) => { const at = $(id); if (at.children.length !== cards.length || cards.some((c, i) => at.children[i] !== c)) at.replaceChildren(...cards); };
    text('shop-cash', `${Math.floor(s.cash)} credits`);
    $('shop-lives').hidden = !!s.maze;
    text('shop-lives', `${s.lives} ${s.lives === 1 ? 'life' : 'lives'}`);
    fill('goods', (Object.keys(GOODS) as GoodId[]).map((g) => {
      const have = s.goods[g], cost = goodPrice(w, g), full = have >= SHOP.most;
      return card(`good-${g}`, GOODS[g].name, [['', GOODS[g].text]], full ? `Bought ${have} of ${SHOP.most}` : `${cost} credits${cost > s.cash ? `, ${Math.ceil(cost - s.cash)} short` : ''}. Bought ${have} of ${SHOP.most}`, full || cost > s.cash, () => buy(g));
    }));
    for (const id of ['shop-heart', 'relic-title', 'relic-text', 'relics']) $(id).hidden = !hasHeart(w);
    text('shop-heart', s.relic ? 'Swarm heart used' : s.hearts ? '1 swarm heart' : 'No swarm heart yet');
    $('shop-heart').classList.toggle('has', s.hearts > 0);
    text('relic-title', s.relic ? 'Bought with your swarm heart' : s.hearts ? 'You have a swarm heart: pick one' : 'You don’t have a swarm heart yet');
    text('relic-text', s.relic ? '' : s.hearts ? 'It buys one of these, and there will not be another. This cannot be undone.' : w.wave < SIEGE.heartAfter ? `Kill the hive warden that comes with wave ${SIEGE.heartAfter} to win one. It buys one of these four, which differ from game to game.` : 'Kill the hive warden to win it. If it gets through, it comes back with the next wave.');
    fill('relics', offered(w).filter((r) => !s.relic || s.relic === r).map((r) =>
      card(`relic-${r}`, RELICS[r].name, [['gain', RELICS[r].gain], ['loss', RELICS[r].loss]], s.relic ? 'In use' : s.hearts ? 'Take this one' : 'Costs one swarm heart', !!s.relic || !s.hearts, () => take(r))));
    const d = $<HTMLDialogElement>('shop');
    if (!d.open) d.showModal();
  }

  /** The technology shown below the tree. */
  private tech = '';
  /** Draws the research screen. `pick` puts a technology on the list or takes it off, or with `first` moves it to the front. */
  /** How far the tree is zoomed, 1 being full size. Not set: all of it fits. */
  zoom?: number;
  private treeSize = { w: 1, h: 1 };
  private fit() {
    const box = $('tree-box'), s = getComputedStyle(box), pad = parseFloat(s.paddingLeft) * 2 + 2;
    return Math.min(1, (box.clientWidth - pad) / this.treeSize.w, (box.clientHeight - pad) / this.treeSize.h);
  }
  /** Zooms the tree. The point `x`, `y` of its frame stays where it is, normally the middle. */
  zoomTree(to: number | undefined, x?: number, y?: number) {
    const box = $('tree-box'), room = $('tree-room'), tree = $('tree'), least = this.fit(), was = this.scale;
    const z = this.scale = Math.min(1.4, Math.max(least, to ?? least));
    this.zoom = z <= least + 0.001 ? undefined : z;
    const cx = x ?? box.clientWidth / 2, cy = y ?? box.clientHeight / 2, left = room.offsetLeft - box.offsetLeft, top = room.offsetTop - box.offsetTop;
    const px = (box.scrollLeft + cx - left) / was, py = (box.scrollTop + cy - top) / was;
    room.style.cssText = `width:${this.treeSize.w * z}px;height:${this.treeSize.h * z}px`;
    tree.style.transform = `scale(${z})`;
    tree.style.setProperty('--name', `${SMALL.matches ? Math.min(27, 8.5 / z) : Math.min(24, 12 / z)}px`);
    tree.classList.toggle('far', z < 0.72);
    tree.classList.toggle('tiny', z < 0.32);
    box.scrollTo(px * z + left - cx, py * z + top - cy);
    ($('z-out') as HTMLButtonElement).disabled = !this.zoom;
    ($('z-in') as HTMLButtonElement).disabled = z >= 1.4;
    attr($('z-all'), 'aria-pressed', !this.zoom);
  }
  private scale = 1;
  private looked = false;
  /** Wheel, buttons, two fingers, and dragging with the mouse. */
  private steerTree() {
    const box = $('tree-box'), at = (x: number, y: number) => { const r = box.getBoundingClientRect(); return [x - r.left, y - r.top] as const; };
    $('z-out').onclick = () => this.zoomTree(this.scale / 1.3);
    $('z-in').onclick = () => this.zoomTree(this.scale * 1.3);
    $('z-all').onclick = () => this.zoomTree(undefined);
    box.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomTree(this.scale * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)), ...at(e.clientX, e.clientY)); }, { passive: false });
    let apart = 0;
    const span = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    box.addEventListener('touchstart', (e) => { if (e.touches.length === 2) apart = span(e.touches); }, { passive: true });
    box.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !apart) return;
      e.preventDefault();
      const now = span(e.touches), [a, b] = [e.touches[0], e.touches[1]];
      this.zoomTree(this.scale * (now / apart), ...at((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
      apart = now;
    }, { passive: false });
    let from: { x: number; y: number; left: number; top: number } | null = null, moved = false;
    box.addEventListener('pointerdown', (e) => { moved = false; if (e.pointerType === 'mouse' && e.button === 0) from = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop }; });
    addEventListener('pointermove', (e) => {
      if (!from) return;
      if (!e.buttons) { from = null; box.classList.remove('pulled'); return; }
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5) { moved = true; box.classList.add('pulled'); }
      if (moved) box.scrollTo(from.left + from.x - e.clientX, from.top + from.y - e.clientY);
    });
    addEventListener('pointerup', () => { from = null; box.classList.remove('pulled'); });
    // Letting go after a drag doesn't choose what is under the pointer.
    box.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); moved = false; } }, true);
    addEventListener('resize', () => { if ($<HTMLDialogElement>('research').open) this.zoomTree(this.zoom); });
  }

  research(w: World, pick: (id: string, first?: boolean) => void) {
    const el = (tag: string, cls: string, txt = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = txt; return e; };
    const d = $<HTMLDialogElement>('research'), box = $('tree-box'), tree = $('tree'), small = SMALL.matches || innerWidth < 700, fresh = !d.open;
    const ups = UPGRADES.filter((u) => partOf(w, u));
    if (fresh || !ups.some((u) => u.id === this.tech)) this.tech = (current(w) ?? UPGRADES.find((u) => !u.task && stateOf(w, u) === 'open') ?? UPGRADES[0]).id;
    const now = current(w), shown = upgrade(this.tech)!;
    // An upright phone gets taller boxes, so that names still fit in them with the whole tree in view.
    const tall = small && innerHeight > innerWidth, W = tall ? 150 : small ? 138 : 186, H = tall ? 104 : small ? 58 : 62, dx = W + (tall ? 16 : small ? 26 : 40), dy = tall ? 142 : small ? 68 : 74;
    const top = Math.min(...ups.map((u) => u.row)), at = (u: Upgrade) => ({ x: stepOf(u, w) * dx + 4, y: (u.row - top) * dy + 4 });
    text('r-now', now ? `Working on ${now.name}${w.queue.length > 1 ? `, then ${w.queue.length - 1} more` : ''}` : w.queue.length ? `${upgrade(w.queue[0])!.name} waits until a nest is destroyed` : 'Nothing chosen');
    // Lines from everything that comes first. Those of the technology that is shown stand out.
    const before = new Set(pathTo({ ...w, research: [] }, shown.id));
    const lines: string[] = [];
    for (const u of ups) for (const id of comesAfter(w, u)) {
      const o = upgrade(id)!, a = at(o), b = at(u), x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, bend = Math.max(18, (dx - W) * 0.6), start = Math.max(x1, x2 - (dx - W));
      const cls = before.has(u.id) ? 'lit' : w.research.includes(id) ? 'done' : '';
      const path = `<path class="${cls}" d="M${x1} ${y1}H${start}C${start + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}"/>`;
      if (cls === 'lit') lines.push(path); else lines.unshift(path);
    }
    const wide = 4 + Math.max(...ups.map((u) => stepOf(u, w))) * dx + W + 4, high = (Math.max(...ups.map((u) => u.row)) - top) * dy + H + 8;
    tree.style.width = `${wide}px`;
    tree.style.height = `${high}px`;
    this.treeSize = { w: wide, h: high };
    tree.innerHTML = `<svg width="${wide}" height="${high}" aria-hidden="true">${lines.join('')}</svg>`;
    for (const u of ups) {
      const s = stateOf(w, u), p = at(u), share = shareOf(w, u), e = el('button', `up ${s}`) as HTMLButtonElement;
      e.style.cssText = `left:${p.x}px;top:${p.y}px;width:${W}px;height:${H}px;--share:${share * 100}%`;
      e.dataset.tech = u.id;
      e.setAttribute('aria-pressed', `${u === shown}`);
      e.append(el('b', '', u.name), el('span', '', s === 'done' ? 'Done' : s === 'never' ? 'Not on this map' : u.task ? 'Destroy a nest' : asksFor(u).map((r) => `${u.cost[r]} ${NOUN[r]}`).join(', ')));
      if (s === 'now' || s === 'queued') e.append(el('i', '', `${w.queue.indexOf(u.id) + 1}`));
      e.onclick = () => { this.tech = u.id; this.research(w, pick); $('tree').querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true }); };
      tree.append(e);
    }
    // About the one that is chosen.
    const s = stateOf(w, shown), about = el('div', 'about'), acts = el('div', 'acts'), todo = pathTo(w, shown.id).filter((id) => id !== shown.id && !upgrade(id)!.task && !w.queue.includes(id));
    about.append(el('b', '', shown.name), el('p', '', `${shown.text}.`));
    const fires = shown.unlocks ? ammoFor(shown.unlocks) : null;
    if (fires) { const p = el('p', 'fires', `Its ammo is ${fires.name}, ${fires.how}.`); p.style.setProperty('--c', C[fires.res]); about.append(p); }
    if (shown.task) { if (s !== 'done') about.append(el('p', 'needs', 'Destroy any nest, with a siege cannon or with turrets. There is nothing to hand in.')); }
    else if (s !== 'done') about.append(el('p', 'needs', `Labs need ${asksFor(shown).map((r) => (given(w, shown, r) ? `${shown.cost[r]} ${NOUN[r]} (${given(w, shown, r)} handed in)` : `${shown.cost[r]} ${NOUN[r]}`)).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`));
    const first = comesAfter(w, shown);
    if (first.length && s !== 'done') { const p = el('p', '', 'Comes after '); first.forEach((id, k) => { if (k) p.append(k === first.length - 1 ? ' and ' : ', '); p.append(el('span', w.research.includes(id) ? 'got' : 'need', `${upgrade(id)!.name}${w.research.includes(id) ? ' (done)' : ''}`)); }); p.append('.'); about.append(p); }
    if (s === 'never') about.append(el('p', '', 'It takes verdanite, and there is none on this map.'));
    const act = (label: string, main: boolean, f: () => void) => { const b = el('button', main ? 'main' : '', label) as HTMLButtonElement; b.onclick = f; acts.append(b); };
    const more = todo.length ? ` and ${todo.length} before it` : '';
    if (!shown.task && (s === 'open' || s === 'later')) { act(w.queue.length ? `Add to the list${more}` : `Research this${more}`, true, () => pick(shown.id)); if (w.queue.length) act('Do it first', false, () => pick(shown.id, true)); }
    if (s === 'queued') act('Do it first', true, () => pick(shown.id, true));
    if (s === 'now' || s === 'queued') act('Take it off the list', false, () => pick(shown.id));
    $('r-info').replaceChildren(about, acts);
    if (fresh) { d.showModal(); const p = at(shown);
      // A big screen starts with everything in view, a small one close to what is being worked on.
      if (!this.looked) { this.looked = true; if (this.fit() < 0.32) this.zoom = 1; }
      this.zoomTree(this.zoom);
      box.scrollTo((p.x + W / 2) * this.scale - box.clientWidth / 2, (p.y + H / 2) * this.scale - box.clientHeight / 2); tree.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true }); }
  }

  /** Choices about how much to show. Kept between visits. */
  folded = false;
  shut = false;
  showLabels = true;

  update(w: World, speed: number, time: number) {
    const siege = w.siege, small = SMALL.matches;
    document.body.classList.toggle('small', small);
    if (!!siege !== this.siege) {
      this.siege = !!siege;
      document.body.classList.toggle('siege', this.siege);
      this.price(this.siege);
      $('remove').firstChild!.textContent = siege ? 'Sell' : 'Remove';
      for (const e of document.querySelectorAll<HTMLElement>('.lives,.cash')) e.hidden = !siege;
      for (const id of ['s-drones', 's-points', 's-blue', 's-red']) $(id).parentElement!.hidden = this.siege;
      $('ores').title = siege ? 'Credits, from kills and from waves you beat' : 'Everything you have, in the Core and in depots';
      $('shop-open').hidden = !siege;
      if (!siege) this.tab = 'drones';
    }
    if (siege) {
      this.tab = 'defense';
      const score = scoreOf(w);
      text('s-lives', siege.maze ? (score < 1e6 ? points(score) : `${(score / 1e6).toFixed(2)}M`) : String(siege.lives));
      text('s-lives-is', siege.maze ? 'points' : 'lives');
      document.body.classList.toggle('trial', !!siege.maze);
      text('s-cash', String(Math.floor(siege.cash)));
      text('shop-n', siege.hearts ? 'Swarm heart ready' : '');
      $('shop-open').classList.toggle('main', siege.hearts > 0);
      for (const type of [...TOWER_TYPES, 'block' as const]) attr(document.querySelector(`[data-build=${type}]`)!, 'aria-disabled', wareOf(type)!.cost > siege.cash);
    }
    const core = getCore(w), cap = droneCap(w), idle = w.drones.filter((d) => !d.job).length;
    // Buildings can be paid for from any storage, so the total is what counts.
    for (const r of ['blue', 'red'] as const) text(`s-${r}`, String(totalOre(w, r)));
    const tech = current(w);
    text('s-points', tech ? `${Math.floor(shareOf(w, tech) * 100)}%` : '–');
    text('s-drones', `${w.drones.length}/${cap}`);
    for (const b of document.querySelectorAll<HTMLElement>('[data-speed]')) attr(b, 'aria-pressed', +b.dataset.speed! === speed);
    for (const b of document.querySelectorAll<HTMLElement>('[data-build]')) attr(b, 'aria-pressed', this.input.ghost?.type === b.dataset.build);

    for (const t of ['belt', 'shield', 'rail', 'remove'] as const) attr($(t), 'aria-pressed', this.input.tool === t);
    attr($('auto'), 'aria-pressed', w.autoLoad);
    text('auto-n', w.autoLoad ? 'on' : 'off');
    attr($('mend'), 'aria-pressed', w.autoRepair);
    text('mend-n', w.autoRepair ? 'on' : 'off');
    // Labs with nothing to do are worth pointing out.
    const ready = !tech && w.buildings.some((b) => b.type === 'lab' && b.done) && UPGRADES.some((u) => !u.task && stateOf(w, u) === 'open') ? 1 : 0;
    text('tree-n', small || innerWidth <= 900 ? (ready ? '!' : '') : tech ? tech.name : ready ? 'pick something' : '');
    text('idle-n', small || innerWidth <= 900 ? (idle ? `${idle}` : '') : `${idle} idle`);
    attr($('idle'), 'aria-disabled', idle === 0);
    const secs = Math.ceil(core.timer / TICKS_PER_SECOND);
    text('drone-n', core.queue ? (core.timer ? `${secs} s, ${core.queue} queued` : `waiting for ${DRONE.cost} ${NOUN.blue}`)
      : w.drones.length >= cap ? 'limit reached' : `${DRONE.cost} ${NOUN.blue}`);
    attr($('drone'), 'aria-disabled', w.drones.length + core.queue >= cap);

    for (const b of document.querySelectorAll<HTMLElement>('[data-build]')) b.hidden = !unlocked(w, b.dataset.build as BuildingType);
    // Drone bays are limited, so the button counts them.
    const bays = w.buildings.filter((b) => b.type === 'bay').length, most = bayCap(w), bay = document.querySelector<HTMLElement>('[data-build=bay]')!;
    if (!siege) {
      attr(bay, 'aria-disabled', bays >= most);
      const name = bay.querySelector('b')!, label = `Drone bay ${bays}/${most}`;
      if (name.textContent !== label) name.textContent = label;
    }
    $('belt').hidden = !allowed(w, 'belt');
    $('rail').hidden = !unlocked(w, 'stop');
    $('shield').hidden = !allowed(w, 'pylon');
    $('tree-open').hidden = !allowed(w, 'lab');
    document.querySelector<HTMLElement>('[data-tab=production]')!.hidden = !allowed(w, 'smelter');
    if (this.tab === 'production' && !allowed(w, 'smelter')) this.tab = 'drones';
    for (const t of document.querySelectorAll<HTMLElement>('[data-tab]')) attr(t, 'aria-selected', t.dataset.tab === this.tab);
    const shut = siege ? small && !this.open : this.shut;
    for (const g of document.querySelectorAll<HTMLElement>('[data-group]')) g.hidden = shut || g.dataset.group !== this.tab;
    $('build').classList.toggle('shut', shut);
    attr($('build-open'), 'aria-expanded', this.open);
    $('build-open').classList.toggle('main', !this.open);
    $('tabs').classList.toggle('more', this.more);
    attr($('more'), 'aria-expanded', this.more);
    $('more').classList.toggle('main', !this.more && ready > 0);
    attr($('labels-on'), 'aria-pressed', this.showLabels);
    // Whoever selects the Core most likely wants a drone.
    const onCore = this.input.building === core.id;
    if (onCore && !this.wasCore && !siege) { this.tab = 'drones'; this.shut = false; }
    this.wasCore = onCore;
    // Whatever is in hand belongs to a group, so show that one when it is picked up with a key.
    const inHand = this.input.ghost ? `[data-build=${this.input.ghost.type}]` : this.input.tool && this.input.tool !== 'remove' ? `#${this.input.tool}` : '';
    if (inHand !== this.inHand) {
      this.inHand = inHand;
      if (inHand) this.open = false;
      const group = inHand && document.querySelector<HTMLElement>(inHand)?.closest<HTMLElement>('[data-group]');
      if (group) { this.tab = group.dataset.group!; if (!small) this.shut = false; }
    }
    text('s-stock', siege ? '' : RESOURCES.filter((r) => r !== 'blue' && r !== 'red').map((r) => [totalOre(w, r), r] as const).filter(([n]) => n).map(([n, r]) => `${n} ${NOUN[r]}`).join('\n'));

    this.panel(w);
    this.wave(w);
    this.goal(w);
    this.drawLabels(w);
    if (time - this.miniAt > 0.15) { this.miniAt = time; this.minimap(w); }
  }

  private wave(w: World) {
    const s = Math.max(0, Math.ceil((w.nextWave - w.tick) / TICKS_PER_SECOND));
    const small = SMALL.matches;
    $('goal').classList.toggle('folded', this.tight);
    attr($('wave'), 'aria-expanded', !this.tight);
    // On a phone, messages appear under the goal, however tall it is.
    $('toasts').style.top = innerWidth <= 620 ? `${$('goal').getBoundingClientRect().bottom + 8}px` : '';
    const near = attackers(w).length, last = lastStand(w), done = !!w.siege?.maze && w.cleared >= wavesOf(w), busy = !last && locked(w), left = near + (w.siege?.queue.length ?? 0);
    text('w-next', last ? (this.tight ? 'Last' : 'Last wave') : done ? 'Done' : busy ? `Wave ${w.wave}${w.siege?.maze && !(this.tight && small) ? ` of ${wavesOf(w)}` : ''}` : `${this.tight ? '' : `Wave ${w.wave + 1} in `}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    text('w-mix', done ? 'All waves are through.' : last ? (w.siege?.maze ? `The last wave. ${left} still running.` : `${left} ${left === 1 ? 'creature' : 'creatures'} left. Stop them to win.`) : (busy ? 'Next, once these are gone:\n' : '') + inWords(w, w.wave + 1) + (w.siege ? `\nThen: ${waveMix(w, w.wave + 2).filter((m) => m.type !== 'crawler').map((m) => `${ENEMIES[m.type].name.toLowerCase()}s`).join(', ') || 'crawlers'}` : '')
      + (w.iron && w.wave + 1 < w.iron && !w.leftOut.includes('ironback') ? `\nFrom wave ${w.iron}: ironbacks. Bullets bounce off them` : ''));
    text('w-now', near ? `${near}${this.tight && small ? '' : (w.siege?.maze ? ' running' : ' attacking')}` : '');

    $('w-call').hidden = last || busy || done;
    text('w-call', w.siege && earlyPay(w) ? `Call it now: +${earlyPay(w)}` : 'Call it now');

    // Markers at the edge of the screen: where the next wave will come from.
    const from = last || done ? [] : origins(w, w.wave + 1);
    const marks = $('marks');
    while (marks.children.length < from.length) marks.append(document.createElement('span'));
    [...marks.children].forEach((el, i) => {
      const e = el as HTMLElement, p = from[i];
      e.hidden = !p || w.lost;
      if (!p) return;
      // On a phone, keep clear of the boxes along the top.
      const top = innerWidth <= 620 ? Math.max($('goal').getBoundingClientRect().bottom, $('side').getBoundingClientRect().bottom) + 36 : $('top').offsetHeight + 40, bottom = $('comm').hidden ? innerHeight - Math.max($('build').offsetHeight, $('panel').offsetHeight) - 56 : $('comm').getBoundingClientRect().top - 30, side = 70;
      const v = this.r.toView(p.x - this.r.target.x, p.y - this.r.target.y);
      // Follow the direction out from the middle of the screen until it meets the edge.
      const cx = innerWidth / 2, cy = (top + bottom) / 2, len = Math.hypot(v.x, v.y) || 1, dx = v.x / len, dy = v.y / len;
      const reach = Math.min((cx - side) / Math.max(1e-3, Math.abs(dx)), (bottom - top) / 2 / Math.max(1e-3, Math.abs(dy)));
      const label = `Wave ${w.wave + 1}`;
      if (e.textContent !== label) e.textContent = label;
      const x = cx + dx * reach;
      let y = cy + dy * reach;
      // Slide down past the goal and the minimap instead of covering them.
      for (const box of [$('goal'), $('side')]) {
        const q = box.getBoundingClientRect(), half = e.offsetWidth / 2 + 14;
        if (x + half > q.left && x - half < q.right && y - 30 < q.bottom) y = q.bottom + 32;
      }
      e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;
      e.style.setProperty('--turn', `${Math.atan2(dy, dx)}rad`);
      // The arrow touches the edge of its tag, whichever way it points.
      e.style.setProperty('--far', `${(Math.min(e.offsetWidth / 2 / Math.max(1e-3, Math.abs(dx)), e.offsetHeight / 2 / Math.max(1e-3, Math.abs(dy))) + 10).toFixed(1)}px`);
    });
  }

  /** Where the current goal is, if it has a place. */
  goalAt(w: World) { return (goalsOf(w)[w.objective] as Goal | undefined)?.at?.(w); }

  private goal(w: World) {
    const o = goalsOf(w)[w.objective];
    $('g-show').hidden = !this.goalAt(w);
    if (!o) {
      const s = Math.floor((w.finishedTick ?? 0) / TICKS_PER_SECOND);
      if (w.siege?.maze) {
        text('g-title', 'Every medal won');
        text('g-count', points(scoreOf(w)));
        text('g-hint', 'How far can you push it?');
        $('g-bar').style.width = '100%';
        return;
      }
      text('g-title', 'All goals complete');
      text('g-count', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
      text('g-hint', 'The waves keep coming. Start another game from the menu when you like.');
      $('g-bar').style.width = '100%';
      return;
    }
    const p = Math.min(o.goal, o.progress(w));
    text('g-title', o.title);
    const time = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    text('g-count', o.show === 'time' ? `${time(p)} of ${time(o.goal)}` : o.show === 'points' ? `${points(p)} of ${points(o.goal)}` : o.show === 'percent' ? `${p}%` : `${p}/${o.goal}`);
    text('g-hint', (this.input.touch && o.touchHint) || o.hint);
    $('g-bar').style.width = `${(p / o.goal) * 100}%`;
  }

  private panel(w: World) {
    const { ghost, selected, building, tool, trace } = this.input;
    const belt = this.input.belt === null ? undefined : deckAt(w, this.input.belt) ?? beltAt(w, this.input.belt);
    const b = building === null ? undefined : getBuilding(w, building);
    const small = SMALL.matches, foe = small && !b && !ghost && !tool ? w.enemies.find((e) => e.id === this.input.enemy) : undefined;
    const line = b || belt || foe || tool || ghost ? undefined : railsOf(w).find((l) => l.id === this.input.line);
    $('panel').hidden = !ghost && !tool && !selected.size && !b && !belt && !foe && !line;
    // The Core and drones need the build menu beside them.
    this.busy = small && (!!ghost || !!tool || !!belt || !!foe || !!line || (!!b && (b.type !== 'core' || !!w.siege)));
    document.body.classList.toggle('busy', this.busy);
    $('p-close').hidden = !small || !!ghost || !!tool;
    const part = this.input.partial();
    $('place-ok').hidden = !part && (!ghost || !this.input.touch || ghost.type === 'block');
    text('place-ok', part ? (small ? `Lay it (${part.cost})` : `Lay it this far: ${part.cost} ${NOUN.plate}`) : ghost && canTurn(ghost.type) ? 'Place' : 'Place here');
    $('place-no').hidden = !ghost && !tool;
    text('place-no', part ? 'Cancel' : tool || (ghost?.type === 'block' && this.input.touch) ? 'Done' : 'Cancel');
    $('remove-line').hidden = !!tool || !!ghost || (!belt && !line);
    $('remove-tile').hidden = !!tool || !!ghost || !belt;
    const stop = !tool && !ghost && b?.type === 'stop' ? b : undefined;
    attr2($('holds'), 'aria-label', stop ? 'What it sends' : 'What it takes');
    const pick = ghost ?? (tool ? null : b), choices = pick ? options(w, pick === stop ? 'depot' : pick.type) : [];
    $('holds').hidden = !choices.length;
    $('holds-tab').hidden = !ghost || this.input.touch;
    for (const r of RESOURCES) { $(`holds-${r}`).hidden = !choices.includes(r); attr($(`holds-${r}`), 'aria-pressed', stop ? !!stop.sends?.includes(r) : !!pick && (recipeOf(pick)?.to ?? pick.holds) === r); }
    const machine = !tool && !ghost && b?.done && switchable(b);
    $('switch').hidden = !machine;
    if (machine) { text('switch', b.paused ? 'Switch on' : 'Switch off'); $('switch').classList.toggle('main', !!b.paused); }
    const rise = machine && !w.siege ? nextMark(w, b!) : undefined, going = machine && !!b!.raise, same = rise ? w.buildings.filter((o) => o.type === b!.type && nextMark(w, o)).length : 0;
    const ready = !tool && !ghost && !!b && canCharge(b);
    $('raise').hidden = !rise && !going && !ready;
    $('raise').classList.toggle('main', !going);
    if (ready) text('raise-text', `Power up stage ${(b!.stage ?? 0) + 1}`);
    if (rise) text('raise-text', `${small ? '' : 'Upgrade to '}Mark ${(b!.mark ?? 1) + 1}: ${RESOURCES.filter((r) => rise[r]).map((r) => `${rise[r]} ${NOUN[r]}`).join(', ')}`);
    else if (going) text('raise-text', 'Stop the upgrade');
    $('raise-all').hidden = same < 2;
    if (same > 1) text('raise-all', `Upgrade all ${same}`);
    $('demolish').hidden = !!tool || !!ghost || !b || isFixed(b);
    const armed = ghost ?? (tool ? undefined : b), fires = armed && !w.siege ? ammoFor(armed.type) : null;
    $('p-ammo').hidden = !fires;
    if (fires) { text('p-ammo', small ? fires.name : `Ammo: ${fires.name}`); $('p-ammo').style.setProperty('--c', C[fires.res]); text('p-how', small ? '' : `${fires.how[0].toUpperCase()}${fires.how.slice(1)}.`); }
    $('p-how').hidden = !fires || small;
    text('demolish', w.siege && b && wareOf(b.type) ? `Sell${small ? '' : ' for'} ${sellPrice(b.type)}` : 'Remove');
    const ups = w.siege && b && !tool && !ghost && canRank(b) ? upgradesFor(b.type, b.ups?.length) : [];
    for (const id of ['power', 'rate', 'range'] as const) { const u = ups.find((o) => o.id === id); $(`up-${id}`).hidden = !u; if (u) text(`up-${id}-text`, u.text); }
    this.facts(w, ghost ?? (tool ? undefined : b), ups.map((u) => u.id));
    const aims = !!w.siege && !!b && !tool && !ghost && canAim(b.type);
    $('aims').hidden = !aims;
    document.body.classList.toggle('aiming', small && aims);
    if (aims) for (const a of Object.keys(AIMS)) attr($(`aim-${a}`), 'aria-pressed', (b!.aim ?? 'first') === a);
    text('p-zone-text', small ? 'Move' : 'Move to another network');
    $('p-bridge').hidden = tool !== 'belt';
    text('p-bridge-text', small ? (this.input.bridge ? 'Bridge' : 'Split') : this.input.bridge ? 'Crossings: bridge' : 'Crossings: split');
    $('p-turn').hidden = !ghost || !canTurn(ghost.type);
    $('p-zone').hidden = !w.zones || !!tool || !!ghost || !selected.size || zones(w).length < 2;
    $('cancel-drone').hidden = !!tool || !!ghost || b?.type !== 'core' || !b.queue;
    if (tool === 'zone') {
      text('p-title', 'Move drones');
      text('p-text', `Click the mast ${selected.size === 1 ? 'this drone' : `these ${selected.size} drones`} should work around, or the Core.`);
    } else if (tool === 'shield') {
      const plan = this.input.plan(), fresh = plan ? plan.points.filter((t) => !w.buildings.some((o) => o.y * w.size + o.x === t)).length : 0;
      text('p-title', 'Shield wall');
      text('p-text', this.input.corner === null ? 'Click where the first corner goes, or on a pylon to continue from it.'
        : !plan ? 'Pick the next corner.' : plan.ok ? `${fresh * BUILDINGS.pylon.cost.blue} ${NOUN.blue}. Right-click to end the wall` : 'Blocked. Pylons need free ground, with nothing built in between.');
    } else if (tool === 'rail') {
      const plan = this.input.rail(), have = totalOre(w, 'plate');
      text('p-title', 'Track');
      text('p-text', !plan ? 'Click a train station to start from, or the end of unfinished track.' : plan.why && plan.tiles.length ? `${plan.why}.` : plan.tiles.length < 2 || (!plan.cost && !plan.ok) ? 'Now click another station, or any place the track should pass.'
        : `${plan.cost} ${NOUN.plate}${plan.cost > have ? ` needed, you have ${have}` : plan.ok ? `, train included${plan.crosses ? '. It crosses another line, so trains will wait for each other' : ''}. Click to lay it` : this.input.partial() ? ` so far. Click to go on, or ${small ? 'lay it' : 'press Enter to lay it'} up to the last point and finish it later` : '. Go on to another station, or click to pick this place'}.`);
    } else if (tool === 'remove') {
      const a = this.input.area();
      const n = a ? inArea(w, a.x0, a.y0, a.x1, a.y1).length : 0;
      const belts = a ? w.belts.filter((t) => { const x = t.tile % w.size, y = Math.floor(t.tile / w.size); return x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1; }).length : 0;
      text('p-title', w.siege ? 'Sell' : 'Remove');
      text('p-text', w.siege ? (n ? `${n} ${w.siege.maze ? (n === 1 ? 'square' : 'squares') : n === 1 ? 'turret' : 'turrets'}` : this.input.touch ? (w.siege.maze && locked(w) ? 'Nothing can be sold until this wave is gone.' : 'Tap to sell. Hold, then drag, for an area.') : 'Click a turret, or drag over several, to sell them.') : n + belts ? `${n} ${n === 1 ? 'building' : 'buildings'} and ${belts} ${belts === 1 ? 'belt' : 'belts'}` : this.input.touch ? 'Tap to remove. Hold, then drag, for an area.' : 'Drag over an area to clear everything in it except the Core.');
    } else if (tool === 'belt') {
      const cost = trace ? beltCost(w, trace.belts()) : 0, overs = trace ? trace.belts().filter((t) => t.up).length : 0, have = totalOre(w, 'blue');
      text('p-title', 'Belt');
      text('p-text', !trace ? 'Hold and trace a path from storage or a machine. Draw on through turrets to feed them, and across belts to bridge them.'
        : trace.turnsAtOnce ? 'Go one tile straight out of the building before turning, or it takes nothing from it.'
        : trace.blocked ? 'No room for a bridge. It crosses plain, straight belts, with a free tile before and after them.'
        : trace.steep ? `Too close to a train station. Track needs ${CLIMB} free tiles to climb over a belt.`
        : cost > have ? `${cost} ${NOUN.blue} needed, you have ${have}` : `${cost} ${NOUN.blue}${overs ? `, over ${overs === 1 ? 'one belt' : `${overs} belts`}` : ''}${trace.belts().some((t) => t.split) ? ', with a splitter' : ''}${trace.turns ? '. Turns this belt around' : ''}${trace.turns && trace.end === null ? '' : trace.end === null ? '. Trace into a building to connect it' : beltAt(w, trace.end) ? ', merging into the other belt' : ', connected'}${trace.tiles.length && w.ore[trace.tiles[0]] > 0 ? '. Belts don’t mine: start from a depot that drones fill' : ''}`);
    } else if (ghost && w.siege) {
      const t = wareOf(ghost.type)!, short = Math.ceil(t.cost - w.siege.cash);
      text('p-title', BUILDINGS[ghost.type].name);
      text('p-text', short > 0 ? `${short} more credits needed` : ghost.type === 'block' && this.input.touch ? 'Tap to place. Hold, then drag, for a row.' : ghost.ok && small ? (ghost.spot ? SPOTS[ghost.spot].text : `${t.cost} credits. Tap where it goes.`) : ghost.ok ? (ghost.spot ? `On this square: ${SPOTS[ghost.spot].text}. ` : '') + t.text : w.siege.maze ? `${whyNot(w, ghost.type, ghost.x, ghost.y) ?? ''}.` : small ? 'Tap a free patch on high ground.' : 'Turrets stand on the square patches on high ground. Each patch holds one.');
    } else if (b && w.siege && TOWERS[b.type]) {
      const next = nextRank(b), n = b.kills ?? 0, rank = b.ups?.length ?? 0;
      text('p-title', `${BUILDINGS[b.type].name}${rank ? ` ${'★'.repeat(rank)}` : ''}`);
      text('p-text', small ? `${n} ${n === 1 ? 'kill' : 'kills'}, ${canRank(b) ? 'pick an upgrade' : next ? `upgrade at ${next}` : 'fully upgraded'}` : `${n} ${n === 1 ? 'kill' : 'kills'}, assists included. ${canRank(b) ? 'Pick an upgrade:' : next ? `Next upgrade at ${next}. ${TOWERS[b.type]!.text}` : `Fully upgraded. ${TOWERS[b.type]!.text}`}`);
    } else if (b && w.siege) {
      text('p-title', BUILDINGS[b.type].name);
      text('p-text', wareOf(b.type)?.text ?? (w.siege.maze ? 'They run for it. Nothing is lost when they get here, but they stop earning you points.' : `Keep them away from it. ${w.siege.lives} lives left.`));
    } else if (ghost) {
      text('p-title', ghost.type === 'depot' ? `${RES_NAMES[ghost.holds]} depot` : BUILDINGS[ghost.type].name);
      text('p-text', ghost.ok ? `${ghost.type === 'cannon' ? nestText(w, ghost) : ''}${rateText(w, { ...ghost, ammo: 0, good: 0 } as unknown as Building)}${BUILDINGS[ghost.type].blurb}` : !inReach(w, ghost.type, ghost.x, ghost.y, ghost.turned) ? (ghost.type === 'net' ? 'Too close to the Core or to another mast.' : 'No drone network here. Build a network mast first.') : onHigh(w, ghost) ? 'Only train track can be built on high ground.' : 'Blocked here. Find clear ground.');
    } else if (b) {
      const d = BUILDINGS[b.type];
      text('p-title', b.type === 'depot' ? `${RES_NAMES[b.holds]} depot${b.done ? '' : ' site'}` : b.done ? `${d.name}${(b.mark ?? 1) > 1 ? ` Mark ${b.mark}` : ''}` : `${d.name} site`);
      const hands = b.done && b.type !== 'net' && !w.siege ? workersOf(w, b).length : 0, crew = hands ? ` ${hands} ${hands === 1 ? 'drone works' : 'drones work'} for it, ringed in yellow.` : '';
      text('p-text', (b.raise ? `On its way to Mark ${(b.mark ?? 1) + 1}, and still working. Brought: ${RESOURCES.filter((r) => billOf(b)[r]).map((r) => `${broughtTo(b)[r]} of ${billOf(b)[r]} ${NOUN[r]}`).join(', ')}. ${crewOf(w, b.id) ? `Drones on it: ${crewOf(w, b.id)}` : 'Drones come once the parts have been made.'}` : b.done && b.paused ? `Switched off. It uses nothing, and drones and belts bring it nothing.${b.timer ? ' It is finishing what it had started.' : ''}` : b.done
        ? b.type === 'depot' ? depotText(w, b) : b.type === 'core' ? `Holds ${RESOURCES.filter((r) => d.storage[r] && (b.ore[r] || r === 'blue' || r === 'red')).map((r) => `${b.ore[r]} of ${d.storage[r]} ${NOUN[r]}`).join(', ')}.` : b.type === 'gate' ? gateText(w, b) : b.type === 'workshop' ? shopText(b) : b.type === 'stop' ? stopText(w, b) : b.type === 'net' ? netText(w, b) : d.device ? `${b.off ? 'Broken down. Drones have to repair it. ' : b.timer ? 'Running. ' : ''}${d.blurb}` : (d.turret && inGoo(w, b) ? 'Covered in goo, so it fires at half speed. ' : '') + rateText(w, b) + (d.makes ? `Holds ${RESOURCES.filter((r) => b.ore[r]).map((r) => some(b.ore[r], r)).join(', ') || 'nothing yet'}.`
          : d.turret ? `${b.ammo} of ${maxShots(w, b)} shots loaded${d.turret.kind === 'gun' ? `: ${b.good} ammo (yellow), ${b.ammo - b.good} raw cyrium (blue)` : ''}. ${b.type === 'cannon' ? nestText(w, b) : ''}${d.turret.kind === 'gun' ? '' : d.blurb}`
          : d.lab ? (current(w) ? `Working on ${current(w)!.name}: ${handedIn(w, current(w)!)}.` : w.queue.length ? `${upgrade(w.queue[0])!.name} waits until a nest is destroyed. Pick something else in Research, or go and break one.` : 'Nothing to work on. Open Research and pick something.') : b.type === 'rig' ? rigText(w, b) : d.blurb)
        : `${RESOURCES.filter((r) => d.cost[r]).map((r) => `${b.delivered[r]} of ${d.cost[r]} ${NOUN[r]}`).join(', ')} delivered. Drones on it: ${crewOf(w, b.id)}`) + crew);
    } else if (belt) {
      const d = destination(w, belt);
      text('p-title', belt.up ? 'Belt bridge' : belt.split ? 'Splitter' : merges(w, belt) ? 'Merger' : 'Belt');
      text('p-text', d ? `Carries up to ${per(beltRate(w))} items a second. Delivers to: ${d.type === 'depot' ? `${RES_NAMES[d.holds].toLowerCase()} depot` : BUILDINGS[d.type].name}` : 'Leads nowhere. Extend it into a building.');
    } else if (line) {
      text('p-title', 'at' in line ? 'Train line' : 'Unfinished track');
      text('p-text', lineText(w, line.id));
    } else if (foe) {
      text('p-title', ENEMIES[foe.type ?? 'crawler'].name);
      text('p-text', foe.type === 'nest' ? ENEMIES.nest.text : '');
    } else if (selected.size) {
      const n = new Map<string, number>();
      for (const d of w.drones) if (selected.has(d.id)) n.set(STATUS[d.status], (n.get(STATUS[d.status]) ?? 0) + 1);
      text('p-title', `${selected.size} ${selected.size === 1 ? 'drone' : 'drones'}`);
      text('p-text', [...n].map(([s, k]) => (selected.size === 1 ? s : `${k} ${s}`)).join(' · ') + homes(w, w.drones.filter((d) => selected.has(d.id))));
    }
  }

  private drawLabels(w: World) {
    const seen = new Set<number>(), small = SMALL.matches, taken: { x: number; y: number; w: number; h: number }[] = [];
    // Labels never cover each other. The important ones are placed first, and one that finds no room nearby is left out.
    const rank = (l: { id: number; warn: boolean; health: number; meter?: number }) => (l.id === this.input.building ? 0 : l.id < 0 ? 3 : l.warn ? 1 : l.health < 1 ? 2 : l.meter !== undefined ? 4 : 5);
    // Nor do they cover the tags that show where a wave comes from.
    for (const m of $('marks').children) { const r = m.getBoundingClientRect(); if (r.width) taken.push({ x: r.left + r.width / 2, y: r.top - 18, w: r.width + 36, h: r.height + 36 }); }
    const list = this.r.labels(w).filter((l) => (this.showLabels || l.id === this.input.building) && l.x > -80 && l.x < innerWidth + 80 && l.y > -40 && l.y < innerHeight + 40)
      .sort((a, b) => rank(a) - rank(b) || a.id - b.id);
    for (const l of list) {
      const wide = Math.max(l.meter === undefined ? 0 : 58, l.text.length * (small ? 6.2 : 6.8) + (small ? 10 : 14)), high = (small ? 18 : 20) + (l.meter !== undefined ? 8 : l.health < 1 ? 6 : 0);
      const down = [0, 12, -12, 22].find((d) => !taken.some((o) => Math.abs(o.x - l.x) < (o.w + wide) / 2 + 2 && l.y + d < o.y + o.h + 1 && o.y < l.y + d + high + 1));
      if (down === undefined) continue;
      l.y += down;
      taken.push({ x: l.x, y: l.y, w: wide, h: high });
      seen.add(l.id);
      let e = this.labels.get(l.id);
      if (!e) { e = document.createElement('span'); $('labels').append(e); this.labels.set(l.id, e); }
      if (e.textContent !== l.text) e.textContent = l.text;
      e.className = `${l.warn ? 'warn' : ''}${l.health < 1 ? ' hurt' : ''}${l.meter === undefined ? '' : ' meter'}${l.making ? ' making' : ''}${l.good === undefined ? '' : ' shots'}`;
      if (l.tone) e.style.setProperty('--tone', l.tone);
      e.style.setProperty('--good', `${(l.good ?? 0) * 100}%`);
      e.style.setProperty('--fill', `${(l.meter ?? 0) * 100}%`);
      e.style.setProperty('--hp', `${l.health * 100}%`);
      e.style.transform = `translate(${l.x.toFixed(1)}px,${l.y.toFixed(1)}px) translate(-50%,0)`;
    }
    for (const [id, e] of this.labels) if (!seen.has(id)) { e.remove(); this.labels.delete(id); }
  }

  /** Minimap scale. The map is turned to match the main view, and shrunk so its corners still fit. */
  private miniScale(w: World, px: number) {
    return px / (w.size * (Math.abs(Math.cos(this.r.yaw)) + Math.abs(Math.sin(this.r.yaw))));
  }

  /** Map position under a point on the minimap, given as 0 to 1 across and down. */
  miniToMap(w: World, u: number, v: number) {
    const k = this.miniScale(w, 1), p = this.r.toGround((u - 0.5) / k, (v - 0.5) / k);
    return { x: p.x + w.size / 2, y: p.y + w.size / 2 };
  }

  private landPic = document.createElement('canvas');
  private landOf?: number[];
  private landAt = 0;
  private minimap(w: World) {
    const cv = $<HTMLCanvasElement>('mini'), g = cv.getContext('2d')!, k = this.miniScale(w, cv.width), n = w.size;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.translate(cv.width / 2, cv.height / 2);
    g.rotate(this.r.yaw);
    g.scale(k, k);
    g.translate(-n / 2, -n / 2);
    g.fillStyle = '#7a4f73';
    g.fillRect(0, 0, n, n);
    // The land hardly changes, so a small picture of it is kept and only drawn again once in a while.
    if (this.landOf !== w.rocks || Math.abs(w.tick - this.landAt) >= 40) {
      this.landOf = w.rocks;
      this.landAt = w.tick;
      const c = this.landPic, p = c.getContext('2d')!;
      c.width = c.height = n;
      for (let i = 0; i < w.ore.length; i++) {
        const color = w.rocks[i] ? (w.rocks[i] === 2 ? '#1c0c22' : '#523558') : w.ore[i] > 0 ? ['#5cb8ff', '#ff5468', '#2ff08a'][w.red[i]] : w.high?.[i] ? '#b08fab' : '';
        if (!color) continue;
        p.fillStyle = color;
        p.fillRect(i % n, Math.floor(i / n), 1, 1);
      }
    }
    g.drawImage(this.landPic, 0, 0);
    g.fillStyle = '#7fe9ff';
    for (const sh of shields(w)) for (const t of sh.tiles) g.fillRect(t % n, Math.floor(t / n), 1, 1);
    g.fillStyle = '#e6d9ea';
    for (const b of w.belts) g.fillRect(b.tile % n, Math.floor(b.tile / n), 1, 1);
    // Drone networks.
    g.strokeStyle = '#7fe9ffb0';
    g.lineWidth = n / 140;
    for (const z of zones(w)) { g.beginPath(); g.arc(z.x, z.y, z.reach, 0, 7); g.stroke(); }
    // Track, and where each train is.
    for (const l of tracksOf(w)) {
      g.strokeStyle = '#ffc23c90';
      g.lineWidth = n / 90;
      g.beginPath();
      for (const t of l.tiles) g.lineTo((t % n) + 0.5, Math.floor(t / n) + 0.5);
      g.stroke();
    }
    for (const l of linesOf(w)) {
      g.strokeStyle = '#ffc23c';
      g.lineWidth = n / 90;
      g.beginPath();
      for (const t of l.tiles) g.lineTo((t % n) + 0.5, Math.floor(t / n) + 0.5);
      g.stroke();
      const p = pointOn(w, l, l.at);
      g.fillStyle = '#ffffff';
      g.fillRect(p.x - n / 55, p.y - n / 55, n / 27, n / 27);
    }
    const site = siegeMap(w);
    if (site) {
      const { lanes, high } = groundOf(site, n);
      g.fillStyle = '#a98aa6';
      high.forEach((h, i) => { if (h) g.fillRect(i % n, Math.floor(i / n), 1.05, 1.05); });
      g.strokeStyle = '#e8bd9c';
      g.lineWidth = 2.6;
      for (const l of lanes) { g.beginPath(); for (const p of l) g.lineTo(p.x, p.y); g.stroke(); }
    }
    // Marks keep their size on a bigger map.
    const up = n / 64, dot = (x: number, y: number, r: number, c: string) => { r *= up; g.fillStyle = c; g.fillRect(x - r, y - r, r * 2, r * 2); };
    (w.siege?.maze?.portals ?? []).forEach((pair, k) => pair.forEach((cell) => { const c = middleOf(cell); g.strokeStyle = PORTALS[k]; g.lineWidth = 1.3; g.beginPath(); g.arc(c.x, c.y, 2, 0, 7); g.stroke(); }));
    if (w.siege?.maze) for (const o of w.siege.maze.spots) { const c = middleOf(o.cell); g.fillStyle = { range: '#4fdcff', power: '#ff6a5a', rate: '#ffc93c', learn: '#a8f05a' }[o.kind]; g.fillRect(c.x - 1, c.y - 1, 2, 2); }
    for (const b of w.buildings) {
      const d = footprint(b);
      if (b.type === 'block') { g.fillStyle = '#c4a9c8'; g.fillRect(b.x - 1, b.y - 1, 3.05, 3.05); continue; }
      g.fillStyle = b.done ? '#ffffff' : '#ffffff88';
      g.fillRect(b.x, b.y, d.w, d.h);
    }
    for (const t of w.vents ?? []) dot((t % n) + 0.5, Math.floor(t / n) + 0.5, 0.7, '#ff8a2a');
    for (const d of w.drones) dot(d.x, d.y, 0.6, '#ffc93c');
    // What a nest guards.
    for (const e of w.enemies) if (e.type === 'nest') { g.beginPath(); g.arc(e.x, e.y, NEST.wakes, 0, 7); g.fillStyle = '#ff7ad933'; g.fill(); g.strokeStyle = '#ff7ad9aa'; g.lineWidth = up * 0.6; g.stroke(); }
    for (const e of w.enemies) if (e.type === 'nest') { dot(e.x, e.y, 2, '#2a0f28'); dot(e.x, e.y, 1.5, '#ff7ad9'); } else if (!e.under) dot(e.x, e.y, 0.7 * Math.max(0.8, ENEMIES[e.type ?? 'crawler'].size), '#c2f04a');
    for (const i of w.mission?.items ?? []) dot(i.x, i.y, 1.1, '#4fdcff');
    const at = this.goalAt(w);
    if (at) { g.strokeStyle = '#4fdcff'; g.lineWidth = 1; g.beginPath(); g.arc(at.x, at.y, 3.2, 0, 7); g.stroke(); }
    if (!lastStand(w)) for (const p of origins(w, w.wave + 1)) {
      g.fillStyle = '#ffc93c';
      g.beginPath();
      g.arc(p.x, p.y, w.nests ? 4.6 : 2.4 * up, 0, 7);
      if (w.nests) { g.strokeStyle = '#ffc93c'; g.lineWidth = 1.8; g.stroke(); } else g.fill();
    }
    g.strokeStyle = '#ffffff';
    g.lineWidth = 0.7 * up;
    g.beginPath();
    for (const [x, y] of [[0, 0], [innerWidth, 0], [innerWidth, innerHeight], [0, innerHeight]]) {
      const p = this.r.groundAt(x, y);
      g.lineTo(p.x, p.y);
    }
    g.closePath();
    g.stroke();
  }

  goToCore(w: World) { const c = centre(getCore(w)); this.r.target.set(c.x, c.y); }

  /** Opening view: the Core, shifted toward the nearest ore so both are on screen. */
  openingView(w: World) {
    if (w.siege) { this.r.target.set(w.size / 2, w.size / 2 + (innerWidth < innerHeight ? 0 : 4)); return; }
    const c = centre(getCore(w));
    // In a mission, lean toward the first thing to do.
    let best = c, bestD = Infinity;
    w.ore.forEach((o, i) => {
      if (o <= 0) return;
      const p = { x: (i % w.size) + 0.5, y: Math.floor(i / w.size) + 0.5 }, d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < bestD) { bestD = d; best = p; }
    });
    const k = bestD < 14 ? 0.5 : 0;
    this.r.target.set(c.x + (best.x - c.x) * k, c.y + (best.y - c.y) * k);
  }
}
