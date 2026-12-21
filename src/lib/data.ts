import {
  addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, onSnapshot, orderBy,
  query, setDoc, updateDoc, where, limit as qLimit, type DocumentSnapshot,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "./firebase";
import type {
  AppConfig, EntryColor, FamilyDoc, FoodFacts, HiddenFood, LogEntry, MemberGoals, MemberId,
  QuestGoals, QuickFood, RuleSet, UserDoc,
} from "./types";
import { DEFAULT_APP_CONFIG } from "./types";
import { DEFAULT_RULE_SET, normaliseRuleSet } from "./defaultRules";

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const RULES_DOC = doc(db, "config", "rules");

/** Live-subscribe to the rule set. Falls back to the built-in defaults until
 *  an admin has saved anything, so the app classifies correctly from day one.
 *  A document still holding the retired rule list reads as the defaults too,
 *  until an admin saves or resets. */
export function subscribeRules(cb: (rules: RuleSet) => void, onError?: (e: Error) => void) {
  return onSnapshot(
    RULES_DOC,
    (snap) => cb(snap.exists() ? normaliseRuleSet(snap.data()) : DEFAULT_RULE_SET),
    (e) => { onError?.(e); cb(DEFAULT_RULE_SET); },
  );
}

/** Replaces the whole document, so a retired rule list is never merged into
 *  the table. */
export async function saveRules(rules: RuleSet, uid: string): Promise<void> {
  await setDoc(RULES_DOC, { version: 2, groups: rules.groups, updatedAt: Date.now(), updatedBy: uid });
}

export async function resetRules(uid: string): Promise<void> {
  await saveRules(DEFAULT_RULE_SET, uid);
}

// ---------------------------------------------------------------------------
// Hidden foods: USDA results an admin has removed from search for everyone.
// The searchFoods function reads the same document and filters them out.
// ---------------------------------------------------------------------------

const HIDDEN_DOC = doc(db, "config", "hiddenFoods");

/** Hidden foods keyed by USDA fdcId. */
export function subscribeHiddenFoods(
  cb: (items: Record<string, HiddenFood>) => void, onError?: (e: Error) => void,
) {
  return onSnapshot(
    HIDDEN_DOC,
    (snap) => cb(((snap.data()?.items ?? {}) as Record<string, HiddenFood>)),
    (e) => onError?.(e),
  );
}

export async function hideFood(fdcId: string, food: { name: string; brand: string }, uid: string): Promise<void> {
  const item: HiddenFood = { name: food.name, brand: food.brand, hiddenAt: Date.now(), hiddenBy: uid };
  await setDoc(HIDDEN_DOC, { items: { [fdcId]: item } }, { merge: true });
}

export async function unhideFood(fdcId: string): Promise<void> {
  await updateDoc(HIDDEN_DOC, { [`items.${fdcId}`]: deleteField() });
}

// ---------------------------------------------------------------------------
// App config
// ---------------------------------------------------------------------------

const APP_DOC = doc(db, "config", "app");

export function subscribeAppConfig(cb: (cfg: AppConfig) => void, onError?: (e: Error) => void) {
  return onSnapshot(
    APP_DOC,
    (snap) => cb(snap.exists() ? { ...DEFAULT_APP_CONFIG, ...(snap.data() as AppConfig) } : DEFAULT_APP_CONFIG),
    (e) => { onError?.(e); cb(DEFAULT_APP_CONFIG); },
  );
}

export async function saveAppConfig(cfg: AppConfig): Promise<void> {
  await setDoc(APP_DOC, cfg, { merge: true });
}

// ---------------------------------------------------------------------------
// Users (admins and coaches)
// ---------------------------------------------------------------------------

export function subscribeUsers(cb: (users: UserDoc[]) => void, onError?: (e: Error) => void) {
  return onSnapshot(
    query(collection(db, "users"), orderBy("createdAt", "desc")),
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as UserDoc), uid: d.id }))),
    (e) => onError?.(e),
  );
}

export function subscribeCoaches(cb: (users: UserDoc[]) => void, onError?: (e: Error) => void) {
  return onSnapshot(
    query(collection(db, "users"), where("role", "==", "coach")),
    (snap) => cb(
      snap.docs
        .map((d) => ({ ...(d.data() as UserDoc), uid: d.id }))
        .sort((a, b) => b.createdAt - a.createdAt),
    ),
    (e) => onError?.(e),
  );
}

