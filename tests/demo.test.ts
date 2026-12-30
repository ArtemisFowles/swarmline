import { describe, expect, it } from 'vitest';
import '../src/sim/sim';
import { Demo, ROUND } from '../src/demo';

describe('the game behind the menu', () => {
  const play = () => { const d = new Demo(); let steps = 0; while (!d.done && steps++ < 5000) d.run(0.05, () => {}, () => {}); return d; };
  const d = play(), w = d.world;
  it('gets to its end with everything standing', () => {
    expect(d.seconds).toBeGreaterThanOrEqual(ROUND);
    expect(w.lost).toBeFalsy();
    expect(w.buildings.length).toBe(28);
    expect(w.buildings.every((b) => b.done)).toBe(true);
    expect(w.kills).toBeGreaterThan(40);
  });
  it('shows a bridge, a train and working factories', () => {
    expect(w.belts.some((b) => b.up)).toBe(true);
    expect(w.lines?.length).toBe(1);
    expect(w.tally!.ammo).toBeGreaterThan(10);
    expect(w.tally!.flux).toBeGreaterThan(5);
  });
  it('is the same every time', () => expect(JSON.stringify(play().world)).toBe(JSON.stringify(w)));
  it('is dark at both ends, for the cut', () => { expect(new Demo().dark).toBe(1); expect(d.dark).toBeGreaterThan(0.9); });
});
