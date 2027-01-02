import { describe, it, expect } from "vitest";
import {
  summarizeStorage,
  STORAGE_COLLECTOR,
  type CollectedStorage,
} from "../../packages/main/src/services/storage-audit";

/**
 * Storage summarizer behind `nexus://storage`: totals, largest-first
 * ordering, caps — and the collector contract that values never leave
 * the page (lengths and names only).
 */

const collected: CollectedStorage = {
  url: "https://x.test/",
  title: "X",
  local: [
    { key: "prefs", bytes: 200 },
    { key: "draft", bytes: 50_000 },
    { key: "token", bytes: 80 },
  ],
  session: [{ key: "tab-state", bytes: 1200 }],
  cookies: [
    { name: "session", bytes: 120 },
    { name: "prefs", bytes: 40 },
  ],
};

describe("summarizeStorage", () => {
  it("totals each store and ranks largest first", () => {
    const out = summarizeStorage(collected);
    expect(out.local.entryCount).toBe(3);
    expect(out.local.totalBytes).toBe(50_280);
    expect(out.local.largest[0]?.key).toBe("draft");
    expect(out.session.totalBytes).toBe(1200);
    expect(out.cookieCount).toBe(2);
    expect(out.cookieBytes).toBe(160);
    expect(out.cookies[0]?.name).toBe("session");
  });

  it("caps largest lists at 10 keys and 25 cookies", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, bytes: i + 1 }));
    const out = summarizeStorage({
      ...collected,
      local: many(30),
      cookies: Array.from({ length: 40 }, (_, i) => ({ name: `c${i}`, bytes: i + 1 })),
    });
    expect(out.local.largest).toHaveLength(10);
    expect(out.local.largest[0]?.key).toBe("k29");
    expect(out.cookies).toHaveLength(25);
  });

  it("handles an empty page cleanly", () => {
    const out = summarizeStorage({
      url: "https://x.test/",
      title: "",
      local: [],
      session: [],
      cookies: [],
    });
    expect(out.local.totalBytes).toBe(0);
    expect(out.cookieCount).toBe(0);
    expect(out.cookies).toEqual([]);
  });
});

describe("STORAGE_COLLECTOR contract", () => {
  it("measures lengths only — no storage values are read into the payload", () => {
    // The collector may call getItem to measure length, but the JSON it
    // returns must contain only keys and byte counts. Pin the shape.
    expect(STORAGE_COLLECTOR).toContain("localStorage");
    expect(STORAGE_COLLECTOR).toContain("sessionStorage");
    expect(STORAGE_COLLECTOR).toContain("document.cookie");
    // Entries are {key, bytes} pairs; no raw value is serialized into the payload.
    expect(STORAGE_COLLECTOR).toMatch(/key:[\s\S]*?bytes:/);
    expect(STORAGE_COLLECTOR).not.toContain("value:");
  });
});
