import type { Command, GameEvent } from '../sim/sim';
import { migrate, type World } from '../sim/world';
import type { Slot } from '../view/menu';
import { Link, readCode } from './link';
import { Feed, Follow, type Token, type Who } from './sync';

// Two people playing one game together, with one base and the same say in everything. One of them hosts: the game
// runs in that browser and is saved there, and the other follows it (see sync.ts).

/** Where the partner points, and what they have in hand. */
export interface Spot { x: number; y: number; doing: string }
type Message =
  | { t: 'hello'; rules: string }
  | { t: 'lobby'; game: string }
  | { t: 'no'; why: string }
  /** A whole game: a new one, or `again` a fresh copy of the one being played. */
  | { t: 'world'; slot: Slot; w: string; speed: number; again?: boolean }
  | { t: 'feed'; f: Token[] }
  | { t: 'do'; c: Command }
  | { t: 'speed'; s: number }
  | { t: 'again' }
  | { t: 'at'; at: Spot | null }
  | { t: 'bye' };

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
  constructor(private on: CoopHooks, private rules: string) {}

  get guest() { return this.playing && this.role === 'guest'; }
  get host() { return this.playing && this.role === 'host'; }
  get code() { return this.link?.code ?? ''; }

  /** Opens a game to others. `game`: what it is called. */
  open(game: string) {
    this.leave();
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
    this.playing = this.partner = this.ready = false;
    this.trouble = this.waitsFor = this.told = '';
    this.at = null;
    this.mended = 0;
    this.feed.take();
    this.follow.clear();
  }

  private connect(): Link<Message> {
    const link: Link<Message> = new Link<Message>({
      ready: () => { this.ready = true; this.on.changed(); },
      joined: () => { if (this.role === 'guest') link.send({ t: 'hello', rules: this.rules }); },
      message: (m) => { if (this.link === link) this.read(m); },
      lost: () => this.gone('The connection to your partner was lost.'),
      failed: (why) => { this.reset(); this.trouble = why; this.on.changed(); },
    });
    return link;
  }
  private gone(why: string, forGood = false) {
    const was = this.partner, code = this.code;
    this.partner = false;
    this.at = null;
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
    if (m.t === 'lobby') { this.partner = true; this.waitsFor = m.game; this.on.changed(); }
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
  stepped() { if (this.host && this.partner) this.feed.stepped(this.on.world()); }
  ordered(c: Command) { if (this.host && this.partner) this.feed.ordered(c, 'host'); }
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
