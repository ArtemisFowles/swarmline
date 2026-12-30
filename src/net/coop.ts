import type { Command, GameEvent } from '../sim/sim';
import { migrate, type World } from '../sim/world';
import type { Slot } from '../view/menu';
import { Link, readCode } from './link';
import { SEATS, View, type Player, type Standing } from './race';
import { Feed, Follow, type Token, type Who } from './sync';

// Two people playing one game together, with one base and the same say in everything. One of them hosts: the game
// runs in that browser and is saved there, and the other follows it (see sync.ts).
// Tower defense is played side by side instead: everybody has a map of their own (see race.ts), and the host passes
// everything on between the others.

/** Where the partner points, and what they have in hand. */
export interface Spot { x: number; y: number; doing: string }
type Message =
  | { t: 'hello'; rules: string; name: string }
  /** Who is there. `you`: the seat of whoever this goes to. */
  | { t: 'lobby'; game: string; you?: number; all?: Player[] }
  | { t: 'name'; name: string }
  | { t: 'no'; why: string }
  /** A whole game: a new one, or `again` a fresh copy of the one being played. */
  | { t: 'world'; slot: Slot; w: string; speed: number; again?: boolean }
  | { t: 'feed'; f: Token[] }
  | { t: 'do'; c: Command }
  | { t: 'speed'; s: number }
  | { t: 'again' }
  | { t: 'at'; at: Spot | null }
  | { t: 'bye' }
  /** Side by side. Everybody starts round `n` from this game. */
  | { t: 'round'; n: number; slot: Slot; w: string; you: number; all: Player[] }
  /** What happened in the game of the player in this seat: steps and orders, how it stands, or a fresh copy of all of it. */
  | { t: 'side'; n: number; seat: number; f?: Token[]; s?: Standing; w?: string }
  /** Somebody needs a fresh copy of the game in this seat. */
  | { t: 'copy'; n: number; seat: number }
  | { t: 'left'; seat: number };

export interface CoopHooks {
  slot: () => Slot;
  world: () => World;
  speed: () => number;
  /** Shows a game that came from the host. */
  play: (slot: Slot, w: World, speed: number) => void;
  /** Puts another copy of the same game in place of this one. */
  swap: (w: World) => void;
  events: (events: GameEvent[], mine: boolean) => void;
  /** Runs an order on the host's game. */
  order: (c: Command) => GameEvent[];
  setSpeed: (s: number) => void;
  toast: (text: string) => void;
  /** Something for the lobby to show. */
  changed: () => void;
  /** The guest's game is over, because of this. With a code, it can be joined again. */
  ended: (why: string, code: string) => void;
}

const saysSpeed = (s: number) => (s ? `Your partner set the speed to ${s}x` : 'Your partner paused the game');

export class Coop {
  /** Not set: nobody is hosting or joining. */
  role?: Who;
  /** Everybody has a map of their own. */
  race = false;
  /** Side by side: this player's seat, everybody in the lobby, and the games of the others. */
  seat = 0;
  all: Player[] = [];
  views: View[] = [];
  /** What this player is called. */
  name = '';
  private round = 0;
  private seats = new Map<number, number>();
  /** The game has started. */
  playing = false;
  /** The other player is there. */
  partner = false;
  /** The host's code works. */
  ready = false;
  /** What went wrong, if it did. */
  trouble = '';
  /** For a guest who waits: the kind of game the host has picked. */
  waitsFor = '';
  at: Spot | null = null;
  /** How often the copies had to be put right. */
  mended = 0;
  private link?: Link<Message>;
  private feed = new Feed();
  private follow = new Follow();
  private asked = 0;
  private told = '';
  private toldAt = 0;
  constructor(private on: CoopHooks, private rules: string) { this.rules += ':3'; }

  /** Both are playing one and the same game. */
  get together() { return this.playing && !this.race; }
  get guest() { return this.together && this.role === 'guest'; }
  get host() { return this.together && this.role === 'host'; }
  get code() { return this.link?.code ?? ''; }

