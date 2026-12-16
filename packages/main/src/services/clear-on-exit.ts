/**
 * Clear browsing data on exit.
 *
 * `clearOnExit` is a promise made at quit time, when there is no user left to
 * ask - so the work lives in a small, testable function rather than inline in
 * the `before-quit` handler. Only the data a browser session accumulates is
 * cleared: cookies, site storage, the HTTP cache and HTTP auth. History,
 * downloads, bookmarks, saved tabs and the password vault are durable user
 * data and are deliberately left alone.
 */

/**
 * Storage kinds cleared from each profile session.
 *
 * The same list `data:clear` uses for "cookies" - one definition of what
 * "site data" means in this browser, so the menu item and the quit path cannot
 * drift apart.
 */
export const EXIT_STORAGES = [
  "cookies",
  "localstorage",
  "indexdb",
  "websql",
  "serviceworkers",
] as const;

/** The slice of Electron's Session this needs, so tests can pass a fake. */
export type ClearableSession = {
  clearStorageData(options?: { storages?: string[] }): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache(): Promise<void>;
};

export type ClearOutcome = {
  /** Sessions fully cleared. */
  cleared: number;
  /** Sessions where at least one clear call failed. */
  failed: number;
};

/**
 * Clear every given session.
 *
 * One session failing (a profile already torn down, a locked cache file) must
 * not stop the others - the point is to leave as little behind as possible,
 * and the result reports what actually happened rather than assuming success.
 */
export async function clearSessionData(
  sessions: ClearableSession[],
): Promise<ClearOutcome> {
  let cleared = 0;
  let failed = 0;

  for (const sess of sessions) {
    try {
      await sess.clearStorageData({ storages: [...EXIT_STORAGES] });
      await sess.clearCache();
      await sess.clearAuthCache();
      cleared += 1;
    } catch {
      failed += 1;
    }
  }

  return { cleared, failed };
}
