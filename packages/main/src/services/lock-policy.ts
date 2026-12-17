/**
 * The local lock's policy decisions.
 *
 * Kept apart from the handler so the rule can be stated and tested without a
 * database: a lock that can be switched off without the passphrase is not a
 * lock, it is a toggle.
 */

export type LockDisableInput = {
  /** Whether the lock is currently on. */
  lockEnabled: boolean;
  /** Whether an account with a passphrase exists to prove against. */
  hasPassphrase: boolean;
};

/**
 * Must turning the lock off be confirmed with the passphrase?
 *
 * Yes exactly when there is a lock to turn off AND something to prove it
 * with. With no passphrase account the lock could not be reopened anyway, so
 * requiring proof would only trap the user behind a gate with no key.
 */
export function lockDisableRequiresProof(input: LockDisableInput): boolean {
  return input.lockEnabled && input.hasPassphrase;
}
