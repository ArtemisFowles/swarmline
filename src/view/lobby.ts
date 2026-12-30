import type { Coop } from '../net/coop';
import type { Slot } from './menu';
import { copier } from './menu';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface LobbyActions {
  /** Starts the game for both. `saved`: goes on with the one kept from last time. */
  start: (s: Slot, saved: boolean) => void;
  /** How far the saved co-op game of that kind is, as a time. */
  saved: (s: Slot) => string | null;
}
/** What the partner has to open. A code that is in the address already makes way for the new one. */
export const inviteLink = (code: string) => `${location.href.split('#')[0]}#join=${code}`;

/** Where two players find each other before a co-op game. */
export class Lobby {
  private slot: Slot | null = null;
  private name = '';
  private shown = '';
  constructor(private coop: Coop, private act: LobbyActions) {
    const d = $<HTMLDialogElement>('coop');
    d.addEventListener('close', () => { if (!coop.playing) coop.leave(); });
    $('co-back').onclick = () => d.close();
    $('co-go').onclick = () => { if (this.slot) act.start(this.slot, false); };
    $('co-more').onclick = () => { if (this.slot) act.start(this.slot, true); };
    $<HTMLFormElement>('co-form').onsubmit = (e) => { e.preventDefault(); this.join($<HTMLInputElement>('co-in').value); };
    $('co-again').onclick = () => { coop.trouble = ''; if (this.slot) coop.open(this.name); };
  }
  /** Hosts a game of this kind, or without one only asks for a code. */
  open(slot: Slot | null, name = '', note = '') {
    this.slot = slot;
    this.name = name;
    this.shown = '';
    $<HTMLInputElement>('co-in').value = '';
    if (slot) this.coop.open(name); else this.coop.leave();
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
    $('co-title').textContent = host ? `Co-op: ${this.name}` : 'Join a co-op game';
    $('co-host').hidden = !host;
    $('co-about').hidden = !host;
    $('co-code').textContent = c.ready ? c.code : '······';
    if (c.ready && this.shown !== c.code) {
      this.shown = c.code;
      $('co-copy').replaceChildren(copier('Copy invite link', inviteLink(c.code)), copier('Copy code', c.code));
    }
    $('co-copy').hidden = !c.ready;
    $('co-wait').textContent = !host ? '' : c.trouble || (c.partner ? 'Your partner is here. Start when you are both ready.' : c.ready ? 'Send your partner the link or the code. Waiting for them…' : 'Getting a code…');
    $('co-wait').classList.toggle('here', c.partner);
    $('co-again').hidden = !host || !c.trouble;
    const saved = host ? this.act.saved(this.slot!) : null;
    $('co-go').hidden = !host;
    $('co-go').textContent = saved ? 'Start a new one' : 'Start';
    $('co-more').hidden = !saved;
    $('co-more').textContent = `Continue from ${saved}`;
    for (const id of ['co-go', 'co-more']) $<HTMLButtonElement>(id).disabled = !c.partner;
    $('co-join-title').hidden = !host;
    $('co-form').hidden = joining;
    if (joining) $('co-note').textContent = c.partner ? `Connected. Waiting for your partner to start: ${c.waitsFor}.` : 'Connecting…';
    else if (!host && c.trouble) $('co-note').textContent = c.trouble;
    $('co-note').classList.toggle('here', joining && c.partner);
  }
}