export const createCoach = httpsCallable<
  { email: string; name: string; role: "coach" | "admin"; syncId?: string },
  { uid: string; email: string }
>(functions, "createCoach");

export const deleteCoach = httpsCallable<{ uid: string }, { ok: true }>(functions, "deleteCoach");

/** The invite (password setup) link itself, for an admin to send by hand.
 *  Only for accounts that have never signed in. */
export const createInviteLink = httpsCallable<
  { uid: string },
  { email: string; link: string }
>(functions, "createInviteLink");

/** Stamp a staff sign-in. Fire-and-forget: never block the UI on it. */
export const recordLogin = httpsCallable<Record<string, never>, { ok: true }>(functions, "recordLogin");

export async function updateUser(uid: string, patch: Partial<UserDoc>): Promise<void> {
  await updateDoc(doc(db, "users", uid), patch as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// Families
// ---------------------------------------------------------------------------

/**
 * Read a family document.
 *
 * LEGACY coachId: a family saved before it could have several coaches holds
 * a single `coachId` instead of `coachIds`, until its coaches are next
 * changed. Both read as `coachIds` here, so nothing else needs to know.
 */
function toFamily(snap: DocumentSnapshot): FamilyDoc {
  const { coachId, ...data } = snap.data() as Omit<FamilyDoc, "id"> & { coachId?: string };
  return {
    ...data,
    id: snap.id,
    coachIds: Array.isArray(data.coachIds) ? data.coachIds : coachId ? [coachId] : [],
  };
}

/**
 * Live-subscribe to families: every family, or with `coachId` only the ones
 * that coach is on. A family shared between coaches shows up for each.
 */
export function subscribeFamilies(
  cb: (families: FamilyDoc[]) => void,
  opts: { coachId?: string } = {},
  onError?: (e: Error) => void,
) {
  const base = collection(db, "families");
  // LEGACY coachId: the first query finds this coach's families that were
  // saved before `coachIds` existed. Drop it once none are left.
  const queries = opts.coachId
    ? [
        query(base, where("coachId", "==", opts.coachId)),
        query(base, where("coachIds", "array-contains", opts.coachId)),
      ]
    : [query(base)];

  // One result per query, merged once every query has answered so the list
  // never shows half its families. A later query's copy of a family wins.
  const results: (FamilyDoc[] | null)[] = queries.map(() => null);
  const emit = () => {
    if (results.some((r) => r === null)) return;
    const byId = new Map(results.flatMap((r) => r ?? []).map((f) => [f.id, f]));
    cb([...byId.values()].sort((a, b) => b.createdAt - a.createdAt));
  };
  const stops = queries.map((q, i) => onSnapshot(
    q,
    (snap) => {
      results[i] = snap.docs.map(toFamily);
      emit();
    },
    (e) => onError?.(e),
  ));
  return () => stops.forEach((stop) => stop());
}

export function subscribeFamily(
  familyId: string,
  cb: (family: FamilyDoc | null) => void,
  onError?: (e: Error) => void,
) {
  return onSnapshot(
    doc(db, "families", familyId),
    (snap) => cb(snap.exists() ? toFamily(snap) : null),
    (e) => onError?.(e),
  );
}

export async function getFamily(familyId: string): Promise<FamilyDoc | null> {
  const snap = await getDoc(doc(db, "families", familyId));
  return snap.exists() ? toFamily(snap) : null;
}

export const createFamily = httpsCallable<
  {
    label: string;
    /** Honoured for administrators only; a coach's new family is their own. */
    coachIds?: string[];
    /** `goals` may be left out, as it is while goals come from Quest; the
     *  server then stores its defaults, which nothing reads. */
    parent: { name: string; goals?: MemberGoals; syncId: string };
    child: { name: string; goals?: MemberGoals; syncId: string };
  },
  { familyId: string; code: string }
>(functions, "createFamily");

/** Link a coach or family member to a Sync ID (admin only). Server-side so
 *  uniqueness is checked and the old ID released in one transaction. */
export const setSyncId = httpsCallable<
  {
    syncId: string;
    target:
      | { kind: "staff"; uid: string }
      | { kind: "member"; familyId: string; memberId: MemberId };
  },
  { ok: true }
>(functions, "setSyncId");

/** Choose which coaches a family belongs to (admin only): share it with a
 *  second coach, take one off, or move it. An empty list leaves it
 *  unassigned. */
export const setFamilyCoaches = httpsCallable<
  { familyId: string; coachIds: string[] },
  { ok: true }
>(functions, "setFamilyCoaches");

export const deleteFamily = httpsCallable<{ familyId: string }, { ok: true }>(functions, "deleteFamily");

export const regenerateCode = httpsCallable<{ familyId: string }, { code: string }>(functions, "regenerateCode");

export async function updateFamily(familyId: string, patch: Partial<FamilyDoc>): Promise<void> {
  await updateDoc(doc(db, "families", familyId), patch as Record<string, unknown>);
}

/** Save the editable parts of a family. Written field by field so the
 *  members' Sync IDs, which only the server may change, are left alone.
 *  Goals are written only when given: while they come from Quest the form
 *  leaves them out, and whatever is stored stays as it is. */
export async function saveFamilyDetails(
  familyId: string,
  v: { label: string; parent: { name: string; goals?: MemberGoals }; child: { name: string; goals?: MemberGoals } },
): Promise<void> {
  await updateDoc(doc(db, "families", familyId), {
    label: v.label,
    "members.parent.name": v.parent.name,
    "members.child.name": v.child.name,
    ...(v.parent.goals ? { "members.parent.goals": v.parent.goals } : {}),
    ...(v.child.goals ? { "members.child.goals": v.child.goals } : {}),
  });
}

// ---------------------------------------------------------------------------
// Goals from Quest
//
// Quest is the source of truth for goals. `syncGoals` asks it for each
// person's goal history and stores the answer on the family record
// (`questGoals`), where the family subscriptions above pick it up.
// ---------------------------------------------------------------------------

/** What `syncGoals` returns: the copy now stored for each linked person. */
export type SyncedGoals = Record<string, Partial<Record<MemberId, QuestGoals>>>;

const syncGoals = httpsCallable<
  { familyIds: string[]; force?: boolean },
  { families: SyncedGoals }
>(functions, "syncGoals");

/** The server takes this many families at a time (MAX_SYNC_FAMILIES). */
const SYNC_BATCH = 25;

/**
 * Pull goal histories from Quest for these families. The server skips anyone
 * checked in the last minute unless `force` is set. Throws if the server
 * could not be reached at all; a person Quest could not answer for comes back
 * with `status: "failed"` and their last good history.
 */
export async function refreshGoals(familyIds: string[], force = false): Promise<SyncedGoals> {
  const out: SyncedGoals = {};
  for (let i = 0; i < familyIds.length; i += SYNC_BATCH) {
    const { data } = await syncGoals({ familyIds: familyIds.slice(i, i + SYNC_BATCH), force });
    Object.assign(out, data.families);
  }
  return out;
}

/** Write one member's daily goals. Coaches own this; families cannot change it. */
export async function setMemberGoals(
  familyId: string, memberId: MemberId, goals: MemberGoals,
): Promise<void> {
  await updateDoc(doc(db, "families", familyId), { [`members.${memberId}.goals`]: goals });
}

export async function setMemberName(
  familyId: string, memberId: MemberId, name: string,
): Promise<void> {
  await updateDoc(doc(db, "families", familyId), { [`members.${memberId}.name`]: name });
}

/** Stamp activity so coaches can see who is actually using the app. */
export async function touchFamily(familyId: string): Promise<void> {
  try {
    await updateDoc(doc(db, "families", familyId), { lastActiveAt: Date.now() });
  } catch {
    // Non-critical; never block logging on this.
  }
}

// ---------------------------------------------------------------------------
// Log entries
// ---------------------------------------------------------------------------

function entriesCol(familyId: string) {
  return collection(db, "families", familyId, "entries");
}

/** Entries for one member across an inclusive date range (`YYYY-MM-DD`). */
export function subscribeEntries(
  familyId: string,
  memberId: MemberId,
  fromDate: string,
  toDate: string,
  cb: (entries: LogEntry[]) => void,
  onError?: (e: Error) => void,
) {
  const q = query(
    entriesCol(familyId),
    where("memberId", "==", memberId),
    where("date", ">=", fromDate),
    where("date", "<=", toDate),
  );
  return onSnapshot(
    q,
    (snap) => cb(
      snap.docs
        .map((d) => ({ ...(d.data() as LogEntry), id: d.id }))
        .sort((a, b) => a.createdAt - b.createdAt),
    ),
    (e) => onError?.(e),
  );
}

/** All entries for a family in a range, both members -- used for exports. */
export async function fetchEntriesRange(
  familyId: string, fromDate: string, toDate: string,
): Promise<LogEntry[]> {
  const snap = await getDocs(query(
    entriesCol(familyId),
    where("date", ">=", fromDate),
    where("date", "<=", toDate),
  ));
  return snap.docs
    .map((d) => ({ ...(d.data() as LogEntry), id: d.id }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
}

export async function addEntry(
  familyId: string, entry: Omit<LogEntry, "id">,
): Promise<string> {
  const ref = await addDoc(entriesCol(familyId), entry);
  void touchFamily(familyId);
  return ref.id;
}

export async function deleteEntry(familyId: string, entryId: string): Promise<void> {
  await deleteDoc(doc(db, "families", familyId, "entries", entryId));
}

export async function updateEntry(
  familyId: string, entryId: string, patch: Partial<LogEntry>,
): Promise<void> {
  await updateDoc(doc(db, "families", familyId, "entries", entryId), patch as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// Quick-add foods
// ---------------------------------------------------------------------------

function quickCol(familyId: string) {
  return collection(db, "families", familyId, "quickFoods");
}

export function subscribeQuickFoods(
  familyId: string,
  cb: (foods: QuickFood[]) => void,
  onError?: (e: Error) => void,
) {
  return onSnapshot(
    query(quickCol(familyId), orderBy("useCount", "desc"), qLimit(12)),
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as QuickFood), id: d.id }))),
    (e) => onError?.(e),
  );
}

/** A stable id per food so repeat logs increment one counter. */
export function quickId(facts: Pick<FoodFacts, "name" | "brand" | "code">): string {
  const raw = `${facts.name}|${facts.brand}|${facts.code}`.toLowerCase();
  return raw.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "food";
}

/** Record that a food was logged, so it can surface as a quick-add, along
 *  with the color this person chose for it. */
export async function bumpQuickFood(
  familyId: string, memberId: MemberId, facts: FoodFacts, color: EntryColor,
): Promise<void> {
  const id = quickId(facts);
  const ref = doc(db, "families", familyId, "quickFoods", id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        useCount: ((snap.data() as QuickFood).useCount ?? 0) + 1,
        lastUsedAt: Date.now(),
        [`lastColor.${memberId}`]: color,
      });
    } else {
      await setDoc(ref, {
        memberId, name: facts.name, brand: facts.brand,
        useCount: 1, lastUsedAt: Date.now(), facts,
        lastColor: { [memberId]: color },
      });
    }
  } catch {
    // Quick-add is a convenience; never fail a log over it.
  }
}

