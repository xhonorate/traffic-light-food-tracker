import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import { hideFood, subscribeHiddenFoods, subscribeRules, unhideFood } from "../../lib/data";
import { searchFoods, type FoodSearchResult } from "../../lib/foodApi";
import { classify } from "../../lib/rules";
import { DEFAULT_RULE_SET } from "../../lib/defaultRules";
import type { HiddenFood, RuleSet } from "../../lib/types";
import { Layout } from "../../components/Layout";
import { ADMIN_NAV } from "../../components/navs";
import { ColorMark, COLOR_WORD } from "../../components/TrafficLight";
import {
  Banner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Spinner,
  Toast,
} from "../../components/ui";

/**
 * Hide USDA search results for the whole program.
 *
 * The food list is USDA's, searched live, so nothing can be deleted from it.
 * What an admin can do is hide a particular result: the searchFoods function
 * drops every hidden id before ranking, so no family sees it again. Hiding is
 * per result, by USDA id -- USDA often lists the same food many times, and
 * each copy is hidden on its own.
 */
export default function HiddenFoods() {
  const { user } = useAuth();
  const [hidden, setHidden] = useState<Record<string, HiddenFood> | null>(null);
  const [rules, setRules] = useState<RuleSet>(DEFAULT_RULE_SET);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoodSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const seq = useRef(0);

  useEffect(() => subscribeHiddenFoods(setHidden, (e) => setError(e.message)), []);
  useEffect(() => subscribeRules(setRules), []);

  // Debounced, and a stale response never overwrites a newer one.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const r = await searchFoods(q);
        if (seq.current === mine) setResults(r);
      } catch (e) {
        if (seq.current === mine) setError((e as Error).message);
      } finally {
        if (seq.current === mine) setSearching(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [query]);

  // The server already leaves hidden foods out, but results searched earlier
  // in this session are cached, so filter here too.
  const shown = useMemo(
    () => results.filter((r) => !hidden?.[r.key]),
    [results, hidden],
  );

  const hiddenList = useMemo(
    () => Object.entries(hidden ?? {}).sort((a, b) => b[1].hiddenAt - a[1].hiddenAt),
    [hidden],
  );

  const unhide = async (id: string, name: string) => {
    setBusy(id);
    setError(null);
    try {
      await unhideFood(id);
      setToast({ msg: `${name} is back in search.` });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const hide = async (r: FoodSearchResult) => {
    if (!user) return;
    setBusy(r.key);
    setError(null);
    try {
      await hideFood(r.key, { name: r.label, brand: r.facts.brand }, user.uid);
      setToast({ msg: `${r.label} is hidden for everyone.`, undo: () => void unhide(r.key, r.label) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Layout nav={ADMIN_NAV} title="Hidden foods">
      <Link
        to="/admin/rules"
        className="tap mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
      >
        <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="m11 4.5-5.5 5.5 5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Color rules
      </Link>

      {error && <Banner tone="error" className="mb-3">{error}</Banner>}

      <Banner tone="info" className="mb-4">
        Foods come live from the USDA database, so they cannot be deleted. A
        hidden result no longer appears in any family’s search. USDA often
        lists the same food several times; each copy is hidden on its own.
      </Banner>

      <Card className="mb-4">
        <CardHeader title="Find a food to hide" subtitle="The same search families use, with the color the rules give each result" />
        <div className="space-y-3 p-4">
          <Field label="Search foods">
            <div className="relative">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="orange, diet soda…"
                autoComplete="off"
                className="pr-10"
              />
              {searching && (
                <span className="absolute top-1/2 right-3 -translate-y-1/2">
                  <Spinner className="size-4 text-slate-400" />
                </span>
              )}
            </div>
          </Field>

          {shown.length > 0 && (
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {shown.map((r) => {
                const v = classify(r.facts, rules);
                return (
                  <li key={r.key} className="flex items-center gap-3 px-3 py-2.5">
                    {v.color ? <ColorMark color={v.color} size={20} /> : <span className="size-5 shrink-0" aria-hidden="true" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-900 dark:text-slate-100">{r.label}</p>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {v.color ? COLOR_WORD[v.color] : "No verdict"}
                        {v.group && <> · {rules.groups[v.group].label}</>}
                        {r.facts.usdaCategory && <> · USDA: {r.facts.usdaCategory}</>}
                        {r.sublabel && <> · {r.sublabel}</>}
                      </p>
                    </div>
                    <Button size="sm" variant="danger" loading={busy === r.key} onClick={() => hide(r)}>
                      Hide
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}

          {query.trim().length >= 2 && !searching && shown.length === 0 && (
            <p className="text-center text-sm text-slate-500 dark:text-slate-400">Nothing found.</p>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Hidden for everyone"
          subtitle={hidden === null ? undefined : `${hiddenList.length} ${hiddenList.length === 1 ? "food" : "foods"}`}
        />
        {hidden === null ? (
          <div className="flex justify-center p-6"><Spinner className="size-5 text-slate-400" /></div>
        ) : hiddenList.length === 0 ? (
          <EmptyState title="Nothing hidden" body="Search above and press Hide on any result that confuses families." />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {hiddenList.map(([id, f]) => (
              <li key={id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-900 dark:text-slate-100">{f.name}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {[f.brand, `USDA ${id}`, `hidden ${new Date(f.hiddenAt).toLocaleDateString()}`].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button size="sm" loading={busy === id} onClick={() => unhide(id, f.name)}>
                  Unhide
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {toast && (
        <Toast
          tone="info"
          message={
            <span className="flex items-center justify-between gap-3">
              {toast.msg}
              {toast.undo && (
                <button
                  className="font-semibold text-brand-300 underline underline-offset-2"
                  onClick={() => { toast.undo?.(); setToast(null); }}
                >
                  Undo
                </button>
              )}
            </span>
          }
          onDone={() => setToast(null)}
          duration={6000}
        />
      )}
    </Layout>
  );
}
