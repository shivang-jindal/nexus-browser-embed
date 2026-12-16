/**
 * Reveal policy for the vault.
 *
 * Listing never decrypts, and revealing decrypts exactly one record. Whether a
 * reveal also has to be confirmed first is the `vaultRequireRevealConfirmation`
 * setting; this is the decision, separate from the native dialog that carries
 * it out, so the rule can be tested without an Electron window.
 */

export type RevealPolicy = {
  /** The `vaultRequireRevealConfirmation` setting. */
  requireConfirmation: boolean;
  /** Asks the user. Returns true when they approved the reveal. */
  confirm: () => boolean | Promise<boolean>;
};

/**
 * May this reveal proceed?
 *
 * When the setting is off the confirmation is never consulted - a dialog that
 * appears anyway would mean the toggle did nothing. When it is on, the answer
 * is whatever the user said.
 */
export async function allowReveal(policy: RevealPolicy): Promise<boolean> {
  if (!policy.requireConfirmation) return true;
  return policy.confirm();
}
