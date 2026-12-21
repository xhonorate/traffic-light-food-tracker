import { useEffect, useMemo, useState } from "react";
import { useFamily } from "./FamilyApp";
import {
  addEntry,
  bumpQuickFood,
  deleteEntry,
  lastColorFor,
  setLastColor,
  subscribeAppConfig,
  subscribeEntries,
  subscribeQuickFoods,
  updateEntry,
} from "../../lib/data";
import {
  formatDayLabel,
  formatTime,
  isFuture,
  isToday,
  todayKey,
  weekWindow,
} from "../../lib/dates";
import { n0, formatServings, pluralize } from "../../lib/format";
import { goalLookup } from "../../lib/goals";
import {
  DEFAULT_APP_CONFIG,
  LEGACY_MEALS,
  MEALS,
  MEAL_LABEL,
  mealAt,
  type AppConfig,
  type LogEntry,
  type Meal,
  type QuickFood,
} from "../../lib/types";
import { Layout } from "../../components/Layout";
import {
  Banner,
  Card,
  CardHeader,
  EmptyState,
  Skeleton,
  Toast,
  cx,
} from "../../components/ui";
import {
  ColorMark,
  COLOR_ORDER,
} from "../../components/TrafficLight";
import { WeekChart } from "../../components/WeekChart";
import GoalsPanel from "../../components/GoalsPanel";
import AddFoodSheet, {
  type AddFoodPayload,
} from "../../components/AddFoodSheet";
import WeekStrip from "../../components/WeekStrip";
import EditEntrySheet from "../../components/EditEntrySheet";
import { MEAL_STYLE } from "../../components/meals";
import { Squares2X2Icon } from "@heroicons/react/24/outline";

