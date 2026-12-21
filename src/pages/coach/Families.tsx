import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import {
  createFamily,
  deleteFamily,
  refreshGoals,
  regenerateCode,
  saveFamilyDetails,
  setFamilyCoaches,
  setSyncId,
  subscribeCoaches,
  subscribeFamilies,
  updateFamily,
} from "../../lib/data";
import { formatDateTime, todayKey } from "../../lib/dates";
import { initials, pluralize } from "../../lib/format";
import {
  NO_GOALS,
  anyGoalsStale,
  formatKcalRange,
  goalLookup,
  localDayGoals,
} from "../../lib/goals";
import { useGoalSync } from "../../lib/useGoalSync";
import {
  CHILD_KCAL_TARGET,
  GOAL_SOURCE,
  KCAL_BAND,
  defaultGoalsFor,
  questGoalsOf,
  resolveGoals,
  type DayGoals,
  type FamilyDoc,
  type MemberGoals,
  type MemberId,
  type UserDoc,
} from "../../lib/types";
import { STALE_GOALS_NOTE } from "../../components/QuestGoals";
import { Layout } from "../../components/Layout";
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
  Toast,
  cx,
} from "../../components/ui";
import { chromeFor } from "../../components/navs";
import CodeBadge from "../../components/CodeBadge";
import { ChevronRightIcon, FireIcon } from "@heroicons/react/24/solid";
import { UsersIcon } from "@heroicons/react/24/outline";
import { ColorMark } from "../../components/TrafficLight";

