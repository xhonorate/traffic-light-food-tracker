import type { LegacyMeal, Meal } from "../lib/types";

/**
 * One shade of the brand green per time of day, light to dark from morning
 * to late, so the five read as a set yet each is recognisable where it
 * reappears -- the add buttons, the picker and the log headings.
 *
 * Text flips from dark to white past the middle of the ramp to stay readable.
 *
 * The four retired meals keep a grey heading dot, so an older day reads as
 * its own thing rather than borrowing a time of day's color.
 */
export const MEAL_STYLE: Record<Meal | LegacyMeal, { fill: string; dot: string }> = {
  morning: {
    fill: "bg-linear-to-br from-brand-200 to-brand-300 text-brand-950",
    dot: "bg-brand-200",
  },
  midday: {
    fill: "bg-linear-to-br from-brand-300 to-brand-400 text-brand-950",
    dot: "bg-brand-300",
  },
  afternoon: {
    fill: "bg-linear-to-br from-brand-400 to-brand-500 text-brand-950",
    dot: "bg-brand-500",
  },
  evening: {
    fill: "bg-linear-to-br from-brand-600 to-brand-700 text-white",
    dot: "bg-brand-700",
  },
  late: {
    fill: "bg-linear-to-br from-brand-800 to-brand-950 text-white",
    dot: "bg-brand-900",
  },
  breakfast: { fill: "", dot: "bg-slate-300 dark:bg-slate-600" },
  lunch: { fill: "", dot: "bg-slate-400 dark:bg-slate-500" },
  dinner: { fill: "", dot: "bg-slate-500 dark:bg-slate-400" },
  snack: { fill: "", dot: "bg-slate-600 dark:bg-slate-300" },
};