  /** Opens a game to others. `game`: what it is called. */
  open(game: string, race = false) {
    this.leave();
    this.race = race;
    this.seat = 0;
    this.sitDown();
    this.role = 'host';
    this.waitsFor = game;
    this.link = this.connect();
    this.link.host();
    this.on.changed();
  }
  join(typed: string): boolean {
    const code = readCode(typed);
    if (!code) return false;
    this.leave();
    this.role = 'guest';
    this.link = this.connect();
    this.link.join(code);
    this.on.changed();
    return true;
  }
  /** Ends it from this side. */
  leave() {
    if (this.link) { this.link.send({ t: 'bye' }); this.link.close(); }
    this.reset();
  }
  private reset() {
    this.link = undefined;
    this.role = undefined;
    this.playing = this.partner = this.ready = this.race = false;
    this.all = [];
    this.views = [];
    this.seats.clear();
    this.trouble = this.waitsFor = this.told = '';
    this.at = null;
    this.mended = 0;
    this.feed.take();
    this.follow.clear();
  }

  private connect(): Link<Message> {
    const link: Link<Message> = new Link<Message>({
      ready: () => { this.ready = true; this.on.changed(); },
      joined: () => { if (this.role === 'guest') link.send({ t: 'hello', rules: this.rules, name: this.name }); },
      message: (m, who) => { if (this.link !== link) return; if (this.race && this.role === 'host') this.hear(m, who); else this.read(m); },
      lost: (who) => { if (this.race && this.role === 'host') this.off(who); else this.gone('The connection to your partner was lost.'); },
      failed: (why) => { this.reset(); this.trouble = why; this.on.changed(); },
    }, this.race ? SEATS - 1 : 1);
    return link;
  }

  // ---- Side by side ----

  /** The players as the host knows them. */
  private sitDown() { if (this.race && this.role !== 'guest') this.all = [{ seat: 0, name: this.called(0) }, ...this.all.filter((p) => p.seat)]; }
  private called(seat: number, name = this.name) { return name.trim().slice(0, 14) || `Player ${seat + 1}`; }
  /** The player types another name. */
  rename(name: string) {
    this.name = name;
    if (this.playing || !this.role) return;
    if (this.role === 'guest') { this.link?.send({ t: 'name', name }); return; }
    this.sitDown();
    this.tellAll();
    this.on.changed();
  }
  private tellAll() { for (const [who, you] of this.seats) this.link!.send({ t: 'lobby', game: this.waitsFor, you, all: this.all }, who); }
  /** The host hears from one of the others. */
  private hear(m: Message, who: number) {
    const seat = this.seats.get(who);
    if (m.t === 'hello') {
      const no = m.rules !== this.rules ? 'Your versions of the game differ. Everybody reload the page, then try again.' : this.playing ? 'That game has already started.' : '';
      if (no) { this.link!.send({ t: 'no', why: no }, who); return; }
      const free = Array.from({ length: SEATS }, (_, k) => k).find((k) => !this.all.some((p) => p.seat === k))!;
      this.seats.set(who, free);
      this.all = [...this.all, { seat: free, name: this.called(free, `${m.name}`) }].sort((a, b) => a.seat - b.seat);
      this.partner = true;
      this.tellAll();
      this.on.changed();
      return;
    }
    if (seat === undefined) return;
    if (m.t === 'name' && !this.playing) {
      this.all = this.all.map((p) => (p.seat === seat ? { seat, name: this.called(seat, `${m.name}`) } : p));
      this.tellAll();
      this.on.changed();
    }
    if (m.t === 'bye') this.link!.drop(who);
    if (m.t === 'side' && m.n === this.round) { this.side({ ...m, seat }); this.link!.send({ ...m, seat }, undefined, who); }
    if (m.t === 'copy') this.fetch(m.seat);
  }
  /** One of the others is gone. */
  private off(who: number) {
    const seat = this.seats.get(who);
    if (seat === undefined) return;
    this.seats.delete(who);
    this.partner = this.seats.size > 0;
    this.all = this.all.filter((p) => p.seat !== seat);
    if (this.playing) { this.link!.send({ t: 'left', seat }); this.away(seat); } else this.tellAll();
    this.on.changed();
  }
  private away(seat: number) {
    const v = this.views.find((o) => o.seat === seat);
    if (!v?.here) return;
    v.here = false;
    this.on.toast(`${v.name} has left`);
  }
  /** Everybody starts from the same text. */
  private deal(slot: Slot, w: string, you: number, all: Player[], n: number) {
    this.playing = true;
    this.round = n;
    this.seat = you;
    this.all = all;
    this.told = '';
    this.feed.take();
    this.views = all.filter((p) => p.seat !== you).map((p) => { const v = new View(p.seat, p.name); v.begin(migrate(JSON.parse(w))!); return v; });
    this.on.play(slot, migrate(JSON.parse(w))!, 1);
    this.on.changed();
  }
  private side(m: Message & { t: 'side' }) {
    const v = this.views.find((o) => o.seat === m.seat);
    if (!v) return;
    if (m.w) { const w = migrate(JSON.parse(m.w)); if (w) v.begin(w); }
    if (m.f) v.add(m.f);
    if (m.s) { if (m.s.done && !v.s?.done) this.on.toast(`${v.name} has finished`); v.s = m.s; }
  }
  /** Asks for a fresh copy of somebody's game. Every request ends up at whoever plays it, and the answer goes to all. */
  fetch(seat: number) {
    if (seat !== this.seat) {
      const who = [...this.seats].find(([, s]) => s === seat)?.[0];
      if (this.role === 'guest') this.link!.send({ t: 'copy', n: this.round, seat }); else if (who !== undefined) this.link!.send({ t: 'copy', n: this.round, seat }, who);
      return;
    }
    this.pass();
    const w = JSON.stringify(this.on.world());
    this.link!.send({ t: 'side', n: this.round, seat, w });
    this.on.swap(migrate(JSON.parse(w))!);
  }
  private passedAt = 0;
  /** Sends what has happened here, a few times a second. */
  pass(s?: Standing) {
    const now = performance.now();
    if (s && now - this.passedAt < 100) return;
    this.passedAt = now;
    const f = this.feed.take(), say = JSON.stringify(s), news = !!s && say !== this.told;
    if (news) this.told = say;
    if (f.length || news) this.link?.send({ t: 'side', n: this.round, seat: this.seat, ...(f.length ? { f } : {}), ...(news ? { s } : {}) });
  }

