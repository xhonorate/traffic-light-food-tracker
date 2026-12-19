/**
 * The servings stepper's arithmetic. Above one serving the − and + buttons
 * move in halves; below one they halve and double (1 → ½ → ¼ → ⅛), because
 * a quarter or an eighth of a serving matters there and a half-step would
 * jump straight past it. Anything else can be typed.
 */

/** The smallest amount − reaches. Typing can go lower. */
export const MIN_STEP_SERVINGS = 0.125;

/** The database refuses more than this (firestore.rules). */
export const MAX_SERVINGS = 50;

export function stepServings(value: number, dir: 1 | -1): number {
  const v = Number.isFinite(value) && value > 0 ? value : 1;
  if (dir === 1) {
    if (v < 1) {
      // Double up the ladder, stopping at 1 rather than passing it.
      let next = MIN_STEP_SERVINGS;
      while (next <= v) next *= 2;
      return Math.min(next, 1);
    }
    return Math.min(MAX_SERVINGS, Math.floor(v * 2) / 2 + 0.5);
  }
  if (v > 1) return Math.max(1, Math.ceil(v * 2) / 2 - 0.5);
  if (v <= MIN_STEP_SERVINGS) return v;
  // At or below 1: the next rung down, ½ ¼ ⅛.
  let next = 1;
  while (next >= v && next > MIN_STEP_SERVINGS) next /= 2;
  return Math.max(next, MIN_STEP_SERVINGS);
}

/** A typed amount, or null when it is not one the log accepts. */
export function parseServings(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) && v > 0 && v <= MAX_SERVINGS ? v : null;
}
