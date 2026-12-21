import {
  GOAL_SOURCE, KCAL_BAND, KCAL_RANGE, questGoalsOf, resolveGoals,
  type DayGoals, type FamilyDoc, type GoalRow, type LogEntry, type MemberGoals, type MemberId,
} from "./types";

/**
 * Goal evaluation.
 *
 * Goals are dated. For the Together for Health study they come from Quest as
 * a history (see `GoalRow`), so each day is scored against the goals that
 * were in force on that day, not against today's. A goal that had not been
 * set yet on a day is neither met nor missed for that day.
 *
 * A deliberate decision runs through this file: **a day with nothing logged
 * counts as not met, for every goal.** The red target is a ceiling ("at most
 * 2 red"), and an empty day trivially satisfies it -- so counting blank days
 * as successes would score not using the app higher than using it honestly.
 * Unlogged days are reported separately as `logged: false` so the UI can show
 * them as "no data" rather than failure.
 */

export type GoalKey = "red" | "green" | "kcal";

/** The goals in the order they are shown, with their labels. */
export const GOAL_KEYS: { key: GoalKey; label: string }[] = [
  { key: "green", label: "Green food servings" },
  { key: "red", label: "Red food servings" },
  { key: "kcal", label: "Calories" },
];

export const NO_GOALS: DayGoals = { green: null, red: null, kcalMin: null };

const FIELDS = ["green", "red", "kcalMin"] as const;

/**
 * The goals in force on a day: for each goal, the value from the latest row
 * dated on or before that day that sets it. A row that leaves a goal null
 * does not clear it; the earlier value carries on. Before the first row that
 * sets a goal, there is none.
 */
export function goalsOnDay(history: GoalRow[], date: string): DayGoals {
  const out: DayGoals = { green: null, red: null, kcalMin: null };
  // Tracked per goal, so the rows need not arrive in order.
  const setOn = { green: "", red: "", kcalMin: "" };
  for (const row of history) {
    if (!row || typeof row.from !== "string" || row.from > date) continue;
    for (const f of FIELDS) {
      const v = row[f];
      if (typeof v === "number" && Number.isFinite(v) && row.from >= setOn[f]) {
        out[f] = v;
        setOn[f] = row.from;
      }
    }
  }
  return out;
}

/** Goals kept in this app, in the same shape as a day's goals from Quest. */
export function localDayGoals(goals: MemberGoals): DayGoals {
  return {
    green: goals.dailyGreen,
    red: goals.dailyRed,
    kcalMin: Math.max(0, goals.dailyKcal - KCAL_BAND),
  };
}

/** Answers "what were this person's goals on this day?". */
export type GoalLookup = (date: string) => DayGoals;

/**
 * The goal lookup for one person. This is the one place `GOAL_SOURCE` decides
 * what a day is scored against: Quest's dated history, or the single set of
 * goals kept in this app.
 */
export function goalLookup(
  family: Pick<FamilyDoc, "members" | "questGoals"> | null | undefined,
  memberId: MemberId,
): GoalLookup {
  if (GOAL_SOURCE === "local") {
    const fixed = localDayGoals(resolveGoals(family?.members?.[memberId], memberId));
    return () => fixed;
  }
  const history = questGoalsOf(family, memberId)?.history ?? [];
  if (history.length === 0) return () => NO_GOALS;
  const seen = new Map<string, DayGoals>();
  return (date) => {
    let goals = seen.get(date);
    if (!goals) {
      goals = goalsOnDay(history, date);
      seen.set(date, goals);
    }
    return goals;
  };
}

/**
 * Whether any of these people's goals may be out of date: the latest pull
 * from Quest got no usable answer for them, so what is shown is the last good
 * copy. Always false when goals are kept in this app.
 */
export function anyGoalsStale(
  families: Pick<FamilyDoc, "members" | "questGoals">[],
): boolean {
  if (GOAL_SOURCE !== "quest") return false;
  return families.some((f) =>
    (["parent", "child"] as const).some((m) => questGoalsOf(f, m)?.status === "failed"));
}

/** Whether a goal is set at all. */
export function hasGoal(goals: DayGoals, key: GoalKey): boolean {
  return (key === "kcal" ? goals.kcalMin : goals[key]) !== null;
}

/** The calorie range that counts as met, inclusive at both ends; null when
 *  no calorie goal is set. */
export function kcalRange(goals: DayGoals): { min: number; max: number } | null {
  return goals.kcalMin === null
    ? null
    : { min: goals.kcalMin, max: goals.kcalMin + KCAL_RANGE };
}

/** "1,500–1,800", for labels. */
export function formatKcalRange(kcalMin: number): string {
  return `${kcalMin.toLocaleString("en-US")}–${(kcalMin + KCAL_RANGE).toLocaleString("en-US")}`;
}