  private gone(why: string, forGood = false) {
    const was = this.partner, code = this.code;
    this.partner = false;
    this.at = null;
    if (this.race && this.playing) {
      // Without the host nothing gets through any more, but this game can go on.
      this.link?.close();
      if (this.views.some((v) => v.here)) this.on.toast('The host has left. You can finish your own game');
      for (const v of this.views) v.here = false;
      this.on.changed();
      return;
    }
    if (this.role === 'guest') {
      const played = this.playing;
      this.link?.close();
      this.reset();
      if (played) this.on.ended(why, forGood ? '' : code); else { this.trouble = why; this.on.changed(); }
      return;
    }
    if (was && this.playing) this.on.toast(`Your partner has left. They can come back with the code ${code}`);
    this.on.changed();
  }

  private read(m: Message) {
    if (m.t === 'bye') { this.gone('Your partner has ended the game.', true); return; }
    if (m.t === 'at') { this.at = m.at; return; }
    if (this.role === 'host') {
      if (m.t === 'hello') {
        if (m.rules !== this.rules) { this.link!.send({ t: 'no', why: 'You two have different versions of the game. Both reload the page, then try again.' }); return; }
        this.partner = true;
        this.told = '';
        if (this.playing) { this.share(); this.on.toast('Your partner is back'); } else this.link!.send({ t: 'lobby', game: this.waitsFor });
        this.on.changed();
      }
      if (!this.playing || !this.partner) return;
      if (m.t === 'do') {
        try { this.on.events(this.on.order(m.c), false); this.feed.ordered(m.c, 'guest'); } catch { this.share(true); }
      }
      if (m.t === 'speed') { this.on.toast(saysSpeed(m.s)); this.setSpeed(m.s); }
      if (m.t === 'again') this.share(true);
      return;
    }
    if (m.t === 'no') { this.link?.close(); this.reset(); this.trouble = m.why; this.on.changed(); }
    if (m.t === 'lobby') { this.partner = true; this.waitsFor = m.game; this.race = !!m.all; this.all = m.all ?? []; this.seat = m.you ?? 0; this.on.changed(); }
    if (m.t === 'round') { this.partner = this.race = true; this.deal(m.slot, m.w, m.you, m.all, m.n); }
    if (m.t === 'side' && m.n === this.round) this.side(m);
    if (m.t === 'copy' && m.seat === this.seat) this.fetch(m.seat);
    if (m.t === 'left') this.away(m.seat);
    if (m.t === 'world') {
      const w = migrate(JSON.parse(m.w));
      if (!w) return;
      this.follow.clear();
      this.asked = 0;
      if (m.again && this.playing) { this.mended++; this.on.swap(w); this.on.setSpeed(m.speed); return; }
      this.playing = this.partner = true;
      this.on.play(m.slot, w, m.speed);
      this.on.changed();
    }
    if (m.t === 'feed') this.follow.add(m.f);
    if (m.t === 'speed' && this.playing) { if (m.s !== this.on.speed() && this.asked !== m.s + 1) this.on.toast(saysSpeed(m.s)); this.asked = 0; this.on.setSpeed(m.s); }
  }

