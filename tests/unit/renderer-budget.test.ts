import { describe, it, expect } from "vitest";
import {
  tabsToPark,
  type BudgetInput,
} from "../../packages/main/src/services/renderer-budget";

/**
 * Which renderers stay warm.
 *
 * The failure this guards against is not an exception: an over-eager budget
 * parks the split-view pane or a pinned tab and the user sees a blank page.
 */

const tab = (id: string, lastAccessedAt: number) => ({ id, lastAccessedAt });

const base: BudgetInput = {
  live: [
    tab("active", 50),
    tab("b", 40),
    tab("c", 30),
    tab("d", 20),
  ],
  activeId: "active",
  secondaryId: null,
  pinned: new Set(),
  cap: 2,
  ecoMode: false,
};

describe("tabsToPark", () => {
  it("keeps the active tab and the most recent warm tabs", () => {
    expect(tabsToPark(base)).toEqual(["d"]);
  });

  it("never parks the split-view secondary, however old it is", () => {
    // The secondary is the least recently used renderer here, and the budget
    // is already spent by the time it is reached - it still has to survive,
    // or the split pane is empty.
    const park = tabsToPark({ ...base, secondaryId: "d" });
    expect(park).not.toContain("d");
    expect(park).toEqual([]);
  });

  it("never parks a pinned tab", () => {
    const park = tabsToPark({ ...base, pinned: new Set(["d"]) });
    expect(park).not.toContain("d");
    expect(park).toEqual([]);
  });

  it("tightens the budget in eco mode but keeps at least one tab", () => {
    const many = {
      ...base,
      live: [
        tab("active", 100),
        tab("b", 90),
        tab("c", 80),
        tab("d", 70),
      ],
      cap: 3,
    };
    expect(tabsToPark(many)).toEqual([]);
    expect(tabsToPark({ ...many, ecoMode: true })).toEqual(["c", "d"]);
    // cap 1 in eco mode must not become a budget of zero or negative.
    expect(tabsToPark({ ...base, cap: 1, ecoMode: true })).toEqual(["c", "d"]);
  });

  it("parks nothing when there is room for everything", () => {
    expect(tabsToPark({ ...base, cap: 40 })).toEqual([]);
  });
});
