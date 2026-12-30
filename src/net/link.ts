import { Peer, type DataConnection, type PeerOptions } from 'peerjs';

// The connection between two players, straight from browser to browser. A free public service (PeerJS) only helps
// them find each other by a short code.

const PREFIX = 'swarmline-coop-', LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', LONG = 6;
/** Without a word from the other side for this many seconds, it is gone. */
const SILENCE = 12;

export const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(LONG)), (n) => LETTERS[n % LETTERS.length]).join('');
/** Finds a code in whatever was typed or pasted, such as a whole link. */
export function readCode(typed: string): string | null {
  const code = (/join=([a-z0-9]+)/i.exec(typed)?.[1] ?? typed.replace(/[\s-]/g, '')).toUpperCase();
  return code.length === LONG && [...code].every((l) => LETTERS.includes(l)) ? code : null;
}

/** Calls `fn` ten times a second, also while the page is in the background, where ordinary timers nearly stop. */
export function pulse(fn: () => void): () => void {
  try {
    const url = URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),100)'], { type: 'text/javascript' })), worker = new Worker(url);
    worker.onmessage = fn;
    return () => { worker.terminate(); URL.revokeObjectURL(url); };
  } catch {
    const t = setInterval(fn, 100);
    return () => clearInterval(t);
  }
}

export interface LinkEvents<M> {
  /** The code works: others can join with it. */
  ready: () => void;
  /** Somebody is at the other end. */
  joined: () => void;
  message: (m: M) => void;
  /** The other side is gone. */
  lost: () => void;
  /** No connection could be made. */
  failed: (why: string) => void;
}

export class Link<M> {
  code = '';
  private peer?: Peer;
  private to?: DataConnection;
  private heard = 0;
  private sent = 0;
  private stop: () => void;
  private closed = false;
  private slow = 0;
  constructor(private on: LinkEvents<M>) {
    this.stop = pulse(() => {
      const now = performance.now();
      if (!this.to?.open) return;
      if (now - this.sent > 1000) this.raw('');
      if (now - this.heard > SILENCE * 1000) this.drop(this.to);
    });
  }
  get up() { return !!this.to?.open; }

  private start(id?: string): Peer {
    const other = (window as unknown as { swarmlinePeers?: PeerOptions }).swarmlinePeers, peer = this.peer = id ? new Peer(id, { ...other }) : new Peer({ ...other });
    // The connection between the players does not need the service any more, but another one can only be made through it.
    peer.on('disconnected', () => { if (!this.closed && !peer.destroyed) setTimeout(() => { if (!this.closed && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 3000); });
    return peer;
  }
  host(tries = 3) {
    this.code = newCode();
    const peer = this.start(PREFIX + this.code);
    let open = false;
    peer.on('open', () => { if (!this.closed && !open) { open = true; this.on.ready(); } });
    peer.on('connection', (c) => {
      // Whoever comes back takes the place of a connection that has gone quiet.
      if (this.to?.open && performance.now() - this.heard < 4000) { c.on('open', () => { c.send('full'); setTimeout(() => c.close(), 1000); }); return; }
      this.use(c);
    });
    peer.on('error', (e) => {
      if (this.closed || open) return;
      if (e.type === 'unavailable-id' && tries) { peer.destroy(); this.host(tries - 1); } else this.fail(e.type);
    });
  }
  join(code: string) {
    this.code = code;
    const peer = this.start();
    this.slow = window.setTimeout(() => { if (!this.up) this.fail('slow'); }, 25000);
    peer.on('open', () => { if (!this.to && !this.closed) this.use(peer.connect(PREFIX + code, { reliable: true })); });
    peer.on('error', (e) => { if (!this.up) this.fail(e.type); });
  }
  private fail(type: string) {
    if (this.closed) return;
    const why = type === 'peer-unavailable' ? 'There is no game with that code. Check it, and make sure your partner still has the game open.'
      : type === 'slow' || type === 'webrtc' ? 'The two of you could not be connected. One of your networks may be blocking it: try another one, such as a phone hotspot.'
      : type === 'browser-incompatible' ? 'This browser can’t connect to other players.'
      : 'The service that connects players can’t be reached from here. Check your connection. If you opened the game inside Claude, open it on its own web page instead.';
    this.close();
    this.on.failed(why);
  }
  private use(c: DataConnection) {
    const old = this.to;
    this.to = c;
    if (old) { old.removeAllListeners(); old.close(); }
    c.on('open', () => { clearTimeout(this.slow); this.heard = performance.now(); this.on.joined(); });
    c.on('data', (d) => {
      if (this.to !== c) return;
      this.heard = performance.now();
      if (d === 'full') { this.close(); this.on.failed('Two people are already playing that game.'); return; }
      if (typeof d === 'string' && d) this.on.message(JSON.parse(d) as M);
    });
    c.on('close', () => this.drop(c));
  }
  private drop(c: DataConnection) {
    if (this.to !== c || this.closed) return;
    this.to = undefined;
    c.removeAllListeners();
    c.close();
    this.on.lost();
  }
  private raw(s: string) { if (this.to?.open) { this.sent = performance.now(); void this.to.send(s); } }
  send(m: M) { this.raw(JSON.stringify(m)); }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.slow);
    this.stop();
    // A last message still has to get out.
    const p = this.peer;
    setTimeout(() => p?.destroy(), 300);
  }
}
