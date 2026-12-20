/**
 * Idle auto-lock policy.
 *
 * The vault is gated by the app lock (`handlers/auth.ts`): every read and write
 * checks `requireUnlocked()` first. `vaultAutoLockSeconds` decides when an idle
 * session closes that gate again, so a machine left unattended does not stay
 * unlocked forever.
 *
 * This module is deliberately just the decision - `index.ts` owns the timer and
 * `powerMonitor`, and the auth handler owns the lock itself - which keeps the
 * rule testable without an Electron app or a database.
 */

export type AutoLockInput = {
  /** Seconds of idleness before locking. 0 disables auto-lock. */
  autoLockSeconds: number;
  /** Seconds since the last keyboard or mouse input, system-wide. */
  idleSeconds: number;
  /** Whether the app gate is currently open. */
  unlocked: boolean;
  /** Whether a passphrase lock is configured at all. */
  lockConfigured: boolean;
  /** Whether an account with a passphrase exists, so unlocking is possible. */
  hasPassphrase: boolean;
};

/**
 * Should the idle session be locked now?
 *
 * Locking without a passphrase would be a one-way door: the gate can only be
 * reopened by a passphrase (or a Google identity, which may not exist). So a
 * lock is only ever applied when one is configured AND there is a passphrase
 * to come back through.
 */
export function shouldAutoLock(input: AutoLockInput): boolean {
  if (input.autoLockSeconds <= 0) return false;
  if (!input.unlocked) return false;
  if (!input.lockConfigured || !input.hasPassphrase) return false;
  return input.idleSeconds >= input.autoLockSeconds;
}

export type SystemLockInput = {
  /** The "Lock when the system sleeps or locks" setting. */
  enabled: boolean;
  /** Whether the app gate is currently open. */
  unlocked: boolean;
  /** Whether a passphrase lock is configured at all. */
  lockConfigured: boolean;
  /** Whether an account with a passphrase exists, so unlocking is possible. */
  hasPassphrase: boolean;
};

/**
 * Should the gate close because the OS suspended or the screen locked?
 *
 * Same one-way-door rule as the idle lock: never lock when there is no
 * passphrase to come back through. A machine that is asleep or at a lock screen
 * is exactly when an unattended browser should not stay open.
 */
export function shouldLockOnSystemEvent(input: SystemLockInput): boolean {
  if (!input.enabled) return false;
  if (!input.unlocked) return false;
  if (!input.lockConfigured || !input.hasPassphrase) return false;
  return true;
}

/** How often the idle check runs. Cheap enough to notice within ten seconds. */
export const AUTO_LOCK_POLL_MS = 10_000;
