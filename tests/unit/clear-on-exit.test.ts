import { describe, it, expect } from "vitest";
import {
  clearSessionData,
  EXIT_STORAGES,
  type ClearableSession,
} from "../../packages/main/src/services/clear-on-exit";

/**
 * `clearOnExit` runs at quit time, when nobody is watching.
 *
 * The contract worth testing is: every session is asked to clear the same
 * things the "clear cookies" menu item clears, and one stubborn session cannot
 * stop the rest - a half-cleared exit that silently reports success would be
 * worse than no cleanup at all.
 */

function fakeSession(
  calls: string[],
  failOn?: "storage" | "cache" | "auth",
): ClearableSession {
  return {
    clearStorageData: async (options) => {
      if (failOn === "storage") throw new Error("storage gone");
      calls.push(`storage:${options?.storages?.join(",") ?? "all"}`);
    },
    clearCache: async () => {
      if (failOn === "cache") throw new Error("cache gone");
      calls.push("cache");
    },
    clearAuthCache: async () => {
      if (failOn === "auth") throw new Error("auth gone");
      calls.push("auth");
    },
  };
}

describe("clearSessionData", () => {
  it("clears storage, cache and HTTP auth for every session", async () => {
    const a: string[] = [];
    const b: string[] = [];

    const outcome = await clearSessionData([fakeSession(a), fakeSession(b)]);

    expect(outcome).toEqual({ cleared: 2, failed: 0 });
    for (const calls of [a, b]) {
      // The same storage list `data:clear` uses for "cookies".
      expect(calls).toEqual([`storage:${EXIT_STORAGES.join(",")}`, "cache", "auth"]);
    }
  });

  it("keeps going when one session fails, and reports it", async () => {
    const good: string[] = [];
    const outcome = await clearSessionData([
      fakeSession([], "storage"),
      fakeSession(good),
    ]);

    expect(outcome).toEqual({ cleared: 1, failed: 1 });
    expect(good).toEqual([`storage:${EXIT_STORAGES.join(",")}`, "cache", "auth"]);
  });

  it("counts a session with any failing step as failed", async () => {
    const calls: string[] = [];
    const outcome = await clearSessionData([fakeSession(calls, "auth")]);

    expect(outcome).toEqual({ cleared: 0, failed: 1 });
    // Cache still ran before the auth failure: partial cleanup is kept.
    expect(calls).toEqual([`storage:${EXIT_STORAGES.join(",")}`, "cache"]);
  });

  it("is a no-op with no sessions", async () => {
    expect(await clearSessionData([])).toEqual({ cleared: 0, failed: 0 });
  });
});
