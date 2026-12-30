/**
 * Decides which puzzle level comes next.
 * Four of the last five solved on the first press moves up a level.
 * Three misses in a row moves down one.
 */
import { LEVELS } from './puzzles.js';

export const emptyProgress = () => ({
  level: 1,
  recent: [],
  solved: 0,
  first: 0
});

/** Repairs whatever was in storage, so a bad entry can't stop the app. */
export function readProgress(text) {
  const clean = emptyProgress();
  try {
    const saved = JSON.parse(text);
    const whole = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
    clean.level = Math.min(LEVELS.length, Math.max(1, whole(saved.level)));
    clean.solved = whole(saved.solved);
    clean.first = Math.min(clean.solved, whole(saved.first));
    if (Array.isArray(saved.recent)) {
      clean.recent = saved.recent.slice(-5).map((r) => r === true);
    }
  } catch {
    // Nothing saved yet, or not readable. Start fresh.
  }
  return clean;
}

/**
 * @param {ReturnType<typeof emptyProgress>} old
 * @param {boolean} firstTry Whether the first press was right
 * @param {boolean} moves Whether the level may change
 */
export function addResult(old, firstTry, moves = true) {
  const next = {
    level: old.level,
    recent: [...old.recent, firstTry].slice(-5),
    solved: old.solved + 1,
    first: old.first + (firstTry ? 1 : 0)
  };
  if (!moves) return { ...next, recent: old.recent };

  const right = next.recent.filter((r) => r).length;
  const lastThree = next.recent.slice(-3);
  if (right >= 4 && next.level < LEVELS.length) {
    next.level += 1;
    next.recent = [];
  } else if (
    lastThree.length === 3 &&
    lastThree.every((r) => !r) &&
    next.level > 1
  ) {
    next.level -= 1;
    next.recent = [];
  }
  return next;
}
