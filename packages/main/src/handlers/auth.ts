import { getDb, stmt, toTs } from "../db";
import {
  initAuthSchema,
  listAccounts,
  signInLocal,
  createLocalAccount,
  setLockSetting,
  getLockSetting,
  issueChallenge,
  solveChallenge,
  passwordProblem,
  localVerificationCode,
  confirmVerification,
  setGoogleAccount,
  deleteAccount,
  recentAttempts,
  type SignInResult,
} from "../services/auth";
import { registerIpc } from "../ipc-registry";
import { lockDisableRequiresProof } from "../services/lock-policy";

/**
 * The sign-in gate.
 *
 * Two separate ideas, deliberately not merged in the UI:
 *
 *   - a local lock, which is unlocked by a passphrase held on this machine
 *   - a Google identity, which Google verifies
 *
 * The gate is "is the app unlocked", which is the AND of "no local lock is
 * configured" and "if one is, it has been unlocked this session". Signing in
 * with Google does not silently unlock a local lock; that would make the lock
 * decorative.
 *
 * The unlocked flag lives in this process and is gone when the app quits, so
 * restarting always re-locks. There is deliberately no "stay unlocked" toggle.
 */

let unlocked = false;
/** Set once a Google sign-in has happened, purely for the UI's benefit. */
let googleIdentity: { email: string; name: string } | null = null;

export function initAuth(): void {
  initAuthSchema();
  unlocked = !getLockSetting();
}

export function isUnlocked(): boolean {
  return unlocked;
}

/** True when an account with a passphrase exists, so unlocking is possible. */
export function hasLocalPassphrase(): boolean {
  return listAccounts().some((a) => a.hasPassword);
}

/**
 * Close the gate again.
 *
 * Called by the idle auto-lock watcher. Refuses when no lock is configured:
 * with nothing to unlock with, "locking" would only cover the UI with a gate
 * that cannot be opened. Returns whether the app is now locked.
 */
export function lockNow(): boolean {
  if (!getLockSetting()) return false;
  if (!hasLocalPassphrase()) return false;
  unlocked = false;
  return true;
}

/**
 * The single choke point for the lock.
 *
 * Imported by the vault handlers rather than each one re-deriving "is the gate
 * open", because a handler that forgets the check is a handler that quietly
 * hands over passwords on a locked machine.
 */
export function requireUnlocked(): void {
  if (!unlocked) {
    throw new Error("Nexus is locked. Unlock it to continue.");
  }
}

export type GateState = {
  locked: boolean;
  /** True when a local passphrase exists and is the thing holding the gate. */
  requiresLocalUnlock: boolean;
  hasGoogleIdentity: boolean;
  accounts: number;
};

function gateState(): GateState {
  initAuthSchema();
  const lockOn = getLockSetting();
  const accounts = listAccounts().filter((a) => a.hasPassword).length;
  return {
    locked: !unlocked,
    requiresLocalUnlock: lockOn && accounts > 0,
    hasGoogleIdentity: !!googleIdentity,
    accounts,
  };
}

export function registerAuthHandlers(): void {
  registerIpc("auth:state", () => gateState());

  registerIpc("auth:accounts", () => listAccounts());

  registerIpc("auth:challenge", () => {
    const c = issueChallenge();
    // The answer is deliberately NOT part of the payload.
    return { id: c.id, a: c.a, b: c.b, op: c.op };
  });

  registerIpc("auth:createAccount", (_e, input) => {
    if (!solveChallenge(input.challengeId, input.challengeAnswer)) {
      return { ok: false as const, reason: "That check did not match. Try again." };
    }
    const result = createLocalAccount(input.email, input.password, input.name);
    if (!result.ok) return result;

    // Creating a passphrase turns the lock on AND closes the gate now, in this
    // session. Turning the setting on without also closing it would leave a
    // window where `lock_enabled` is true but the app is wide open, which is
    // exactly the state the lock exists to prevent.
    setLockSetting(true);
    unlocked = false;

    return result;
  });

  registerIpc("auth:signIn", (_e, input) => {
    const result: SignInResult = signInLocal(input.email, input.password);
    if (!result.ok) return result;
    unlocked = true;
    return result;
  });

  registerIpc("auth:unlock", (_e, input) => {
    const result = signInLocal(input.email, input.password);
    if (!result.ok) return result;
    unlocked = true;
    return result;
  });

  registerIpc("auth:signOut", () => {
    googleIdentity = null;
    // Signing out re-locks if a local lock is configured. Anything else would
    // let someone walk up to an unlocked machine and read the vault.
    unlocked = !getLockSetting();
    return gateState();
  });

  registerIpc("auth:setLock", (_e, input) => {
    if (!input.enabled) {
      /*
       * Turning the lock off is itself a privileged action: require the
       * passphrase first, so nobody can disable it from an unlocked-but-open
       * session without proving they are the owner.
       *
       * The proof is required whenever a lock is on and a passphrase exists -
       * not merely when the caller happened to send credentials. Checking only
       * "if both fields were filled in" meant an empty passphrase field
       * skipped the check and switched the lock off.
       */
      if (
        lockDisableRequiresProof({
          lockEnabled: getLockSetting(),
          hasPassphrase: hasLocalPassphrase(),
        })
      ) {
        if (!input.email || !input.password) {
          return {
            ok: false as const,
            reason: "Enter your passphrase to turn the lock off.",
          };
        }
        const check = signInLocal(input.email, input.password);
        if (!check.ok) return { ok: false as const, reason: check.reason };
      }
      unlocked = true;
      setLockSetting(false);
      return { ok: true as const };
    }
    setLockSetting(true);
    unlocked = false;
    return { ok: true as const };
  });

  registerIpc("auth:setGoogleIdentity", (_e, input) => {
    const account = setGoogleAccount(input.email, input.name);
    googleIdentity = { email: account.email, name: account.name };

    /*
     * A Google sign-in UNLOCKS the app.
     *
     * This is the whole point of offering Google as a sign-in: Google has just
     * verified who the person is, so making them then type a local passphrase
     * to prove the same thing would be a second, worse way of asking. The
     * passphrase exists to lock the machine when there is no network, so it
     * only holds the gate when one has actually been set.
     */
    const hasLocalPassphrase = listAccounts().some((a) => a.hasPassword);
    if (!hasLocalPassphrase) {
      setLockSetting(false);
      unlocked = true;
    }

    return { email: account.email, name: account.name };
  });

  registerIpc("auth:googleIdentity", () =>
    googleIdentity ? { email: googleIdentity.email, name: googleIdentity.name } : null,
  );

  registerIpc("auth:deleteAccount", (_e, input) => {
    deleteAccount(input.email);
    if (listAccounts().filter((a) => a.hasPassword).length === 0) {
      // No passphrase left, so there is nothing to hold the gate.
      setLockSetting(false);
      unlocked = true;
    }
    return gateState();
  });

  registerIpc("auth:passwordProblem", (_e, input) => passwordProblem(input.password));

  registerIpc("auth:localVerificationCode", (_e, input) =>
    // Deliberately exposed: without a mail server this is the only way the code
    // reaches the person. It is honest because the UI says it is shown here.
    localVerificationCode(input.email),
  );

  registerIpc("auth:confirmVerification", (_e, input) =>
    confirmVerification(input.email, input.code),
  );

  registerIpc("auth:attempts", () => recentAttempts());

  /**
   * Exposed so the renderer can check the gate before asking for something that
   * will be refused, and so the choke point is reachable from a test.
   */
  registerIpc("auth:requireUnlocked", () => {
    requireUnlocked();
    return true as const;
  });
}

export { toTs, getDb, stmt };