/** The color this person last chose for a food, if they have logged it
 *  before. Any food, not only the dozen shown as quick-adds. */
export async function lastColorFor(
  familyId: string, memberId: MemberId, facts: Pick<FoodFacts, "name" | "brand" | "code">,
): Promise<EntryColor | null> {
  try {
    const snap = await getDoc(doc(db, "families", familyId, "quickFoods", quickId(facts)));
    return (snap.data() as QuickFood | undefined)?.lastColor?.[memberId] ?? null;
  } catch {
    return null;
  }
}

/** After an edit changes a logged food's color, remember the new one. Only
 *  touches a quick-add that already exists. */
export async function setLastColor(
  familyId: string, memberId: MemberId, facts: Pick<FoodFacts, "name" | "brand" | "code">, color: EntryColor,
): Promise<void> {
  try {
    await updateDoc(doc(db, "families", familyId, "quickFoods", quickId(facts)), {
      [`lastColor.${memberId}`]: color,
    });
  } catch {
    // No quick-add for this food, or offline: nothing to remember it on.
  }
}

export async function removeQuickFood(familyId: string, id: string): Promise<void> {
  await deleteDoc(doc(db, "families", familyId, "quickFoods", id));
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

/** One-time claim of the first admin account. Server refuses once an admin
 *  exists, so this cannot be used to escalate later. */
export const claimFirstAdmin = httpsCallable<{ name: string }, { ok: true }>(functions, "claimFirstAdmin");
