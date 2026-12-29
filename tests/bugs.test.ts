import { describe, expect, it } from 'vitest';
import { ENEMIES, type EnemyType } from '../src/sim/data';
import { bugGeometry } from '../src/view/bugs';

describe('creature shapes', () => {
  const all = (Object.keys(ENEMIES) as EnemyType[]).map((t) => [t, bugGeometry(t)] as const);
  it('fit their size, stand on the ground, and are light enough to draw by the hundred', () => {
    for (const [t, g] of all) {
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect([...g.attributes.position.array].every(Number.isFinite), t).toBe(true);
      expect(min.y, t).toBeGreaterThan(-0.1);
      expect(max.y, t).toBeLessThan(1.15);
      expect(max.x - min.x, t).toBeLessThan(1.7);
      expect(max.z - min.z, t).toBeLessThan(1.9);
      expect(g.attributes.position.count / 3, t).toBeLessThan(['warden', 'brood', 'bloater', 'nest'].includes(t) ? 2200 : 1400);
      // Only legs walk.
      if (t !== 'nest') expect(Math.max(...g.attributes.gait.array.filter((_, i) => i % 2 === 1)), t).toBeGreaterThan(0.2);
    }
  });
  it('are all different', () => {
    for (const [, g] of all) g.computeBoundingBox();
    expect(new Set(all.map(([, g]) => g.attributes.position.count + ':' + g.boundingBox!.max.toArray().map((v) => v.toFixed(2)))).size).toBe(all.length);
  });
});
