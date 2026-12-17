import { describe, it, expect } from "vitest";
import { reorderTabs } from "../../packages/main/src/services/tab-order";

/**
 * Tab reordering.
 *
 * The strip sends indices into the full tab list and expects the tab to end
 * up where it was dropped. Reordering used to be a no-op - the drag animation
 * played, the strip snapped back, and nothing moved - because the removal step
 * removed zero elements.
 */

const none = (): boolean => false;

describe("reorderTabs", () => {
  it("moves a tab forward", () => {
    // Drag "a" to just after "c": the strip sends from=0, to=2.
    expect(reorderTabs(["a", "b", "c", "d"], 0, 2, none)).toEqual([
      "b",
      "c",
      "a",
      "d",
    ]);
  });

  it("moves a tab backward", () => {
    // Drag "d" before "a".
    expect(reorderTabs(["a", "b", "c", "d"], 3, 0, none)).toEqual([
      "d",
      "a",
      "b",
      "c",
    ]);
  });

  it("moves the last tab to the end of the rest", () => {
    expect(reorderTabs(["a", "b", "c"], 0, 2, none)).toEqual(["b", "c", "a"]);
  });

  it("keeps pinned tabs in front of everything else", () => {
    const isPinned = (id: string): boolean => id.startsWith("p");
    // Move a normal tab to the very front - pinned tabs still win.
    expect(reorderTabs(["p1", "a", "b"], 1, 0, isPinned)).toEqual([
      "p1",
      "a",
      "b",
    ]);
    // And a pinned tab moved behind stays in front.
    expect(reorderTabs(["p1", "p2", "a", "b"], 0, 3, isPinned)).toEqual([
      "p2",
      "p1",
      "a",
      "b",
    ]);
  });

  it("never loses or duplicates a tab", () => {
    const order = ["a", "b", "c", "d", "e"];
    for (let from = 0; from < order.length; from++) {
      for (let to = 0; to < order.length; to++) {
        const next = reorderTabs(order, from, to, none);
        expect([...next].sort()).toEqual([...order].sort());
      }
    }
  });

  it("leaves the order alone for an out-of-range or no-op move", () => {
    const order = ["a", "b", "c"];
    expect(reorderTabs(order, 1, 1, none)).toEqual(order);
    expect(reorderTabs(order, 5, 0, none)).toEqual(order);
    expect(reorderTabs(order, -1, 2, none)).toEqual(order);
  });

  it("returns a copy, not the caller's array", () => {
    const order = ["a", "b"];
    const next = reorderTabs(order, 0, 1, none);
    expect(next).not.toBe(order);
    expect(order).toEqual(["a", "b"]);
  });
});
