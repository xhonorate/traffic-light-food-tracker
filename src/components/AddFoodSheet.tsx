import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { classify } from "../lib/rules";
import type { FoodGroup } from "../lib/foodGroups";
import {
  customFood,
  lookupBarcode,
  nutritionFor,
  resolvePortion,
  searchFoods,
  type CustomFoodInput,
  type FoodSearchResult,
} from "../lib/foodApi";
import { n0, n1 } from "../lib/format";
import {
  MEALS,
  type FoodFacts,
  type Meal,
  type Classification,
  type EntryColor,
  type QuickFood,
  type RuleSet,
  type TrafficColor,
} from "../lib/types";
import { Banner, Button, Field, Input, Modal, Spinner, cx } from "./ui";
import { COLOR_INK_VAR, COLOR_WORD, ColorMark, ColorPicker, ColorWordHelp } from "./TrafficLight";
import { MEAL_STYLE } from "./meals";
import ServingsInput from "./ServingsInput";
// The barcode decoding library is a few hundred KB and most sessions never
// scan, so it is fetched only when the camera is actually opened.
const BarcodeScanner = lazy(() => import("./BarcodeScanner"));

type Step = "find" | "scan" | "custom" | "detail";

export interface AddFoodPayload {
  /** Nutrition for the amount actually eaten (per serving x servings). */
  facts: FoodFacts;
  /** The food as looked up, at one serving. Quick-add must remember this one:
   *  storing the scaled version would double the nutrition every time the
   *  chip was reused. */
  original: FoodFacts;
  servings: number;
  meal: Meal;
  color: EntryColor;
  /** `null` when the guide gives no verdict and the family's choice stood. */
  autoColor: EntryColor | null;
  group: FoodGroup | null;
  reasons: string[];
  overridden: boolean;
}

const FIND_TITLE: Record<Meal, string> = {
  overnight: "Add an overnight food",
  early: "Add an early-morning food",
  morning: "Add a morning food",
  afternoon: "Add an afternoon food",
  evening: "Add an evening food",
  night: "Add a nighttime food",
};

