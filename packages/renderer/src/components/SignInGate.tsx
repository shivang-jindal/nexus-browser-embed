import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { nexus } from "../lib/api";

/**
 * The sign-in gate.
 *
 * Covers the whole chrome while the app is locked.
 *
 * Two things are on offer, and the copy keeps them apart on purpose:
 *
 *   - "Continue with Google" - real identity, verified by Google
 *   - "Unlock with your passphrase" - a LOCAL lock. It checks a secret held on
 *     this machine. It is not identity verification and does not claim to be.
 *     What it genuinely stops is someone else at your keyboard reading the
 *     vault.
 *
 * The local option only appears once a passphrase has been set, so a first run
 * shows one button rather than a field that cannot work.
 */

type Gate = {
  locked: boolean;
  requiresLocalUnlock: boolean;
  hasGoogleIdentity: boolean;
  accounts: number;
};

type Account = { email: string; hasPassword: boolean };

type Mode = "choose" | "signin" | "create";

export function SignInGate({ onUnlocked }: { onUnlocked: () => void }) {
  const [gate, setGate] = useState<Gate | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [mode, setMode] = useState<Mode>("choose");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [name, setName] = useState("");
  const [challenge, setChallenge] = useState<{ id: string; a: number; b: number; op: string } | null>(null);
  const [answer, setAnswer] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);

  const refresh = useCallback(() => {
    void nexus.auth.state().then(setGate).catch(() => {});
    void nexus.auth
      .accounts()
      .then((rows: Account[]) => {
        setAccounts(rows);
        // Prefill the last local account so unlocking is two fields, not typing.
        setEmail((cur) => cur || rows.find((r) => r.hasPassword)?.email || "");
      })
      .catch(() => {});
    void nexus.google
      .clientId()
      .then((c) => setGoogleReady(!!c.clientId))
      .catch(() => setGoogleReady(false));
  }, []);

  useEffect(refresh, [refresh]);

  // A fresh challenge every time create mode opens, so a replayed answer is
  // useless.
  useEffect(() => {
    if (mode !== "create") return;
    void nexus.auth.challenge().then(setChallenge).catch(() => {});
    setAnswer("");
    setHoneypot("");
  }, [mode]);

  useEffect(() => {
    if (gate && !gate.locked) onUnlocked();
  }, [gate, onUnlocked]);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "create") {
        /*
         * Honeypot: a field no person sees. Anything filled in it came from a
         * script, so the refusal is generic rather than explaining what gave
         * it away.
         */
        if (honeypot.trim() !== "") {
          throw new Error("That request could not be completed.");
        }
        if (!challenge) throw new Error("The check has expired. Try again.");
        if (!/^-?\d+$/.test(answer.trim())) throw new Error("Answer the check first.");

        const res = await nexus.auth.createAccount({
          email: email.trim(),
          password,
          name: name.trim(),
          challengeId: challenge.id,
          challengeAnswer: parseInt(answer.trim(), 10),
        });
        if (!res.ok) throw new Error(res.reason);
        setNotice("Passphrase set. Nexus will ask for it every time it starts.");
        setPassword("");
        setConfirm("");
        refresh();
      } else {
        const res = await nexus.auth.unlock({ email: email.trim(), password });
        if (!res.ok) {
          const left =
            res.attemptsLeft > 0 && res.attemptsLeft <= 3 ? ` ${res.attemptsLeft} left.` : "";
          throw new Error(res.reason + left);
        }
      }
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const google = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await nexus.google.beginSignIn();
      await nexus.auth.setGoogleIdentity({
        email: res.email ?? "",
        name: "Google account",
      });
      // A Google identity is not a reason to unlock a local lock, so the gate
      // stays shut; this only records who is signed in.
      refresh();
      setNotice(`Signed in to Google as ${res.email ?? "your account"}.`);
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  if (!gate || !gate.locked) return null;

  const mismatch = confirm.length > 0 && confirm !== password;

  return createPortal(
    <div
      className="fixed inset-0 z-[999999] overflow-y-auto px-4 py-8"
      style={{
        background:
          "radial-gradient(1000px 500px at 50% -10%, rgb(var(--nx-accent) / 0.18), transparent 60%), linear-gradient(180deg, rgb(var(--nx-surface)), rgb(var(--nx-bg)))",
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Sign in to Nexus"
    >
      <div className="nx-panel mx-auto w-full max-w-[420px] rounded-[14px] p-7 shadow-lg">
        <h1
          className="mb-1 text-[22px] font-extrabold tracking-[.16em]"
          style={{ color: "rgb(var(--nx-accent))" }}
        >
          NEXUS
        </h1>
        <p className="mb-5 text-[11px] text-fg-muted">
          Nexus Browser
        </p>

        {mode === "choose" && (
          <>
            <h2 className="mb-1.5 text-[16px]">Sign in to continue</h2>
            <p
              className="mb-4 text-[12px] leading-relaxed text-fg-muted"
            >
              {gate.requiresLocalUnlock
                ? "Nexus is locked. Unlock with the passphrase you set, or sign in with Google."
                : "Sign in with Google to keep settings and history together across machines."}
            </p>

            <button
              disabled={busy}
              onClick={() => void google()}
              className="nx-btn nx-btn-primary w-full rounded-lg px-3 py-[11px] text-[13px] font-semibold disabled:opacity-45"
            >
              {busy ? "Waiting for Google…" : "Continue with Google"}
            </button>

            {!googleReady && (
              <p className="mt-3 text-[11px] leading-relaxed text-fg-muted">
                No OAuth client id is configured, so Google sign-in cannot run yet. Add
                one in the Guard rail → Google, where the exact redirect URI to
                register is shown.
              </p>
            )}

            {gate.requiresLocalUnlock ? (
              <>
                <div
                  className="my-4 flex items-center gap-2.5 text-[11px] text-fg-muted"
                >
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>
                <button
                  onClick={() => setMode("signin")}
                  className="nx-btn nx-btn-secondary w-full rounded-lg px-3 py-[10px] text-[13px]"
                >
                  Use my passphrase
                </button>
              </>
            ) : (
              <>
                <div
                  className="my-4 flex items-center gap-2.5 text-[11px] text-fg-muted"
                >
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>
                <button
                  onClick={() => setMode("create")}
                  className="nx-btn nx-btn-secondary w-full rounded-lg px-3 py-[10px] text-[13px]"
                >
                  Set a device passphrase
                </button>
              </>
            )}
          </>
        )}

        {mode === "signin" && (
          <>
            <h2 className="mb-1.5 text-[16px]">Unlock</h2>
            <p
              className="mb-4 text-[12px] leading-relaxed text-fg-muted"
            >
              This is a lock on this machine, not an account sign-in. It proves you know
              the passphrase set here; it does not verify who you are.
            </p>

            <Field label="Email">
              <input
                type="email"
                value={email}
                autoComplete="username"
                onChange={(e) => setEmail(e.target.value)}
                className="nx-field w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            </Field>
            <Field label="Passphrase">
              <input
                type="password"
                value={password}
                autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submit();
                }}
                className="nx-field w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            </Field>

            <PrimaryButton
              disabled={busy || !email || !password}
              onClick={() => void submit()}
              label={busy ? "Checking…" : "Unlock"}
            />
            <BackButton onClick={() => setMode("choose")} />
          </>
        )}

        {mode === "create" && (
          <>
            <h2 className="mb-1.5 text-[16px]">Set a device passphrase</h2>
            <p
              className="mb-4 text-[12px] leading-relaxed text-fg-muted"
            >
              A passphrase locks this machine. Nexus asks for it every time it starts.
              This is not an account — nothing is sent anywhere.
            </p>

            <Field label="Email">
              <input
                type="email"
                value={email}
                placeholder="you@example.com"
                onChange={(e) => setEmail(e.target.value)}
                className="nx-field w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            </Field>
            <Field label="Name">
              <input
                type="text"
                value={name}
                placeholder="Optional"
                onChange={(e) => setName(e.target.value)}
                className="nx-field w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            </Field>
            <Field label="Passphrase">
              <input
                type="password"
                value={password}
                autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)}
                className="nx-field w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            </Field>
            <Field label="Confirm passphrase">
              <input
                type="password"
                value={confirm}
                autoComplete="new-password"
                onChange={(e) => setConfirm(e.target.value)}
                className="nx-field w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            </Field>

            {challenge && (
              <div
                className="nx-frame mb-3 rounded-[7px] px-3 py-2.5 text-[13px]"
              >
                To confirm you are human: what is{" "}
                <b className="text-accent">
                  {challenge.a} {challenge.op} {challenge.b}
                </b>
                ?
              </div>
            )}
            {challenge && (
              <input
                type="text"
                inputMode="numeric"
                value={answer}
                placeholder="Answer"
                onChange={(e) => setAnswer(e.target.value)}
                className="nx-field mb-3 w-full rounded-[7px] px-3 py-2.5 text-[13px]"
              />
            )}

            {/* Honeypot: off-screen, but a script will fill it. */}
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              className="absolute -left-[9999px] h-px w-px overflow-hidden"
            />

            {mismatch && (
              <p className="mb-3 text-[11px] text-warning">
                The two passphrases do not match.
              </p>
            )}

            <PrimaryButton
              disabled={busy || !email || !password || mismatch || !answer}
              onClick={() => void submit()}
              label={busy ? "Setting…" : "Set passphrase and continue"}
            />
            <BackButton onClick={() => setMode("choose")} />
          </>
        )}

        {error && (
          <p
            role="alert"
            className="nx-frame mt-3 rounded-[7px] border-danger/50 bg-danger/12 px-3 py-2 text-[12px] text-danger"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="nx-frame mt-3 rounded-[7px] border-success/50 bg-success/12 px-3 py-2 text-[12px] text-success"
          >
            {notice}
          </p>
        )}

        <p className="mt-4 text-[11px] leading-relaxed text-fg-muted">
          {gate.requiresLocalUnlock
            ? `Locked. Nothing in the vault can be read until this is unlocked.${
                accounts.filter((a) => a.hasPassword).length > 0
                  ? ` ${accounts.filter((a) => a.hasPassword).length} account on this machine.`
                  : ""
              }`
            : "No passphrase is set, so Nexus opens without one. Set one any time from Settings → Accounts."}
        </p>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------ small parts ------------------------------ */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1.5 block text-[11.5px] font-medium text-fg-muted">
        {label}
      </span>
      {children}
    </label>
  );
}

function PrimaryButton({
  disabled,
  onClick,
  label,
}: {
  disabled: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="nx-btn nx-btn-primary w-full rounded-lg px-3 py-[11px] text-[13px] font-semibold disabled:opacity-45"
    >
      {label}
    </button>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="nx-btn nx-btn-secondary mt-2 w-full rounded-lg px-3 py-[10px] text-[13px]"
    >
      Back
    </button>
  );
}