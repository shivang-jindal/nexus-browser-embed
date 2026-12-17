import { describe, it, expect } from "vitest";
import { lockDisableRequiresProof } from "../../packages/main/src/services/lock-policy";

/**
 * Turning the local lock off.
 *
 * The dangerous case is the quiet one: a request with no credentials used to
 * skip the passphrase check entirely and switch the lock off.
 */

describe("lockDisableRequiresProof", () => {
  it("requires the passphrase when a lock is on and one can be checked", () => {
    expect(
      lockDisableRequiresProof({ lockEnabled: true, hasPassphrase: true }),
    ).toBe(true);
  });

  it("does not require proof when the lock is already off", () => {
    expect(
      lockDisableRequiresProof({ lockEnabled: false, hasPassphrase: true }),
    ).toBe(false);
  });

  it("does not require proof when there is no passphrase to prove", () => {
    // Otherwise the lock could never be turned off - it could not be opened
    // either.
    expect(
      lockDisableRequiresProof({ lockEnabled: true, hasPassphrase: false }),
    ).toBe(false);
  });
});
