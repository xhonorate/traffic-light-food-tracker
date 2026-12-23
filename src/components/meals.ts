import type { LegacyMeal, Meal } from "../lib/types";

/**
 * Soft tints, one per time of day: a pale fill with dark text and a thin
 * edge in the same hue (`fill`, the add buttons), the same with a thicker
 * accent ring when picked (`selected`, the picker), and the accent alone for
 * the log headings (`dot`). The colors live in index.css (`--tod-*`), which
 * switches them for dark mode.
 *
 * Retired values keep a grey heading dot, so an older day reads as its own
 * thing rather than borrowing a time of day's color.
 */
export const MEAL_STYLE: Record<Meal | LegacyMeal, { fill: string; selected: string; dot: string }> = {
  overnight: {
    fill: "bg-(--tod-overnight-bg) text-(color:--tod-overnight-ink) ring-1 ring-inset ring-(color:--tod-overnight-edge)",
    selected: "bg-(--tod-overnight-bg) text-(color:--tod-overnight-ink) ring-2 ring-inset ring-(color:--tod-overnight-accent)",
    dot: "bg-(--tod-overnight-accent)",
  },
  early: {
    fill: "bg-(--tod-early-bg) text-(color:--tod-early-ink) ring-1 ring-inset ring-(color:--tod-early-edge)",
    selected: "bg-(--tod-early-bg) text-(color:--tod-early-ink) ring-2 ring-inset ring-(color:--tod-early-accent)",
    dot: "bg-(--tod-early-accent)",
  },
  morning: {
    fill: "bg-(--tod-morning-bg) text-(color:--tod-morning-ink) ring-1 ring-inset ring-(color:--tod-morning-edge)",
    selected: "bg-(--tod-morning-bg) text-(color:--tod-morning-ink) ring-2 ring-inset ring-(color:--tod-morning-accent)",
    dot: "bg-(--tod-morning-accent)",
  },
  afternoon: {
    fill: "bg-(--tod-afternoon-bg) text-(color:--tod-afternoon-ink) ring-1 ring-inset ring-(color:--tod-afternoon-edge)",
    selected: "bg-(--tod-afternoon-bg) text-(color:--tod-afternoon-ink) ring-2 ring-inset ring-(color:--tod-afternoon-accent)",
    dot: "bg-(--tod-afternoon-accent)",
  },
  evening: {
    fill: "bg-(--tod-evening-bg) text-(color:--tod-evening-ink) ring-1 ring-inset ring-(color:--tod-evening-edge)",
    selected: "bg-(--tod-evening-bg) text-(color:--tod-evening-ink) ring-2 ring-inset ring-(color:--tod-evening-accent)",
    dot: "bg-(--tod-evening-accent)",
  },
  night: {
    fill: "bg-(--tod-night-bg) text-(color:--tod-night-ink) ring-1 ring-inset ring-(color:--tod-night-edge)",
    selected: "bg-(--tod-night-bg) text-(color:--tod-night-ink) ring-2 ring-inset ring-(color:--tod-night-accent)",
    dot: "bg-(--tod-night-accent)",
  },
  midday: { fill: "", selected: "", dot: "bg-slate-300 dark:bg-slate-600" },
  late: { fill: "", selected: "", dot: "bg-slate-600 dark:bg-slate-300" },
  breakfast: { fill: "", selected: "", dot: "bg-slate-300 dark:bg-slate-600" },
  lunch: { fill: "", selected: "", dot: "bg-slate-400 dark:bg-slate-500" },
  dinner: { fill: "", selected: "", dot: "bg-slate-500 dark:bg-slate-400" },
  snack: { fill: "", selected: "", dot: "bg-slate-600 dark:bg-slate-300" },
};
