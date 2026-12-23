/** Shared domain types for the Traffic Light Food Tracker. */

import type { FoodGroup } from "./foodGroups";

export type TrafficColor = "green" | "yellow" | "red";

/** What a logged food can be: one of the three colors, or the guide's "no
 *  color" for water, plain tea/coffee and seasonings. A "none" entry counts
 *  toward no color total and no goal. */
export type EntryColor = TrafficColor | "none";

export type Role = "admin" | "coach" | "family";

export type MemberId = "parent" | "child";

/** Nutrient block. `null` means "unknown", never zero: a food with unknown
 *  calories gets no verdict rather than a guessed one. */
export interface Nutrients {
  kcal: number | null;
  fat: number | null;
  sat: number | null;
  sugars: number | null;
  added: number | null;
  protein: number | null;
}

export const EMPTY_NUTRIENTS: Nutrients = {
  kcal: null, fat: null, sat: null, sugars: null, added: null, protein: null,
};

/** A food as resolved from USDA / Open Food Facts / custom entry, before it
 *  is logged. Nutrients are carried both per 100g and per serving because the
 *  rule engine prefers density but falls back to per-serving figures. */
export interface FoodFacts {
  name: string;
  brand: string;
  cats: string[];
  isBeverage: boolean;
  per100: Nutrients;
  serv: Nutrients;
  servingLabel: string;
  source: string;
  code: string;
  /** USDA's own food category ("Dairy and Egg Products"), which food-group
   *  detection reads. Empty for other sources; absent on foods saved before
   *  it was recorded. */
  usdaCategory?: string;
  /** The ingredient list names an artificial sweetener, which makes a drink
   *  red whatever its calories (FRG p.2). */
  sweetened?: boolean;
  /** Grams in the label serving, when the label states one. */
  servQtyG?: number | null;
}

// ---------------------------------------------------------------------------
// Rules: the guide's food-group table
// ---------------------------------------------------------------------------

/**
 * How a group's color is decided.
 *  - `graded`    : calories in one serving against the group's lines
 *  - `alwaysRed` : red whatever the calories (juice, fats/oils/sweets)
 *  - `free`      : no color at all (water, plain tea/coffee, seasonings)
 *  - `combo`     : no calorie range; the family's own choice stands
 */
export type GroupKind = "graded" | "alwaysRed" | "free" | "combo";

/** One row of the rules table. */
export interface GroupRule {
  label: string;
  kind: GroupKind;
  /** The guide's serving in household words, shown in the reasons. */
  serv: string;
  /** This app's gram estimate of that serving; calories are measured in it. */
  servG: number | null;
  /** Green up to and including this many calories. Only vegetables have one. */
  green: number | null;
  /** Yellow up to and including this many calories; red above it. */
  yellow: number | null;
  /** Red when more than this share of calories comes from sugar (cold cereal). */
  sugarPct: number | null;
}

export interface RuleSet {
  /** 2 is the food-group table. Anything else is the retired rule list and is
   *  read as the defaults. */
  version: 2;
  groups: Record<FoodGroup, GroupRule>;
  updatedAt?: number;
  updatedBy?: string;
}

export interface Classification {
  /** `"none"` is the guide's "no color". `null` means the guide gives no
   *  verdict here (a combination food, a group it cannot detect, or no
   *  calorie data), so whatever the family chooses stands. */
  color: EntryColor | null;
  group: FoodGroup | null;
  /** Grams of the serving the calories were measured in. */
  servG: number | null;
  /** Calories in that serving. */
  kcalServ: number | null;
  /** Human-readable explanations, the deciding one first. */
  reasons: string[];
}

// ---------------------------------------------------------------------------
// Firestore documents
// ---------------------------------------------------------------------------

/** Program-wide settings an admin controls. */
export interface AppConfig {
  /** Opened in a new tab by the "Help me choose" button next to the color
   *  picker (requirement 10.1). Supplied by the program, not bundled. */
  foodGuideUrl: string;
  programName: string;
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  foodGuideUrl: "",
  programName: "Traffic Light Food Tracker",
};

