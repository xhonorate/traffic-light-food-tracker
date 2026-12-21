import { useCallback, useEffect, useRef, useState } from "react";
import { refreshGoals } from "./data";
import { GOAL_SOURCE } from "./types";

/** A page left open this long pulls goals again when it comes back into view. */
const RECHECK_AFTER_MS = 5 * 60_000;

/**
 * Keep these families' goals in step with Quest while a page is open. Goals
 * are pulled when the page opens, when the set of families changes, and when
 * the tab comes back into view after a while (a family's phone can sit on the
 * logger for days). The fresh copy arrives through the family subscription,
 * so this returns only how the pull is going.
 *
 * `failed` means the server could not be asked at all. A person Quest could
 * not answer for is marked on their own record instead (`status: "failed"`).
 */
export function useGoalSync(familyIds: string[]): {
  syncing: boolean;
  failed: boolean;
  /** Ask Quest again now, skipping the server's one-minute cache. */
  refresh: () => Promise<void>;
} {
  // A string, so a new array holding the same families does not pull again:
  // every pull rewrites the family records, which re-renders their lists.
  const key = [...familyIds].sort().join(",");
  const [state, setState] = useState({ syncing: false, failed: false });
  const lastRun = useRef(0);
  const runId = useRef(0);

  const run = useCallback(async (force: boolean) => {
    if (GOAL_SOURCE !== "quest" || !key) return;
    const mine = ++runId.current;
    lastRun.current = Date.now();
    setState({ syncing: true, failed: false });
    let failed = false;
    try {
      await refreshGoals(key.split(","), force);
    } catch (e) {
      console.warn("Could not refresh goals from Quest", e);
      failed = true;
    }
    if (runId.current === mine) setState({ syncing: false, failed });
  }, [key]);

  useEffect(() => {
    void run(false);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRun.current > RECHECK_AFTER_MS) {
        void run(false);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [run]);

  const refresh = useCallback(() => run(true), [run]);
  return { ...state, refresh };
}
