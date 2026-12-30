import type { Coop } from '../net/coop';
import type { Slot } from './menu';
import { COLOURS, SEATS } from '../net/race';
import { copier } from './menu';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface LobbyActions {
  /** Starts the game for both. `saved`: goes on with the one kept from last time. */
  start: (s: Slot, saved: boolean, seed?: number) => void;
  /** How far the saved co-op game of that kind is, as a time. */
  saved: (s: Slot) => string | null;
}
/** What the partner has to open. A code that is in the address already makes way for the new one. */
export const inviteLink = (code: string) => `${location.href.split('#')[0]}#join=${code}`;

const NAME_KEY = 'swarmline-name';
/** Where players find each other before a game. */
export class Lobby {
  private slot: Slot | null = null;
  private name = '';
  private shown = '';
  private race = false;
  private seed?: number;
  constructor(private coop: Coop, private act: LobbyActions) {
    const d = $<HTMLDialogElement>('coop');
    d.addEventListener('close', () => { if (!coop.playing) coop.leave(); });
    $('co-back').onclick = () => d.close();
    $('co-go').onclick = () => { if (this.slot) act.start(this.slot, false, this.seed); };
    const box = $<HTMLInputElement>('co-name');
    try { box.value = coop.name = localStorage.getItem(NAME_KEY) ?? ''; } catch { /* storage unavailable */ }
    box.oninput = () => { coop.rename(box.value); try { localStorage.setItem(NAME_KEY, box.value); } catch { /* storage unavailable */ } };
    $('co-more').onclick = () => { if (this.slot) act.start(this.slot, true); };
    $<HTMLFormElement>('co-form').onsubmit = (e) => { e.preventDefault(); this.join($<HTMLInputElement>('co-in').value); };
    $('co-again').onclick = () => { coop.trouble = ''; if (this.slot) coop.open(this.name, this.race); };
  }
  /** Hosts a game of this kind, or without one only asks for a code. */
  open(slot: Slot | null, name = '', note = '', race = false, seed?: number) {
    this.race = race;
    this.seed = seed;
    this.slot = slot;
    this.name = name;
    this.shown = '';
    $<HTMLInputElement>('co-in').value = '';
    if (slot) this.coop.open(name, race); else this.coop.leave();
    const d = $<HTMLDialogElement>('coop');
    if (!d.open) d.showModal();
    this.draw();
    $('co-note').textContent = note;
    if (!slot) $('co-in').focus();
  }
  join(typed: string) {
    $<HTMLInputElement>('co-in').value = typed;
    if (!this.coop.join(typed)) $('co-note').textContent = 'That is not a code. It has six letters and digits, or paste the whole invite link.';
  }
  draw() {
    const c = this.coop, d = $<HTMLDialogElement>('coop');
    if (!d.open || c.playing) return;
    const joining = c.role === 'guest', host = !!this.slot && !joining;
    $('co-title').textContent = host ? `${this.race ? 'Multiplayer' : 'Co-op'}: ${this.name}` : 'Join a friend';
    $('co-host').hidden = !host;
    const race = host ? this.race : c.race;
    $('co-about').hidden = !host || race;
    $('co-race').hidden = !race;
    $('co-name-row').hidden = host && !race;
    $('co-all').hidden = !race;
    $('co-all').replaceChildren(...(race ? c.all : []).map((p) => { const e = document.createElement('li'); e.style.setProperty('--of', COLOURS[p.seat]); e.textContent = p.name + (p.seat === c.seat ? ' (you)' : ''); return e; }));
    $('co-code').textContent = c.ready ? c.code : '······';
    if (c.ready && this.shown !== c.code) {
      this.shown = c.code;
      $('co-copy').replaceChildren(copier('Copy invite link', inviteLink(c.code)), copier('Copy code', c.code));
    }
    $('co-copy').hidden = !c.ready;
    $('co-wait').textContent = !host ? '' : c.trouble || (race ? (c.ready ? `${c.all.length} of ${SEATS} players. ${c.partner ? 'Start when everybody is here.' : 'Send your friends the link or the code.'}` : 'Getting a code…') : c.partner ? 'Your partner is here. Start when you are both ready.' : c.ready ? 'Send your partner the link or the code. Waiting for them…' : 'Getting a code…');
    $('co-wait').classList.toggle('here', c.partner);
    $('co-again').hidden = !host || !c.trouble;
    const saved = host && !race ? this.act.saved(this.slot!) : null;
    $('co-go').hidden = !host;
    $('co-go').textContent = saved ? 'Start a new one' : 'Start';
    $('co-more').hidden = !saved;
    $('co-more').textContent = `Continue from ${saved}`;
    for (const id of ['co-go', 'co-more']) $<HTMLButtonElement>(id).disabled = !c.partner;
    $('co-join-title').hidden = !host;
    $('co-form').hidden = joining;
    if (joining) $('co-note').textContent = c.partner ? `Connected. Waiting for the host to start: ${c.waitsFor}.` : 'Connecting…';
    else if (!host && c.trouble) $('co-note').textContent = c.trouble;
    $('co-note').classList.toggle('here', joining && c.partner);
  }
}
