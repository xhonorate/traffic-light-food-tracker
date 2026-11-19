import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import { XMarkIcon } from "@heroicons/react/20/solid";
import { UsersIcon } from "@heroicons/react/24/outline";
import {
  setFamilyCoaches,
  subscribeCoaches,
  subscribeFamilies,
} from "../../lib/data";
import { pluralize } from "../../lib/format";
import type { FamilyDoc, UserDoc } from "../../lib/types";
import { Layout } from "../../components/Layout";
import { ADMIN_NAV } from "../../components/navs";
import { DeleteFamilyDialog, EditFamilyModal } from "../coach/Families";
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Stat,
  Toast,
  Spinner,
  cx,
} from "../../components/ui";

/** "all", "none" (no coach), "inactive" (only disabled coaches), or a coach's uid. */
type View = string;

/**
 * Every family on one screen with who coaches it, so an administrator can
 * spot the unassigned ones and fix them in a click. Changes go through the
 * `setFamilyCoaches` function, the only path that may write `coachIds`.
 */
export default function Assignments() {
  const { impersonate } = useAuth();
  const navigate = useNavigate();
  const [families, setFamilies] = useState<FamilyDoc[] | null>(null);
  const [coaches, setCoaches] = useState<UserDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // `?view=none` lands straight on the unassigned families (the Families
  // page links here that way).
  const [params] = useSearchParams();
  const [view, setView] = useState<View>(() => params.get("view") ?? "all");
  /** Families with a save in flight. The live subscription shows the result. */
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCoach, setBulkCoach] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [editing, setEditing] = useState<FamilyDoc | null>(null);
  const [deleting, setDeleting] = useState<FamilyDoc | null>(null);
  const [openingAs, setOpeningAs] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeFamilies(setFamilies, {}, (e) => {
        setError(e.message);
        setFamilies([]);
      }),
    [],
  );
  useEffect(
    () =>
      subscribeCoaches(
        (list) =>
          setCoaches(
            [...list].sort((a, b) =>
              (a.name || a.email).localeCompare(b.name || b.email),
            ),
          ),
        (e) => {
          setError(e.message);
          setCoaches([]);
        },
      ),
    [],
  );

  /** A family's coaches, as accounts. Ids with no coach account behind them
   *  (a deleted coach, the admin who created it) are left out -- and dropped
   *  on the next save, since the server only accepts coach accounts. */
  const coachesOf = useMemo(() => {
    const list = coaches ?? [];
    return (f: FamilyDoc) => list.filter((c) => f.coachIds.includes(c.uid));
  }, [coaches]);

  /** "none": no coach at all. "inactive": every coach's account is disabled,
   *  so in practice nobody is looking after the family either. */
  const status = useMemo(
    () =>
      (f: FamilyDoc): "none" | "inactive" | "ok" => {
        const cs = coachesOf(f);
        if (cs.length === 0) return "none";
        if (cs.every((c) => c.disabled)) return "inactive";
        return "ok";
      },
    [coachesOf],
  );

  const counts = useMemo(() => {
    const list = families ?? [];
    return {
      none: list.filter((f) => status(f) === "none").length,
      inactive: list.filter((f) => status(f) === "inactive").length,
    };
  }, [families, status]);

  // Problems first, then by name, so the work to do is at the top.
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rank = { none: 0, inactive: 1, ok: 2 };
    return (families ?? [])
      .filter((f) => {
        const s = status(f);
        if (view === "none" && s !== "none") return false;
        if (view === "inactive" && s !== "inactive") return false;
        if (!["all", "none", "inactive"].includes(view) && !f.coachIds.includes(view)) {
          return false;
        }
        return (
          !q ||
          f.label.toLowerCase().includes(q) ||
          f.code.toLowerCase().includes(q) ||
          f.members.parent?.name?.toLowerCase().includes(q) ||
          f.members.child?.name?.toLowerCase().includes(q) ||
          coachesOf(f).some((c) => (c.name || c.email).toLowerCase().includes(q))
        );
      })
      .sort((a, b) => rank[status(a)] - rank[status(b)] || a.label.localeCompare(b.label));
  }, [families, query, view, coachesOf, status]);

  // Drop selections that the filter has hidden, so a bulk action only ever
  // touches families the admin can see.
  const visibleSelected = rows.filter((f) => selected.has(f.id));
  const allVisibleSelected = rows.length > 0 && visibleSelected.length === rows.length;

  const save = async (f: FamilyDoc, coachIds: string[]) => {
    setPending((p) => new Set(p).add(f.id));
    try {
      await setFamilyCoaches({ familyId: f.id, coachIds });
      return true;
    } catch (e) {
      setError(`${f.label}: ${(e as Error).message}`);
      return false;
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(f.id);
        return next;
      });
    }
  };

  const addCoach = async (f: FamilyDoc, uid: string) => {
    const c = coaches?.find((x) => x.uid === uid);
    const ids = coachesOf(f).map((x) => x.uid);
    if (!c || ids.includes(uid)) return;
    if (await save(f, [...ids, uid])) {
      setToast(`${c.name || c.email} now coaches ${f.label}`);
    }
  };

  const removeCoach = async (f: FamilyDoc, uid: string) => {
    const c = coaches?.find((x) => x.uid === uid);
    const ids = coachesOf(f).map((x) => x.uid).filter((id) => id !== uid);
    if (await save(f, ids)) {
      setToast(
        ids.length === 0
          ? `${f.label} has no coach now`
          : `${c?.name || c?.email || "Coach"} removed from ${f.label}`,
      );
    }
  };

  const bulkAssign = async () => {
    const c = coaches?.find((x) => x.uid === bulkCoach);
    if (!c || visibleSelected.length === 0) return;
    setBulkBusy(true);
    setError(null);
    const targets = visibleSelected.filter(
      (f) => !coachesOf(f).some((x) => x.uid === c.uid),
    );
    const results = await Promise.all(
      targets.map((f) => save(f, [...coachesOf(f).map((x) => x.uid), c.uid])),
    );
    setBulkBusy(false);
    const ok = results.filter(Boolean).length;
    setSelected(new Set());
    setToast(
      `${c.name || c.email} added to ${ok} ${pluralize(ok, "family", "families")}`,
    );
  };

  const openAs = async (f: FamilyDoc) => {
    setOpeningAs(f.id);
    try {
      await impersonate({ type: "family", id: f.id });
      navigate("/family", { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setOpeningAs(null);
    }
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const loading = families === null || coaches === null;

  return (
    <Layout nav={ADMIN_NAV} title="Coach assignments">
      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}

      <div className="mb-4 grid grid-cols-3 gap-2">
        <Stat label="Families" value={families?.length ?? "–"} />
        <Stat
          label="No coach"
          value={loading ? "–" : counts.none}
          className={cx(
            !loading && counts.none > 0 &&
              "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950",
          )}
        />
        <Stat label="Coaches" value={coaches?.length ?? "–"} />
      </div>

      {!loading && (counts.none > 0 || counts.inactive > 0) && view === "all" && (
        <Banner tone="warn" className="mb-4 flex flex-wrap items-center gap-2">
          <span className="flex-1">
            {counts.none > 0 && (
              <>
                <strong>
                  {counts.none} {pluralize(counts.none, "family has", "families have")}
                </strong>{" "}
                no coach.{" "}
              </>
            )}
            {counts.inactive > 0 && (
              <>
                <strong>
                  {counts.inactive} {pluralize(counts.inactive, "family is", "families are")}
                </strong>{" "}
                coached only by disabled accounts.
              </>
            )}
          </span>
          <Button
            size="sm"
            onClick={() => setView(counts.none > 0 ? "none" : "inactive")}
          >
            Show them
          </Button>
        </Banner>
      )}

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by family, code or coach"
          className="sm:max-w-xs"
        />
        <Select
          value={view}
          onChange={(e) => {
            setView(e.target.value);
            setSelected(new Set());
          }}
          aria-label="Show"
          className="sm:max-w-60"
        >
          <option value="all">All families</option>
          <option value="none">No coach ({counts.none})</option>
          <option value="inactive">Only disabled coaches ({counts.inactive})</option>
          {(coaches ?? []).map((c) => (
            <option key={c.uid} value={c.uid}>
              Coached by {c.name || c.email}
            </option>
          ))}
        </Select>
      </div>

      {/* Bulk bar: shown once anything is ticked. */}
      {visibleSelected.length > 0 && (
        <Card className="mb-3 flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
          <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {visibleSelected.length} selected
          </span>
          <Select
            value={bulkCoach}
            onChange={(e) => setBulkCoach(e.target.value)}
            aria-label="Coach to add"
            className="sm:max-w-56"
          >
            <option value="">Choose a coach…</option>
            {(coaches ?? []).map((c) => (
              <option key={c.uid} value={c.uid}>
                {c.name || c.email}
                {c.disabled ? " (disabled)" : ""}
              </option>
            ))}
          </Select>
          <Button
            size="sm"
            variant="primary"
            disabled={!bulkCoach}
            loading={bulkBusy}
            onClick={bulkAssign}
          >
            Add to selected
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </Card>
      )}

      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<UsersIcon className="size-6" />}
            title={
              view === "none"
                ? "Every family has a coach"
                : families?.length === 0
                  ? "No families yet"
                  : "No families match"
            }
            action={
              view !== "all" && (
                <Button size="sm" onClick={() => setView("all")}>
                  Show all families
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <Card>
          <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-2 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <input
              type="checkbox"
              aria-label="Select all shown"
              checked={allVisibleSelected}
              onChange={() =>
                setSelected(allVisibleSelected ? new Set() : new Set(rows.map((f) => f.id)))
              }
              className="size-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            <span>
              {rows.length} {pluralize(rows.length, "family", "families")}
            </span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((f) => {
              const mine = coachesOf(f);
              const s = status(f);
              const addable = (coaches ?? []).filter(
                (c) => !mine.some((m) => m.uid === c.uid),
              );
              const saving = pending.has(f.id);
              return (
                <li
                  key={f.id}
                  className={cx(
                    "flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center",
                    s === "none" && "bg-amber-50/60 dark:bg-amber-950/30",
                  )}
                >
                  <div className="flex min-w-0 items-start gap-3 lg:w-60 lg:shrink-0">
                    <input
                      type="checkbox"
                      aria-label={`Select ${f.label}`}
                      checked={selected.has(f.id)}
                      onChange={() => toggle(f.id)}
                      className="mt-1 size-4 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                    />
                    <div className="min-w-0">
                      <Link
                        to={`/admin/family/${f.id}`}
                        className="block truncate font-medium text-slate-900 hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-300"
                      >
                        {f.label}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {s === "none" && <Badge tone="danger">No coach</Badge>}
                        {s === "inactive" && <Badge tone="warn">Coach disabled</Badge>}
                        {!f.active && <Badge tone="warn">Paused</Badge>}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 pl-7 lg:pl-0">
                    {mine.map((c) => (
                      <span
                        key={c.uid}
                        className={cx(
                          "inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-sm",
                          c.disabled
                            ? "bg-slate-100 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400"
                            : "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200",
                        )}
                        title={c.disabled ? "This coach's account is disabled" : c.email}
                      >
                        {c.name || c.email}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => removeCoach(f, c.uid)}
                          aria-label={`Remove ${c.name || c.email} from ${f.label}`}
                          className="grid size-5 place-items-center rounded-full hover:bg-black/10 disabled:opacity-50 dark:hover:bg-white/10"
                        >
                          <XMarkIcon className="size-3.5" />
                        </button>
                      </span>
                    ))}

                    {addable.length > 0 && (
                      <Select
                        value=""
                        disabled={saving}
                        onChange={(e) => addCoach(f, e.target.value)}
                        aria-label={`Add a coach to ${f.label}`}
                        className={cx(
                          "h-8! w-auto! py-0! text-sm",
                          s === "none" && "border-amber-400 dark:border-amber-700",
                        )}
                      >
                        <option value="">
                          {mine.length === 0 ? "+ Assign coach" : "+ Add coach"}
                        </option>
                        {addable.map((c) => (
                          <option key={c.uid} value={c.uid}>
                            {c.name || c.email}
                            {c.disabled ? " (disabled)" : ""}
                          </option>
                        ))}
                      </Select>
                    )}
                    {saving && <Spinner className="size-4 text-slate-400" />}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-7 lg:pl-0">
                    <Button size="sm" onClick={() => setEditing(f)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => openAs(f)}
                      loading={openingAs === f.id}
                      disabled={openingAs !== null}
                    >
                      Login as family
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600 dark:text-rose-400"
                      onClick={() => setDeleting(f)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Mounted only while open so the form starts from the family as it is now. */}
      {editing && (
        <EditFamilyModal
          family={editing}
          coaches={coaches}
          actsAsAdmin
          onClose={() => setEditing(null)}
          onToast={setToast}
        />
      )}

      <DeleteFamilyDialog
        family={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => setToast("Family deleted")}
        onError={setError}
      />

      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </Layout>
  );
}