export default function Families() {
  const { user, claims, impersonate } = useAuth();
  const navigate = useNavigate();

  const [families, setFamilies] = useState<FamilyDoc[] | null>(null);
  const [coaches, setCoaches] = useState<UserDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<FamilyDoc | null>(null);
  const [deleting, setDeleting] = useState<FamilyDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  /** Admin's coach filter: "all", "none" (no coach), or a coach's uid. */
  const [coachFilter, setCoachFilter] = useState("all");

  const isAdmin = claims?.role === "admin";
  // Only an administrator can open a coach account, so a coach session that
  // is a "view as" session always has an admin behind it -- and the server
  // lets that admin keep changing Sync IDs and who coaches a family.
  const actsAsAdmin =
    isAdmin || (claims?.role === "coach" && Boolean(claims.impersonatedBy));
  const { nav, base } = chromeFor(claims?.role);

  useEffect(() => {
    if (!user) return;
    return subscribeFamilies(
      setFamilies,
      isAdmin ? {} : { coachId: user.uid },
      (e) => {
        setError(e.message);
        setFamilies([]);
      },
    );
  }, [user, isAdmin]);

  // Opening the list asks Quest for every family's goals, and again whenever
  // a family is added. They arrive on the family records.
  const goalSync = useGoalSync(useMemo(() => (families ?? []).map((f) => f.id), [families]));
  const goalsStale = goalSync.failed || anyGoalsStale(families ?? []);
  const today = todayKey();

  // Coach accounts, by name: who each family belongs to, and the list an
  // administrator assigns from.
  useEffect(
    () =>
      subscribeCoaches(
        (list) =>
          setCoaches(
            [...list].sort((a, b) =>
              (a.name || a.email).localeCompare(b.name || b.email),
            ),
          ),
        (e) => setError(e.message),
      ),
    [],
  );

  /** A family's coaches, as accounts. An id with no coach account behind it
   *  (an administrator who created the family, say) is left out. */
  const coachesOf = useMemo(() => {
    const list = coaches ?? [];
    return (f: FamilyDoc) => list.filter((c) => f.coachIds.includes(c.uid));
  }, [coaches]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (families ?? []).filter((f) => {
      const inCoachFilter =
        coachFilter === "all" ||
        (coachFilter === "none"
          ? coachesOf(f).length === 0
          : f.coachIds.includes(coachFilter));
      if (!inCoachFilter) return false;
      return (
        !q ||
        f.label.toLowerCase().includes(q) ||
        f.code.toLowerCase().includes(q) ||
        f.members.parent?.name?.toLowerCase().includes(q) ||
        f.members.child?.name?.toLowerCase().includes(q) ||
        f.members.parent?.syncId?.toLowerCase().includes(q) ||
        f.members.child?.syncId?.toLowerCase().includes(q) ||
        coachesOf(f).some((c) => (c.name || c.email).toLowerCase().includes(q))
      );
    });
  }, [families, query, coachFilter, coachesOf]);
  const narrowed = Boolean(query) || coachFilter !== "all";

  /** Families no coach account looks after. Counted only once the coach
   *  list has loaded, so it never flashes every family as unassigned. */
  const unassigned = useMemo(
    () => (isAdmin && coaches ? (families ?? []).filter((f) => coachesOf(f).length === 0).length : 0),
    [isAdmin, coaches, families, coachesOf],
  );

  /** Who coaches a family, as its card says it. An administrator sees every
   *  coach; a coach sees only who they share the family with. */
  const coachLine = (f: FamilyDoc): string | null => {
    const all = coachesOf(f);
    const shown = isAdmin ? all : all.filter((c) => c.uid !== user?.uid);
    if (shown.length === 0) return null;
    const names = shown.map((c) => c.name || c.email).join(", ");
    return isAdmin
      ? `${pluralize(all.length, "Coach", "Coaches")}: ${names}`
      : `Also coached by ${names}`;
  };

  const openAs = async (f: FamilyDoc) => {
    setBusy(true);
    try {
      await impersonate({ type: "family", id: f.id });
      navigate("/family", { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Layout nav={nav} title="Families">
      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}
      {goalsStale && (
        <Banner tone="warn" className="mb-3">
          {STALE_GOALS_NOTE}
        </Banner>
      )}

      {unassigned > 0 && (
        <Link to="/admin/assignments?view=none" className="mb-3 block">
          <Banner
            tone="warn"
            className="flex items-center gap-2 transition-colors hover:bg-amber-100 dark:hover:bg-amber-900"
          >
            <span className="flex-1">
              <strong>
                {unassigned} {pluralize(unassigned, "family has", "families have")}
              </strong>{" "}
              no coach.
            </span>
            <span className="flex shrink-0 items-center gap-0.5 font-medium">
              Assign coaches
              <ChevronRightIcon className="size-4" />
            </span>
          </Banner>
        </Link>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            isAdmin
              ? "Search by name, code, coach or Sync ID"
              : "Search by name, code or Sync ID"
          }
          className="sm:max-w-xs"
        />
        {isAdmin && (
          <Select
            value={coachFilter}
            onChange={(e) => setCoachFilter(e.target.value)}
            aria-label="Show families of"
            className="sm:max-w-56"
          >
            <option value="all">All coaches</option>
            <option value="none">No coach</option>
            {(coaches ?? []).map((c) => (
              <option key={c.uid} value={c.uid}>
                {c.name || c.email}
              </option>
            ))}
          </Select>
        )}
        <Button
          variant="primary"
          className="sm:ml-auto"
          onClick={() => setAdding(true)}
        >
          <svg
            viewBox="0 0 20 20"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
          </svg>
          Add family
        </Button>
      </div>

      {families === null ? (
        <div className="space-y-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<UsersIcon className="size-6" />}
            title={narrowed ? "No families match" : "No families yet"}
            body={
              narrowed
                ? undefined
                : "Add a family to generate their access code."
            }
            action={
              !narrowed && (
                <Button variant="primary" onClick={() => setAdding(true)}>
                  Add your first family
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {filtered.map((f) => (
            <li key={f.id}>
              <Card className="flex h-full flex-col transition-shadow hover:shadow-md">
                {/* The whole upper card is the link to this family's stats --
                    the thing a coach actually wants most of the time. */}
                <Link
                  to={`${base}/family/${f.id}`}
                  className="group flex-1 rounded-t-2xl p-4 focus-visible:outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="flex items-center gap-1 font-semibold text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">
                        <span className="truncate">{f.label}</span>
                        <ChevronRightIcon className="size-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-600 dark:group-hover:text-brand-400" />
                      </span>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {f.lastActiveAt
                          ? `Last active ${formatDateTime(f.lastActiveAt)}`
                          : "Not signed in yet"}
                      </p>
                      {coachLine(f) && (
                        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                          {coachLine(f)}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1">
                      {!f.active && <Badge tone="warn">Paused</Badge>}
                      {isAdmin && coaches && coachesOf(f).length === 0 && (
                        <Badge tone="warn">No coach</Badge>
                      )}
                      {MEMBER_IDS.some((m) => !f.members[m]?.syncId) && (
                        <Badge tone="warn">Missing Sync ID</Badge>
                      )}
                      {MEMBER_IDS.some((m) => questGoalsOf(f, m)?.status === "unknown") && (
                        <Badge tone="warn">Sync ID not in Quest</Badge>
                      )}
                    </div>
                  </div>

                  <ul className="mt-3 space-y-2">
                    {(["parent", "child"] as const).map((m) => {
                      const g = goalLookup(f, m)(today);
                      return (
                        <li key={m} className="flex items-center gap-2 text-sm">
                          <span
                            className={cx(
                              "grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                              m === "parent"
                                ? "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200"
                                : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
                            )}
                          >
                            {initials(f.members[m]?.name || m)}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-300">
                            {f.members[m]?.name ||
                              (m === "parent" ? "Parent" : "Child")}
                          </span>
                          <GoalSummaryChips goals={g} />
                        </li>
                      );
                    })}
                  </ul>
                </Link>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
                  <CodeBadge
                    code={f.code}
                    onCopied={() => setToast("Code copied to clipboard")}
                  />
                  <Button size="sm" onClick={() => setEditing(f)}>
                    Edit
                  </Button>
                  <Button size="sm" onClick={() => openAs(f)} disabled={busy}>
                    Login as family
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto text-rose-600 dark:text-rose-400"
                    onClick={() => setDeleting(f)}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {/* Mounted only while open so the form starts blank each time. */}
      {adding && (
        <FamilyFormModal
          open
          syncIdsEditable
          coaches={coaches}
          coachesEditable={actsAsAdmin}
          // An administrator working in a coach's account starts with that
          // coach ticked; on their own account they start with none.
          startingCoachIds={!isAdmin && user ? [user.uid] : []}
          onClose={() => setAdding(false)}
          onSubmit={async (v) => {
            const { data } = await createFamily(v);
            setToast(`Family created. Access code: ${data.code}`);
          }}
        />
      )}

      {editing && (
        <EditFamilyModal
          family={editing}
          coaches={coaches}
          actsAsAdmin={actsAsAdmin}
          onClose={() => setEditing(null)}
          onToast={setToast}
        />
      )}

      <DeleteFamilyDialog
        family={deleting}
        sharedWith={deleting && !isAdmin ? coachLine(deleting) : null}
        onClose={() => setDeleting(null)}
        onDeleted={() => setToast("Family deleted")}
        onError={setError}
      />

      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </Layout>
  );
}

// ---------------------------------------------------------------------------
// Shared with the admin's coach-assignment page.

/** Edit a family: details, Sync IDs, coaches, access code and pause. */
export function EditFamilyModal({
  family,
  coaches,
  actsAsAdmin,
  onClose,
  onToast,
}: {
  family: FamilyDoc;
  /** Every coach account, or null while they load. */
  coaches: UserDoc[] | null;
  /** May change Sync IDs and coaches: an administrator, or one viewing as a coach. */
  actsAsAdmin: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  return (
    <FamilyFormModal
      open
      initial={family}
      syncIdsEditable={actsAsAdmin}
      coaches={coaches}
      coachesEditable={actsAsAdmin}
      onClose={onClose}
      onSubmit={async (v) => {
        await saveFamilyDetails(family.id, v);
        // Sync IDs go through the server, which checks they are unique.
        let relinked = false;
        if (actsAsAdmin) {
          for (const m of MEMBER_IDS) {
            const next = v[m].syncId;
            if (next && next !== (family.members[m]?.syncId ?? "")) {
              await setSyncId({
                syncId: next,
                target: { kind: "member", familyId: family.id, memberId: m },
              });
              relinked = true;
            }
          }
        }
        // A new Sync ID is a different person in Quest: fetch their goals
        // now rather than when the page is next opened. Best effort.
        if (relinked && GOAL_SOURCE === "quest") {
          void refreshGoals([family.id], true).catch(() => undefined);
        }
        // Last, because an administrator working in a coach's account
        // loses the family the moment they take that coach off it.
        if (v.coachIds && !sameIds(v.coachIds, family.coachIds)) {
          await setFamilyCoaches({
            familyId: family.id,
            coachIds: v.coachIds,
          });
        }
        onToast("Family updated");
      }}
      onRegenerate={async () => {
        const { data } = await regenerateCode({ familyId: family.id });
        onToast(`New code: ${data.code}. Share it with the family.`);
      }}
      onToggleActive={async () => {
        await updateFamily(family.id, { active: !family.active });
        onToast(family.active ? "Family paused" : "Family reactivated");
      }}
    />
  );
}

/** Typed-code confirmation before a family and its log are deleted. */
export function DeleteFamilyDialog({
  family,
  sharedWith,
  onClose,
  onDeleted,
  onError,
}: {
  /** The family to delete; null keeps the dialog closed. */
  family: FamilyDoc | null;
  /** "Also coached by …", for a coach deleting a family they share. */
  sharedWith?: string | null;
  onClose: () => void;
  onDeleted: () => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      open={Boolean(family)}
      onClose={onClose}
      loading={busy}
      title="Delete this family?"
      requirePhrase={family?.code}
      confirmLabel="Delete permanently"
      body={
        <>
          <p>
            <strong>{family?.label}</strong> and every food they have logged
            will be permanently removed. This cannot be undone.
          </p>
          {sharedWith && (
            <p className="mt-2 rounded-lg bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {sharedWith}, who will lose this family too.
            </p>
          )}
          <p className="mt-2">
            If you only want to stop access for now, use{" "}
            <strong>Edit &rarr; Pause</strong> instead.
          </p>
        </>
      }
      onConfirm={async () => {
        if (!family) return;
        setBusy(true);
        try {
          await deleteFamily({ familyId: family.id });
          onDeleted();
          onClose();
        } catch (e) {
          onError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

// ---------------------------------------------------------------------------

/** Today's three daily targets at a glance: green, red, calories. Icons
 *  rather than "5G / 1R", which read as a code the viewer had to decipher.
 *  A goal that is not set shows a dash; with none set, a few words instead. */
function GoalSummaryChips({ goals }: { goals: DayGoals }) {
  if (goals.green === null && goals.red === null && goals.kcalMin === null) {
    return (
      <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500">
        No goals yet
      </span>
    );
  }
  const items = [
    {
      key: "green",
      node: <ColorMark color="green" size={11} />,
      value: goals.green === null ? null : goals.green.toLocaleString(),
      title: `At least ${goals.green} green food servings a day`,
    },
    {
      key: "red",
      node: <ColorMark color="red" size={11} />,
      value: goals.red === null ? null : goals.red.toLocaleString(),
      title: `At most ${goals.red} red food servings a day`,
    },
    {
      key: "kcal",
      node: (
        <FireIcon className="size-3" style={{ color: "var(--tl-yellow-ink)" }} />
      ),
      value: goals.kcalMin === null ? null : formatKcalRange(goals.kcalMin),
      title: "Calories a day",
    },
  ];
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {items.map((i) => (
        <span
          key={i.key}
          title={i.value === null ? "Not set" : i.title}
          className="flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300"
        >
          {i.node}
          {i.value ?? "–"}
        </span>
      ))}
    </span>
  );
}

const MEMBER_IDS: MemberId[] = ["parent", "child"];

/** The three daily targets, in the order coaches read them: aim for, stay under. */
const GOAL_FIELDS = [
  { key: "dailyGreen" as const, label: "Green", hint: "at least" },
  { key: "dailyRed" as const, label: "Red", hint: "at most" },
  { key: "dailyKcal" as const, label: "Calories", hint: `target ±${KCAL_BAND}` },
];

const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

interface FamilyFormValues {
  label: string;
  /** The coaches ticked. Present only when the person at the form may choose
   *  them; left out, the server keeps (or, for a new family, decides) them. */
  coachIds?: string[];
  /** `goals` is left out while goals come from Quest: the form does not set
   *  them, and whatever is stored is left alone. */
  parent: { name: string; goals?: MemberGoals; syncId: string };
  child: { name: string; goals?: MemberGoals; syncId: string };
}

function FamilyFormModal({
  open,
  onClose,
  onSubmit,
  initial,
  syncIdsEditable = false,
  coaches,
  coachesEditable = false,
  startingCoachIds = [],
  onRegenerate,
  onToggleActive,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (v: FamilyFormValues) => Promise<void>;
  initial?: FamilyDoc;
  /** Sync IDs are required when creating; afterwards only admins change them. */
  syncIdsEditable?: boolean;
  /** Every coach account, or null while they load. */
  coaches: UserDoc[] | null;
  /** Only administrators choose which coaches a family belongs to. */
  coachesEditable?: boolean;
  /** Coaches ticked on a new family before anyone touches the list. */
  startingCoachIds?: string[];
  onRegenerate?: () => Promise<void>;
  onToggleActive?: () => Promise<void>;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [parentName, setParentName] = useState(
    initial?.members.parent?.name ?? "",
  );
  const [childName, setChildName] = useState(
    initial?.members.child?.name ?? "",
  );
  const [parentSyncId, setParentSyncId] = useState(
    initial?.members.parent?.syncId ?? "",
  );
  const [childSyncId, setChildSyncId] = useState(
    initial?.members.child?.syncId ?? "",
  );
  const [coachIds, setCoachIds] = useState<string[]>(
    initial?.coachIds ?? startingCoachIds,
  );
  // Counted against real coach accounts, so an id with none behind it does
  // not read as a coach.
  const tickedCoaches = (coaches ?? []).filter((c) => coachIds.includes(c.uid));

  // Goals are edited as strings so a half-typed number does not snap back.
  const asDraft = (g: MemberGoals) => ({
    dailyGreen: String(g.dailyGreen),
    dailyRed: String(g.dailyRed),
    dailyKcal: String(g.dailyKcal),
  });
  const [parentGoals, setParentGoals] = useState(
    asDraft(initial ? resolveGoals(initial.members.parent, "parent") : defaultGoalsFor("parent")),
  );
  const [childGoals, setChildGoals] = useState(
    asDraft(initial ? resolveGoals(initial.members.child, "child") : defaultGoalsFor("child")),
  );

  const toGoals = (d: Record<string, string>): MemberGoals => ({
    dailyGreen: Math.max(0, Number(d.dailyGreen) || 0),
    dailyRed: Math.max(0, Number(d.dailyRed) || 0),
    dailyKcal: Math.max(0, Number(d.dailyKcal) || 0),
  });

  /** Live "1,500–1,800" under the calorie box, so the band is never a guess. */
  const kcalHint = (d: Record<string, string>) =>
    `green ${formatKcalRange(localDayGoals(toGoals(d)).kcalMin ?? 0)}`;

  // While goals come from Quest the boxes are greyed out and hold today's
  // goals from there: nothing on a new family, which Quest has yet to answer
  // for.
  const fromQuest = GOAL_SOURCE === "quest";
  const questToday = (m: MemberId): DayGoals =>
    initial ? goalLookup(initial, m)(todayKey()) : NO_GOALS;
  const questValue = (m: MemberId, key: (typeof GOAL_FIELDS)[number]["key"]): string => {
    const g = questToday(m);
    if (key === "dailyGreen") return g.green === null ? "" : String(g.green);
    if (key === "dailyRed") return g.red === null ? "" : String(g.red);
    return g.kcalMin === null ? "" : formatKcalRange(g.kcalMin);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A Sync ID may only be left blank on an older family that never had one.
  const syncMissing = (m: MemberId, v: string) =>
    syncIdsEditable && !v.trim() && (!initial || Boolean(initial.members[m]?.syncId));
  const syncClash =
    Boolean(parentSyncId.trim()) && parentSyncId.trim() === childSyncId.trim();
  const invalid =
    !label.trim() ||
    !parentName.trim() ||
    !childName.trim() ||
    syncMissing("parent", parentSyncId) ||
    syncMissing("child", childSyncId) ||
    syncClash;

  /** Coaches and the access code sit in a third column beside the members.
   *  A coach adding a family sees neither. */
  const hasSide = coachesEditable || Boolean(initial);

  const submit = async () => {
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        label: label.trim(),
        ...(coachesEditable && coaches
          ? { coachIds: tickedCoaches.map((c) => c.uid) }
          : {}),
        parent: {
          name: parentName.trim(),
          ...(fromQuest ? {} : { goals: toGoals(parentGoals) }),
          syncId: parentSyncId.trim(),
        },
        child: {
          name: childName.trim(),
          ...(fromQuest ? {} : { goals: toGoals(childGoals) }),
          syncId: childSyncId.trim(),
        },
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? "Edit family" : "Add a family"}
      // Wide enough to lay the form out in columns, so it fits on a laptop
      // screen without scrolling. Narrower when there is no side column.
      size={hasSide ? "xl" : "lg"}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            loading={busy}
            disabled={invalid}
          >
            {initial ? "Save changes" : "Create family"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Banner tone="error">{error}</Banner>}
        {syncClash && (
          <Banner tone="error">The parent and child need different Sync IDs.</Banner>
        )}

        <Field
          label="Family name or identifier"
          required
          hint="Shown to the family and in exports, e.g. “Smith family” or a study ID"
        >
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Smith family"
          />
        </Field>

        <div
          className={cx(
            "grid items-start gap-4 md:grid-cols-2",
            hasSide && "lg:grid-cols-3",
          )}
        >
          {(
            [
              {
                key: "parent",
                title: "Parent",
                name: parentName,
                setName: setParentName,
                syncId: parentSyncId,
                setSyncId: setParentSyncId,
                goals: parentGoals,
                setGoals: setParentGoals,
              },
              {
                key: "child",
                title: "Child",
                name: childName,
                setName: setChildName,
                syncId: childSyncId,
                setSyncId: setChildSyncId,
                goals: childGoals,
                setGoals: setChildGoals,
              },
            ] as const
          ).map((m) => (
            <fieldset
              key={m.key}
              className="min-w-0 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
            >
              <legend className="px-1 text-sm font-semibold text-slate-700 dark:text-slate-300">
                {m.title}
              </legend>
              <Field label="Name or initials" required>
                <Input
                  value={m.name}
                  onChange={(e) => m.setName(e.target.value)}
                  placeholder={m.key === "parent" ? "e.g. J.S." : "e.g. A.S."}
                />
              </Field>
              <div className="mt-3">
                <Field
                  label="Sync ID"
                  required={syncIdsEditable}
                  hint={
                    syncIdsEditable
                      ? "From the external platform. Links this person across systems."
                      : "Only an administrator can change this"
                  }
                >
                  <Input
                    value={m.syncId}
                    onChange={(e) => m.setSyncId(e.target.value)}
                    disabled={!syncIdsEditable}
                    placeholder={syncIdsEditable ? "e.g. 1234abcd" : "Not linked yet"}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                  />
                </Field>
              </div>
              <p className="mt-3 mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                Daily goals
                {fromQuest && <span className="font-normal"> · set in Quest</span>}
              </p>
              <div className="grid grid-cols-3 gap-2">
                {GOAL_FIELDS.map((g) => {
                  if (fromQuest) {
                    return (
                      <Field
                        key={g.key}
                        label={g.label}
                        hint={g.key === "dailyKcal" ? "a day" : g.hint}
                      >
                        <Input
                          value={questValue(m.key, g.key)}
                          placeholder="–"
                          disabled
                          readOnly
                          title="Goals are set in Quest"
                          // The range is longer than a single number; the
                          // smaller type fits it, at the same box height.
                          className={g.key === "dailyKcal" ? "px-2 text-xs leading-6" : undefined}
                        />
                      </Field>
                    );
                  }
                  // The child's calorie target is fixed by the program.
                  const locked = g.key === "dailyKcal" && m.key === "child";
                  return (
                    <Field
                      key={g.key}
                      label={g.label}
                      hint={
                        g.key === "dailyKcal"
                          ? locked
                            ? `fixed · ${kcalHint(m.goals)}`
                            : kcalHint(m.goals)
                          : g.hint
                      }
                    >
                      <Input
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={locked ? String(CHILD_KCAL_TARGET) : m.goals[g.key]}
                        disabled={locked}
                        title={
                          locked
                            ? "The child's calorie target is set by the program"
                            : undefined
                        }
                        onChange={(e) =>
                          m.setGoals({ ...m.goals, [g.key]: e.target.value })
                        }
                      />
                    </Field>
                  );
                })}
              </div>
              {fromQuest && (
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {initial
                    ? "Today’s goals from Quest. Change them there."
                    : "Goals come from Quest once the Sync ID is linked."}
                </p>
              )}
            </fieldset>
          ))}
          {hasSide && (
            <div className="grid items-start gap-4 md:col-span-2 md:grid-cols-2 lg:col-span-1 lg:grid-cols-1">
              {coachesEditable ? (
                <fieldset className="min-w-0 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <legend className="px-1 text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Coaches
                  </legend>
                  {coaches === null ? (
                    <Skeleton className="h-9" />
                  ) : coaches.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      There are no coaches yet. Add one from the Coaches page.
                    </p>
                  ) : (
                    <ul className="max-h-40 overflow-y-auto">
                      {coaches.map((c) => (
                        <li key={c.uid}>
                          <label className="flex items-center gap-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={coachIds.includes(c.uid)}
                              onChange={(e) =>
                                setCoachIds(
                                  e.target.checked
                                    ? [...coachIds, c.uid]
                                    : coachIds.filter((id) => id !== c.uid),
                                )
                              }
                              className="size-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {c.name || c.email}
                            </span>
                            {c.disabled && <Badge tone="warn">Disabled</Badge>}
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    {tickedCoaches.length === 0
                      ? "With no coach ticked, only administrators can see this family."
                      : "Each coach ticked can see this family, set its goals and open it."}
                  </p>
                </fieldset>
              ) : (
                initial &&
                tickedCoaches.length > 1 && (
                  <div>
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      Coaches
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
                      {tickedCoaches.map((c) => c.name || c.email).join(", ")}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Only an administrator can change this
                    </p>
                  </div>
                )
              )}
              {initial && (
                <div className="space-y-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div>
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      Access code
                    </p>
                    <div className="mt-1.5">
                      <CodeBadge code={initial.code} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {onRegenerate && (
                      <Button
                        size="sm"
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await onRegenerate();
                          } finally {
                            setBusy(false);
                          }
                        }}
                        disabled={busy}
                      >
                        Issue a new code
                      </Button>
                    )}
                    {onToggleActive && (
                      <Button
                        size="sm"
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await onToggleActive();
                            onClose();
                          } finally {
                            setBusy(false);
                          }
                        }}
                        disabled={busy}
                      >
                        {initial.active ? "Pause access" : "Reactivate"}
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Issuing a new code immediately invalidates the old one. Their
                    logged data is kept.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
