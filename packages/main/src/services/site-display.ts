import { stmt, toTs } from "../db";

/**
 * Per-site display preferences.
 *
 * The things a person decides about a WEBSITE rather than about the
 * browser: how far the site is zoomed, and whether it gets the desktop
 * layout.
 *
 * Both are remembered per origin, which is the whole point. A zoom that
 * reset every time you navigated would be a setting you could not use.
 *
 * A "site" here is a HOST, not an origin - `example.com` and
 * `example.com:8080` are the same site for the purpose of "this site is
 * too small", and Chrome works the same way.
 */

export type SiteDisplay = {
  origin: string;
  /** 1 is the browser's own size. */
  zoom: number;
  /** True when the site is asked for the desktop layout. */
  desktop: boolean;
};

/** The zoom bounds. Chrome uses the same range. */
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;

/** The steps the zoom control moves through. */
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

/** The host of a URL, or null if it is not an http(s) address. */
export function hostOf(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/** Clamp a zoom factor into the range the browser will accept. */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom * 100) / 100));
}

/** The stored preferences for a host, or the defaults. */
export function getSiteDisplay(host: string): SiteDisplay {
  const row = stmt<{ zoom: number; desktop: number }, [string]>(
    "SELECT zoom, desktop FROM site_display WHERE origin = ?",
  ).get(host);
  if (!row) return { origin: host, zoom: 1, desktop: false };
  return {
    origin: host,
    zoom: clampZoom(row.zoom),
    desktop: row.desktop === 1,
  };
}

/** Store the zoom for a host. */
export function setSiteZoom(host: string, zoom: number): SiteDisplay {
  const next = clampZoom(zoom);
  stmt<unknown, [string, number, string, number]>(
    `INSERT INTO site_display (origin, zoom, desktop, updated_at)
     VALUES (?, ?, COALESCE((SELECT desktop FROM site_display WHERE origin = ?), 0), ?)
     ON CONFLICT(origin) DO UPDATE SET
       zoom = excluded.zoom,
       updated_at = excluded.updated_at`,
  ).run(host, next, host, toTs(new Date()));
  return { ...getSiteDisplay(host), zoom: next };
}

/** Store the desktop-layout flag for a host. */
export function setSiteDesktop(host: string, desktop: boolean): SiteDisplay {
  const current = getSiteDisplay(host);
  stmt<unknown, [string, number, number, number]>(
    `INSERT INTO site_display (origin, zoom, desktop, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(origin) DO UPDATE SET
       desktop = excluded.desktop,
       updated_at = excluded.updated_at`,
  ).run(host, current.zoom, desktop ? 1 : 0, toTs(new Date()));
  return { ...current, desktop };
}

/** Every host with stored preferences. */
export function listSiteDisplay(): SiteDisplay[] {
  return stmt<{ origin: string; zoom: number; desktop: number }, []>(
    "SELECT origin, zoom, desktop FROM site_display ORDER BY origin",
  )
    .all()
    .map((r) => ({
      origin: r.origin,
      zoom: clampZoom(r.zoom),
      desktop: r.desktop === 1,
    }));
}

/** Forget one host's preferences, or all of them. */
export function clearSiteDisplay(origin?: string): void {
  if (origin) {
    stmt<unknown, [string]>("DELETE FROM site_display WHERE origin = ?").run(origin);
  } else {
    stmt<unknown, []>("DELETE FROM site_display").run();
  }
}

/**
 * The next zoom step up or down from a given factor.
 *
 * The steps are the ones Chrome uses, so the control feels the same in both.
 */
export function nextZoom(current: number, direction: "in" | "out"): number {
  const zoom = clampZoom(current);
  if (direction === "in") {
    return ZOOM_STEPS.find((z) => z > zoom + 0.001) ?? MAX_ZOOM;
  }
  const below = ZOOM_STEPS.filter((z) => z < zoom - 0.001);
  return below.length ? below[below.length - 1]! : MIN_ZOOM;
}
