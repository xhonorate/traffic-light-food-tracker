/**
 * Goals from Quest.
 *
 * For the Together for Health study, Quest is the source of truth for each
 * person's daily goals. This app does not set them: it asks Quest for a
 * person's whole goal history whenever it needs it (a dashboard is opened, a
 * CSV is downloaded) and keeps the answer on the family record, so a day can
 * be scored against the goals that were in force on that day.
 *
 *   GET {base}/api/tfh/goals/{syncId}
 *   X-API-Key: ...                 checked by Quest
 *   cccisd-bypass-firewall: ...    lets the request through Quest's firewall
 *
 *   200 { "errorMessage": null, "syncId": "...",
 *         "goals": { "2026-07-30": { "green": 10, "red": 3, "calorieMinimum": 1900 },
 *                    "2026-08-06": { "green": 8, "red": null, "calorieMinimum": 1800 } } }
 *   200 { "errorMessage": null, "syncId": "...", "goals": [] }      nothing set yet
 *   404 { "errorMessage": "No account exists with Sync ID ...", "goals": null }
 *
 * Each row is keyed by the first day it applies. A null in a row is a goal
 * Quest left as it was; the client carries the earlier value forward
 * (`goalsOnDay` in src/lib/goals.ts).
 *
 * This file holds the pure pieces and the HTTP call. Nothing here touches
 * Firestore, so it is checked directly by `npm run test:quest`.
 */

/** One row of a person's goal history. Must match `GoalRow` in
 *  src/lib/types.ts. */
export interface GoalRow {
  /** First day the row applies, `YYYY-MM-DD`. */
  from: string;
  /** Green food servings a day, at least. */
  green: number | null;
  /** Red food servings a day, at most. */
  red: number | null;
  /** Bottom of the daily calorie range. */
  kcalMin: number | null;
}

/**
 * How the latest pull went.
 *   ok       Quest answered with this person's history (which may be empty)
 *   unknown  Quest answered that it has no account with this Sync ID
 *   failed   no usable answer: Quest was unreachable, refused the keys, or
 *            sent something this code does not recognise
 */
export type QuestStatus = "ok" | "unknown" | "failed";

/** What is kept on the family record, per person, at
 *  `questGoals.{memberId}`. Must match `QuestGoals` in src/lib/types.ts. */
export interface StoredGoals {
  /** The Sync ID this copy was pulled for. A copy for another ID is stale. */
  syncId: string;
  /** Rows as Quest reported them, oldest first. */
  history: GoalRow[];
  status: QuestStatus;
  /** When Quest was last asked. */
  checkedAt: number;
  /** When Quest last gave an answer (`ok` or `unknown`); null if never. */
  syncedAt: number | null;
}

export type QuestResult =
  | { status: "ok"; history: GoalRow[] }
  | { status: "unknown" }
  | { status: "failed"; detail: string; retryable: boolean };

const failed = (detail: string, retryable = false): QuestResult =>
  ({ status: "failed", detail, retryable });

/** Far above any real goal; these only reject nonsense. */
const MAX_SERVINGS_GOAL = 100;
const MAX_KCAL_GOAL = 20000;

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;