export default function AddFoodSheet({
  open,
  meal: initialMeal,
  onClose,
  rules,
  quickFoods,
  foodGuideUrl,
  onAdd,
  lastColorFor,
}: {
  open: boolean;
  /** The time-of-day button that opened the sheet. The family can still
   *  change it on the portion step if they tapped the wrong one. */
  meal: Meal;
  onClose: () => void;
  rules: RuleSet;
  quickFoods: QuickFood[];
  foodGuideUrl: string;
  onAdd: (payload: AddFoodPayload) => Promise<void>;
  /** The color this person chose last time they logged the food, if any. */
  lastColorFor?: (facts: FoodFacts) => Promise<EntryColor | null>;
}) {
  const [step, setStep] = useState<Step>("find");
  const [meal, setMeal] = useState<Meal>(initialMeal);
  const [facts, setFacts] = useState<FoodFacts | null>(null);
  const [servings, setServings] = useState(1);
  const [guess, setGuess] = useState<TrafficColor | null>(null);
  const [lastColor, setLastColor] = useState<EntryColor | null>(null);
  const chosen = useRef<FoodFacts | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [saving, setSaving] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setStep("find");
    setFacts(null);
    setServings(1);
    setGuess(null);
    setLastColor(null);
    setChallenge(null);
    setSaving(false);
    setError(null);
    setResolving(false);
    setLookingUp(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    reset();
    setMeal(initialMeal);
  }, [open, initialMeal, reset]);

  /**
   * Move to the portion step. Foods that arrived on a bare 100g basis get a
   * real household serving resolved first, so the numbers a family sees are
   * never the 100g placeholder.
   */
  const choose = async (f: FoodFacts, key?: string) => {
    setServings(1);
    setGuess(null);
    setLastColor(null);
    setChallenge(null);
    setError(null);
    setFacts(f);
    setStep("detail");

    // A hint only: the family still picks the color themselves. Ignore a
    // late answer if they have moved on to another food.
    chosen.current = f;
    lastColorFor?.(f).then((c) => {
      if (chosen.current === f) setLastColor(c);
    });

    if (key && f.serv.kcal === null) {
      setResolving(true);
      try {
        const withServing = await resolvePortion(f, key);
        // Ignore a late response if the family already moved on.
        setFacts((current) => (current === f ? withServing : current));
      } finally {
        setResolving(false);
      }
    }
  };

  // The guide judges a food at its own serving, so the portion chosen never
  // changes the verdict.
  const verdict = useMemo(() => (facts ? classify(facts, rules) : null), [facts, rules]);

  /**
   * Requirement 11 option 2. The family commits to a color, then the engine
   * responds: agreement is affirmed, disagreement is questioned but never
   * enforced. Their answer is always what gets logged. A combination food has
   * no verdict, but a green or yellow guess is still questioned once with the
   * guide's rule for mixed dishes. Where the group cannot be told there is
   * nothing to question, and a "no color" food is logged without asking.
   */
  const submit = async (finalColor: EntryColor, forced = false) => {
    if (!facts || !verdict) return;
    const scaled: FoodFacts = { ...facts, serv: nutritionFor(facts, servings) };
    const disagrees = verdict.color !== null && finalColor !== verdict.color;

    if (!forced && disagrees && verdict.color !== "none" && finalColor !== "none") {
      setChallenge({ auto: verdict.color as TrafficColor, reasons: verdict.reasons });
      return;
    }
    if (!forced && verdict.group === "combo" && verdict.color === null && finalColor !== "red") {
      setChallenge({ auto: "red", reasons: [], combo: true });
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onAdd({
        facts: scaled,
        original: facts,
        servings,
        meal,
        color: finalColor,
        autoColor: verdict.color,
        group: verdict.group,
        reasons: verdict.reasons,
        overridden: disagrees,
      });
      onClose();
    } catch (e) {
      setError(
        (e as Error).message || "Could not save that. Please try again.",
      );
      setSaving(false);
    }
  };

  const titles: Record<Step, string> = {
    find: FIND_TITLE[meal],
    scan: "Scan a barcode",
    custom: "Enter a food yourself",
    detail: "How much, and what color?",
  };

  return (
    <Modal open={open} onClose={onClose} title={titles[step]} size="md" fullOnMobile>
      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}

      {/* The lookup takes a second or two; without this the sheet appears to
          have ignored the scan. */}
      {step === "find" && lookingUp && (
        <Banner tone="info" className="mb-3">
          <span className="flex items-center gap-2">
            <Spinner className="size-4 shrink-0" />
            Found barcode {lookingUp}. Looking it up…
          </span>
        </Banner>
      )}

      {step === "find" && (
        <FindStep
          quickFoods={quickFoods}
          onPick={choose}
          onScan={() => setStep("scan")}
          onCustom={() => setStep("custom")}
        />
      )}

      {step === "scan" && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
              <Spinner className="size-4" /> Loading scanner…
            </div>
          }
        >
          <BarcodeScanner
            onCancel={() => setStep("find")}
            onDetected={async (code) => {
              setStep("find");
              setError(null);
              setLookingUp(code);
              try {
                const hit = await lookupBarcode(code);
                if (hit) void choose(hit.facts, hit.key);
                else
                  setError(
                    `No product found for barcode ${code}. Try searching by name, or enter it yourself.`,
                  );
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setLookingUp(null);
              }
            }}
          />
        </Suspense>
      )}

      {step === "custom" && (
        <CustomStep
          onCancel={() => setStep("find")}
          onSubmit={(f) => choose(f)}
        />
      )}

      {step === "detail" && facts && verdict && (
        <DetailStep
          resolving={resolving}
          facts={facts}
          verdict={verdict}
          servings={servings}
          setServings={(n) => {
            setServings(n);
            // A changed portion is a new answer, so the "Are you sure?"
            // prompt clears exactly as it does when the color changes.
            setChallenge(null);
          }}
          meal={meal}
          setMeal={setMeal}
          guess={guess}
          lastColor={lastColor}
          setGuess={(c) => {
            setGuess(c);
            setChallenge(null);
          }}
          challenge={challenge}
          saving={saving}
          foodGuideUrl={foodGuideUrl}
          onBack={() => setStep("find")}
          onSubmit={submit}
        />
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Step 1: find a food
// ---------------------------------------------------------------------------

function FindStep({
  quickFoods,
  onPick,
  onScan,
  onCustom,
}: {
  quickFoods: QuickFood[];
  onPick: (f: FoodFacts, key?: string) => void;
  onScan: () => void;
  onCustom: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoodSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const seq = useRef(0);

  // Debounced search; a stale response must never overwrite a newer one.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const r = await searchFoods(q);
        if (seq.current === mine) {
          setResults(r);
          setSearchError(null);
        }
      } catch (e) {
        if (seq.current === mine) {
          setResults([]);
          setSearchError(
            (e as Error).message || "Search is unavailable right now.",
          );
        }
      } finally {
        if (seq.current === mine) setSearching(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [query]);

  // While a search is under way the results come straight under the box,
  // and the other ways in move below them.
  const typing = query.trim().length >= 2;
  const actions = (
    <div className="grid grid-cols-2 gap-2">
      <Button size="lg" onClick={onScan}>
        <svg
          viewBox="0 0 20 20"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path
            d="M3 7V4.5a1 1 0 0 1 1-1h2.5M17 7V4.5a1 1 0 0 0-1-1h-2.5M3 13v2.5a1 1 0 0 0 1 1h2.5M17 13v2.5a1 1 0 0 1-1 1h-2.5"
            strokeLinecap="round"
          />
          <path d="M6 7v6M8.5 7v6M11.5 7v6M14 7v6" strokeLinecap="round" />
        </svg>
        Scan barcode
      </Button>
      <Button size="lg" onClick={onCustom}>
        <svg
          viewBox="0 0 20 20"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
        </svg>
        Enter myself
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Search first: on a phone the keyboard covers the lower half of the
          screen, so the box the family types in must sit at the top. */}
      <Field label="Search foods">
        <div className="relative">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="apple, greek yogurt, cheerios…"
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

      {!typing && actions}

      {searchError && <Banner tone="warn">{searchError}</Banner>}

      {results.length > 0 && (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {results.map((r) => (
            <li key={r.key}>
              <button
                onClick={() => onPick(r.facts, r.key)}
                className="tap w-full px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span className="block truncate font-medium text-slate-900 dark:text-slate-100">
                  {r.label}
                </span>
                <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">
                  {r.sublabel}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {query.trim().length >= 2 &&
        !searching &&
        results.length === 0 &&
        !searchError && (
          <p className="text-center text-sm text-slate-500 dark:text-slate-400">
            Nothing found. Try a simpler word, or{" "}
            <button
              onClick={onCustom}
              className="tap font-medium text-brand-700 underline underline-offset-2 dark:text-brand-300"
            >
              enter it yourself
            </button>
            .
          </p>
        )}

      {typing && actions}

      {quickFoods.length > 0 && query.trim().length < 2 && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">
            Foods you log often
          </h3>
          <div className="flex flex-wrap gap-2">
            {quickFoods.map((q) => (
              <button
                key={q.id}
                onClick={() => onPick(q.facts)}
                className="tap max-w-full truncate rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 hover:border-brand-400 hover:bg-brand-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-brand-700 dark:hover:bg-brand-950"
              >
                {q.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Custom entry
// ---------------------------------------------------------------------------

const CUSTOM_FIELDS = [
  { key: "kcal", label: "Calories per serving", unit: "kcal" },
  { key: "fat", label: "Total fat", unit: "g" },
  { key: "sat", label: "Saturated fat", unit: "g" },
  { key: "added", label: "Added sugar", unit: "g" },
  { key: "protein", label: "Protein", unit: "g" },
] as const;

function CustomStep({
  onCancel,
  onSubmit,
}: {
  onCancel: () => void;
  onSubmit: (f: FoodFacts) => void;
}) {
  const [name, setName] = useState("");
  const [servingLabel, setServingLabel] = useState("");
  const [isBeverage, setIsBeverage] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);

  const missing = (k: string) =>
    values[k] === undefined ||
    values[k].trim() === "" ||
    Number.isNaN(Number(values[k]));
  const invalid =
    !name.trim() ||
    !servingLabel.trim() ||
    CUSTOM_FIELDS.some((f) => missing(f.key));

  const submit = () => {
    setTouched(true);
    if (invalid) return;
    const input: CustomFoodInput = {
      name,
      servingLabel,
      isBeverage,
      kcal: Number(values.kcal),
      fat: Number(values.fat),
      sat: Number(values.sat),
      added: Number(values.added),
      protein: Number(values.protein),
    };
    onSubmit(customFood(input));
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Copy these from the nutrition label, for a single serving. All fields
        are needed to work out the color.
      </p>

      <Field
        label="Food name"
        required
        error={touched && !name.trim() ? "Required" : undefined}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Grandma's banana bread"
        />
      </Field>

      <Field
        label="Serving size"
        required
        hint="However the label describes it, e.g. “1 slice (60g)”"
        error={touched && !servingLabel.trim() ? "Required" : undefined}
      >
        <Input
          value={servingLabel}
          onChange={(e) => setServingLabel(e.target.value)}
          placeholder="1 slice (60g)"
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        {CUSTOM_FIELDS.map((f) => (
          <Field
            key={f.key}
            label={`${f.label} (${f.unit})`}
            required
            error={touched && missing(f.key) ? "Required" : undefined}
          >
            <Input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              value={values[f.key] ?? ""}
              onChange={(e) =>
                setValues((v) => ({ ...v, [f.key]: e.target.value }))
              }
            />
          </Field>
        ))}
      </div>

      <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-3 py-2.5 dark:border-slate-800">
        <input
          type="checkbox"
          checked={isBeverage}
          onChange={(e) => setIsBeverage(e.target.checked)}
          className="size-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
        />
        <span className="text-sm text-slate-700 dark:text-slate-300">
          This is a drink
          <span className="block text-xs text-slate-500 dark:text-slate-400">
            Drinks are judged by different rules
          </span>
        </span>
      </label>

      <div className="flex gap-2">
        <Button full onClick={onCancel}>
          Back
        </Button>
        <Button variant="primary" full onClick={submit}>
          Continue
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 2: portion + color guess
// ---------------------------------------------------------------------------

/** The "Are you sure?" prompt. `combo` is the mixed-dish prompt: the guide has
 *  no verdict on the dish, only the rule that one serving of a red food in it
 *  makes the whole dish red (FRG p.8). */
export interface Challenge {
  auto: TrafficColor;
  reasons: string[];
  combo?: boolean;
}

function DetailStep({
  resolving,
  facts,
  verdict,
  servings,
  setServings,
  meal,
  setMeal,
  guess,
  lastColor,
  setGuess,
  challenge,
  saving,
  foodGuideUrl,
  onBack,
  onSubmit,
}: {
  resolving: boolean;
  facts: FoodFacts;
  verdict: Classification;
  servings: number;
  setServings: (n: number) => void;
  meal: Meal;
  setMeal: (m: Meal) => void;
  guess: TrafficColor | null;
  lastColor: EntryColor | null;
  setGuess: (c: TrafficColor) => void;
  challenge: Challenge | null;
  saving: boolean;
  foodGuideUrl: string;
  onBack: () => void;
  onSubmit: (color: EntryColor, forced?: boolean) => void;
}) {
  const n = nutritionFor(facts, servings);
  const noColor = verdict.color === "none";

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
        <p className="font-semibold text-slate-900 dark:text-slate-100">
          {facts.name}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <span className="min-w-0 truncate">
            {[facts.brand, facts.servingLabel].filter(Boolean).join(" · ")}
          </span>
          {resolving && (
            <span className="flex shrink-0 items-center gap-1 text-slate-400">
              <Spinner className="size-3" />
              finding serving size…
            </span>
          )}
        </p>
        <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
          {[
            { l: "kcal", v: n0(n.kcal) },
            { l: "fat g", v: n1(n.fat) },
            { l: "sugars g", v: n1(n.sugars) },
            { l: "protein g", v: n1(n.protein) },
          ].map((x) => (
            <div
              key={x.l}
              className="rounded-lg bg-white py-1.5 dark:bg-slate-900"
            >
              <dd className="text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {x.v}
              </dd>
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                {x.l}
              </dt>
            </div>
          ))}
        </dl>
      </div>

      <MealPicker meal={meal} setMeal={setMeal} />

      <ServingsInput value={servings} onChange={setServings} disabled={saving} />

      {noColor ? (
        // Nothing to guess: the guide gives water, plain tea and coffee, and
        // seasonings no color, and they count toward no total.
        <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
          <ColorMark color="none" size={26} />
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 dark:text-slate-100">No color</p>
            <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
              Water, plain tea and coffee, and seasonings have no traffic-light
              color. It is logged, but not counted as green, yellow or red.
            </p>
          </div>
        </div>
      ) : (
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Choose a color for this food
            </span>
            <ColorWordHelp foodGuideUrl={foodGuideUrl} />
          </div>
          {/* Last time's color is a reminder, never a pre-selection: choosing
              the color each time is the point. */}
          {lastColor && lastColor !== "none" && (
            <p className="mb-2 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              Last time you chose
              <span className="inline-flex items-center gap-1 font-semibold" style={{ color: COLOR_INK_VAR[lastColor] }}>
                <ColorMark color={lastColor} size={13} />
                {COLOR_WORD[lastColor]}
              </span>
            </p>
          )}
          <ColorPicker value={guess} onChange={setGuess} disabled={saving} />
        </div>
      )}

      {/* The engine only speaks up after a guess has been made. */}
      {challenge && guess && (
        <ColorCheck
          challenge={challenge}
          guess={guess}
          saving={saving}
          onKeep={() => onSubmit(guess, true)}
          onChange={() => onSubmit(challenge.auto, true)}
        />
      )}

      {!challenge && (
        <div className="flex gap-2">
          <Button full onClick={onBack} disabled={saving}>
            Back
          </Button>
          <Button
            variant="primary"
            full
            loading={saving}
            disabled={!guess && !noColor}
            onClick={() => (noColor ? onSubmit("none") : guess && onSubmit(guess))}
          >
            Add to log
          </Button>
        </div>
      )}
    </div>
  );
}

/** Which time of day: the six buckets in two rows of three, the selected one
 *  filled in its color. Six across would truncate the labels in a sheet. */
export function MealPicker({
  meal,
  setMeal,
  label = "When did you eat it?",
}: {
  meal: Meal | null;
  setMeal: (m: Meal) => void;
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label}>
      <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
        {label}
      </span>
      <div className="grid grid-cols-3 gap-1.5">
        {MEALS.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            onClick={() => setMeal(m.value)}
            aria-checked={meal === m.value}
            className={cx(
              "tap flex min-w-0 flex-col items-center justify-center rounded-lg border px-1 py-1.5 text-sm font-medium transition",
              meal === m.value
                ? cx("border-transparent font-semibold shadow-sm", MEAL_STYLE[m.value].selected)
                : "border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200",
            )}
          >
            <span className="flex max-w-full items-center gap-1.5">
              {meal === m.value ? (
                <svg viewBox="0 0 20 20" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
                  <path d="m4.5 10.5 3.5 3.5 7.5-8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <span aria-hidden="true" className={cx("size-2 shrink-0 rounded-full", MEAL_STYLE[m.value].dot)} />
              )}
              <span className="truncate">{m.label}</span>
            </span>
            <span className={cx("text-[11px] font-normal", meal === m.value ? "opacity-80" : "text-slate-500 dark:text-slate-400")}>
              {m.hours}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * "Are you sure?" -- shown when the family's color disagrees with the guide,
 * or a mixed dish was given green or yellow. Their answer always stands.
 */
export function ColorCheck({
  challenge,
  guess,
  saving,
  onKeep,
  onChange,
}: {
  challenge: Challenge;
  guess: TrafficColor;
  saving: boolean;
  onKeep: () => void;
  onChange: () => void;
}) {
  return (
    <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950">
      <p className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-100">
        <svg
          viewBox="0 0 20 20"
          className="size-5 shrink-0"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M10 2.5a1.2 1.2 0 0 1 1.05.62l6.3 11.25A1.2 1.2 0 0 1 16.3 16.2H3.7a1.2 1.2 0 0 1-1.05-1.83l6.3-11.25A1.2 1.2 0 0 1 10 2.5Zm0 4.3a.9.9 0 0 0-.9.98l.3 3.2a.6.6 0 0 0 1.2 0l.3-3.2a.9.9 0 0 0-.9-.98Zm0 5.9a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9Z" />
        </svg>
        Are you sure?
      </p>
      {challenge.combo ? (
        <p className="mt-1.5 text-sm text-amber-900/90 dark:text-amber-100/90">
          This is a mixed dish. If any part of it is a full serving of a red
          food, like cheese, pepperoni, bacon or anything fried, the whole
          dish counts as{" "}
          <span className="inline-flex items-center gap-1 font-semibold">
            <ColorMark color="red" size={13} />
            red
          </span>
          .
        </p>
      ) : (
        <>
          <p className="mt-1.5 text-sm text-amber-900/90 dark:text-amber-100/90">
            Our guide would call this one{" "}
            <span className="inline-flex items-center gap-1 font-semibold">
              <ColorMark color={challenge.auto} size={13} />
              {challenge.auto}
            </span>
            :
          </p>
          <ul className="mt-1.5 space-y-0.5 text-sm text-amber-900/80 dark:text-amber-100/80">
            {challenge.reasons.map((r, i) => (
              <li key={i}>• {r}</li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-2.5 text-sm font-medium text-amber-900 dark:text-amber-100">
        It is your call — what would you like to do?
      </p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <Button
          full
          onClick={onKeep}
          disabled={saving}
        >
          Keep {guess}
        </Button>
        <Button
          variant="primary"
          full
          onClick={onChange}
          disabled={saving}
        >
          Change to {challenge.auto}
        </Button>
      </div>
    </div>
  );
}
