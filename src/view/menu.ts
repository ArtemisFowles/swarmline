import type { Kept } from '../saves';
import { LAST_SEED, TRIAL, readSeed, doneKey, nextMission, onClock, starsOf, weekSeed, type Progress } from '../progress';
import { ORDER } from '../sim/objectives';
import { BASIN, MEDALS, medalFor, points, HARD, HARDS, type Hard, NOUN, SIEGE, WALL, TICKS_PER_SECOND, WAVES } from '../sim/data';
import { MISSIONS, hardOf, missionOf, type Line, type MissionId, type Speaker } from '../sim/missions';
import { scoreOf, BASIN_MAP, SIEGE_MAPS, isSiege } from '../sim/siege';
import type { Sound } from '../audio/sound';
import type { ModeId, World } from '../sim/world';
import { inviteLink } from './lobby';
import { picture, type Art } from './pictures';

// The menu, the briefing before a game, the screen after it, and what people say during it.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** Each kind of game keeps its own saved game under this name. */
export type Slot = 'open' | 'rail' | ModeId | MissionId;

export const clock = (ticks: number) => { const s = Math.floor(ticks / TICKS_PER_SECOND); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const el = (tag: string, cls = '', txt = '') => { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = txt; return e; };
const beaten = (n: number) => `${n} ${n === 1 ? 'wave' : 'waves'} beaten`;

const MODES: { id: ModeId; name: string; about: string; more: string }[] = [
  { id: 'endless', name: 'Endless', about: 'Last as many waves as you can.', more: 'Every wave is bigger than the one before, and it never stops. Your score is the number of waves you beat before the Core falls.' },
  { id: 'rush', name: 'Ten Waves', about: `Beat ${WAVES.goal} waves in the shortest time.`, more: 'You can call the next wave whenever you like. The sooner you do, the better your time, and the more of them you face at once.' },
  { id: 'order', name: 'Big Order', about: `Make ${ORDER.count} ${NOUN[ORDER.res]} in the shortest time.`, more: 'Power cells sit at the end of the longest production chain: smelters, then coils and sprockets, then cells. The swarm still comes.' },
  { id: 'weekly', name: 'Weekly Map', about: 'The same map for everyone, until Monday.', more: 'Everyone who plays this week gets this map, these creatures and these waves. Your score is the number of waves you beat.' },
];
/** Tower defense has one card in the menu, which leads to its maps. */
const SIEGES = SIEGE_MAPS.map((m) => ({ id: m.id as ModeId, name: m.name, about: m.about, more: `${m.about} Creatures follow the lanes to your Core. Place turrets on the high ground beside them. They cost credits, stand at once and never run out of ammo. Every kill pays for more, and turrets with enough kills earn an upgrade of your choice. Look at what comes next: every creature fears a different turret. The shop has upgrades for all turrets, and one big choice after wave ${SIEGE.heartAfter}. You have ${SIEGE.lives} lives and ${SIEGE.waves} waves to beat, and you can play on after that.` }));
SIEGES.push({ id: 'maze', name: BASIN_MAP.name, about: `Build a maze and squeeze out all the damage you can in ${BASIN.waves} waves. A new basin every time.`, more: `A wide open basin, different every time. ${BASIN.waves} waves run through it at speed, by the shortest way around whatever you build. Nothing you kill stays dead: it bursts, pays you, and runs on from the same spot at full health. So the longer they are under fire, the more you earn. Every wave also pays a bonus when it is over, however few you killed. Walls cost ${WALL.cost} credits: use them to make the way as long and winding as you can, but always leave one open. Turrets block the way too, and can take the place of a wall. Glowing squares make a turret better. A creature that walks into a portal comes out of the other one of that colour, once for each portal: lead the way through one, and they run your maze again. You can build at any time, but nothing can be sold while a wave is out. You cannot lose. Every point of damage is a point, every kill is ${BASIN.kill} more, and the best scores earn medals.` });
const RAIL_TEXT = 'The long game on a map half as big again each way. Around your Core there is enough to get going, but past the canyons the patches are few, far apart and very rich. Set up outposts, defend them, and bring everything home by train: track goes straight over canyons and hills, where belts have to go around. Nests still guard the verdanite, and you still win by opening the Gate. Waves leave you twice as long in between, but come twice as strong.';
const ALL_MODES = [...MODES, ...SIEGES];
const WHO: Record<Speaker, { name: string; role: string; face: string }> = {
  tarr: { name: 'Tarr', role: 'Engineer, Long Patience', face: '<circle cx="24" cy="21" r="10"/><path d="M6 46c1-11 8-15 18-15s17 4 18 15z"/><path d="M12 22a12 12 0 0 1 24 0" fill="none" stroke="currentColor" stroke-width="3"/><rect x="9" y="19" width="6" height="9" rx="2"/><path d="M12 28c1 4 4 6 8 6" fill="none" stroke="currentColor" stroke-width="2.5"/>' },
  quill: { name: 'Quill', role: 'Mind of the Core', face: '<path d="M24 5l17 10v18L24 43 7 33V15z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M12 24c6-9 18-9 24 0-6 9-18 9-24 0z"/><circle cx="24" cy="24" r="4" fill="var(--panel)"/>' },
  roe: { name: 'Dr Roe', role: 'Old recording', face: '<path d="M6 24h5l3-9 5 20 5-28 5 32 5-22 3 7h5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>' },
};
function face(who: Speaker) {
  const e = el('span', `face ${who}`);
  e.innerHTML = `<svg viewBox="0 0 48 48" width="48" height="48" fill="currentColor" aria-hidden="true">${WHO[who].face}</svg>`;
  return e;
}
function talk(lines: Line[]) {
  return lines.map((l) => {
    const row = el('div', 'line'), words = el('p');
    words.append(el('b', l.who, WHO[l.who].name), ` ${l.text}`);
    row.append(face(l.who), words);
    return row;
  });
}
function stars(n: number) {
  const e = el('span', 'stars');
  e.setAttribute('role', 'img');
  e.setAttribute('aria-label', `${n} of 3 stars`);
  for (let i = 0; i < 3; i++) e.append(el('i', i < n ? 'on' : ''));
  return e;
}

export interface Actions {
  /** Finds a partner for a game of this kind, or without one joins somebody else's. */
  together: (s: Slot | null, name: string, race?: boolean, seed?: number) => void;
  /** The co-op game under way: who hosts it, and its code. */
  coop: () => { host: boolean; code: string; race: boolean } | null;
  leave: () => void;
  /** The saved game of that kind, if one is under way. */
  saved: (s: Slot) => World | null;
  resume: (s: Slot) => void;
  /** The co-op game of that kind that waits to be gone on with, and the way back into it. */
  shared: (s: Slot) => World | null;
  share: (s: Slot) => void;
  /** Deletes the game of that kind that is under way, also when it is the one being played. */
  quit: (s: Slot, shared: boolean) => void;
  /** `seed`: which basin to make. */
  begin: (s: Slot, seed?: number) => void;
  /** Games saved besides those under way. */
  kept: () => Kept[];
  /** Whether the game being played can be saved like that. */
  canKeep: () => boolean;
  /** Saves it. False if there is no room. */
  keep: () => boolean;
  /** Goes on with a saved game, or says why not. */
  load: (k: Kept) => string;
  rename: (id: number, name: string) => void;
  drop: (id: number) => void;
  close: () => void;
  slot: () => Slot | null;
  /** The seed of the basin being played, if that is the game. */
  basin: () => number | null;
}

/** Puts text on the clipboard. Where the browser does not allow that directly, it goes by way of a text box beside the button. */
async function copy(text: string, beside: HTMLElement): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed here */ }
  const box = document.createElement('textarea');
  box.value = text;
  box.className = 'unseen';
  beside.append(box);
  box.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed either */ }
  box.remove();
  return ok;
}
export const copier = (label: string, text: string) => {
  const b = el('button', '', label) as HTMLButtonElement;
  b.type = 'button';
  b.onclick = async () => {
    const ok = await copy(text, b.parentElement!);
    b.textContent = ok ? 'Copied' : 'Select it to copy';
    b.focus();
    setTimeout(() => { b.textContent = label; }, 1800);
  };
  return b;
};
/** The seed of a basin, to pass on. */
function seedRow(seed: number, score?: number): HTMLElement {
  const row = el('div', 'seed');
  row.append(el('span', '', 'Seed of this basin'), el('b', '', `${seed}`), copier('Copy seed', `${seed}`));
  if (score) row.append(copier('Copy with score', `I got ${points(score)} points in Swarmline, The Basin, seed ${seed}. Can you beat that?`));
  return row;
}

