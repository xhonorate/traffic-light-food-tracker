import { formatDate, formatDateTime, todayKey } from "../lib/dates";
import { formatKcalRange, goalsOnDay } from "../lib/goals";
import { KCAL_RANGE, questGoalsOf, type FamilyDoc, type MemberId } from "../lib/types";
import { Banner, Button, Field, Input } from "./ui";

/** Shown wherever figures depend on goals that could not be refreshed. */
export const STALE_GOALS_NOTE =
  "Goals could not be refreshed from Quest just now, so this page is using the goals last saved here.";

/**
 * One person's goals, read-only.
 *
 * For the Together for Health study Quest is the source of truth for goals,
 * so the three boxes a coach used to type in are shown greyed out, holding
 * the goals in force today. Underneath: when Quest was last asked, anything
 * that stopped it answering, and the dated history every day is scored
 * against.
 */
export default function QuestGoals({
  family, member, syncing, syncFailed, onRefresh,
}: {
  family: FamilyDoc;
  member: MemberId;
  /** A pull from Quest is in flight. */
  syncing: boolean;
  /** The last pull could not be made at all. */
  syncFailed: boolean;
  onRefresh: () => void;
}) {
  const person = family.members[member];
  const name = person?.name?.trim() || (member === "parent" ? "the parent" : "the child");
  const stored = questGoalsOf(family, member);
  const history = stored?.history ?? [];
  const goals = goalsOnDay(history, todayKey());

  const fields = [
    {
      label: "Green food servings a day",
      hint: "At least this many",
      value: goals.green === null ? "" : String(goals.green),
    },
    {
      label: "Red food servings a day",
      hint: "At most this many",
      value: goals.red === null ? "" : String(goals.red),
    },
    {
      label: "Calories a day",
      hint: `A ${KCAL_RANGE}-calorie range, from the minimum set in Quest`,
      value: goals.kcalMin === null ? "" : formatKcalRange(goals.kcalMin),
    },
  ];

  const asOf = stored?.syncedAt ? ` These are the goals as of ${formatDateTime(stored.syncedAt)}.` : "";
  let warning: string | null = null;
  let status = "";
  if (!person?.syncId) {
    warning = `There is no Sync ID for ${name}, so their goals cannot be pulled from Quest. `
      + "An administrator can add one under Families, Edit.";
  } else if (!stored) {
    if (syncing) status = "Checking Quest…";
    else if (syncFailed) warning = "Quest could not be reached, and no goals are saved here yet.";
  } else if (stored.status === "unknown") {
    warning = `Quest has no account with the Sync ID ${stored.syncId}. `
      + "Check it against Quest; an administrator can correct it under Families, Edit.";
  } else if (stored.status === "failed" || syncFailed) {
    warning = stored.syncedAt
      ? `Quest could not be reached just now.${asOf}`
      : "Quest could not be reached, and no goals are saved here yet.";
  } else {
    status = history.length === 0
      ? `Quest has no goals for ${name} yet. Checked ${formatDateTime(stored.checkedAt)}.`
      : `Checked ${formatDateTime(stored.checkedAt)}.`;
  }

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        {fields.map((f) => (
          <Field key={f.label} label={f.label} hint={f.hint}>
            <Input
              value={f.value}
              placeholder="Not set"
              disabled
              readOnly
              title="Goals are set in Quest"
            />
          </Field>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-60 text-xs text-slate-500 dark:text-slate-400">
          Goals are set in Quest and cannot be changed here. {status}
        </p>
        <Button
          size="sm"
          onClick={onRefresh}
          loading={syncing}
          disabled={syncing || !person?.syncId}
        >
          Refresh from Quest
        </Button>
      </div>

      {warning && <Banner tone="warn" className="mt-3">{warning}</Banner>}

      {history.length > 0 && (
        <details className="mt-4">
          <summary className="tap cursor-pointer text-sm font-medium text-brand-700 dark:text-brand-300">
            Goal history ({history.length} {history.length === 1 ? "entry" : "entries"})
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">From</th>
                  <th className="py-1.5 pr-3 font-medium">Green</th>
                  <th className="py-1.5 pr-3 font-medium">Red</th>
                  <th className="py-1.5 font-medium">Calories</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800 dark:divide-slate-800 dark:text-slate-200">
                {[...history].reverse().map((row) => (
                  <tr key={row.from}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{formatDate(row.from)}</td>
                    <td className="py-1.5 pr-3">{row.green === null ? "–" : `at least ${row.green}`}</td>
                    <td className="py-1.5 pr-3">{row.red === null ? "–" : `at most ${row.red}`}</td>
                    <td className="py-1.5 whitespace-nowrap">
                      {row.kcalMin === null ? "–" : formatKcalRange(row.kcalMin)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Each entry applies from its date until the next one, and each day
            is scored against the goals in force on that day. A dash is a goal
            that entry left as it was.
          </p>
        </details>
      )}
    </div>
  );
}
