import { describe, it, expect, vi } from "vitest";
import { allowReveal } from "../../packages/main/src/services/vault-policy";

/**
 * `vaultRequireRevealConfirmation` gates decryption of a stored secret.
 *
 * The point of the rule is that the confirmation is only consulted when the
 * setting asks for it - a dialog that appears while the toggle is off would
 * mean the toggle is decorative in the other direction.
 */

describe("allowReveal", () => {
  it("allows the reveal without asking when confirmation is off", async () => {
    const confirm = vi.fn(() => false);
    expect(await allowReveal({ requireConfirmation: false, confirm })).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks when confirmation is on", async () => {
    const confirm = vi.fn(() => true);
    expect(await allowReveal({ requireConfirmation: true, confirm })).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("refuses when the user declines", async () => {
    expect(
      await allowReveal({ requireConfirmation: true, confirm: () => false }),
    ).toBe(false);
  });

  it("supports an asynchronous confirmation", async () => {
    expect(
      await allowReveal({
        requireConfirmation: true,
        confirm: async () => true,
      }),
    ).toBe(true);
  });
});
