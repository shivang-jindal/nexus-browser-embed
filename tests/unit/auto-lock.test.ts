import { describe, it, expect } from "vitest";
import {
  shouldAutoLock,
  shouldLockOnSystemEvent,
  type AutoLockInput,
  type SystemLockInput,
} from "../../packages/main/src/services/auto-lock";

/**
 * `vaultAutoLockSeconds` decides when an idle session re-locks.
 *
 * The rule is tested here rather than through the running app because the
 * interesting part is the set of conditions, not the timer: locking must never
 * happen twice, never when it is disabled, and never when there would be no
 * way back in.
 */

const base: AutoLockInput = {
  autoLockSeconds: 300,
  idleSeconds: 0,
  unlocked: true,
  lockConfigured: true,
  hasPassphrase: true,
};

describe("shouldAutoLock", () => {
  it("does nothing while the setting is 0 (never)", () => {
    expect(shouldAutoLock({ ...base, autoLockSeconds: 0, idleSeconds: 10_000 })).toBe(false);
  });

  it("waits until the idle time reaches the threshold", () => {
    expect(shouldAutoLock({ ...base, idleSeconds: 299 })).toBe(false);
    expect(shouldAutoLock({ ...base, idleSeconds: 300 })).toBe(true);
    expect(shouldAutoLock({ ...base, idleSeconds: 301 })).toBe(true);
  });

  it("does not lock an already locked app", () => {
    expect(shouldAutoLock({ ...base, unlocked: false, idleSeconds: 600 })).toBe(false);
  });

  it("does not lock when no passphrase lock is configured", () => {
    expect(shouldAutoLock({ ...base, lockConfigured: false, idleSeconds: 600 })).toBe(false);
  });

  it("does not lock when there is no passphrase to unlock with", () => {
    // Locking here would be a one-way door: nothing could reopen the gate.
    expect(shouldAutoLock({ ...base, hasPassphrase: false, idleSeconds: 600 })).toBe(false);
  });

  it("treats a negative idle time as no idleness", () => {
    // A platform quirk returning a negative number must not lock immediately.
    expect(shouldAutoLock({ ...base, idleSeconds: -5 })).toBe(false);
  });
});

const systemBase: SystemLockInput = {
  enabled: true,
  unlocked: true,
  lockConfigured: true,
  hasPassphrase: true,
};

describe("shouldLockOnSystemEvent", () => {
  it("locks an open gate when the system suspends or locks", () => {
    expect(shouldLockOnSystemEvent(systemBase)).toBe(true);
  });

  it("respects the setting", () => {
    expect(shouldLockOnSystemEvent({ ...systemBase, enabled: false })).toBe(false);
  });

  it("does nothing when the gate is already closed", () => {
    expect(shouldLockOnSystemEvent({ ...systemBase, unlocked: false })).toBe(false);
  });

  it("never creates a one-way door", () => {
    // Same rule as the idle lock: no passphrase means no way back in.
    expect(shouldLockOnSystemEvent({ ...systemBase, lockConfigured: false })).toBe(false);
    expect(shouldLockOnSystemEvent({ ...systemBase, hasPassphrase: false })).toBe(false);
  });
});
