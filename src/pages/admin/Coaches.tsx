import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import {
  createCoach,
  createInviteLink,
  deleteCoach,
  setSyncId,
  subscribeFamilies,
  subscribeUsers,
  updateUser,
} from "../../lib/data";
import { formatDateTime } from "../../lib/dates";
import { initials, pluralize } from "../../lib/format";
import type { FamilyDoc, UserDoc } from "../../lib/types";
import { Layout } from "../../components/Layout";
import { ADMIN_NAV } from "../../components/navs";
import { AcademicCapIcon } from "@heroicons/react/24/outline";
import {
  Badge,
  Banner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  Skeleton,
  Toast,
  cx,
} from "../../components/ui";

/** Hidden until 3C rosters coaches through the API: nothing reads a coach's
 *  Sync ID today, so asking for one is an extra manual step. Family member
 *  Sync IDs are unaffected. */
const SHOW_STAFF_SYNC_IDS = false;

export default function Coaches() {
  const { user, impersonate, sendReset } = useAuth();
  const navigate = useNavigate();

  const [users, setUsers] = useState<UserDoc[] | null>(null);
  const [families, setFamilies] = useState<FamilyDoc[]>([]);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<UserDoc | null>(null);
  const [linking, setLinking] = useState<UserDoc | null>(null);
  const [inviteLink, setInviteLink] = useState<{ account: UserDoc; link: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeUsers(setUsers, (e) => {
        setError(e.message);
        setUsers([]);
      }),
    [],
  );
  useEffect(
    () => subscribeFamilies(setFamilies, {}, (e) => setError(e.message)),
    [],
  );

  const familiesFor = (uid: string) =>
    families.filter((f) => f.coachIds.includes(uid)).length;

  return (
    <Layout nav={ADMIN_NAV} title="Coaches and administrators">
      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}

      <div className="mb-4 flex justify-end">
        <Button variant="primary" onClick={() => setAdding(true)}>
          <svg
            viewBox="0 0 20 20"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
          </svg>
          Add coach
        </Button>
      </div>

      <Card>
        <CardHeader
          title="Accounts"
          subtitle="Coaches receive an email to set their own password"
        />

        {users === null ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : users.length === 0 ? (
          <EmptyState
            icon={<AcademicCapIcon className="size-6" />}
            title="No accounts yet"
            body="Add a coach to get started."
            action={
              <Button variant="primary" onClick={() => setAdding(true)}>
                Add coach
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {users.map((u) => {
              const isSelf = u.uid === user?.uid;
              const count = familiesFor(u.uid);
              return (
                <li
                  key={u.uid}
                  className="flex flex-wrap items-center gap-3 px-4 py-3"
                >
                  <span
                    aria-hidden="true"
                    className={cx(
                      "grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold",
                      u.role === "admin"
                        ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"
                        : "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200",
                    )}
                  >
                    {initials(u.name || u.email)}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {u.name || u.email}
                      </span>
                      {u.role === "admin" && <Badge tone="brand">Admin</Badge>}
                      {u.disabled && <Badge tone="warn">Disabled</Badge>}
                      {SHOW_STAFF_SYNC_IDS && u.role === "coach" && !u.syncId && (
                        <Badge tone="warn">Missing Sync ID</Badge>
                      )}
                      {isSelf && <Badge>You</Badge>}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                      {u.email}
                      {SHOW_STAFF_SYNC_IDS && u.syncId && (
                        <>
                          {" · Sync ID "}
                          <span className="font-mono">{u.syncId}</span>
                        </>
                      )}
                      {u.role === "coach" &&
                        ` · ${count} ${pluralize(count, "family", "families")}`}
                      {u.lastLoginAt
                        ? ` · last in ${formatDateTime(u.lastLoginAt)}`
                        : " · has not signed in yet"}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {u.role === "coach" && (
                      <Button
                        size="sm"
                        disabled={busy || u.disabled}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await impersonate({ type: "coach", id: u.uid });
                            navigate("/coach", { replace: true });
                          } catch (e) {
                            setError((e as Error).message);
                            setBusy(false);
                          }
                        }}
                      >
                        Open as coach
                      </Button>
                    )}
                    {SHOW_STAFF_SYNC_IDS && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => setLinking(u)}
                      >
                        {u.syncId ? "Change Sync ID" : "Set Sync ID"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await sendReset(u.email);
                          setToast(`Password setup email sent to ${u.email}`);
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Resend invite
                    </Button>
                    {/* For when the email never arrives: the admin sends the
                        link from their own address. Never-signed-in only. */}
                    {!isSelf && !u.lastLoginAt && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const { data } = await createInviteLink({ uid: u.uid });
                            setInviteLink({ account: u, link: data.link });
                          } catch (e) {
                            setError((e as Error).message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Get invite link
                      </Button>
                    )}
                    {!isSelf && (
                      <>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await updateUser(u.uid, {
                                disabled: !u.disabled,
                              });
                              setToast(
                                u.disabled
                                  ? "Account enabled"
                                  : "Account disabled",
                              );
                            } catch (e) {
                              setError((e as Error).message);
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          {u.disabled ? "Enable" : "Disable"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 dark:text-rose-400"
                          onClick={() => setDeleting(u)}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {adding && (
        <AddCoachModal
          onClose={() => setAdding(false)}
          onDone={(msg) => setToast(msg)}
          sendInvite={sendReset}
        />
      )}

      {linking && (
        <SyncIdModal
          account={linking}
          onClose={() => setLinking(null)}
          onDone={(msg) => setToast(msg)}
        />
      )}

      {inviteLink && (
        <InviteLinkModal
          account={inviteLink.account}
          link={inviteLink.link}
          onClose={() => setInviteLink(null)}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        loading={busy}
        title="Delete this account?"
        requirePhrase={deleting?.email}
        confirmLabel="Delete account"
        body={
          <>
            <p>
              <strong>{deleting?.name || deleting?.email}</strong> will lose
              access immediately.
            </p>
            {deleting && familiesFor(deleting.uid) > 0 && (
              <p className="mt-2 rounded-lg bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                Their {familiesFor(deleting.uid)}{" "}
                {pluralize(familiesFor(deleting.uid), "family", "families")}{" "}
                will be kept. Any with no other coach will show as{" "}
                <strong>No coach</strong> on the Families page, where you can
                give them a new one with <strong>Edit</strong>.
              </p>
            )}
          </>
        }
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true);
          try {
            await deleteCoach({ uid: deleting.uid });
            setToast("Account deleted");
            setDeleting(null);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      />

      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </Layout>
  );
}

function AddCoachModal({
  onClose,
  onDone,
  sendInvite,
}: {
  onClose: () => void;
  onDone: (msg: string) => void;
  /** Firebase Auth's own password-reset email doubles as the invite, so no
   *  third-party mail service is needed. */
  sendInvite: (email: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"coach" | "admin">("coach");
  const [syncId, setSyncIdValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invalid = !name.trim() || !/^\S+@\S+\.\S+$/.test(email.trim());

  return (
    <Modal
      open
      onClose={onClose}
      title="Add an account"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={invalid}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const address = email.trim().toLowerCase();
              try {
                await createCoach({
                  name: name.trim(),
                  email: address,
                  role,
                  syncId: syncId.trim() || undefined,
                });
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
                return;
              }
              // The account exists now; a failure to send must not read as a
              // failure to create, or an admin will try again and hit
              // "already exists".
              try {
                await sendInvite(address);
                onDone(`Invite sent to ${address}`);
              } catch {
                onDone(
                  `Account created, but the invite email to ${address} failed. Use "Resend invite".`,
                );
              }
              onClose();
            }}
          >
            Send invite
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Banner tone="error">{error}</Banner>}

        <Field label="Name" required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Alex Rivera"
          />
        </Field>

        <Field
          label="Email"
          required
          hint="They will get a link to choose their own password"
        >
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="alex@example.org"
          />
        </Field>

        {SHOW_STAFF_SYNC_IDS && (
          <Field
            label="Sync ID"
            hint="Optional. From the external platform. The only field used to link this person across systems."
          >
            <Input
              value={syncId}
              onChange={(e) => setSyncIdValue(e.target.value)}
              placeholder="e.g. 1234abcd"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
          </Field>
        )}

        <div>
          <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
            Role
          </span>
          <div className="grid gap-2">
            {[
              {
                v: "coach" as const,
                t: "Coach",
                d: "Manages their own families, sets goals, exports their data",
              },
              {
                v: "admin" as const,
                t: "Administrator",
                d: "Everything a coach can do, plus managing coaches and the color rules",
              },
            ].map((o) => (
              <button
                key={o.v}
                onClick={() => setRole(o.v)}
                className={cx(
                  "tap rounded-xl border-2 px-3 py-2.5 text-left transition-colors",
                  role === o.v
                    ? "border-brand-600 bg-brand-50 dark:bg-brand-950"
                    : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900",
                )}
              >
                <span className="block font-medium text-slate-900 dark:text-slate-100">
                  {o.t}
                </span>
                <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
                  {o.d}
                </span>
              </button>
            ))}
          </div>
        </div>

        <Banner tone="info">
          No password is set here. They receive an email with a secure link to
          create their own.
        </Banner>
      </div>
    </Modal>
  );
}

/** Show an invite link with a ready-to-send message, for an admin to email
 *  from their own address when Firebase's email is being blocked. */
function InviteLinkModal({
  account,
  link,
  onClose,
}: {
  account: UserDoc;
  link: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<"link" | "message" | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const firstName = (account.name || "").trim().split(/\s+/)[0];
  const access = account.role === "admin" ? "administrator" : "coach";
  const message = [
    firstName ? `Hi ${firstName},` : "Hi,",
    "",
    `You have been given ${access} access to Traffic Light Food Tracker. ` +
      "Use this link to choose your password:",
    "",
    link,
    "",
    "The link works for one hour. If it has expired, reply and I will send a new one.",
    "",
    `After that, sign in at ${window.location.origin} with ${account.email}.`,
  ].join("\n");

  const copy = async (which: "link" | "message") => {
    try {
      await navigator.clipboard.writeText(which === "link" ? link : message);
      setCopied(which);
      setCopyFailed(false);
    } catch {
      // Clipboard can be blocked (permissions, older browsers): the text is
      // in the boxes below to select by hand.
      setCopyFailed(true);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Invite link for ${account.name || account.email}`}
      footer={
        <>
          <Button onClick={() => copy("link")}>
            {copied === "link" ? "Link copied" : "Copy link only"}
          </Button>
          <Button variant="primary" onClick={() => copy("message")}>
            {copied === "message" ? "Message copied" : "Copy message"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Banner tone="warn">
          Send this from your own email to <strong>{account.email}</strong>.
          It expires in <strong>1 hour</strong> and lets whoever opens it set
          this account's password, so send it to them only.
        </Banner>
        {copyFailed && (
          <Banner tone="error">
            Your browser blocked copying. Select the text below and copy it by hand.
          </Banner>
        )}
        <Field label="Message">
          <textarea
            readOnly
            value={message}
            rows={11}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </Field>
      </div>
    </Modal>
  );
}

/** Link an existing account to its Sync ID, or correct a mistyped one. */
function SyncIdModal({
  account,
  onClose,
  onDone,
}: {
  account: UserDoc;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [value, setValue] = useState(account.syncId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = value.trim();

  return (
    <Modal
      open
      onClose={onClose}
      title={account.syncId ? "Change Sync ID" : "Set Sync ID"}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!next || next === account.syncId}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await setSyncId({
                  syncId: next,
                  target: { kind: "staff", uid: account.uid },
                });
                onDone(`Sync ID saved for ${account.name || account.email}`);
                onClose();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Banner tone="error">{error}</Banner>}
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {account.name || account.email}
        </p>
        <Field
          label="Sync ID"
          required
          hint="Must match the external platform exactly. Each Sync ID can belong to one person only."
        >
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. 1234abcd"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </Field>
      </div>
    </Modal>
  );
}
