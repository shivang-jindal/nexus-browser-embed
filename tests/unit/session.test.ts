import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The session service reads and writes `userData/session.json`.
 *
 * Electron is mocked so the service can be exercised without an app - it is
 * pure file logic, and testing it against a real Electron instance would mean
 * launching a browser to check that a JSON file round-trips.
 */
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-session-"));

vi.mock("electron", () => ({
  app: { getPath: () => userData },
}));

const {
  loadSession,
  saveSession,
  clearSession,
  shouldRestore,
  MAX_RESTORED_WINDOWS,
  MAX_RESTORED_TABS,
} = await import("../../packages/main/src/services/session");

const sessionFile = path.join(userData, "session.json");

beforeEach(() => {
  clearSession();
});

afterEach(() => {
  clearSession();
});

describe("session save and load", () => {
  it("round-trips a window arrangement", () => {
    saveSession([
      { workspaceId: "ws1", urls: ["nexus://newtab", "https://example.com"] },
      { workspaceId: "ws2", urls: ["nexus://history"] },
    ]);

    const loaded = loadSession();
    expect(loaded.windows).toHaveLength(2);
    expect(loaded.windows[0]!.workspaceId).toBe("ws1");
    expect(loaded.windows[0]!.urls).toEqual(["nexus://newtab", "https://example.com"]);
    expect(loaded.windows[1]!.workspaceId).toBe("ws2");
  });

  it("keeps the window bounds so the layout comes back too", () => {
    saveSession([
      {
        workspaceId: "ws1",
        urls: ["nexus://newtab"],
        bounds: { x: 10, y: 20, width: 800, height: 600 },
      },
    ]);
    expect(loadSession().windows[0]!.bounds).toEqual({
      x: 10,
      y: 20,
      width: 800,
      height: 600,
    });
  });

  it("writes atomically, leaving no temp file behind", () => {
    saveSession([{ workspaceId: "ws1", urls: ["nexus://newtab"] }]);
    expect(fs.existsSync(sessionFile)).toBe(true);
    expect(fs.existsSync(`${sessionFile}.tmp`)).toBe(false);
  });

  it("returns an empty session when there is no file", () => {
    expect(loadSession()).toEqual({ windows: [], savedAt: 0 });
    expect(shouldRestore()).toBe(false);
  });

  it("survives a corrupt session file rather than throwing", () => {
    fs.writeFileSync(sessionFile, "{ this is not json", "utf8");
    // A corrupt file must not stop the app from starting.
    expect(() => loadSession()).not.toThrow();
    expect(loadSession().windows).toEqual([]);
  });

  it("drops malformed entries but keeps the good ones", () => {
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({
        windows: [
          { workspaceId: "good", urls: ["nexus://newtab"] },
          { workspaceId: 42, urls: "not-an-array" },
          null,
          { urls: ["nexus://newtab"] },
        ],
        savedAt: 1,
      }),
      "utf8",
    );

    const loaded = loadSession();
    expect(loaded.windows).toHaveLength(1);
    expect(loaded.windows[0]!.workspaceId).toBe("good");
  });

  it("caps the number of windows and tabs it restores", () => {
    const many: Array<{ workspaceId: string; urls: string[] }> = [];
    for (let i = 0; i < MAX_RESTORED_WINDOWS + 5; i++) {
      many.push({
        workspaceId: `ws${i}`,
        urls: Array.from({ length: MAX_RESTORED_TABS + 10 }, (_, n) => `https://x/${n}`),
      });
    }
    saveSession(many);

    const loaded = loadSession();
    expect(loaded.windows.length).toBeLessThanOrEqual(MAX_RESTORED_WINDOWS);
    for (const w of loaded.windows) {
      expect(w.urls.length).toBeLessThanOrEqual(MAX_RESTORED_TABS);
    }
  });

  it("reports that a session should be restored only when there is one", () => {
    expect(shouldRestore()).toBe(false);
    saveSession([{ workspaceId: "ws1", urls: ["nexus://newtab"] }]);
    expect(shouldRestore()).toBe(true);
  });
});
