import { describe, it, expect, vi } from "vitest";

/**
 * Preload event subscriptions.
 *
 * `events.on` returns an unsubscribe function, and every component that uses
 * it relies on that function removing ITS listener - not whichever listener
 * happened to be registered last for the same handler.
 */

const ipc = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: unknown, payload: unknown) => void>>();
  return {
    listeners,
    on: (channel: string, fn: (event: unknown, payload: unknown) => void) => {
      const set = listeners.get(channel) ?? new Set();
      set.add(fn);
      listeners.set(channel, set);
    },
    removeListener: (channel: string, fn: (event: unknown, payload: unknown) => void) => {
      listeners.get(channel)?.delete(fn);
    },
    fire: (channel: string, payload: unknown) => {
      for (const fn of [...(listeners.get(channel) ?? [])]) fn({}, payload);
    },
  };
});

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: {
    invoke: vi.fn(),
    on: ipc.on,
    removeListener: ipc.removeListener,
  },
}));

const { api } = await import("../../packages/preload/src/api");

describe("preload events.on", () => {
  it("removes exactly the listener it added, even for a repeated handler", () => {
    const seen = vi.fn();
    const off1 = api.events.on("zen:onChanged", seen);
    const off2 = api.events.on("zen:onChanged", seen);

    ipc.fire("zen:onChanged", { active: true });
    // Two subscriptions are two deliveries - ordinary emitter semantics.
    expect(seen).toHaveBeenCalledTimes(2);

    off1();
    off2();

    ipc.fire("zen:onChanged", { active: false });
    // Both were unsubscribed, so nothing is left to fire. The first
    // listener used to leak here and kept receiving events.
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("drops malformed payloads instead of forwarding them", () => {
    const seen = vi.fn();
    const off = api.events.on("zen:onChanged", seen);
    ipc.fire("zen:onChanged", { active: "yes" });
    expect(seen).not.toHaveBeenCalled();
    off();
  });
});
