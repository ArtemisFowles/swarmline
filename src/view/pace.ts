/** The most pictures drawn in a second, so that a fast screen does not keep the graphics card busy for nothing. */
export const MOST_FPS = 100;

/** Says for each refresh of the screen, at `now` milliseconds, whether to draw. Keeps to the limit on average, whatever the screen's own rate. */
export function pacer(most = MOST_FPS): (now: number) => boolean {
  const gap = 1000 / most;
  let due = -Infinity;
  return (now) => {
    // Refreshes come a little early or late.
    if (now < due - 1) return false;
    due = Math.max(due, now - gap) + gap;
    return true;
  };
}
