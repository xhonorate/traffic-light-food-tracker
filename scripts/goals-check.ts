// Checks for the daily-goal evaluation, focused on the cases where the
// "obvious" answer is wrong. Run with `npm run test:goals`.
import {
  evaluateDays, goalLookup, goalsOnDay, kcalRange, localDayGoals, missDistance, summariseGoals,
  type GoalLookup,
} from "../src/lib/goals";
import {
  questGoalsOf, resolveGoals,
  type DayGoals, type EntryColor, type FamilyDoc, type GoalRow, type LogEntry,
} from "../src/lib/types";

// Calorie range 1500-1800: Quest sends the bottom of it.
const GOALS: DayGoals = { red: 2, green: 5, kcalMin: 1500 };
const always: GoalLookup = () => GOALS;

let id = 0;
function entry(date: string, color: EntryColor, servings: number, kcal: number | null): LogEntry {
  return {
    id: `e${id++}`, memberId: "child", date, createdAt: Date.now(),
    name: "test", brand: "", servings,
    kcal, fat: null, sat: null, sugars: null, added: null, protein: null,
    servingLabel: "", source: "test", code: "",
    color, autoColor: color, overridden: false, reasons: [],
  };
}

const DAYS = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06"];

const entries: LogEntry[] = [
  // Day 1: 5 green, 2 red, 1800 kcal -> all three met (boundaries exact)
  entry(DAYS[0], "green", 5, 400),
  entry(DAYS[0], "red", 2, 1400),
  // Day 2: 4 green, 3 red, 2500 kcal -> all three missed
  entry(DAYS[1], "green", 4, 1000),
  entry(DAYS[1], "red", 3, 1500),
  // Day 3: 6 green, 0 red, calories unknown -> green+red met, calories not
  entry(DAYS[2], "green", 6, null),
  // Day 4: nothing logged
  // Day 5: 1500 kcal exactly -> calories met (lower boundary)
  entry(DAYS[4], "yellow", 1, 1500),
  // Day 6: 1499 kcal -> calories missed for eating too little
  entry(DAYS[5], "yellow", 1, 1499),
  // Water has no color: it adds no red or green, but its calories still count
  entry(DAYS[0], "none", 8, 0),
  entry(DAYS[4], "none", 1, 5),
];

const results = evaluateDays(DAYS, entries, always);
const failures: string[] = [];
let checks = 0;

function check(label: string, actual: unknown, expected: unknown) {
  checks += 1;
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) failures.push(`  ${label}: got ${a}, expected ${e}`);
}

check("day1 met (exact upper calorie boundary counts as met)", results[0].met, { red: true, green: true, kcal: true });
check("day2 met (all over/under)", results[1].met, { red: false, green: false, kcal: false });
check("day3 met (unknown calories must not pass)", results[2].met, { red: true, green: true, kcal: false });
check("day4 met (unlogged day never counts)", results[3].met, { red: false, green: false, kcal: false });
check("day4 logged flag", results[3].logged, false);
check("day3 kcal stays null", results[2].kcal, null);
check("day5 kcal (exact lower boundary counts as met)", results[4].met.kcal, true);
check("day6 kcal (below the band is a miss)", results[5].met.kcal, false);
check("no-color servings count as neither red nor green", [results[0].red, results[0].green], [2, 5]);
check("no-color calories still count", results[4].kcal, 1505);

// Calories are green or red: no amber near miss, above or below.
check("over the band is a clear miss", missDistance(results[1], "kcal"), "far");
check("under the band is a clear miss", missDistance(results[5], "kcal"), "far");
check("unknown calories stay amber", missDistance(results[2], "kcal"), "near");

const summary = summariseGoals(DAYS, entries, always);
const counts = Object.fromEntries(summary.map((s) => [s.key, s.metCount]));
check("summary counts", counts, { green: 2, red: 4, kcal: 2 });
check("calorie target text", summary.find((s) => s.key === "kcal")?.target, "1,500–1,800 a day");
check("every day had a goal", summary.map((s) => s.goalDays), [6, 6, 6]);
check("an unchanging goal is not flagged as changed", summary.map((s) => s.changed), [false, false, false]);

// ---------------------------------------------------------------------------
// Goal history from Quest: each day is scored against that day's goals.
// The rows are the shape of a real answer, including a null ("left as it
// was") and out-of-order arrival.
// ---------------------------------------------------------------------------
const HISTORY: GoalRow[] = [
  { from: "2026-01-05", green: 8, red: null, kcalMin: 1800 },
  { from: "2026-01-02", green: 5, red: 2, kcalMin: 1500 },
];

check("before the first row there are no goals",
  goalsOnDay(HISTORY, "2026-01-01"), { green: null, red: null, kcalMin: null });
check("a row applies from its own date",
  goalsOnDay(HISTORY, "2026-01-02"), { green: 5, red: 2, kcalMin: 1500 });
