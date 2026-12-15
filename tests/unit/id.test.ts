import { randomId, uuid, shortHash } from "../../packages/shared/src/utils/id";
import { describe, it, expect } from "vitest";

describe("randomId", () => {
  it("never emits out-of-range characters", () => {
    const allowed = /^[A-Za-z0-9]+$/;
    for (let i = 0; i < 5000; i += 1) {
      expect(randomId("tab", 12)).toMatch(/^tab_[A-Za-z0-9]{12}$/);
      expect(shortHash("k" + i, 8)).toMatch(allowed);
    }
  });

  it("never leaks the literal string 'undefined'", () => {
    for (let i = 0; i < 20000; i += 1) {
      expect(shortHash("seed" + i, 8)).not.toContain("undefined");
      expect(shortHash("seed" + i, 4)).not.toContain("undefined");
      expect(uuid()).not.toContain("undefined");
    }
  });
});

describe("uuid", () => {
  it("produces a structurally valid v4 UUID", () => {
    const re =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (let i = 0; i < 5000; i += 1) {
      expect(uuid()).toMatch(re);
    }
  });
});

describe("shortHash", () => {
  it("is deterministic", () => {
    expect(shortHash("nexus", 8)).toBe(shortHash("nexus", 8));
  });

  it("spreads keys across the alphabet", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5000; i += 1) seen.add(shortHash("k" + i, 8));
    expect(seen.size).toBeGreaterThan(4000);
  });
});