export interface UserDoc {
  uid: string;
  email: string;
  name: string;
  role: "admin" | "coach";
  /** Links this person to the external platform (3C). Required for coaches;
   *  absent on accounts created before Sync IDs and optional for admins.
   *  Changed only through the `setSyncId` function. */
  syncId?: string;
  disabled: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

/**
 * Where daily goals come from.
 *
 *   "quest"  Quest is the source of truth (the Together for Health study).
 *            Goals are pulled from Quest as a dated history and are read-only
 *            here: the goal boxes are shown greyed out.
 *   "local"  Coaches set goals in this app, one current set per person, as
 *            before Quest. For a study that does not use Quest.
 *
 * Everything that needs a goal asks `goalLookup` (lib/goals.ts), which is the
 * one place this is read for scoring.
 */
export type GoalSource = "quest" | "local";
export const GOAL_SOURCE = "quest" as GoalSource;

/**
 * One row of a person's goal history, as Quest reports it. A row applies from
 * its date until the next row. A null is a goal that row left as it was, so
 * the earlier value carries on (`goalsOnDay` in lib/goals.ts).
 * Must match `GoalRow` in functions/src/quest.ts.
 */
export interface GoalRow {
  /** First day the row applies, `YYYY-MM-DD`. */
  from: string;
  /** Floor: at least this many green food servings a day. */
  green: number | null;
  /** Ceiling: at most this many red food servings a day. */
  red: number | null;
  /** Bottom of the daily calorie range; the top is `KCAL_RANGE` above it. */
  kcalMin: number | null;
}

/**
 * The copy of one person's goal history pulled from Quest, kept on the family
 * record at `questGoals.{memberId}`. Written only by the `syncGoals` function.
 * Must match `StoredGoals` in functions/src/quest.ts.
 */
export interface QuestGoals {
  /** The Sync ID this copy was pulled for. Read it through `questGoalsOf`,
   *  which drops a copy left over from a different Sync ID. */
  syncId: string;
  /** Rows as Quest reported them, oldest first. */
  history: GoalRow[];
  /** How the latest pull went: `ok`; `unknown`, Quest has no account with
   *  this Sync ID; `failed`, no usable answer, so `history` is the last good
   *  copy. */
  status: "ok" | "unknown" | "failed";
  /** When Quest was last asked. */
  checkedAt: number;
  /** When Quest last answered; null if it never has. */
  syncedAt: number | null;
}

/** The goals in force for one person on one day. A null is a goal that has
 *  not been set: the day is neither met nor missed for it. */
export interface DayGoals {
  green: number | null;
  red: number | null;
  kcalMin: number | null;
}

/**
 * The three daily targets a coach sets per person when goals are kept in this
 * app (`GOAL_SOURCE` "local"). One is a ceiling, one a floor and one a band --
 * kept explicit in the field docs because "goal" alone is ambiguous and the
 * direction decides whether a day counts as met.
 */
export interface MemberGoals {
  /** Ceiling: at most this many red foods in a day. */
  dailyRed: number;
  /** Floor: at least this many green foods in a day. */
  dailyGreen: number;
  /** Band centre: the day is met within `KCAL_BAND` calories either side.
   *  Eating too little misses the goal just as eating too much does. */
  dailyKcal: number;
}

/** Half-width of the calorie band: a 1650 target is met from 1500 to 1800. */
export const KCAL_BAND = 150;

/** Width of the calorie range. Quest sends its bottom (`calorieMinimum`), so
 *  1500 is met from 1500 to 1800. */
export const KCAL_RANGE = KCAL_BAND * 2;

/** The child's calorie target is fixed by the program, not set by coaches:
 *  1200-1500 a day. Anything stored on the family record is ignored. */
export const CHILD_KCAL_TARGET = 1350;

export const DEFAULT_GOALS: MemberGoals = {
  dailyRed: 2,
  dailyGreen: 5,
  dailyKcal: 1650,
};

/** Starting goals for a new family member. */
export function defaultGoalsFor(memberId: MemberId): MemberGoals {
  return memberId === "child"
    ? { ...DEFAULT_GOALS, dailyKcal: CHILD_KCAL_TARGET }
    : { ...DEFAULT_GOALS };
}

export interface FamilyMember {
  name: string;
  /** Links this member to the external platform (3C) and keys the data API.
   *  Absent on families created before Sync IDs. Changed only through the
   *  `setSyncId` function. */
  syncId?: string;
  /** The coach-set daily targets, used when `GOAL_SOURCE` is "local". Absent
   *  on families created before goals existed -- read it through
   *  `resolveGoals`, never directly. */
  goals?: MemberGoals;
  /** @deprecated Weekly red-food budget from the original spec. Superseded by
   *  `goals.dailyRed`. Retained so families created earlier keep working, and
   *  used to seed a sensible daily figure for them. */
  redBudget?: number;
}

/**
 * Read a member's goals, filling gaps for records written before goals
 * existed. A legacy weekly red budget is spread across the week rather than
 * discarded, so an existing family's target carries over roughly intact.
 *
 * The child's calorie target is always `CHILD_KCAL_TARGET`, whatever the
 * record says, so families saved before it was fixed pick it up too.
 */
export function resolveGoals(member: FamilyMember | undefined, memberId: MemberId): MemberGoals {
  const defaults = defaultGoalsFor(memberId);
  let goals: MemberGoals;
  if (member?.goals) {
    goals = { ...defaults, ...member.goals };
  } else {
    const legacyDailyRed = typeof member?.redBudget === "number"
      ? Math.max(1, Math.round(member.redBudget / 7))
      : defaults.dailyRed;
    goals = { ...defaults, dailyRed: legacyDailyRed };
  }
  if (memberId === "child") goals.dailyKcal = CHILD_KCAL_TARGET;
  return goals;
}

/**
 * When in the day a food was eaten: one of six four-hour time-of-day
 * buckets, starting at midnight. These replaced the four meals (December
 * 2026) so the log records roughly when food was eaten rather than which meal
 * button was tapped. The field is still called `meal` on stored entries.
 *
 * Morning, afternoon and evening kept their stored values from the first,
 * five-bucket version, whose hours were close (5–11 am, 2–5 pm, 5–9 pm), so
 * those entries simply read under the new hours. Its midday and late had no
 * close match and are legacy.
 */
export type Meal = "overnight" | "early" | "morning" | "afternoon" | "evening" | "night";

/** Values entries were filed under by earlier versions: the four meals, then
 *  the five-bucket midday and late. Still readable on old entries; never
 *  written by this version. */
export type LegacyMeal = "midday" | "late" | "breakfast" | "lunch" | "dinner" | "snack";

/** In clock order; `mealAt` relies on each covering the next four hours. */
export const MEALS: { value: Meal; label: string; hours: string }[] = [
  { value: "overnight", label: "Overnight", hours: "12–4 am" },
  { value: "early", label: "Early", hours: "4–8 am" },
  { value: "morning", label: "Morning", hours: "8 am–12 pm" },
  { value: "afternoon", label: "Afternoon", hours: "12–4 pm" },
  { value: "evening", label: "Evening", hours: "4–8 pm" },
  { value: "night", label: "Night", hours: "8 pm–12 am" },
];

export const LEGACY_MEALS: LegacyMeal[] = ["midday", "late", "breakfast", "lunch", "dinner", "snack"];

export const MEAL_LABEL: Record<Meal | LegacyMeal, string> = {
  overnight: "Overnight", early: "Early", morning: "Morning",
  afternoon: "Afternoon", evening: "Evening", night: "Night",
  midday: "Midday", late: "Late",
  breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack",
};

/** The bucket a clock time falls in, for a sensible default. */
export function mealAt(date: Date): Meal {
  return MEALS[Math.floor(date.getHours() / 4)].value;
}

export interface FamilyDoc {
  id: string;
  code: string;
  /** Uids of every coach this family belongs to. Empty means unassigned:
   *  only administrators see it. Changed only through the
   *  `setFamilyCoaches` function. */
  coachIds: string[];
  label: string;
  active: boolean;
  createdAt: number;
  lastActiveAt: number | null;
  members: Record<MemberId, FamilyMember>;
  /** Each person's goal history from Quest. Absent until the first pull, and
   *  for a person with no Sync ID. Read it through `questGoalsOf`. */
  questGoals?: Partial<Record<MemberId, QuestGoals>>;
}

/** A person's goals from Quest, or null when there is no copy for the Sync ID
 *  they have now (never pulled, not linked, or re-linked since). */
export function questGoalsOf(
  family: Pick<FamilyDoc, "members" | "questGoals"> | null | undefined,
  memberId: MemberId,
): QuestGoals | null {
  const stored = family?.questGoals?.[memberId];
  const syncId = family?.members?.[memberId]?.syncId;
  if (!stored || !syncId || stored.syncId !== syncId) return null;
  return { ...stored, history: Array.isArray(stored.history) ? stored.history : [] };
}

/** One logged food. Denormalised nutrition is stored at log time so that
 *  history stays stable even if a USDA record or a rule later changes. */
export interface LogEntry {
  id: string;
  memberId: MemberId;
  /** Local calendar day, `YYYY-MM-DD`. */
  date: string;
  /** The time-of-day bucket it was logged under, or on older entries the
   *  meal. Absent on entries logged before meals existed. */
  meal?: Meal | LegacyMeal;
  createdAt: number;
  name: string;
  brand: string;
  servings: number;
  /** Nutrition for the logged amount (per serving x servings). */
  kcal: number | null;
  fat: number | null;
  sat: number | null;
  sugars: number | null;
  added: number | null;
  protein: number | null;
  servingLabel: string;
  source: string;
  code: string;
  /** color the family chose, or "none" for a food the guide gives no color.
   *  This is what counts -- always authoritative. */
  color: EntryColor;
  /** color the rule engine computed at log time. `null` when the guide gives
   *  no verdict (a combination food, an undetected group) and the family's
   *  choice stood unchallenged. */
  autoColor: EntryColor | null;
  /** The guide's food group the engine placed it in. Absent on entries logged
   *  before groups existed. */
  group?: FoodGroup | null;
  /** True when the family's color differed from the engine's and they
   *  confirmed their own choice anyway. */
  overridden: boolean;
  reasons: string[];
  /** When the family last changed this entry after logging it. Absent if
   *  never edited. */
  editedAt?: number;
}

export interface QuickFood {
  id: string;
  memberId: MemberId | "shared";
  name: string;
  brand: string;
  useCount: number;
  lastUsedAt: number;
  facts: FoodFacts;
  /** The color each person last chose for this food. Shown as a hint, never
   *  pre-selected: choosing the color is the exercise. The list is shared by
   *  the family, so it is kept per person. */
  lastColor?: Partial<Record<MemberId, EntryColor>>;
}

/** A USDA food an admin has hidden from search for the whole program. Keyed
 *  by USDA fdcId in `config/hiddenFoods.items`. */
export interface HiddenFood {
  name: string;
  brand: string;
  hiddenAt: number;
  hiddenBy: string;
}