/** The picture that goes with each game. */
const ART: Record<Slot, Art> = {
  open: 'gate', rail: 'stop', endless: 'brute', rush: 'laser', order: 'fabricator', weekly: 'crystal', switchback: 'heavy', fork: 'mortar', crossfire: 'arc', maze: 'frost',
  touchdown: 'core', seam: 'rig', fire: 'drill', trail: 'station', quiet: 'resonator', landing: 'mast',
};
type Page = 'story' | 'modes' | 'saves' | 'sound';
const PAGES: Record<Page, string> = { story: 'Story: Bring Them Down', modes: 'Challenges', saves: 'Saved games', sound: 'Sound' };

const HARD_KEY = 'swarmline-hard';
export class Menu {
  /** The difficulty new missions start at. Kept between visits. */
  hard: Hard = 'beginner';
  setHard(h: Hard) {
    this.hard = h;
    try { localStorage.setItem(HARD_KEY, h); } catch { /* storage unavailable */ }
  }
  /** Buttons to choose the difficulty, with a line that says what it means. */
  private hards(redraw: () => void): HTMLElement[] {
    const row = el('div', 'hards');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Difficulty');
    for (const h of HARDS) {
      const b = el('button', '', HARD[h].name);
      b.setAttribute('aria-pressed', `${h === this.hard}`);
      b.onclick = () => { this.setHard(h); redraw(); };
      row.append(b);
    }
    return [row, el('p', '', HARD[this.hard].text)];
  }
  constructor(private progress: Progress, private sound: Sound, private act: Actions) {
    try { const h = localStorage.getItem(HARD_KEY) as Hard; if (HARDS.includes(h)) this.hard = h; } catch { /* storage unavailable */ }
    const menu = $<HTMLDialogElement>('menu'), brief = $<HTMLDialogElement>('brief');
    for (const k of ['effects', 'voices', 'music'] as const) {
      const e = $<HTMLInputElement>(`vol-${k}`);
      e.oninput = () => { sound.set({ [k]: +e.value / 100, muted: false }); this.levels(); };
      // Something to judge the level by.
      e.onchange = () => { if (k === 'effects') sound.play('heavy'); else if (k === 'voices') sound.say(MISSIONS[0].brief[0], true, () => {}); };
    }
    $('vol-off').onclick = () => { sound.set({ muted: !sound.muted }); if (sound.muted) sound.quiet(); this.levels(); };
    for (const id of ['brief', 'end', 'menu']) $(id).addEventListener('close', () => { if (!brief.open && !$<HTMLDialogElement>('end').open) this.stopReading(); });
    $('menu-back').onclick = () => act.close();
    $('brief-back').onclick = () => brief.close();
    // There is nothing behind the menu until a game has been chosen.
    menu.addEventListener('cancel', (e) => { if (this.page) { e.preventDefault(); this.show(null); } else if (!act.slot()) e.preventDefault(); });
    $('m-close').onclick = () => this.show(null);
    $('m-sound').onclick = () => this.show('sound');
    $('m-saves').onclick = () => this.saves();
    $('menu-keep').onclick = () => {
      if (act.keep()) { this.draw(); $('menu-keep').textContent = 'Saved'; setTimeout(() => { $('menu-keep').textContent = 'Save game'; }, 1800); } else this.saves('There is no room for another saved game. Delete one first.');
    };
    menu.addEventListener('close', () => { if (!act.slot()) this.open(); });
    $('comm').onclick = () => this.next();
  }

