import { INTERNAL_PAGE_ALIASES } from "../types/internal-pages";

/**
 * New-tab URLs.
 *
 * The new-tab page is a setting, which means it is a string that can be
 * anything - including `javascript:` (which would run in the context of the
 * new tab), a `file:` path, or a `nexus://` host that does not exist and would
 * 404. Validation happens here so the settings UI, the main process and the
 * tests all agree on what counts as a valid destination.
 */

export const DEFAULT_NEW_TAB_URL = "nexus://newtab";

/**
 * The homepage.
 *
 * Same acceptance rules as the new-tab page - an http(s) URL or a nexus:// page
 * that exists - because it is opened by the browser itself on startup and
 * therefore deserves exactly the same trust. Kept as its own name so the two
 * settings can diverge later without one silently changing the other.
 */
export const DEFAULT_HOMEPAGE = "nexus://newtab";

/**
 * Normalise a new-tab URL, or null when it is not usable.
 *
 * Accepted:
 *   - `nexus://<known page>` (aliases included), with an optional path/query
 *   - `http://` and `https://` URLs
 *
 * Everything else is refused. `javascript:` in particular is not a URL to
 * navigate to - it is code, and a "new tab page" that executes code on every
 * new tab is a trap rather than a preference.
 */
export function normalizeNewTabUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  if (value.startsWith("nexus://")) {
    const rest = value.slice("nexus://".length);
    const host = (rest.split(/[/?#]/)[0] ?? "").toLowerCase();
    if (!host || !INTERNAL_PAGE_ALIASES.has(host)) return null;
    // The host is matched case-insensitively, so it is emitted lower-cased;
    // the path is kept as written because document ids live there.
    return `nexus://${host}${rest.slice(host.length)}`;
  }

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The configured new-tab URL when it is valid, the shipped default otherwise. */
export function newTabUrlOrDefault(raw: string): string {
  return normalizeNewTabUrl(raw) ?? DEFAULT_NEW_TAB_URL;
}

/** The configured homepage when it is valid, the shipped default otherwise. */
export function homepageUrlOrDefault(raw: string): string {
  return normalizeNewTabUrl(raw) ?? DEFAULT_HOMEPAGE;
}