/** `2026-07-30`, also accepted with a time after it, as a real calendar day. */
function readDay(key: string): string | null {
  const m = DATE_KEY.exec(key.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  const real = date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
  return real ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** A goal value: a number (or a numeric string), or null for "not set".
 *  Anything else is `undefined`, meaning the payload is not what we expect. */
function readGoalValue(v: unknown, max: number): number | null | undefined {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
}

/**
 * Turn Quest's answer into a history. Strict on purpose: these are the
 * goals families are scored against, so an answer that does not read cleanly
 * is reported as failed (and the last good copy kept) rather than guessed at.
 */
export function parseQuestGoals(httpStatus: number, body: unknown, syncId: string): QuestResult {
  const obj = body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;

  // Quest's own "no such account" answer. Any other 404 (a firewall page, a
  // wrong base URL) must not read as one: it would clear the person's goals.
  if (httpStatus === 404 && obj && typeof obj.errorMessage === "string" && "goals" in obj) {
    return { status: "unknown" };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return failed(`Quest refused the request (HTTP ${httpStatus}); check the Quest keys`);
  }
  if (httpStatus !== 200) {
    return failed(`Quest answered HTTP ${httpStatus}`, httpStatus === 429 || httpStatus >= 500);
  }
  if (!obj) return failed("Quest's answer was not JSON");
  if (obj.errorMessage !== null && obj.errorMessage !== undefined) {
    return failed(`Quest reported: ${String(obj.errorMessage).slice(0, 200)}`);
  }
  if (typeof obj.syncId === "string" && obj.syncId !== syncId) {
    return failed("Quest answered for a different Sync ID");
  }

  const goals = obj.goals;
  // Nothing set yet arrives as an empty list rather than an empty object.
  if (goals === null || goals === undefined || (Array.isArray(goals) && goals.length === 0)) {
    return { status: "ok", history: [] };
  }
  if (typeof goals !== "object" || Array.isArray(goals)) return failed("Quest's goals were not in the expected shape");

  const byDay = new Map<string, GoalRow>();
  for (const [key, raw] of Object.entries(goals as Record<string, unknown>)) {
    const from = readDay(key);
    if (!from) return failed(`Quest sent a goal with an unreadable date (${key.slice(0, 40)})`);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return failed(`Quest's goals for ${from} were not in the expected shape`);
    }
    const r = raw as Record<string, unknown>;
    const green = readGoalValue(r.green, MAX_SERVINGS_GOAL);
    const red = readGoalValue(r.red, MAX_SERVINGS_GOAL);
    const kcalMin = readGoalValue(r.calorieMinimum, MAX_KCAL_GOAL);
    if (green === undefined || red === undefined || kcalMin === undefined) {
      return failed(`Quest sent a goal for ${from} that is not a sensible number`);
    }
    byDay.set(from, { from, green, red, kcalMin });
  }
  return {
    status: "ok",
    history: [...byDay.values()].sort((a, b) => a.from.localeCompare(b.from)),
  };
}

/** What to keep after a pull. A failed pull keeps the last good history for
 *  the same Sync ID, so an outage at Quest does not blank anyone's goals. */
export function nextStored(
  prev: StoredGoals | undefined, syncId: string, result: QuestResult, now: number,
): StoredGoals {
  if (result.status === "ok") {
    return { syncId, history: result.history, status: "ok", checkedAt: now, syncedAt: now };
  }
  if (result.status === "unknown") {
    return { syncId, history: [], status: "unknown", checkedAt: now, syncedAt: now };
  }
  const same = prev && prev.syncId === syncId ? prev : undefined;
  return {
    syncId,
    history: same?.history ?? [],
    status: "failed",
    checkedAt: now,
    syncedAt: same?.syncedAt ?? null,
  };
}

/** Whether a stored copy is recent enough to answer without asking Quest. */
export function isFresh(
  stored: StoredGoals | undefined, syncId: string, now: number, maxAgeMs: number,
): boolean {
  return Boolean(stored)
    && stored!.syncId === syncId
    && typeof stored!.checkedAt === "number"
    && now - stored!.checkedAt < maxAgeMs
    && now >= stored!.checkedAt;
}

export interface QuestConfig {
  /** `https://qa.ryse.quest4data.com` (QA) or `https://app.ryse.wustl.edu` (prod). */
  baseUrl: string;
  apiKey: string;
  firewallKey: string;
}

const QUEST_TIMEOUT_MS = 8000;

async function askQuest(syncId: string, cfg: QuestConfig, fetchImpl: typeof fetch): Promise<QuestResult> {
  const url = `${cfg.baseUrl.replace(/\/+$/, "")}/api/tfh/goals/${encodeURIComponent(syncId)}`;
  let r: Response;
  try {
    r = await fetchImpl(url, {
      method: "GET",
      headers: {
        "X-API-Key": cfg.apiKey,
        "cccisd-bypass-firewall": cfg.firewallKey,
        "Accept": "application/json",
      },
      // A redirect would carry both keys to wherever it points. Quest's API
      // does not redirect, so one is treated as a failure instead.
      redirect: "manual",
      signal: AbortSignal.timeout(QUEST_TIMEOUT_MS),
    });
  } catch (e) {
    const timedOut = (e as Error).name === "TimeoutError";
    return failed(
      timedOut ? "Quest did not answer in time" : `Could not reach Quest: ${(e as Error).message}`,
      !timedOut,
    );
  }
  if (r.status >= 300 && r.status < 400) return failed(`Quest redirected the request (HTTP ${r.status})`);

  let body: unknown = null;
  try {
    body = JSON.parse(await r.text());
  } catch {
    // Not JSON: a firewall or gateway page. The status tells the story.
  }
  return parseQuestGoals(r.status, body, syncId);
}

/** Ask Quest for one person's goal history. Never throws. A hiccup (a dropped
 *  connection, a 5xx) is retried once; a timeout is not, so an outage at
 *  Quest costs one wait rather than two. */
export async function fetchQuestGoals(
  syncId: string, cfg: QuestConfig, fetchImpl: typeof fetch = fetch,
): Promise<QuestResult> {
  const first = await askQuest(syncId, cfg, fetchImpl);
  if (first.status !== "failed" || !first.retryable) return first;
  return askQuest(syncId, cfg, fetchImpl);
}