check("and until the next row",
  goalsOnDay(HISTORY, "2026-01-04"), { green: 5, red: 2, kcalMin: 1500 });
check("a null leaves the earlier goal in force",
  goalsOnDay(HISTORY, "2026-01-05"), { green: 8, red: 2, kcalMin: 1800 });
check("the last row applies from then on",
  goalsOnDay(HISTORY, "2027-06-01"), { green: 8, red: 2, kcalMin: 1800 });
check("a goal never set stays unset",
  goalsOnDay([{ from: "2026-01-02", green: 5, red: null, kcalMin: null }], "2026-03-01"),
  { green: 5, red: null, kcalMin: null });
check("no history, no goals", goalsOnDay([], "2026-01-02"), { green: null, red: null, kcalMin: null });
check("calorie range is the minimum plus 300", kcalRange({ green: null, red: null, kcalMin: 1900 }),
  { min: 1900, max: 2200 });
check("no calorie goal, no range", kcalRange({ green: null, red: null, kcalMin: null }), null);

const family = {
  members: { parent: { name: "P", syncId: "abc" }, child: { name: "C", syncId: "def" } },
  questGoals: {
    parent: { syncId: "abc", history: HISTORY, status: "ok", checkedAt: 1, syncedAt: 1 },
    // Pulled for a Sync ID the child no longer has.
    child: { syncId: "old", history: HISTORY, status: "ok", checkedAt: 1, syncedAt: 1 },
  },
} satisfies Pick<FamilyDoc, "members" | "questGoals">;

check("history is read for the person's Sync ID", questGoalsOf(family, "parent")?.history.length, 2);
check("a copy for another Sync ID is ignored", questGoalsOf(family, "child"), null);
check("so that person has no goals", goalLookup(family, "child")("2026-01-05"),
  { green: null, red: null, kcalMin: null });

const dated = evaluateDays(DAYS, entries, goalLookup(family, "parent"));
// Day 1 (Jan 1) is before any goal: nothing can be met, though it would
// have met every goal that came later.
check("a day before the goals existed meets none", dated[0].met, { red: false, green: false, kcal: false });
check("and carries no goals", dated[0].goals, { green: null, red: null, kcalMin: null });
// Day 3 (Jan 3): 6 green, 0 red against 5 / 2.
check("a day is scored against that day's goals", [dated[2].met.green, dated[2].met.red], [true, true]);
// Day 5 (Jan 5): the calorie range moved to 1800-2100, so 1505 now misses.
check("a changed goal applies from its date", dated[4].met.kcal, false);
check("the day before the change kept the old range",
  [dated[3].goals.kcalMin, dated[4].goals.kcalMin], [1500, 1800]);

const datedSummary = summariseGoals(DAYS, entries, goalLookup(family, "parent"));
check("days with a goal are counted, not the whole window",
  datedSummary.map((s) => s.goalDays), [5, 5, 5]);
check("the target shown is the latest one",
  datedSummary.map((s) => s.target), ["8 or more a day", "2 or fewer a day", "1,800–2,100 a day"]);
check("a goal that moved is flagged; one that did not is not",
  datedSummary.map((s) => s.changed), [true, false, true]);

const unset = summariseGoals(DAYS, entries, goalLookup({ members: family.members }, "parent"));
check("with nothing from Quest there is no target", unset.map((s) => s.target), [null, null, null]);
check("and nothing is met or counted", unset.map((s) => [s.metCount, s.goalDays]), [[0, 0], [0, 0], [0, 0]]);

// Goals kept in this app (GOAL_SOURCE "local") read as the same shape.
check("a local calorie target becomes the bottom of its band",
  localDayGoals({ dailyRed: 2, dailyGreen: 5, dailyKcal: 1650 }), { green: 5, red: 2, kcalMin: 1500 });

// Defaults for goals kept in this app, and the child's fixed target.
check("parent default calories", resolveGoals(undefined, "parent").dailyKcal, 1650);
check("child default calories", resolveGoals(undefined, "child").dailyKcal, 1350);
check("coach-set parent calories kept",
  resolveGoals({ name: "p", goals: { dailyRed: 1, dailyGreen: 6, dailyKcal: 2000 } }, "parent"),
  { dailyRed: 1, dailyGreen: 6, dailyKcal: 2000 });
check("stored child calories overridden",
  resolveGoals({ name: "c", goals: { dailyRed: 1, dailyGreen: 6, dailyKcal: 2000 } }, "child"),
  { dailyRed: 1, dailyGreen: 6, dailyKcal: 1350 });

if (failures.length) {
  console.log(`Goals: ${failures.length} check(s) FAILED`);
  failures.forEach((f) => console.log(f));
  process.exit(1);
}
console.log(`Goals: all ${checks} checks pass`);
