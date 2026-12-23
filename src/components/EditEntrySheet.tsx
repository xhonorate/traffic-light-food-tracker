import { useEffect, useState } from "react";
import { n0 } from "../lib/format";
import {
  LEGACY_MEALS,
  MEAL_LABEL,
  type EntryColor,
  type LegacyMeal,
  type LogEntry,
  type Meal,
  type TrafficColor,
} from "../lib/types";
import { Banner, Button, Modal } from "./ui";
import { ColorMark, ColorPicker, ColorWordHelp } from "./TrafficLight";
import ServingsInput from "./ServingsInput";
import { ColorCheck, MealPicker, type Challenge } from "./AddFoodSheet";

/** What an edit may change. The food itself is not editable: to swap it the
 *  family deletes the entry and adds the right one. */
export type EntryPatch = Pick<
  LogEntry,
  "servings" | "kcal" | "fat" | "sat" | "sugars" | "added" | "protein" | "color" | "overridden" | "editedAt"
> & { meal?: Meal };

const NUTRIENTS = ["kcal", "fat", "sat", "sugars", "added", "protein"] as const;

/**
 * Change a logged food: its amount, time of day or color. Nutrition is
 * stored for the amount logged, so a new amount rescales it from the stored
 * figures. A new color that disagrees with the guide's verdict, stored at log
 * time, gets the same "Are you sure?" as when adding.
 */
export default function EditEntrySheet({
  entry,
  onClose,
  onSave,
  onDelete,
  foodGuideUrl,
}: {
  entry: LogEntry | null;
  onClose: () => void;
  onSave: (patch: EntryPatch) => Promise<void>;
  onDelete: () => Promise<void>;
  foodGuideUrl: string;
}) {
  const [servings, setServings] = useState(1);
  const [meal, setMeal] = useState<Meal | null>(null);
  const [color, setColor] = useState<EntryColor>("yellow");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) return;
    setServings(entry.servings);
    // An entry filed under a retired value (a meal, or the five-bucket
    // midday or late) shows it and keeps it unless a bucket is picked.
    setMeal(entry.meal && !(LEGACY_MEALS as string[]).includes(entry.meal) ? (entry.meal as Meal) : null);
    setColor(entry.color);
    setChallenge(null);
    setConfirmDelete(false);
    setSaving(false);
    setError(null);
  }, [entry]);

  if (!entry) return null;

  const legacyMeal = entry.meal && (LEGACY_MEALS as string[]).includes(entry.meal)
    ? (entry.meal as LegacyMeal) : null;
  const scale = servings / entry.servings;
  const kcal = entry.kcal === null ? null : entry.kcal * scale;

  const save = async (finalColor: EntryColor, forced = false) => {
    const auto = entry.autoColor;
    const disagrees = auto !== null && finalColor !== auto;
    const changed = finalColor !== entry.color;
    // Only a color the family has just changed is questioned; one they
    // already confirmed when logging is not asked about again.
    if (!forced && changed && disagrees && auto !== "none" && finalColor !== "none") {
      setChallenge({ auto: auto as TrafficColor, reasons: entry.reasons });
      return;
    }
    if (!forced && changed && entry.group === "combo" && auto === null && finalColor !== "red") {
      setChallenge({ auto: "red", reasons: [], combo: true });
      return;
    }

    const patch: EntryPatch = {
      servings,
      kcal: entry.kcal, fat: entry.fat, sat: entry.sat,
      sugars: entry.sugars, added: entry.added, protein: entry.protein,
      color: finalColor,
      overridden: disagrees,
      editedAt: Date.now(),
    };
    for (const k of NUTRIENTS) {
      const v = entry[k];
      patch[k] = v === null || v === undefined ? null : v * scale;
    }
    if (meal) patch.meal = meal;

    setSaving(true);
    setError(null);
    try {
      await onSave(patch);
      onClose();
    } catch (e) {
      setError((e as Error).message || "Could not save that. Please try again.");
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Edit ${entry.name}`} size="md" fullOnMobile>
      <div className="space-y-4">
        {error && <Banner tone="error">{error}</Banner>}

        <p className="text-sm text-slate-600 dark:text-slate-400">
          {entry.servingLabel || "1 serving"} per serving
          {kcal !== null && <> · <span className="font-medium text-slate-800 dark:text-slate-200">{n0(kcal)} kcal</span> now</>}
        </p>

        <MealPicker meal={meal} setMeal={setMeal} />
        {legacyMeal && !meal && (
          <p className="-mt-2 text-xs text-slate-500 dark:text-slate-400">
            Logged under {MEAL_LABEL[legacyMeal]}, which is no longer offered. Pick a time of day to move it.
          </p>
        )}

        <ServingsInput
          value={servings}
          onChange={(n) => { setServings(n); setChallenge(null); }}
          disabled={saving}
        />

        {entry.color === "none" ? (
          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
            <ColorMark color="none" size={26} />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              No color: water, plain tea and coffee, and seasonings are not
              counted as green, yellow or red.
            </p>
          </div>
        ) : (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Choose a color for this food
              </span>
              <ColorWordHelp foodGuideUrl={foodGuideUrl} />
            </div>
            <ColorPicker
              value={color === "none" ? null : color}
              onChange={(c) => { setColor(c); setChallenge(null); }}
              disabled={saving}
            />
          </div>
        )}

        {challenge && color !== "none" && (
          <ColorCheck
            challenge={challenge}
            guess={color}
            saving={saving}
            onKeep={() => save(color, true)}
            onChange={() => save(challenge.auto, true)}
          />
        )}

        {confirmDelete ? (
          <div className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 sm:flex-row sm:items-center dark:border-rose-900 dark:bg-rose-950">
            <p className="flex-1 text-sm text-rose-900 dark:text-rose-100">Delete {entry.name} from the log?</p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setConfirmDelete(false)} disabled={saving}>Cancel</Button>
              <Button
                size="sm"
                variant="danger"
                loading={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onDelete();
                    onClose();
                  } catch (e) {
                    setError((e as Error).message);
                    setSaving(false);
                  }
                }}
              >
                Delete
              </Button>
            </div>
          </div>
        ) : !challenge && (
          <div className="flex gap-2">
            <Button variant="danger" onClick={() => setConfirmDelete(true)} disabled={saving}>
              Delete
            </Button>
            <Button variant="primary" full loading={saving} onClick={() => save(color)}>
              Save changes
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
