import { goalLookup, kcalRange, type GoalLookup } from "./goals";
import type { FamilyDoc, LogEntry, MemberId } from "./types";

/** RFC-4180 quoting: wrap in quotes when the value contains a delimiter,
 *  quote or newline, and double any embedded quotes. */
export function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: (string | number | null)[][]): string {
  // A leading BOM makes Excel open UTF-8 correctly on Windows.
  return "﻿" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** The per-day summary row required by the spec, plus the person's goals on
 *  that day and whether the day met them. A goal is null when none was set
 *  on that day. */
export interface DailySummaryRow {
  familyCode: string;
  memberId: MemberId;
  date: string;
  kcal: number | null;
  red: number;
  yellow: number;
  green: number;
  greenGoal: number | null;
  redGoal: number | null;
  kcalMin: number | null;
  kcalMax: number | null;
}

/** The spec's seven columns come first, unchanged, so an import that reads
 *  them by position still works; the goal columns follow. Goals are the ones
 *  in force on each row's date, from the person's goal history. */
export const DAILY_SUMMARY_HEADERS = [
  "Family code", "User type", "Date", "Kcal total", "#Red", "#Yellow", "#Green",
  "Green goal (min)", "Red goal (max)", "Calorie goal min", "Calorie goal max",
  "Green goal met", "Red goal met", "Calorie goal met",
];

/** Blank when there was no goal to meet: an empty cell reads as "not
 *  applicable", where "no" would count the day as a miss. */
const yesNo = (b: boolean | null) => (b === null ? "" : b ? "yes" : "no");

export function dailySummaryCsv(rows: DailySummaryRow[]): string {
  return toCsv(
    DAILY_SUMMARY_HEADERS,
    rows.map((r) => [
      r.familyCode,
      r.memberId === "parent" ? "Parent" : "Child",
      r.date,
      r.kcal === null ? "" : Math.round(r.kcal),
      r.red,
      r.yellow,
      r.green,
      r.greenGoal,
      r.redGoal,
      r.kcalMin,
      r.kcalMax,
      // The same tests as the "Goals met" panel (lib/goals.ts). Every row is
      // a day with something logged, so none is an empty day.
      yesNo(r.greenGoal === null ? null : r.green >= r.greenGoal),
      yesNo(r.redGoal === null ? null : r.red <= r.redGoal),
      yesNo(r.kcalMin === null || r.kcalMax === null
        ? null
        : r.kcal !== null && r.kcal >= r.kcalMin && r.kcal <= r.kcalMax),
    ]),
  );
}

/**
 * Roll raw entries up into one row per member per day. Servings count toward
 * the color tallies -- two servings of a red food is two red foods, which is
 * how the weekly red budget is spent.
 */
export function summarise(
  entries: LogEntry[],
  family: Pick<FamilyDoc, "code" | "members" | "questGoals">,
): DailySummaryRow[] {
  const byKey = new Map<string, DailySummaryRow>();
  const lookups: Partial<Record<MemberId, GoalLookup>> = {};
  for (const e of entries) {
    const key = `${e.memberId}|${e.date}`;
    let row = byKey.get(key);
    if (!row) {
      const goalsFor = (lookups[e.memberId] ??= goalLookup(family, e.memberId));
      const goals = goalsFor(e.date);
      const range = kcalRange(goals);
      row = {
        familyCode: family.code, memberId: e.memberId, date: e.date, kcal: null, red: 0, yellow: 0, green: 0,
        greenGoal: goals.green, redGoal: goals.red,
        kcalMin: range?.min ?? null, kcalMax: range?.max ?? null,
      };
      byKey.set(key, row);
    }
    if (e.kcal !== null && e.kcal !== undefined) row.kcal = (row.kcal ?? 0) + e.kcal;
    if (e.color !== "none") row[e.color] += e.servings;
  }
  return [...byKey.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.memberId.localeCompare(b.memberId),
  );
}

/** Full detail export -- one row per logged food. */
/**
 * Detail export columns, matching the traffic-light logger's own export so
 * files from either tool drop into the same analysis unchanged.
 *
 * Note this shape has no separate family/member columns -- the original was
 * single-client. `client` therefore carries both, as "CODE · Name", so a
 * multi-family export stays unambiguous without adding columns the downstream
 * format does not expect.
 */
export const ENTRY_HEADERS = [
  "date", "time", "client", "food", "brand", "portion", "color", "auto_color",
  "overridden", "kcal", "fat_g", "sugars_g", "protein_g",
  // Added after the original format, at the end so its columns keep their
  // places. `meal` is the time of day (overnight, early, morning,
  // afternoon, evening, night), or a retired value on older entries (midday,
  // late; before those, the meal); `custom` says
  // whether the family typed the food in themselves.
  "meal", "custom",
];

/** Local wall-clock time, which is what the log actually means to a family. */
function clockTime(ms: number): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

/** One decimal, blank when unknown -- an empty cell reads as "no data" in
 *  every stats package, whereas 0 would be a measurement. */
const cellNum = (v: number | null | undefined): string =>
  v === null || v === undefined || Number.isNaN(v) ? "" : String(Math.round(v * 10) / 10);

export function entriesCsv(
  entries: LogEntry[],
  family: { code: string; members: Record<MemberId, { name: string }> },
): string {
  const client = (memberId: MemberId) => {
    const name = family.members?.[memberId]?.name?.trim();
    return `${family.code} · ${name || (memberId === "parent" ? "Parent" : "Child")}`;
  };

  return toCsv(
    ENTRY_HEADERS,
    entries.map((e) => [
      e.date,
      clockTime(e.createdAt),
      client(e.memberId),
      e.name,
      e.brand,
      e.servings,
      e.color,
      // Blank when the guide gave no verdict (combination foods).
      e.autoColor ?? "",
      e.overridden ? "yes" : "no",
      e.kcal === null ? "" : Math.round(e.kcal),
      cellNum(e.fat),
      cellNum(e.sugars),
      cellNum(e.protein),
      e.meal ?? "",
      e.source === "Custom entry" ? "yes" : "no",
    ]),
  );
}

/** Trigger a browser download of generated text. */
export function downloadText(filename: string, text: string, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoke on the next tick so Safari has finished reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
