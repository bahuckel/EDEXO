/**
 * When a number read off the game's HUD counts: one that jumps from the last is held until the next one agrees with it
 * (a misread digit, 0 for 8, is one picture; a real turn goes on).
 */
export interface PitchNumbers {
  pitchDeg: number;
  headingDeg: number | null;
}

/** How long the last reading stands in for a heading that was not read, and how long one is a jump from it. */
const HEADING_HOLD_MS = 3000;
const JUMP_WITHIN_MS = 1000;

const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const jumped = (a: PitchNumbers, b: PitchNumbers) =>
  Math.abs(a.pitchDeg - b.pitchDeg) > 4 || (a.headingDeg != null && b.headingDeg != null && turn(a.headingDeg, b.headingDeg) > 6);

/**
 * The pitch readings one after another. Each call gets the newest (null: not read) and gives what to take of it, null
 * when nothing new counts; `last` keeps the last one that did, however long ago.
 */
export function steadyPitch<T extends PitchNumbers>(): { take(raw: T | null, nowMs: number): T | null; last: (T & { atMs: number }) | null } {
  let pending: T | null = null;
  return {
    last: null,
    take(raw, nowMs) {
      const last = this.last;
      let r = raw;
      if (r && last && r.headingDeg == null && nowMs - last.atMs < HEADING_HOLD_MS) r = { ...r, headingDeg: last.headingDeg };
      if (r && last && nowMs - last.atMs < JUMP_WITHIN_MS && jumped(r, last)) {
        const confirmed = pending && !jumped(r, pending);
        pending = confirmed ? null : r;
        if (!confirmed) r = null;
      } else pending = null;
      if (r) this.last = { ...r, atMs: nowMs };
      return r;
    },
  };
}

/**
 * A distance counts when it agrees with the one before (within half to twice it): a misread digit's jump is held one
 * picture, a real change carries on. The first one after a pause counts as read.
 */
export function steadyDistance(prev: { distLs: number; atMs: number } | null, next: { distLs: number }, nowMs: number): boolean {
  if (!prev || nowMs - prev.atMs > 5000) return true;
  const k = next.distLs / Math.max(1e-9, prev.distLs);
  return k >= 0.5 && k <= 2;
}