  /** The host starts the game that is now being played, or another one after it. */
  begin() {
    if (this.race) {
      const w = JSON.stringify(this.on.world()), slot = this.on.slot(), n = this.round + 1;
      for (const [who, you] of this.seats) this.link!.send({ t: 'round', n, slot, w, you, all: this.all }, who);
      this.deal(slot, w, 0, this.all, n);
      return;
    }
    this.playing = true;
    this.feed.take();
    this.share();
    this.on.changed();
  }
  /** Sends the whole game. The host goes on with a copy made from the same text, so that both begin exactly alike. */
  private share(again = false) {
    this.flush();
    const w = JSON.stringify(this.on.world());
    this.link!.send({ t: 'world', slot: this.on.slot(), w, speed: this.on.speed(), again });
    this.on.swap(migrate(JSON.parse(w))!);
  }

  // ---- While playing ----

  /** The host's game took a step, or carried out one of the host's own orders. */
  stepped() { if ((this.host || (this.race && this.playing)) && this.partner) this.feed.stepped(this.on.world()); }
  ordered(c: Command) { if ((this.host || (this.race && this.playing)) && this.partner) this.feed.ordered(c, 'host'); }
  /** Passes on what has happened since the last time. */
  flush() { const f = this.feed.take(); if (f.length && this.partner) this.link!.send({ t: 'feed', f }); }
  /** The guest's orders go to the host, and come back in the feed. */
  ask(c: Command) { this.link?.send({ t: 'do', c }); }
  setSpeed(s: number) {
    // One more than the speed, so that a pause counts as asked for too.
    if (this.guest) { this.asked = s + 1; this.link!.send({ t: 'speed', s }); return; }
    this.on.setSpeed(s);
    this.link?.send({ t: 'speed', s });
  }
  /** Shows the partner where this player points. */
  tell(at: Spot | null) {
    const now = performance.now();
    if (!this.partner || now - this.toldAt < 80) return;
    const say = JSON.stringify(at);
    if (say === this.told) return;
    this.told = say;
    this.toldAt = now;
    this.link!.send({ t: 'at', at });
  }

  private owed = 0;
  /** The guest's game: keeps a few steps behind what has arrived, so that it runs smoothly. Returns how far it is between two steps. */
  catchUp(dt: number, before: () => void): number {
    const on = (ev: GameEvent[], by?: Who) => this.on.events(ev, by !== 'host');
    this.follow.orders(this.on.world(), on);
    const speed = Math.max(1, this.on.speed()), have = this.follow.steps, spare = 2 * speed;
    const pace = have > 60 * speed ? 10 : 1 + Math.max(-0.4, Math.min(1.5, (have - spare) / (8 * speed)));
    this.owed += dt * 20 * speed * pace;
    while (this.owed >= 1 && this.follow.next(this.on.world(), before, on)) this.owed--;
    this.owed = Math.min(1, this.owed);
    if (this.follow.astray) { this.follow.astray = false; const now = performance.now(); if (now - this.mendAt > 4000) { this.mendAt = now; this.link?.send({ t: 'again' }); } }
    return this.owed;
  }
  private mendAt = -1e9;
}
