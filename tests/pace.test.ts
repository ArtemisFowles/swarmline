import { describe, expect, it } from 'vitest';
import { MOST_FPS, pacer } from '../src/view/pace';

describe('the frame limit', () => {
  const drawn = (hz: number) => {
    const draw = pacer();
    let n = 0;
    // Ten seconds, with refreshes up to 0.4 ms early or late.
    for (let k = 0; k < hz * 10; k++) if (draw(k * 1000 / hz + Math.sin(k * 7) * 0.4)) n++;
    return n / 10;
  };
  it('leaves slower screens alone', () => { for (const hz of [30, 60, 75, 100]) expect(drawn(hz), `${hz} Hz`).toBeCloseTo(hz, 0); });
  it('holds faster screens to the limit', () => {
    for (const hz of [120, 144, 165, 240, 360]) { expect(drawn(hz), `${hz} Hz`).toBeGreaterThan(MOST_FPS - 2); expect(drawn(hz), `${hz} Hz`).toBeLessThan(MOST_FPS + 1); }
  });
  it('does not catch up with a burst after a pause', () => {
    const draw = pacer();
    draw(0);
    // A 360 Hz screen for a tenth of a second: ten pictures, and at most one or two over.
    expect(Array.from({ length: 36 }, (_, k) => 5000 + k * 1000 / 360).filter(draw).length).toBeLessThanOrEqual(12);
  });
});
