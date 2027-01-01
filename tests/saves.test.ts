import { beforeEach, describe, expect, it, vi } from 'vitest';
import { step } from '../src/sim/sim';
import { createRail, createWide } from '../src/sim/world';
import { dropGame, keepGame, keptGames, pack, readGame, renameGame, unpack } from '../src/saves';

/** Browser storage with room for this many characters. */
function storage(room: number) {
  const all = new Map<string, string>();
  return {
    all, getItem: (k: string) => all.get(k) ?? null, removeItem: (k: string) => { all.delete(k); },
    setItem: (k: string, v: string) => { let n = v.length; for (const [o, t] of all) if (o !== k) n += t.length; if (n > room) throw new Error('full'); all.set(k, v); },
  };
}
let store = storage(5e6);
beforeEach(() => { store = storage(5e6); vi.stubGlobal('localStorage', store); });

describe('saved games', () => {
  it('come back exactly, and take far less room than before', () => {
    for (const w of [createWide(3), createRail(3)]) {
      for (let k = 0; k < 200; k++) step(w);
      const text = pack(w), plain = JSON.stringify(w);
      expect(unpack(text)).toEqual(JSON.parse(plain));
      expect(text.length).toBeLessThan(plain.length / 4);
      // Saved before games were packed.
      expect(unpack(plain)).toEqual(JSON.parse(plain));
    }
    expect(unpack(null)).toBeNull();
  });
  it('are kept side by side, latest first, and can be renamed and deleted', () => {
    const a = createWide(1), b = createRail(2);
    b.wave = 7;
    const one = keepGame(a, 'open', 'First', {}, 1000)!, two = keepGame(b, 'rail', 'Second', { aside: true }, 2000)!;
    expect(keptGames().map((k) => [k.name, k.slot, k.wave, k.aside])).toEqual([['Second', 'rail', 7, true], ['First', 'open', 0, undefined]]);
    renameGame(one.id, 'Before the cannon');
    step(b);
    expect(readGame(two.id)!.tick).toBe(b.tick - 1);
    expect(readGame(one.id)).toEqual(JSON.parse(JSON.stringify(a)));
    dropGame(two.id);
    expect(keptGames().map((k) => k.name)).toEqual(['Before the cannon']);
    expect(readGame(two.id)).toBeNull();
  });
  it('leave room for the game under way, and nothing behind when there is none', () => {
    const w = createRail(1);
    let n = 0;
    while (keepGame(w, 'rail', `Game ${n}`)) n++;
    expect(n).toBeGreaterThan(20);
    expect(keptGames()).toHaveLength(n);
    expect([...store.all.keys()]).toHaveLength(n + 1);
    expect(() => store.setItem('swarmline-save-rail', ' '.repeat(600_000))).not.toThrow();
  });
});
