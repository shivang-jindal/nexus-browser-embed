/**
 * Renderer budget policy.
 *
 * Every tab view is a renderer process, so the window keeps only a bounded
 * number of them warm and parks the rest (URL kept, process gone). The
 * decision of *which* ones to park is pure index/priority logic, which makes
 * it testable without launching a browser - and worth testing, because the
 * failure mode is a blank pane rather than an error.
 */

export type LiveTab = {
  id: string;
  /** Epoch milliseconds; newer tabs are kept first. */
  lastAccessedAt: number;
};

export type BudgetInput = {
  /** Every tab that currently has a live renderer, in any order. */
  live: LiveTab[];
  activeId: string | null;
  /** The second pane of a split view, if one is open. */
  secondaryId: string | null;
  /** Tabs the user pinned against sleeping. */
  pinned: ReadonlySet<string>;
  /** The `ramCap` setting. */
  cap: number;
  ecoMode: boolean;
};

/**
 * Which tabs to park, least recently used first.
 *
 * The active tab, the split-view secondary and pinned tabs are never parked:
 * the first because it is what the user is looking at, the other two because
 * parking them blanks a pane or undoes an explicit "keep this awake".
 */
export function tabsToPark(input: BudgetInput): string[] {
  const ordered = [...input.live].sort(
    (a, b) => b.lastAccessedAt - a.lastAccessedAt,
  );

  // Eco mode tightens the budget by two, but never below one warm tab.
  let budget = input.ecoMode ? Math.max(1, input.cap - 2) : input.cap;
  const park: string[] = [];

  for (const tab of ordered) {
    if (tab.id === input.activeId) continue;
    if (tab.id === input.secondaryId || input.pinned.has(tab.id)) continue;
    if (budget > 0) {
      budget -= 1;
      continue;
    }
    park.push(tab.id);
  }

  return park;
}
