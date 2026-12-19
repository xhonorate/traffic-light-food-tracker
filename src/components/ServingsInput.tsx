import { useEffect, useId, useState } from "react";
import { formatServings } from "../lib/format";
import { MAX_SERVINGS, MIN_STEP_SERVINGS, parseServings, stepServings } from "../lib/servings";
import { cx } from "./ui";

/**
 * How many servings: a number box between − and + buttons. The buttons step
 * by halves, and below one serving by halving (see lib/servings.ts); any
 * amount up to the database's limit can also be typed.
 */
export default function ServingsInput({
  value,
  onChange,
  disabled,
  label = "How many servings?",
}: {
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  const id = useId();
  // The box keeps what is being typed ("1." on the way to "1.5"); only a
  // valid amount reaches the parent. A button press rewrites it.
  const [text, setText] = useState(formatServings(value));
  useEffect(() => {
    setText((t) => (parseServings(t) === value ? t : formatServings(value)));
  }, [value]);

  const invalid = parseServings(text) === null;
  const step = (dir: 1 | -1) => onChange(stepServings(value, dir));

  const btn =
    "tap grid size-11 shrink-0 place-items-center rounded-xl border border-slate-300 bg-white text-slate-700 " +
    "hover:border-slate-400 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200";

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={btn}
          onClick={() => step(-1)}
          disabled={disabled || value <= MIN_STEP_SERVINGS}
          aria-label="Fewer servings"
        >
          <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="M4.5 10h11" strokeLinecap="round" />
          </svg>
        </button>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseServings(e.target.value);
            if (v !== null) onChange(v);
          }}
          onBlur={() => setText(formatServings(value))}
          className={cx(
            "h-11 w-24 rounded-xl border bg-white px-3 text-center text-lg font-semibold tabular-nums text-slate-900",
            "focus:outline-none focus:ring-2 dark:bg-slate-900 dark:text-slate-100",
            invalid
              ? "border-rose-400 focus:ring-rose-300 dark:border-rose-700"
              : "border-slate-300 focus:border-brand-500 focus:ring-brand-200 dark:border-slate-700 dark:focus:ring-brand-900",
          )}
        />
        <button
          type="button"
          className={btn}
          onClick={() => step(1)}
          disabled={disabled || value >= MAX_SERVINGS}
          aria-label="More servings"
        >
          <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {invalid && (
        <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
          Enter an amount between 0 and {MAX_SERVINGS}.
        </p>
      )}
    </div>
  );
}