export default function Logger() {
  const { family, rules, member, setMember } = useFamily();

  const [date, setDate] = useState(todayKey());
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [quickFoods, setQuickFoods] = useState<QuickFood[]>([]);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_APP_CONFIG);
  // Which meal button opened the add-food sheet; null while it is closed.
  const [addingTo, setAddingTo] = useState<Meal | null>(null);
  // The logged food being edited; null while the edit sheet is closed.
  const [editing, setEditing] = useState<LogEntry | null>(null);
  const [toast, setToast] = useState<{
    msg: string;
    tone: "success" | "info";
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const week = useMemo(() => weekWindow(date), [date]);

  // One subscription covers both the selected day and the 7-day graph.
  useEffect(() => {
    setEntries(null);
    return subscribeEntries(
      family.id,
      member,
      week[0],
      week[6],
      setEntries,
      (e) => {
        setError(e.message);
        setEntries([]);
      },
    );
  }, [family.id, member, week]);

  useEffect(() => subscribeQuickFoods(family.id, setQuickFoods), [family.id]);
  useEffect(() => subscribeAppConfig(setConfig), []);

  const dayEntries = useMemo(
    () => (entries ?? []).filter((e) => e.date === date),
    [entries, date],
  );

  // The day's log grouped by time of day, in order. Entries from before the
  // buckets keep their meal (Breakfast, Lunch...) after them, and entries
  // from before meals existed collect under "Other" at the end.
  const mealGroups = useMemo(() => {
    const groups: { key: string; label: string; entries: LogEntry[] }[] = [
      ...MEALS.map((m) => ({ key: m.value, label: m.label, entries: [] as LogEntry[] })),
      ...LEGACY_MEALS.map((m) => ({ key: m, label: MEAL_LABEL[m], entries: [] as LogEntry[] })),
      { key: "other", label: "Other", entries: [] },
    ];
    for (const e of dayEntries) {
      const g = groups.find((x) => x.key === e.meal) ?? groups[groups.length - 1];
      g.entries.push(e);
    }
    return groups.filter((g) => g.entries.length > 0);
  }, [dayEntries]);

  const dayTotals = useMemo(() => {
    const t = { kcal: null as number | null, green: 0, yellow: 0, red: 0 };
    for (const e of dayEntries) {
      if (e.kcal !== null && e.kcal !== undefined)
        t.kcal = (t.kcal ?? 0) + e.kcal;
      if (e.color !== "none") t[e.color] += e.servings;
    }
    return t;
  }, [dayEntries]);

  // Each day of the week on screen is scored against that day's goals.
  const goalsFor = useMemo(() => goalLookup(family, member), [family, member]);

  const memberName =
    family.members[member]?.name?.trim() ||
    (member === "parent" ? "Parent" : "Child");

  const handleAdd = async (p: AddFoodPayload) => {
    await addEntry(family.id, {
      memberId: member,
      date,
      meal: p.meal,
      createdAt: Date.now(),
      name: p.facts.name,
      brand: p.facts.brand,
      servings: p.servings,
      kcal: p.facts.serv.kcal,
      fat: p.facts.serv.fat,
      sat: p.facts.serv.sat,
      sugars: p.facts.serv.sugars,
      added: p.facts.serv.added,
      protein: p.facts.serv.protein,
      servingLabel: p.facts.servingLabel,
      source: p.facts.source,
      code: p.facts.code,
      color: p.color,
      autoColor: p.autoColor,
      group: p.group,
      overridden: p.overridden,
      reasons: p.reasons,
    });
    void bumpQuickFood(family.id, member, p.original, p.color);

    // Requirement 11.2: affirm a correct guess. Only a guess the guide had a
    // verdict on can be "correct".
    setToast(
      p.color === "none"
        ? { msg: "Logged. No color for this one.", tone: "info" }
        : p.overridden || p.autoColor === null
          ? { msg: "Logged with your color.", tone: "info" }
          : { msg: "Good job — that matches our guide!", tone: "success" },
    );
  };

  const nav = [
    {
      to: "/family",
      label: "Log",
      icon: <ColorMark color="green" size={20} />,
      end: true,
    },
  ];

  return (
    <Layout nav={nav}>
      {/* Who is logging. A dropdown implied switching person was routine; it
          is not -- one person logs at a time, so this states who that is and
          offers the switch quietly. */}
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          Welcome, {memberName}
          <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">
            ({member})
          </span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Not {memberName}?{" "}
          <button
            onClick={() => setMember(null)}
            className="font-medium text-brand-700 underline underline-offset-2 hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200"
          >
            Switch
          </button>
        </p>
      </div>

      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}

      {/* Date navigation */}
      <Card className="mb-4 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {formatDayLabel(date)}
          </span>
          {!isToday(date) && (
            <button
              onClick={() => setDate(todayKey())}
              className="text-xs font-medium text-brand-700 underline underline-offset-2 dark:text-brand-300"
            >
              Back to today
            </button>
          )}
        </div>
        <WeekStrip value={date} onChange={setDate} />
      </Card>

      {/* Day summary */}
      <div className="mb-4 grid grid-cols-4 gap-2">
        <div className="rounded-xl border border-slate-200 bg-white px-2 py-2.5 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {n0(dayTotals.kcal)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            calories
          </div>
        </div>
        {COLOR_ORDER.map((c) => (
          <div
            key={c}
            className="rounded-xl border border-slate-200 bg-white px-2 py-2.5 text-center dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-center gap-1">
              <ColorMark color={c} size={13} />
              <span className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {formatServings(dayTotals[c])}
              </span>
            </div>
            {/* The shape beside the number says which color; the mark's
                label carries the color's name for screen readers. */}
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              servings
            </div>
          </div>
        ))}
      </div>

      {/* One add button per time of day. Five do not fit across a phone, so
          they sit three over two there (a six-column grid, the bottom pair
          half again as wide) and in one row from the small breakpoint. */}
      <div
        role="group"
        aria-label="Add a food eaten in the…"
        className="mb-4 grid grid-cols-6 gap-2 sm:grid-cols-5"
      >
        {MEALS.map((m, i) => (
          <button
            key={m.value}
            onClick={() => setAddingTo(m.value)}
            disabled={isFuture(date)}
            aria-label={`Add a food eaten in the ${m.label.toLowerCase()}, ${m.hours}`}
            className={cx(
              "tap flex h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 shadow-sm transition sm:col-span-1",
              i < 3 ? "col-span-2" : "col-span-3",
              "hover:brightness-105 active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50",
              MEAL_STYLE[m.value].fill,
            )}
          >
            <svg
              viewBox="0 0 20 20"
              className="size-4 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              aria-hidden="true"
            >
              <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
            </svg>
            <span className="max-w-full truncate text-[13px] leading-tight font-semibold sm:text-sm">
              {m.label}
            </span>
            <span className="max-w-full truncate text-[11px] leading-tight opacity-80">
              {m.hours}
            </span>
          </button>
        ))}
      </div>

      {/* Day log */}
      <Card className="mb-4">
        <CardHeader
          title={`${formatDayLabel(date)}'s foods`}
          subtitle={
            dayEntries.length
              ? `${dayEntries.length} ${pluralize(dayEntries.length, "item")}`
              : undefined
          }
        />
        {entries === null ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : dayEntries.length === 0 ? (
          <EmptyState
            icon={<Squares2X2Icon className="size-6" />}
            title="Nothing logged yet"
            body={
              isToday(date)
                ? "Add the first food of the day to get started."
                : "No foods were logged on this day."
            }
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {mealGroups.map((g) => {
              const kcal = g.entries.reduce<number | null>(
                (sum, e) => (e.kcal === null ? sum : (sum ?? 0) + e.kcal),
                null,
              );
              return (
                <section key={g.key} aria-label={g.label}>
                  <h3 className="flex items-center justify-between gap-2 bg-slate-50 px-3 py-1.5 text-xs font-semibold tracking-wide text-slate-600 uppercase dark:bg-slate-800/60 dark:text-slate-300">
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cx(
                          "size-2.5 rounded-full",
                          g.key in MEAL_STYLE
                            ? MEAL_STYLE[g.key as Meal].dot
                            : "bg-slate-300 dark:bg-slate-600",
                        )}
                      />
                      {g.label}
                    </span>
                    {kcal !== null && (
                      <span className="font-normal tracking-normal normal-case tabular-nums text-slate-500 dark:text-slate-400">
                        {n0(kcal)} kcal
                      </span>
                    )}
                  </h3>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {g.entries.map((e) => (
                      <EntryRow key={e.id} entry={e} onEdit={() => setEditing(e)} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </Card>

      {/* Week view */}
      <Card className="mb-4 p-4">
        <GoalsPanel
          days={week}
          entries={entries ?? []}
          goalsFor={goalsFor}
          noGoals="No goals are set for these days. Your coach sets them with you."
          className="mb-5"
        />
        <WeekChart days={week} entries={entries ?? []} />
      </Card>

      <AddFoodSheet
        open={addingTo !== null}
        meal={addingTo ?? mealAt(new Date())}
        onClose={() => setAddingTo(null)}
        rules={rules}
        quickFoods={quickFoods}
        foodGuideUrl={config.foodGuideUrl}
        onAdd={handleAdd}
        lastColorFor={(f) => lastColorFor(family.id, member, f)}
      />

      <EditEntrySheet
        entry={editing}
        onClose={() => setEditing(null)}
        foodGuideUrl={config.foodGuideUrl}
        onSave={async (patch) => {
          if (!editing) return;
          await updateEntry(family.id, editing.id, patch);
          if (patch.color !== editing.color) {
            void setLastColor(family.id, member, editing, patch.color);
          }
          setToast({ msg: "Changes saved.", tone: "info" });
        }}
        onDelete={async () => {
          if (!editing) return;
          await deleteEntry(family.id, editing.id);
          setToast({ msg: `${editing.name} removed.`, tone: "info" });
        }}
      />

      {toast && (
        <Toast
          message={toast.msg}
          tone={toast.tone}
          onDone={() => setToast(null)}
        />
      )}
    </Layout>
  );
}

/** One logged food. The whole row opens the edit sheet, where it can also
 *  be deleted. */
function EntryRow({
  entry,
  onEdit,
}: {
  entry: LogEntry;
  onEdit: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Edit ${entry.name}`}
        className="tap flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60"
      >
        <ColorMark color={entry.color} size={22} />

        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-slate-900 dark:text-slate-100">
            {entry.name}
          </p>
          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            {formatServings(entry.servings)} × {entry.servingLabel || "serving"}
            {entry.kcal !== null && <> · {n0(entry.kcal)} kcal</>}
            {" · "}
            {formatTime(entry.createdAt)}
          </p>
          {entry.overridden && (
            <p className="mt-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                your choice · guide said {entry.autoColor}
              </span>
            </p>
          )}
        </div>

        <span aria-hidden="true" className="shrink-0 rounded-lg p-2 text-slate-400">
          <svg viewBox="0 0 20 20" className="size-4.5" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M12.8 4.2 15.8 7.2M4 16l.6-3.2 9.3-9.3a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2l-9.3 9.3z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>
    </li>
  );
}