/** How a goal reads, e.g. "2 or fewer a day"; null when it is not set. */
export function targetText(key: GoalKey, goals: DayGoals): string | null {
  switch (key) {
    case "green": return goals.green === null ? null : `${goals.green} or more a day`;
    case "red": return goals.red === null ? null : `${goals.red} or fewer a day`;
    case "kcal": return goals.kcalMin === null ? null : `${formatKcalRange(goals.kcalMin)} a day`;
  }
}

export interface DayGoalResult {
  date: string;
  /** Whether anything at all was logged that day. */
  logged: boolean;
  red: number;
  green: number;
  kcal: number | null;
  /** The goals in force that day. */
  goals: DayGoals;
  /** False for a goal that was not set that day, as for one that was missed:
   *  check `hasGoal(day.goals, key)` to tell them apart. */
  met: Record<GoalKey, boolean>;
}

export interface GoalSummary {
  key: GoalKey;
  /** Short label, e.g. "Red food servings". */
  label: string;
  /** How the target reads on the last day of the window, e.g. "2 or fewer a
   *  day"; null when the goal is not set. */
  target: string | null;
  /** True when the target was different earlier in the window. */
  changed: boolean;
  /** Days met. */
  metCount: number;
  /** Days in the window on which this goal was set. */
  goalDays: number;
  days: DayGoalResult[];
}

/** Per-day totals and per-goal outcomes across a window of dates. */
export function evaluateDays(
  days: string[],
  entries: LogEntry[],
  goalsFor: GoalLookup,
): DayGoalResult[] {
  const byDate = new Map<string, DayGoalResult>(
    days.map((d) => [d, {
      date: d, logged: false, red: 0, green: 0, kcal: null,
      goals: goalsFor(d),
      met: { red: false, green: false, kcal: false },
    }]),
  );

  for (const e of entries) {
    const row = byDate.get(e.date);
    if (!row) continue;
    row.logged = true;
    if (e.color === "red") row.red += e.servings;
    if (e.color === "green") row.green += e.servings;
    if (e.kcal !== null && e.kcal !== undefined) row.kcal = (row.kcal ?? 0) + e.kcal;
  }

  for (const row of byDate.values()) {
    if (!row.logged) continue;
    const { goals } = row;
    row.met.red = goals.red !== null && row.red <= goals.red;
    row.met.green = goals.green !== null && row.green >= goals.green;
    // Calories are only judged when some were actually recorded; a day of
    // foods with unknown energy should not silently pass.
    const range = kcalRange(goals);
    row.met.kcal = range !== null && row.kcal !== null && row.kcal >= range.min && row.kcal <= range.max;
  }

  return days.map((d) => byDate.get(d)!);
}

export function summariseGoals(
  days: string[],
  entries: LogEntry[],
  goalsFor: GoalLookup,
): GoalSummary[] {
  const evaluated = evaluateDays(days, entries, goalsFor);
  const latest = evaluated[evaluated.length - 1]?.goals ?? NO_GOALS;
  return GOAL_KEYS.map(({ key, label }) => {
    const withGoal = evaluated.filter((d) => hasGoal(d.goals, key));
    const target = targetText(key, latest);
    return {
      key, label, target,
      changed: withGoal.some((d) => targetText(key, d.goals) !== target),
      metCount: evaluated.filter((d) => d.met[key]).length,
      goalDays: withGoal.length,
      days: evaluated,
    };
  });
}

/**
 * How badly a missed goal was missed.
 *
 * "near" is within 20% of the target, which reads as a slip rather than a
 * blow-out and is coloured amber; anything further is red.
 *
 * Calories have no near miss: the range already is the tolerance, so a day
 * outside it -- too low or too high -- is simply missed. The one exception is
 * calories that were never recorded, which count as "near": the day failed for
 * lack of evidence, not because we know the range was broken, and colouring
 * that red would accuse a family of something unmeasured.
 *
 * Only meaningful for a goal that was set that day.
 */
export type MissDistance = "near" | "far";

const NEAR_TOLERANCE = 0.2;

export function missDistance(day: DayGoalResult, key: GoalKey): MissDistance {
  switch (key) {
    case "red": {
      // Ceiling: how far above it did they go?
      const limit = day.goals.red ?? 0;
      if (limit <= 0) return day.red === 0 ? "near" : "far";
      return day.red <= limit * (1 + NEAR_TOLERANCE) ? "near" : "far";
    }
    case "kcal":
      return day.kcal === null ? "near" : "far";
    case "green": {
      // Floor: how far below it did they fall?
      const target = day.goals.green ?? 0;
      if (target <= 0) return "near";
      return day.green >= target * (1 - NEAR_TOLERANCE) ? "near" : "far";
    }
  }
}

/** What a given day actually scored, for the goal's tooltip. */
export function dayValueFor(day: DayGoalResult, key: GoalKey): string {
  if (!day.logged) return "nothing logged";
  switch (key) {
    case "red": return `${day.red} red`;
    case "green": return `${day.green} green`;
    case "kcal": return day.kcal === null ? "calories unknown" : `${Math.round(day.kcal)} kcal`;
  }
}
