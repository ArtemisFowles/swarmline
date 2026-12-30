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
  /** Somebody is at the other end. Each has a number, and for a guest the host is number 1. */
  joined: (who: number) => void;
  message: (m: M, who: number) => void;
  /** They are gone. */
  lost: (who: number) => void;
  /** No connection could be made. */
  failed: (why: string) => void;
}

export class Link<M> {
  code = '';
  private peer?: Peer;
  private ends = new Map<number, { c: DataConnection; heard: number; sent: number }>();
  private count = 0;
  private stop: () => void;
  private closed = false;
  private slow = 0;
  /** `most`: how many others can be connected at once. */
  constructor(private on: LinkEvents<M>, private most = 1) {
    this.stop = pulse(() => {
      const now = performance.now();
      for (const [who, e] of [...this.ends]) {
        if (!e.c.open) continue;
        if (now - e.sent > 1000) this.raw('', who);
        if (now - e.heard > SILENCE * 1000) this.drop(who);
      }
    });
  }
  get up() { return [...this.ends.values()].some((e) => e.c.open); }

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
      const quiet = [...this.ends].find(([, e]) => !e.c.open || performance.now() - e.heard > 4000);
      if (this.ends.size >= this.most && !quiet) { c.on('open', () => { c.send('full'); setTimeout(() => c.close(), 1000); }); return; }
      if (this.ends.size >= this.most && quiet) this.drop(quiet[0]);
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
    peer.on('open', () => { if (!this.ends.size && !this.closed) this.use(peer.connect(PREFIX + code, { reliable: true })); });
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
    const who = ++this.count, end = { c, heard: performance.now(), sent: 0 };
    this.ends.set(who, end);
    c.on('open', () => { clearTimeout(this.slow); end.heard = performance.now(); this.on.joined(who); });
    c.on('data', (d) => {
      if (this.ends.get(who) !== end) return;
      end.heard = performance.now();
      if (d === 'full') { this.close(); this.on.failed('That game is full.'); return; }
      if (typeof d === 'string' && d) this.on.message(JSON.parse(d) as M, who);
    });
    c.on('close', () => this.drop(who));
  }
  /** Ends the connection with one of the others. */
  drop(who: number) {
    const e = this.ends.get(who);
    if (!e || this.closed) return;
    this.ends.delete(who);
    e.c.removeAllListeners();
    e.c.close();
    this.on.lost(who);
  }
  private raw(s: string, who: number) { const e = this.ends.get(who); if (e?.c.open) { e.sent = performance.now(); void e.c.send(s); } }
  /** To one of the others, or to all of them, except one if need be. */
  send(m: M, to?: number, but?: number) { const s = JSON.stringify(m); for (const who of [...this.ends.keys()]) if ((to === undefined || who === to) && who !== but) this.raw(s, who); }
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