  private levels() {
    for (const k of ['effects', 'voices', 'music'] as const) $<HTMLInputElement>(`vol-${k}`).value = `${Math.round(this.sound[k] * 100)}`;
    $('vol-off').setAttribute('aria-pressed', `${!this.sound.muted}`);
    $('vol-off').textContent = this.sound.muted ? 'Sound off' : 'Sound on';
  }

  /** Reads a conversation out loud, marking whoever is talking. */
  private readAloud(box: HTMLElement, lines: Line[], k = 0) {
    const rows = [...box.querySelectorAll('.line')];
    rows.forEach((e, i) => e.classList.toggle('talking', i === k));
    if (!lines[k] || !this.sound.say(lines[k], true, () => { this.gap = window.setTimeout(() => this.readAloud(box, lines, k + 1), 350); })) rows.forEach((e) => e.classList.remove('talking'));
  }
  private gap = 0;
  private stopReading() {
    clearTimeout(this.gap);
    this.sound.quiet(true);
    document.querySelectorAll('.talking').forEach((e) => e.classList.remove('talking'));
  }

  /** The part of the menu that is unfolded. */
  private page: Page | null = null;
  private show(page: Page | null) {
    const from = this.page;
    this.page = page;
    $('m-page').hidden = !page;
    $('menu').classList.toggle('paged', !!page);
    for (const k of Object.keys(PAGES) as Page[]) $(`p-${k}`).hidden = k !== page;
    for (const b of $('m-nav').querySelectorAll<HTMLElement>('[data-page]')) b.setAttribute('aria-expanded', `${b.dataset.page === page}`);
    for (const k of ['sound', 'saves'] as const) $(`m-${k}`).setAttribute('aria-expanded', `${page === k}`);
    if (page) { $('m-title').textContent = PAGES[page]; $('m-page').scrollTop = 0; $('m-title').focus(); }
    else if (from) (from === 'sound' || from === 'saves' ? $(`m-${from}`) : $('m-nav').querySelector<HTMLElement>(`[data-page=${from}]`))?.focus();
  }
  /** One way to play, in the first part of the menu. */
  private way(art: Art, title: string, about: string, going: boolean, go: () => void, page?: Page) {
    const b = el('button', going ? 'way going' : 'way') as HTMLButtonElement, words = el('span');
    words.append(el('b', '', title), el('i', '', about));
    b.append(picture(art), words);
    if (page) b.dataset.page = page;
    b.onclick = go;
    return b;
  }
  open() {
    this.draw();
    this.show(null);
    const d = $<HTMLDialogElement>('menu');
    if (!d.open) d.showModal();
  }
  private draw() {
    this.levels();
    const basin = this.act.basin();
    const coop = this.act.coop();
    if (coop) {
      const row = el('div', 'seed'), leave = el('button', '', coop.race ? 'Leave game' : coop.host ? 'End co-op' : 'Leave co-op') as HTMLButtonElement;
      leave.onclick = () => this.act.leave();
      if (coop.race) row.append(el('span', '', 'Playing side by side'), leave);
      else row.append(el('span', '', 'Co-op game, code'), el('b', '', coop.code), copier('Copy invite link', inviteLink(coop.code)), leave);
      $('m-seed').replaceChildren(row, el('p', '', coop.race ? 'Your own game waits while this menu is open. The others go on.' : 'The game goes on while this menu is open.'));
    } else $('m-seed').replaceChildren(...(basin === null ? [] : [seedRow(basin)]));
    const p = this.progress, first = nextMission(p, this.hard), slot = this.act.slot();
    $('menu-back').hidden = !slot;
    $('menu-keep').hidden = !this.act.canKeep();
    const count = this.act.kept().length;
    $('m-saves').textContent = count ? `Saved games (${count})` : 'Saved games';
    const last = $('menu-go');
    last.hidden = !!slot;
    if (!slot) {
      const s = this.last();
      last.textContent = s ? `Continue ${this.name(s)}` : first === MISSIONS[0] ? 'Start the story' : first ? `Next: ${first.name}` : 'Continue';
      last.hidden = !s && !first;
      last.onclick = () => (s ? this.act.resume(s) : this.brief(first!.id));
    }
    const card = (id: Slot, title: string, about: string, note: string, extra?: HTMLElement) => {
      const b = el('button', 'card') as HTMLButtonElement, head = el('b', '', title), w = this.act.saved(id);
      b.append(picture(ART[id]), head, el('span', '', about));
      const foot = el('i');
      if (extra) foot.append(extra);
      foot.append(w ? `Under way, ${clock(w.tick)}${w.mission ? `, ${HARD[hardOf(w)].name}` : ''}` : note);
      if (w) b.classList.add('going');
      b.append(foot);
      b.onclick = () => this.brief(id);
      return b;
    };
    $('m-hard').replaceChildren(...this.hards(() => { this.draw(); $('m-hard').querySelector<HTMLElement>('[aria-pressed=true]')?.focus(); }));
    $('m-story').replaceChildren(...MISSIONS.map((m, k) => {
      const n = starsOf(p, m.id, this.hard), b = card(m.id, `${k + 1}. ${m.name}`, m.about, n ? `Best ${clock(p.missions[doneKey(m.id, this.hard)]!.time)}` : `About ${m.minutes} minutes`, stars(n));
      if (m === first) b.classList.add('next');
      return b;
    }));
    $('m-modes').replaceChildren(...MODES.map((m) => card(m.id, m.name, m.about, this.best(m.id) || 'No score yet')));
    const got = MISSIONS.reduce((n, m) => n + starsOf(p, m.id, this.hard), 0), going = (ids: Slot[]) => ids.filter((id) => this.act.saved(id));
    const inStory = going(MISSIONS.map((m) => m.id)), inSiege = going(SIEGES.map((m) => m.id)), inModes = going(MODES.map((m) => m.id)), open = this.act.saved('open'), rail = this.act.saved('rail');
    const under = (ids: Slot[]) => `Under way: ${ids.map((id) => this.name(id)).join(', ')}`;
    $('m-nav').replaceChildren(
      this.way('ship', 'Story', inStory.length ? under(inStory) : `Six missions, ${got} of ${MISSIONS.length * 3} stars`, !!inStory.length, () => this.show('story'), 'story'),
      this.way('gate', 'Open map', open ? `Under way, ${clock(open.tick)}` : 'The long game: build, expand, open the Gate', !!open, () => this.brief('open')),
      this.way('stop', 'Rail World', rail ? `Under way, ${clock(rail.tick)}` : 'The long game, held together by trains', !!rail, () => this.brief('rail')),
      this.way('heavy', 'Tower Defense', inSiege.length ? under(inSiege) : `${SIEGES.length} maps, turrets only`, !!inSiege.length, () => this.sieges()),
      this.way('brute', 'Challenges', inModes.length ? under(inModes) : 'Endless, Ten Waves, Big Order, Weekly Map', !!inModes.length, () => this.show('modes'), 'modes'),
      this.way('drone', 'Join a friend', 'Got a code? Play together', false, () => this.act.together(null, '')));
  }
  /** Choosing a tower defense map. */
  sieges() {
    const d = $<HTMLDialogElement>('brief');
    $('brief-title').textContent = 'Tower Defense';
    $('brief-art').replaceChildren();
    $('brief-text').replaceChildren(el('p', '', `Stop the creatures before they reach your Core. Buy turrets with credits. Every kill pays for more.`));
    $('brief-goals').replaceChildren(...SIEGES.map((m) => {
      const b = el('button', 'card') as HTMLButtonElement, w = this.act.saved(m.id);
      b.append(picture(ART[m.id]), el('b', '', m.name), el('span', '', m.about), el('i', '', [w ? `Under way, wave ${w.wave}` : '', this.best(m.id) || (w ? '' : 'No score yet')].filter(Boolean).join('. ')));
      if (w) b.classList.add('going');
      b.onclick = () => this.brief(m.id);
      return b;
    }));
    $('brief-kept').hidden = true;
    $('brief-go').hidden = $('brief-new').hidden = $('brief-coop').hidden = $('brief-race').hidden = true;
    $('brief-back').onclick = () => d.close();
    if (!d.open) d.showModal();
    d.scrollTop = 0;
    this.stopReading();
  }

