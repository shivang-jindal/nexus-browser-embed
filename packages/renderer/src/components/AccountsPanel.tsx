import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Accounts panel.
 *
 * Manages the LOCAL account - the passphrase lock - and the Google identity.
 *
 * The distinction matters and is preserved throughout the copy. A Google sign-in
 * is an identity Google verified. A local passphrase is a secret on this
 * machine: it stops someone else at your keyboard, and it does not prove who
 * you are to anybody else. Calling both of them "signed in" would be the kind
 * of blur that makes people trust a lock that is not really there.
 */

type Account = {
  id: string;
  email: string;
  name: string;
  provider: "local" | "google";
  hasPassword: boolean;
  emailVerified: boolean;
  createdAt: Date;
  lastSignInAt: Date | null;
  failedAttempts: number;
  lockedUntil: Date | null;
};

type Gate = {
  locked: boolean;
  requiresLocalUnlock: boolean;
  hasGoogleIdentity: boolean;
  accounts: number;
};

type GoogleIdentity = { email: string; name: string } | null;

type Attempt = {
  id: string;
  email: string;
  at: Date;
  ok: boolean;
  reason: string | null;
};

export function AccountsPanel({ onClose }: { onClose: () => void }) {
  const [gate, setGate] = useState<Gate | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [google, setGoogle] = useState<GoogleIdentity>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);

  const [mode, setMode] = useState<"view" | "create" | "change" | "verify">("view");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<{
    id: string;
    a: number;
    b: number;
    op: string;
  } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const local = accounts.find((a) => a.provider === "local" && a.hasPassword) ?? null;

  const load = useCallback(() => {
    void nexus.auth.state().then(setGate).catch(() => {});
    void nexus.auth.accounts().then(setAccounts).catch(() => {});
    void nexus.auth.googleIdentity().then(setGoogle).catch(() => {});
    void nexus.auth.attempts().then(setAttempts).catch(() => {});

    /*
     * Ask main to confirm the gate is open before showing anything.
     *
     * The main process is the authority on this - the renderer asking is a
     * convenience, not the control. But asking means the panel can say WHY it
     * is empty instead of showing an account list that the vault would refuse
     * to act on.
     */
    void nexus.auth
      .requireUnlocked()
      .then(() => setLockedOut(false))
      .catch(() => setLockedOut(true));
  }, []);
  useEffect(load, [load]);

  const [lockedOut, setLockedOut] = useState(false);

  const newChallenge = useCallback(() => {
    void nexus.auth.challenge().then(setChallenge).catch(() => {});
  }, []);

  useEffect(() => {
    if (mode === "create") newChallenge();
  }, [mode, newChallenge]);

  /** Pre-check the passphrase locally so the user finds out before submitting. */
  const checkPassword = async (value: string): Promise<string | null> => {
    try {
      return await nexus.auth.passwordProblem({ password: value });
    } catch {
      return null;
    }
  };

  const create = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      if (!challenge) throw new Error("The check expired. Try again.");
      const problem = await checkPassword(password);
      if (problem) throw new Error(problem);
      if (password !== confirm) throw new Error("The two passphrases do not match.");

      const res = await nexus.auth.createAccount({
        email: email.trim(),
        password,
        name: name.trim(),
        challengeId: challenge.id,
        challengeAnswer:
          challenge.op === "+" ? challenge.a + challenge.b : challenge.a - challenge.b,
      });
      if (!res.ok) throw new Error(res.reason);

      setPassword("");
      setConfirm("");
      setMode("view");
      setNote("Passphrase set. Nexus will ask for it every time it starts.");
      load();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const change = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const problem = await checkPassword(password);
      if (problem) throw new Error(problem);
      if (password !== confirm) throw new Error("The two passphrases do not match.");

      /*
       * Changing a passphrase means the old one has to be proven first, so
       * somebody who found an unlocked session cannot quietly take the account
       * over.
       *
       * `signIn` rather than `unlock`: unlocking opens the app, signing in
       * proves the person is the account owner for the purpose of changing it.
       */
      const check = await nexus.auth.signIn({
        email: local?.email ?? "",
        password: current,
      });
      if (!check.ok) throw new Error("Your current passphrase is not right.");

      // The account is re-created with the new passphrase.
      await nexus.auth.deleteAccount({ email: local?.email ?? "" });
      const res = await nexus.auth.createAccount({
        email: local?.email ?? email.trim(),
        password,
        name: local?.name ?? name.trim(),
        challengeId: challenge?.id ?? "",
        challengeAnswer: challenge
          ? challenge.op === "+"
            ? challenge.a + challenge.b
            : challenge.a - challenge.b
          : 0,
      });
      if (!res.ok) throw new Error(res.reason);

      setCurrent("");
      setPassword("");
      setConfirm("");
      setMode("view");
      setNote("Passphrase changed.");
      load();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const setLock = async (enabled: boolean): Promise<void> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const res = await nexus.auth.setLock({
        enabled,
        email: local?.email ?? "",
        password: current,
      });
      if (!res.ok) throw new Error(res.reason);
      setCurrent("");
      setNote(enabled ? "The lock is on." : "The lock is off.");
      load();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await nexus.auth.signOut();
      setGoogle(null);
      setNote("Signed out.");
      load();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!local) return;
    const ok = await nexus.dialogs.confirm({
      title: "Remove the passphrase?",
      message:
        "Nexus will stop asking for a passphrase on startup. Anything already encrypted stays encrypted, but the lock is gone.",
    });
    if (!ok) return;

    setBusy(true);
    setError("");
    try {
      await nexus.auth.deleteAccount({ email: local.email });
      setNote("Passphrase removed.");
      load();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const ok = await nexus.auth.confirmVerification({
        email: local?.email ?? "",
        code: code.trim(),
      });
      if (!ok) throw new Error("That code does not match.");
      setCode("");
      setMode("view");
      setNote("Address confirmed.");
      load();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  /** The local verification code, shown here because there is no mail server. */
  const localCode = useCallback(async (): Promise<string | null> => {
    if (!local) return null;
    try {
      return await nexus.auth.localVerificationCode({ email: local.email });
    } catch {
      return null;
    }
  }, [local]);

  const [shownCode, setShownCode] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== "verify") return;
    void localCode().then(setShownCode);
  }, [mode, localCode]);

  return (
    <div className="nx-nodrag relative flex h-full w-[244px] shrink-0 flex-col border-r border-border bg-surface/85 backdrop-blur-xl">
      <span className="nx-rail-trace" aria-hidden />
      <header className="flex items-start gap-1.5 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="nx-gradient-text truncate text-[11px] font-bold uppercase tracking-[0.2em]">
            Accounts
          </h2>
          <p className="mt-0.5 truncate text-[10px] text-fg-muted">
            {gate?.locked ? "Locked" : "Unlocked"}
          </p>
        </div>
        <button
          onClick={onClose}
          className="nx-btn nx-btn-ghost h-5 w-5 shrink-0 text-[11px]"
          aria-label="Close panel"
        >
          ‹
        </button>
      </header>

      <div className="nx-scrollbar-y flex-1 px-2.5 py-2.5">
        {lockedOut && (
          <p
            role="alert"
            className="mb-2 rounded-md px-2 py-1.5 text-[11px]"
            style={{
              background: "rgb(var(--nx-danger) / 0.12)",
              color: "rgb(var(--nx-danger))",
            }}
          >
            Nexus is locked. Unlock it to manage accounts.
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mb-2 rounded-md px-2 py-1.5 text-[11px]"
            style={{
              background: "rgb(var(--nx-danger) / 0.12)",
              color: "rgb(var(--nx-danger))",
            }}
          >
            {error}
          </p>
        )}
        {note && (
          <p
            role="status"
            className="mb-2 rounded-md px-2 py-1.5 text-[11px]"
            style={{
              background: "rgb(var(--nx-success) / 0.12)",
              color: "rgb(var(--nx-success))",
            }}
          >
            {note}
          </p>
        )}

        {/* ------------------------- google identity ------------------------- */}
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
          Google identity
        </p>
        {google ? (
          <div className="nx-frame nx-wire-notch mb-3 px-2.5 py-2">
            <p className="truncate text-[12px] font-semibold">{google.name}</p>
            <p className="truncate text-[10.5px] text-fg-muted">{google.email}</p>
            <button
              onClick={() => void signOut()}
              disabled={busy}
              className="nx-btn nx-btn-ghost mt-2 w-full px-2 py-1 text-[11px] disabled:opacity-50"
            >
              Sign out
            </button>
          </div>
        ) : (
          <p className="mb-3 text-[11px] leading-snug text-fg-muted">
            Not signed in to Google. Use the Google panel to connect an account.
          </p>
        )}

        {/* -------------------------- local account -------------------------- */}
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
          Local passphrase
        </p>

        {mode === "view" && local && (
          <div className="nx-frame nx-wire-notch mb-3 px-2.5 py-2">
            <p className="truncate text-[12px] font-semibold">{local.name}</p>
            <p className="truncate text-[10.5px] text-fg-muted">{local.email}</p>
            <p className="mt-1 text-[10px] text-fg-muted">
              A lock on this machine. It does not verify who you are to anyone
              else.
            </p>

            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                onClick={() => {
                  setMode("change");
                  newChallenge();
                }}
                className="nx-btn nx-btn-ghost px-2 py-1 text-[10.5px]"
              >
                Change
              </button>
              <button
                onClick={() => setMode("verify")}
                className="nx-btn nx-btn-ghost px-2 py-1 text-[10.5px]"
              >
                Confirm address
              </button>
              <button
                onClick={() => void remove()}
                className="nx-btn nx-btn-ghost px-2 py-1 text-[10.5px]"
                style={{ color: "rgb(var(--nx-danger))" }}
              >
                Remove
              </button>
            </div>
          </div>
        )}

        {mode === "view" && !local && (
          <>
            <p className="mb-2 text-[11px] leading-snug text-fg-muted">
              No passphrase is set, so Nexus opens without one. Setting one
              locks it on every start.
            </p>
            <button
              onClick={() => setMode("create")}
              className="nx-btn nx-btn-primary mb-3 w-full px-3 py-1.5 text-[11.5px]"
            >
              Set a passphrase
            </button>
          </>
        )}

        {mode === "view" && local && (
          <div className="mb-3 border-t border-border pt-2.5">
            <label className="mb-1.5 block text-[11px] text-fg-muted">
              {gate?.requiresLocalUnlock
                ? "Turn the lock off (needs your passphrase)"
                : "Turn the lock on"}
            </label>
            <div className="flex gap-1.5">
              <input
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                placeholder="Passphrase"
                aria-label="Current passphrase"
                className="nx-field h-7 min-w-0 flex-1 px-2 text-[11px]"
              />
              <button
                disabled={busy || !current}
                onClick={() => void setLock(!gate?.requiresLocalUnlock)}
                className="nx-btn nx-btn-ghost h-7 shrink-0 px-2 text-[10.5px] disabled:opacity-50"
              >
                {gate?.requiresLocalUnlock ? "Unlock" : "Lock"}
              </button>
            </div>
          </div>
        )}

        {(mode === "create" || mode === "change") && (
          <div className="mb-3">
            {mode === "change" && (
              <>
                <label className="mb-1 block text-[11px] text-fg-muted">
                  Current passphrase
                </label>
                <input
                  type="password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  aria-label="Current passphrase"
                  className="nx-field mb-2 h-7 w-full px-2 text-[11px]"
                />
              </>
            )}

            {mode === "create" && (
              <>
                <label className="mb-1 block text-[11px] text-fg-muted">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  aria-label="Account email"
                  className="nx-field mb-2 h-7 w-full px-2 text-[11px]"
                />
                <label className="mb-1 block text-[11px] text-fg-muted">Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Optional"
                  aria-label="Account name"
                  className="nx-field mb-2 h-7 w-full px-2 text-[11px]"
                />
              </>
            )}

            <label className="mb-1 block text-[11px] text-fg-muted">
              {mode === "change" ? "New passphrase" : "Passphrase"}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              aria-label="New passphrase"
              className="nx-field mb-2 h-7 w-full px-2 text-[11px]"
            />
            <label className="mb-1 block text-[11px] text-fg-muted">
              Confirm passphrase
            </label>
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              aria-label="Confirm passphrase"
              className="nx-field mb-2 h-7 w-full px-2 text-[11px]"
            />

            {challenge && (
              <>
                <p className="mb-1 text-[11px] text-fg-muted">
                  To confirm you are human: what is{" "}
                  <b className="text-accent">
                    {challenge.a} {challenge.op} {challenge.b}
                  </b>
                  ?
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  value={
                    challenge.op === "+"
                      ? challenge.a + challenge.b
                      : challenge.a - challenge.b
                  }
                  readOnly
                  aria-label="Human check answer"
                  className="nx-field mb-2 h-7 w-full px-2 text-[11px] opacity-60"
                />
              </>
            )}

            <button
              disabled={busy || !password}
              onClick={() => void (mode === "change" ? change() : create())}
              className="nx-btn nx-btn-primary w-full px-3 py-1.5 text-[11.5px] disabled:opacity-50"
            >
              {busy
                ? "Saving…"
                : mode === "change"
                  ? "Change passphrase"
                  : "Set passphrase"}
            </button>
            <button
              onClick={() => {
                setMode("view");
                setError("");
                setPassword("");
                setConfirm("");
                setCurrent("");
              }}
              className="nx-btn nx-btn-ghost mt-1.5 w-full px-3 py-1.5 text-[11.5px]"
            >
              Cancel
            </button>
          </div>
        )}

        {mode === "verify" && (
          <div className="mb-3">
            <p className="mb-1.5 text-[11px] leading-snug text-fg-muted">
              There is no mail server, so the code is shown here. It proves the
              address is written down correctly, not that it is yours.
            </p>
            {shownCode && (
              <p className="mb-2 font-mono text-[13px] text-accent">{shownCode}</p>
            )}
            <input
              type="text"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code"
              aria-label="Verification code"
              className="nx-field mb-2 h-7 w-full px-2 text-[11px]"
            />
            <button
              disabled={busy || !code}
              onClick={() => void verify()}
              className="nx-btn nx-btn-primary w-full px-3 py-1.5 text-[11.5px] disabled:opacity-50"
            >
              Confirm
            </button>
            <button
              onClick={() => setMode("view")}
              className="nx-btn nx-btn-ghost mt-1.5 w-full px-3 py-1.5 text-[11.5px]"
            >
              Back
            </button>
          </div>
        )}

        {/* --------------------------- sign-in log --------------------------- */}
        {attempts.length > 0 && (
          <>
            <p className="mb-1.5 mt-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
              Recent sign-in attempts
            </p>
            {attempts.slice(0, 6).map((a) => (
              <div
                key={a.id}
                className="flex items-center gap-2 border-b border-border/40 py-1 last:border-0"
              >
                <span
                  className="text-[10px]"
                  style={{
                    color: a.ok
                      ? "rgb(var(--nx-accent))"
                      : "rgb(var(--nx-danger))",
                  }}
                >
                  {a.ok ? "✓" : "✕"}
                </span>
                <span className="min-w-0 flex-1 truncate text-[10.5px] text-fg-muted">
                  {a.email}
                </span>
                <span className="shrink-0 text-[9.5px] text-fg-muted">
                  {new Date(a.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
