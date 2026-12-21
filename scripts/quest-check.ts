// Checks for the Quest goals client: reading Quest's answers, what is kept
// after a pull, and the HTTP call itself (against a stand-in for fetch, never
// the real Quest). The sample answers are copied from Quest's QA site.
// Run with `npm run test:quest`.
import {
  fetchQuestGoals, isFresh, nextStored, parseQuestGoals,
  type QuestResult, type StoredGoals,
} from "../functions/src/quest";

const failures: string[] = [];
let checks = 0;

function check(label: string, actual: unknown, expected: unknown) {
  checks += 1;
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) failures.push(`  ${label}: got ${a}, expected ${e}`);
}

const statusOf = (r: QuestResult) => r.status;
const parse = (status: number, body: unknown, id = "cuNuGVW") => parseQuestGoals(status, body, id);

// --- Answers as Quest sends them -------------------------------------------

check("a history reads as dated rows, oldest first",
  parse(200, JSON.parse(
    '{"errorMessage":null,"syncId":"cuNuGVW","goals":{"2026-07-30":{"green":10,"red":3,"calorieMinimum":1900},'
    + '"2026-08-06":{"green":8,"red":6,"calorieMinimum":1800}}}')),
  {
    status: "ok",
    history: [
      { from: "2026-07-30", green: 10, red: 3, kcalMin: 1900 },
      { from: "2026-08-06", green: 8, red: 6, kcalMin: 1800 },
    ],
  });

check("a null goal is kept as null",
  parse(200, {
    errorMessage: null, syncId: "HYBJtni",
    goals: { "2026-08-06": { green: 15, red: null, calorieMinimum: 1600 } },
  }, "HYBJtni"),
  { status: "ok", history: [{ from: "2026-08-06", green: 15, red: null, kcalMin: 1600 }] });

check("no goals yet arrives as an empty list",
  parse(200, { errorMessage: null, syncId: "FqNTlWC", goals: [] }, "FqNTlWC"),
  { status: "ok", history: [] });

check("an unknown Sync ID is its own outcome",
  parse(404, { errorMessage: "No account exists with Sync ID 123", syncId: "123", goals: null }, "123"),
  { status: "unknown" });

// --- Leniency that is safe -------------------------------------------------

check("rows are sorted whatever order they arrive in",
  (parse(200, { errorMessage: null, goals: {
    "2026-08-06": { green: 1, red: 1, calorieMinimum: 1 },
    "2026-07-30": { green: 2, red: 2, calorieMinimum: 2 },
  } }) as { history: { from: string }[] }).history.map((r) => r.from),
  ["2026-07-30", "2026-08-06"]);
check("numbers sent as text are read",
  parse(200, { errorMessage: null, goals: { "2026-07-30": { green: "10", red: "3", calorieMinimum: "1900" } } }),
  { status: "ok", history: [{ from: "2026-07-30", green: 10, red: 3, kcalMin: 1900 }] });
check("a date with a time is read as its day",
  parse(200, { errorMessage: null, goals: { "2026-07-30 00:00:00": { green: 1 } } }),
  { status: "ok", history: [{ from: "2026-07-30", green: 1, red: null, kcalMin: null }] });
check("a missing field is a goal left as it was",
  parse(200, { errorMessage: null, goals: { "2026-07-30": { green: 4 } } }),
  { status: "ok", history: [{ from: "2026-07-30", green: 4, red: null, kcalMin: null }] });

// --- Anything else is a failure, never a guess -----------------------------

check("a refused key fails and is not retried",
  parse(401, { errorMessage: "Unauthorized" }),
  { status: "failed", detail: "Quest refused the request (HTTP 401); check the Quest keys", retryable: false });
check("a server error fails and may be retried",
  parse(503, null), { status: "failed", detail: "Quest answered HTTP 503", retryable: true });
check("a firewall page (404 that is not JSON) is a failure, not an unknown ID",
  statusOf(parse(404, null)), "failed");
check("so is a 404 from something that is not the goals route",
  statusOf(parse(404, { errorMessage: "Not Found" })), "failed");
check("a 200 that is not JSON fails", statusOf(parse(200, null)), "failed");
check("an error message on a 200 fails", statusOf(parse(200, { errorMessage: "boom", goals: {} })), "failed");
check("an answer for another Sync ID fails",
  statusOf(parse(200, { errorMessage: null, syncId: "someone-else", goals: [] })), "failed");
check("an unreadable date fails",
  statusOf(parse(200, { errorMessage: null, goals: { "next week": { green: 1 } } })), "failed");
check("a date that does not exist fails",
  statusOf(parse(200, { errorMessage: null, goals: { "2026-02-30": { green: 1 } } })), "failed");
check("a negative goal fails",
  statusOf(parse(200, { errorMessage: null, goals: { "2026-07-30": { green: -1 } } })), "failed");
check("a goal that is not a number fails",
  statusOf(parse(200, { errorMessage: null, goals: { "2026-07-30": { red: "a few" } } })), "failed");
check("a row that is not an object fails",
  statusOf(parse(200, { errorMessage: null, goals: { "2026-07-30": 5 } })), "failed");
