/**
 * Storage audit for the open page — the `nexus://storage` developer page.
 *
 * Reads localStorage, sessionStorage and cookie NAMES/lengths from an
 * isolated world. Values are never collected: the collector measures
 * lengths only, so secrets in storage cannot leak into the audit page,
 * logs, or IPC payloads. Sizes are estimates (UTF-16 code units × 2, the
 * usual web-storage approximation). IndexedDB is deliberately not
 * enumerated here — `indexedDB.databases()` is async and inconsistently
 * available; DevTools remains the tool for that, and the page says so.
 */

export type StorageEntry = { key: string; bytes: number };

export type CollectedStorage = {
  url: string;
  title: string;
  local: StorageEntry[];
  session: StorageEntry[];
  cookies: { name: string; bytes: number }[];
};

export type StorageStoreSummary = {
  entryCount: number;
  totalBytes: number;
  largest: StorageEntry[];
};

export type StorageSummary = {
  url: string;
  title: string;
  local: StorageStoreSummary;
  session: StorageStoreSummary;
  cookieCount: number;
  cookieBytes: number;
  cookies: { name: string; bytes: number }[];
};

function summarizeStore(entries: StorageEntry[]): StorageStoreSummary {
  const safe = Array.isArray(entries) ? entries : [];
  return {
    entryCount: safe.length,
    totalBytes: safe.reduce((sum, e) => sum + (e.bytes || 0), 0),
    largest: [...safe].sort((a, b) => b.bytes - a.bytes).slice(0, 10),
  };
}

/** Shape collected storage into the page summary. Pure. */
export function summarizeStorage(collected: CollectedStorage): StorageSummary {
  const cookies = Array.isArray(collected.cookies) ? collected.cookies : [];
  return {
    url: collected.url,
    title: collected.title,
    local: summarizeStore(collected.local),
    session: summarizeStore(collected.session),
    cookieCount: cookies.length,
    cookieBytes: cookies.reduce((sum, c) => sum + (c.bytes || 0), 0),
    cookies: [...cookies].sort((a, b) => b.bytes - a.bytes).slice(0, 25),
  };
}

/**
 * Runs inside the page (isolated world). Measures keys/values by length
 * only — value CONTENTS never leave the page. Cookie values likewise:
 * names and lengths only. Caps: 2000 entries per store.
 */
export const STORAGE_COLLECTOR = `(() => {
  const measure = (store) => {
    const out = [];
    try {
      const len = Math.min(store.length, 2000);
      for (let i = 0; i < len; i++) {
        const key = store.key(i);
        if (key === null) continue;
        const value = store.getItem(key) || "";
        out.push({ key: String(key).slice(0, 200), bytes: (String(key).length + value.length) * 2 });
      }
    } catch (e) { return []; }
    return out;
  };
  let cookies = [];
  try {
    cookies = String(document.cookie || "").split(";").map((part) => part.trim()).filter(Boolean).map((pair) => {
      const eq = pair.indexOf("=");
      return {
        name: (eq === -1 ? pair : pair.slice(0, eq)).trim().slice(0, 100),
        bytes: (eq === -1 ? 0 : pair.length - eq - 1) * 2,
      };
    });
  } catch (e) { cookies = []; }
  return JSON.stringify({
    local: measure(window.localStorage),
    session: measure(window.sessionStorage),
    cookies,
  });
})()`;

/** World id for the storage collector; css 9912, perf 9913. */
export const STORAGE_WORLD_ID = 9914;

/** Collect storage sizes from a page's webContents. Null when unreadable. */
export async function collectStorage(wc: Electron.WebContents): Promise<CollectedStorage | null> {
  try {
    const raw = (await wc.executeJavaScriptInIsolatedWorld(
      STORAGE_WORLD_ID,
      [{ code: STORAGE_COLLECTOR }],
      false,
    )) as string;
    const parsed = JSON.parse(raw) as {
      local: StorageEntry[];
      session: StorageEntry[];
      cookies: { name: string; bytes: number }[];
    };
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      local: Array.isArray(parsed.local) ? parsed.local : [],
      session: Array.isArray(parsed.session) ? parsed.session : [],
      cookies: Array.isArray(parsed.cookies) ? parsed.cookies : [],
    };
  } catch {
    return null;
  }
}