  /** The game played last, if it is still under way. */
  last(): Slot | null {
    try {
      const s = localStorage.getItem('swarmline-last') as Slot | null;
      return s && this.act.saved(s) ? s : this.act.saved('open') ? 'open' : null;
    } catch { return null; }
  }
  /** The page with saved games: those under way, which save themselves, and below them all others. */
  saves(note = '') {
    const act = this.act, row = (slot: Slot, head: HTMLElement, about: string, ...buttons: HTMLElement[]) => {
      const e = el('div', 'kept'), words = el('div'), acts = el('div', 'acts');
      words.append(head, el('i', '', about));
      acts.append(...buttons);
      e.append(picture(ART[slot]), words, acts);
      return e;
    };
    const button = (text: string, go: () => void, cls = '') => { const b = el('button', cls, text) as HTMLButtonElement; b.type = 'button'; b.onclick = go; return b; };
    const stands = (w: { tick: number; wave: number }) => `Wave ${w.wave}, ${clock(w.tick)} played`;
    const games = (['open', 'rail', ...MODES.map((m) => m.id), ...SIEGES.map((m) => m.id), ...MISSIONS.map((m) => m.id)] as Slot[]).flatMap((s) => [{ s, w: act.saved(s), shared: false }, { s, w: act.shared(s), shared: true }]);
    /** Has to be pressed twice. */
    const drop = (name: string, go: () => void) => {
      let sure = 0;
      const b = button('Delete', () => {
        if (sure) { clearTimeout(sure); go(); this.draw(); this.saves(`${name} deleted.`); return; }
        b.textContent = 'Really delete?';
        sure = window.setTimeout(() => { sure = 0; b.textContent = 'Delete'; }, 4000);
      });
      return b;
    };
    const going = games.flatMap(({ s, w, shared }) => (w ? [{ s, w, shared }] : [])), kept = act.kept();
    $('saves').replaceChildren(
      ...(going.length ? [el('h3', '', 'Under way'), el('p', '', 'These save themselves as you play.')] : []),
      ...going.map(({ s, w, shared }) => row(s, el('b', '', this.title(s)), `${stands(w)}${shared ? ', co-op' : s === act.slot() && !act.coop() ? '. Playing now' : ''}`,
        button('Continue', () => (shared ? act.share(s) : act.resume(s)), 'main'), drop(this.title(s), () => act.quit(s, shared)))),
      ...(kept.length ? [el('h3', '', 'Saved')] : []),
      ...kept.map((k) => {
        const name = document.createElement('input');
        name.value = k.name;
        name.maxLength = 60;
        name.setAttribute('aria-label', 'Name of this saved game');
        name.onchange = () => { name.value = name.value.trim() || k.name; act.rename(k.id, name.value); };
        name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); e.stopPropagation(); };
        const load = button('Load', () => { const why = act.load(k); if (why) this.saves(why); }, 'main'), day = new Date(k.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        load.setAttribute('aria-label', `Load ${k.name}`);
        return row(k.slot, name, `${k.name.startsWith(this.title(k.slot)) ? '' : `${this.title(k.slot)}. `}${stands(k)}${k.coop ? ', co-op' : ''}. ${k.aside ? 'Set aside' : 'Saved'} ${day}`, load, drop(k.name, () => act.drop(k.id)));
      }),
      ...(going.length || kept.length ? [] : [el('p', '', 'Nothing here yet. Games save themselves as you play. To save one you can come back to, open the menu while you play and choose Save game.')]));
    $('saves-note').textContent = note;
    this.show('saves');
  }
  title(s: Slot) { const n = this.name(s); return n[0].toUpperCase() + n.slice(1); }
  name(s: Slot) { return s === 'open' ? 'open map' : s === 'rail' ? 'Rail World' : [...MISSIONS, ...ALL_MODES].find((m) => m.id === s)!.name; }
  private best(id: ModeId): string {
    const b = this.progress.best[id];
    if (!b || (id === 'weekly' && b.seed !== weekSeed(Date.now()))) return '';
    if (id === 'maze') return b.trial === TRIAL ? `Best: ${points(b.score)} points${medalFor(b.score) ? `, ${medalFor(b.score)}` : ''}` : '';
    return `Best: ${onClock(id) ? clock(b.score) : beaten(b.score)}`;
  }

  brief(id: Slot, read = true) {
    const m = MISSIONS.find((o) => o.id === id), mode = ALL_MODES.find((o) => o.id === id), w = this.act.saved(id), d = $<HTMLDialogElement>('brief');
    $('brief-art').replaceChildren(picture(ART[id]));
    $('brief-title').textContent = m?.name ?? mode?.name ?? (id === 'rail' ? 'Rail World' : 'Open map');
    $('brief-text').replaceChildren(...(m ? talk(m.brief) : [el('p', '', mode?.more ?? (id === 'rail' ? RAIL_TEXT : `The whole game on a big new map. Build up your factories, go after the nests that the swarm comes from, and open the Gate: four stages, each needing hundreds of items, and each bringing the whole swarm down on you. Every map is different. You can carry on for as long as you like afterwards.`))]),
      ...(id === 'open' || id === 'rail' ? [el('p', 'long', 'This one takes a long time to play: an hour and a half or more. It saves by itself, so you can stop whenever you like and carry on later.')] : []),
      ...(mode && this.best(mode.id) ? [el('p', 'best', this.best(mode.id))] : (id === 'open' || id === 'rail') && this.progress[id === 'rail' ? 'rail' : 'gate'] ? [el('p', 'best', `Best: ${clock(this.progress[id === 'rail' ? 'rail' : 'gate']!)}`)] : []));
    $('brief-goals').replaceChildren(...(m ? [...this.bonus(m.id, this.progress.missions[doneKey(m.id, this.hard)]?.got ?? []), el('h2', '', 'Difficulty'), ...this.hards(() => this.brief(id, false))] : id === 'maze' ? this.seeds(w) : []));
    const go = $('brief-go'), fresh = $('brief-new');
    go.textContent = w ? `Continue from ${clock(w.tick)}${m ? `, ${HARD[hardOf(w)].name}` : ''}` : m ? 'Begin mission' : 'Start';
    // A seed that has been typed in counts, whichever button starts the game.
    const begin = () => { if (id === 'maze' && $<HTMLInputElement>('seed').value.trim()) this.playSeed(); else this.act.begin(id); };
    go.onclick = () => (w ? this.act.resume(id) : begin());
    go.hidden = false;
    // From a tower defense map, back leads to the choice of maps.
    $('brief-back').onclick = () => (isSiege(id) ? this.sieges() : d.close());
    fresh.hidden = !w;
    $('brief-kept').hidden = !w || (id !== 'open' && id !== 'rail');
    fresh.textContent = id === 'open' || id === 'rail' ? 'New map' : id === 'maze' ? 'New basin' : m ? `Start again on ${HARD[this.hard].name}` : 'Start again';
    fresh.onclick = begin;
    $('brief-race').hidden = !isSiege(id);
    $('brief-race').onclick = () => {
      const typed = id === 'maze' ? $<HTMLInputElement>('seed').value.trim() : '', seed = typed ? readSeed(typed) : undefined;
      if (typed && !seed) { this.playSeed(); return; }
      d.close();
      this.act.together(id, mode!.name, true, seed ?? undefined);
    };
    $('brief-coop').hidden = !!m || isSiege(id);
    $('brief-coop').onclick = () => { d.close(); this.act.together(id, mode?.name ?? (id === 'rail' ? 'Rail World' : 'Open map')); };
    if (!d.open) d.showModal();
    if (!read) { $('brief-goals').querySelector<HTMLElement>('[aria-pressed=true]')?.focus(); return; }
    go.focus({ preventScroll: true });
    d.scrollTop = 0;
    this.stopReading();
    if (m) this.readAloud($('brief-text'), m.brief);
  }
  /** The basin: the seed of the game under way, and a place to enter one from somebody else. */
  private seeds(w: World | null): HTMLElement[] {
    const form = el('form', 'seed') as HTMLFormElement, label = el('label', '', 'Play a seed') as HTMLLabelElement, box = document.createElement('input'), go = el('button', '', 'Play this seed') as HTMLButtonElement, note = el('p', 'seed-note');
    box.id = label.htmlFor = 'seed';
    box.placeholder = 'Type or paste it';
    box.autocomplete = 'off';
    box.setAttribute('aria-describedby', 'seed-note');
    note.id = 'seed-note';
    note.setAttribute('role', 'status');
    const usual = 'Everyone who plays the same seed gets the same basin and the same waves.';
    note.textContent = usual;
    box.oninput = () => {
      const seed = readSeed(box.value), best = seed && this.progress.runs?.[seed];
      note.textContent = best ? `Your best in this basin: ${points(best)} points.` : usual;
    };
    form.onsubmit = (e) => { e.preventDefault(); this.playSeed(); };
    form.append(label, box, go);
    return [...(w ? [seedRow(w.seed)] : []), form, note];
  }
  private playSeed() {
    const box = $<HTMLInputElement>('seed'), seed = readSeed(box.value);
    if (seed) { this.act.begin('maze', seed); return; }
    $('seed-note').textContent = `A seed is a number from 1 to ${LAST_SEED.toLocaleString('en')}.`;
    box.focus();
  }
  private bonus(id: MissionId, got: boolean[]) {
    return [el('h2', '', 'Extra stars'), ...MISSIONS.find((m) => m.id === id)!.bonus.map((b, k) => { const e = el('p', `extra${got[k] ? ' got' : ''}`); e.append(el('i', got[k] ? 'on' : ''), b.title); return e; })];
  }

  /** Shown when a game is won or lost. */
  ending(w: World, better: boolean) {
    const m = missionOf(w), won = !w.lost, mode = ALL_MODES.find((o) => o.id === w.mode), k = m ? MISSIONS.indexOf(m) : -1, time = clock(w.tick), d = $<HTMLDialogElement>('end');
    this.hush();
    const says: Element[] = [], add = (t: string, cls = '') => says.push(el('p', cls, t));
    let title = won ? 'You held the line' : 'The Core is lost';
    if (m) {
      if (won) { title = m.name; says.push(...talk(m.end)); add(`Finished on ${HARD[hardOf(w)].name} in ${time}, with ${w.kills} kills.`); }
      else add(`${m.name} ended after ${time}. Try more turrets on the side the next wave comes from, and a depot close to them.`);
    } else if (mode && onClock(mode.id)) {
      if (won) { title = time; add(mode.id === 'rush' ? `${WAVES.goal} waves beaten, with ${w.kills} kills.` : `${ORDER.count} ${NOUN[ORDER.res]} made.`); }
      else add(`You lasted ${time} and beat ${w.cleared} ${w.cleared === 1 ? 'wave' : 'waves'}.`);
    } else if (w.siege?.maze) {
      const score = scoreOf(w), medal = medalFor(score), next = MEDALS.find((m) => m.score > score);
      title = medal ? `${medal} medal` : `${points(score)} points`;
      add(`${points(score)} points, from ${points(Math.round(w.siege.dealt ?? 0))} damage and ${points(w.kills)} kills.`);
      if (next) add(`${next.name} starts at ${points(next.score)}.`);
      const here = this.progress.runs?.[w.seed] ?? 0;
      if (here > score) add(`Your best in this basin: ${points(here)} points.`);
    } else if (w.siege) {
      title = won ? `${mode!.name} held` : beaten(w.cleared);
      add(won ? `${SIEGE.waves} waves beaten with ${w.siege.lives} of ${SIEGE.lives} lives left, and ${w.kills} kills. You can play on for a higher score.` : `Too many got through. You lasted ${time}, with ${w.kills} kills.`);
    } else if (mode) { title = beaten(w.cleared); add(`The Core fell after ${time}, with ${w.kills} kills.`); }
    else if (won && w.gate) { title = 'The Gate is open'; add(`It took you ${clock(w.finishedTick ?? w.tick)}, ${w.cleared} waves and ${w.kills} kills. You can keep playing on this map.`); add(better ? 'A new best on this device' : `Best: ${clock(this.progress.gate ?? 0)}`, 'best'); }
    else if (won) add(`All ${WAVES.goal} waves beaten, with ${w.kills} kills. The swarm keeps growing if you want to see how far you get.`);
    else add(`You beat ${w.cleared} ${w.cleared === 1 ? 'wave' : 'waves'} and killed ${w.kills} in ${time}. ${w.nests ? 'Open the Gate to win.' : `Survive ${WAVES.goal} waves to win.`}`);
    if (mode && (won || !onClock(mode.id))) add(better ? 'A new best on this device' : this.best(mode.id), 'best');
    $('end-title').textContent = title;
    $('end-text').replaceChildren(...says);
    const got = m && won ? m.bonus.map((b) => b.test(w)) : [];
    $('end-goals').replaceChildren(...(m && won ? [stars(1 + got.filter(Boolean).length), ...this.bonus(m.id, got).slice(1)] : w.siege?.maze ? [seedRow(w.seed, scoreOf(w))] : []));
    const next = $('end-next'), follow = MISSIONS[k + 1];
    next.hidden = !m || !won;
    next.textContent = follow ? `Next: ${follow.name}` : 'Play endless';
    next.onclick = () => { d.close(); this.open(); this.brief(follow?.id ?? 'endless'); };
    $('end-go').hidden = !won || !!m || (!!mode && !w.siege) || !!w.siege?.maze;
    $('end-new').textContent = w.siege?.maze ? 'New basin' : 'New map';
    $('end-same').textContent = w.siege?.maze ? 'Same basin again' : m || mode ? (won ? 'Play again' : 'Try again') : 'Same map again';
    $('end-new').hidden = !!m || (!!mode && !w.siege?.maze);
    if (!d.open) d.showModal();
    d.scrollTop = 0;
    this.stopReading();
    if (m && won) this.gap = window.setTimeout(() => this.readAloud($('end-text'), m.end), 1800);
  }

  // ---- What people say while you play ----

  private queue: Line[] = [];
  private left = 0;
  say(lines: Line[]) {
    this.queue.push(...lines);
    if ($('comm').hidden) this.next();
  }
  next() {
    const l = this.queue.shift(), box = $('comm');
    this.sound.quiet();
    this.voiced = false;
    box.hidden = !l;
    if (!l) return;
    // With a voice, the line stays for as long as it lasts, and a moment more.
    this.voiced = this.sound.say(l, false, () => { this.voiced = false; this.left = 0.7; });
    // Long enough to read at an easy pace.
    this.left = 3 + l.text.length / 14;
    $('c-face').replaceChildren(face(l.who));
    $('c-who').textContent = WHO[l.who].name;
    $('c-who').className = l.who;
    $('c-role').textContent = WHO[l.who].role;
    $('c-text').textContent = l.text;
  }
  /** Counts in real seconds, whatever the game speed, and waits while the game is paused. */
  private voiced = false;
  // The long wait is for a browser that never lets the sound start.
  update(dt: number) {
    if ($('comm').hidden) return;
    this.left -= dt;
    if (this.left <= (this.voiced ? -14 : 0)) this.next();
  }
  hush() { this.queue = []; this.stopReading(); this.sound.quiet(); this.voiced = false; $('comm').hidden = true; }
}