check("a list of rows (not the agreed shape) fails",
  statusOf(parse(200, { errorMessage: null, goals: [{ date: "2026-07-30", green: 1 }] })), "failed");

// --- What is kept after a pull ---------------------------------------------

const good: StoredGoals = {
  syncId: "abc", status: "ok", checkedAt: 1000, syncedAt: 1000,
  history: [{ from: "2026-07-30", green: 10, red: 3, kcalMin: 1900 }],
};
check("a good answer replaces the copy",
  nextStored(good, "abc", { status: "ok", history: [] }, 2000),
  { syncId: "abc", history: [], status: "ok", checkedAt: 2000, syncedAt: 2000 });
check("an unknown Sync ID clears the goals",
  nextStored(good, "abc", { status: "unknown" }, 2000),
  { syncId: "abc", history: [], status: "unknown", checkedAt: 2000, syncedAt: 2000 });
check("a failure keeps the last good history and when it was got",
  nextStored(good, "abc", { status: "failed", detail: "x", retryable: false }, 2000),
  { syncId: "abc", history: good.history, status: "failed", checkedAt: 2000, syncedAt: 1000 });
check("but not a history that belonged to another Sync ID",
  nextStored(good, "xyz", { status: "failed", detail: "x", retryable: false }, 2000),
  { syncId: "xyz", history: [], status: "failed", checkedAt: 2000, syncedAt: null });
check("a first pull that fails stores an empty history",
  nextStored(undefined, "abc", { status: "failed", detail: "x", retryable: false }, 2000),
  { syncId: "abc", history: [], status: "failed", checkedAt: 2000, syncedAt: null });

check("a copy checked a moment ago is fresh", isFresh(good, "abc", 1000 + 59_000, 60_000), true);
check("an older one is not", isFresh(good, "abc", 1000 + 60_000, 60_000), false);
check("a copy for another Sync ID is never fresh", isFresh(good, "xyz", 1001, 60_000), false);
check("nothing stored is not fresh", isFresh(undefined, "abc", 1001, 60_000), false);

// --- The HTTP call ---------------------------------------------------------

const cfg = { baseUrl: "https://quest.example/", apiKey: "KEY", firewallKey: "FW" };

interface Call { url: string; init: RequestInit }
function fakeFetch(answers: (Response | Error)[]) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers.shift();
    if (!next) throw new Error("no answer queued");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { impl, calls };
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const emptyHistory = { errorMessage: null, syncId: "a b", goals: [] };

async function httpChecks() {
  {
    const { impl, calls } = fakeFetch([json(200, emptyHistory)]);
    const r = await fetchQuestGoals("a b", cfg, impl);
    const headers = calls[0].init.headers as Record<string, string>;
    check("asks the goals route for the Sync ID, escaped", calls[0].url, "https://quest.example/api/tfh/goals/a%20b");
    check("sends both keys", [headers["X-API-Key"], headers["cccisd-bypass-firewall"]], ["KEY", "FW"]);
    check("is a GET that will not follow a redirect", [calls[0].init.method, calls[0].init.redirect], ["GET", "manual"]);
    check("returns the parsed answer", r, { status: "ok", history: [] });
  }
  {
    const { impl, calls } = fakeFetch([new Response("<html>busy</html>", { status: 503 }), json(200, emptyHistory)]);
    const r = await fetchQuestGoals("a b", cfg, impl);
    check("a server error is retried once", [calls.length, r.status], [2, "ok"]);
  }
  {
    const { impl, calls } = fakeFetch([new Error("socket hang up"), new Error("socket hang up")]);
    const r = await fetchQuestGoals("a b", cfg, impl);
    check("a dropped connection is retried once, then reported", [calls.length, r.status], [2, "failed"]);
  }
  {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const { impl, calls } = fakeFetch([timeout]);
    const r = await fetchQuestGoals("a b", cfg, impl);
    check("a timeout is not retried", [calls.length, r.status], [1, "failed"]);
  }
  {
    const { impl, calls } = fakeFetch([json(401, { errorMessage: "Unauthorized" })]);
    const r = await fetchQuestGoals("a b", cfg, impl);
    check("a refused key is not retried", [calls.length, r.status], [1, "failed"]);
  }
  {
    const { impl, calls } = fakeFetch([
      new Response(null, { status: 302, headers: { Location: "https://elsewhere.example/login" } }),
    ]);
    const r = await fetchQuestGoals("a b", cfg, impl);
    check("a redirect is a failure and is not followed", [calls.length, r.status], [1, "failed"]);
  }
  {
    const { impl } = fakeFetch([json(404, { errorMessage: "No account exists with Sync ID a b", goals: null })]);
    check("an unknown Sync ID comes through", await fetchQuestGoals("a b", cfg, impl), { status: "unknown" });
  }
}

httpChecks().then(() => {
  if (failures.length) {
    console.log(`Quest: ${failures.length} check(s) FAILED`);
    failures.forEach((f) => console.log(f));
    process.exit(1);
  }
  console.log(`Quest: all ${checks} checks pass`);
});
