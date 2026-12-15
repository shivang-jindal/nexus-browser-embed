import { getSettings } from "../bootstrap";
import type { Settings } from "@nexus/shared/types/browser";

/**
 * Every open window's controller.
 *
 * Loaded lazily: the window manager imports this module, so a static import
 * would make a cycle that resolves to an undefined binding depending on
 * which side of the cycle loaded first.
 */
function controllers(): Array<{
  setRendererCap(cap: number): void;
  setEcoMode(enabled: boolean): void;
  getActiveTabId(): string | null;
  getSplitSecondaryTabId(): string | null;
  getLastAccessedAt(tabId: string): number;
  hibernateTab(tabId: string): boolean;
  sleepingTabs(): Array<{ tabId: string; asleep: boolean; pinned: boolean }>;
  chrome: { webContents: { send(channel: string, payload: unknown): void } };
}> {
  const { allControllers } =
    require("../browser/window-manager") as typeof import("../browser/window-manager");
  return allControllers();
}

/**
 * Power management.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The settings page exposed a "maximum live renderers" number and an "eco
 * mode" switch, and the memory panel displayed both. Neither of them was
 * connected to anything: the renderer budget was a hard-coded constant, and
 * `setEcoMode` was never called. So the two controls that exist to make the
 * browser lighter were decorations.
 *
 * This module is the single place that applies them, and the single place
 * that decides when a background tab has been idle long enough to be put to
 * sleep.
 *
 * WHY SLEEPING MATTERS
 * --------------------
 * A tab is a renderer process. Not a tab-shaped thing in a renderer process -
 * a renderer process. Each one owns its own compositor, its own JS heap and
 * its own event loop, and it keeps all three busy even when the user is
 * looking somewhere else. Six background tabs on a video site is six
 * processes decoding video that nobody is watching.
 *
 * Putting a tab to sleep closes its view. The renderer process goes with it.
 * That is the difference between "we stopped drawing it" and "it is not
 * running", and it is the only saving big enough to matter.
 */

/**
 * How often the idle sweep runs.
 *
 * Half a minute. Long enough that the sweep itself is never a noticeable
 * cost, short enough that a tab the user walked away from is not still
 * holding a renderer process for long.
 */
const SWEEP_INTERVAL_MS = 30_000;

let sweepTimer: NodeJS.Timeout | null = null;

/**
 * Apply the power settings to every open window.
 *
 * Safe to call often: the controller ignores changes that would not alter
 * anything, so this does not thrash the layout.
 */
export function applyPowerSettings(settings?: Settings): void {
  const s = settings ?? getSettings();

  for (const ctl of controllers()) {
    ctl.setRendererCap(s.ramCap);
    ctl.setEcoMode(s.ecoMode);
  }
}

/**
 * The idle threshold in milliseconds, or 0 when automatic sleeping is off.
 *
 * Low power mode shortens it: the user has asked for the machine to be
 * spared, so a tab that has been quiet for a minute should go.
 */
function idleThresholdMs(): number {
  const s = getSettings();
  const minutes = s.lowPowerMode
    ? Math.min(s.autoSleepMinutes || 1, 1)
    : s.autoSleepMinutes;
  return minutes > 0 ? minutes * 60_000 : 0;
}

/**
 * Put idle background tabs to sleep.
 *
 * The rules:
 *   - the active tab is never touched
 *   - the split-view secondary is never touched
 *   - a tab the user pinned against sleeping is never touched
 *   - a tab that is already asleep is not counted
 *
 * The active tab's `lastAccessedAt` is refreshed on every activation, so
 * "idle" means "not the tab you are looking at, and have not looked at for a
 * while".
 */
export function sweepIdleTabs(now = Date.now()): number {
  const threshold = idleThresholdMs();
  if (threshold <= 0) return 0;

  let slept = 0;

  for (const ctl of controllers()) {
    const activeId = ctl.getActiveTabId();
    const splitId = ctl.getSplitSecondaryTabId();

    for (const row of ctl.sleepingTabs()) {
      if (row.asleep) continue;
      if (row.tabId === activeId) continue;
      if (row.tabId === splitId) continue;
      if (row.pinned) continue;

      // The controller knows when the tab was last used; the strip copy does
      // not, so ask for it directly.
      const idleMs = now - ctl.getLastAccessedAt(row.tabId);
      if (idleMs < threshold) continue;

      if (ctl.hibernateTab(row.tabId)) {
        slept += 1;
        try {
          ctl.chrome.webContents.send("tabs:onSleepChanged", {
            tabId: row.tabId,
            asleep: true,
          });
        } catch {
          /* the chrome may already be gone */
        }
      }
    }
  }

  return slept;
}

/**
 * Start the idle sweep.
 *
 * One timer for the whole app, not one per window: a sweep that ran per
 * window would multiply the work by the number of windows, which is exactly
 * the opposite of what this is for.
 */
export function startPowerWatch(): void {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    try {
      sweepIdleTabs();
    } catch (err) {
      console.warn("[power] idle sweep failed:", err);
    }
  }, SWEEP_INTERVAL_MS);

  // A timer must never be the reason the app refuses to quit.
  sweepTimer.unref?.();
}

/** Stop the idle sweep. */
export function stopPowerWatch(): void {
  if (!sweepTimer) return;
  clearInterval(sweepTimer);
  sweepTimer = null;
}
