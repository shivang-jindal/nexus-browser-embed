export const nexus = window.nexus;

import { INTERNAL_PAGE_TITLES as SHARED_INTERNAL_PAGE_TITLES } from "@nexus/shared/types/internal-pages";

export const NEW_TAB_URL = "nexus://newtab";

export function isInternal(url: string): boolean {
  return url.startsWith("nexus://");
}

/** Internal page id, e.g. "nexus://history" -> "history". */
export function internalPage(url: string): string | null {
  if (!isInternal(url)) return null;
  const host = url.slice("nexus://".length).replace(/\/.*$/, "");
  return host || "newtab";
}

/**
 * Display names for the internal pages.
 *
 * Kept in step with `internalTitle` in main's window-controller, which is the
 * authoritative one for the tab strip. Both exist because the tab title is
 * owned by main while the window title is owned by the page, and a single
 * value cannot be read from both.
 *
 * Both now read the same registry, so they cannot drift apart again.
 */
export const INTERNAL_PAGE_TITLES: Record<string, string> = {
  ...SHARED_INTERNAL_PAGE_TITLES,
  proton: "VPN",
};

export function hostOf(url: string): string {
  if (isInternal(url)) return "Nexus";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function prettyUrl(url: string): string {
  if (isInternal(url)) {
    const page = internalPage(url);
    return page === "newtab" ? "New Tab" : (page ?? "Nexus");
  }
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${u.hostname.replace(/^www\./, "")}${path}${u.search}`;
  } catch {
    return url;
  }
}

/**
 * Icon glyphs, chosen to avoid shipping an icon font.
 *
 * Ordered most-specific first: several of these domains share a leading word
 * (e.g. twitch.tv and twitch.com), and a bare `startsWith("twitch")` would let
 * the earlier rule swallow the later one.
 */
export function hostIcon(url: string): string {
  if (isInternal(url)) return "◈";
  const h = hostOf(url);

  const exact: Array<[RegExp, string]> = [
    [/^(?:www\.)?youtube\./, "▶"],
    [/^(?:www\.)?youtu\.be/, "▶"],
    [/^(?:www\.)?twitch\.tv/, "◈"],
    [/^(?:www\.)?github\./, "◐"],
    [/^(?:www\.)?gitlab\./, "◑"],
    [/^(?:www\.)?discord(?:app)?\./, "◗"],
    [/^(?:www\.)?reddit\./, "r"],
    [/^(?:www\.)?spotify\./, "◍"],
    [/^(?:www\.)?netflix\./, "N"],
    [/^(?:www\.)?amazon/, "a"],
    [/^(?:www\.)?ebay\./, "e"],
    [/^(?:www\.)?steam/, "S"],
    [/^(?:www\.)?wikipedia\./, "W"],
    [/^(?:www\.)?google\./, "G"],
    [/^(?:www\.)?gmail\./, "M"],
    [/^(?:www\.)?stackoverflow\./, "S"],
    [/^(?:www\.)?linkedin\./, "in"],
    [/^(?:www\.)?twitter|^x\.com/, "𝕏"],
    [/^(?:www\.)?figma\./, "F"],
    [/^(?:www\.)?notion\./, "N"],
    [/^(?:www\.)?chatgpt|^openai\./, "◎"],
    [/^(?:www\.)?huggingface\./, "◍"],
    [/^(?:www\.)?pypi\./, "p"],
    [/^(?:www\.)?docker\./, "☰"],
    [/^(?:www\.)?vercel\./, "▲"],
  ];

  for (const [re, glyph] of exact) {
    if (re.test(h)) return glyph;
  }
  return h.charAt(0).toUpperCase() || "•";
}
/**
 * Is this tab the one in front?
 *
 * `state` carries both "which tab" and "is it loading": a foreground tab that
 * is still fetching is reported as "loading", not "active". Comparing against
 * "active" alone therefore misses every tab that is still loading, which is
 * exactly when a user is most likely to be switching - and left the highlight
 * stranded on the previous tab.
 */
export function isForegroundTab(tab: { state: string }): boolean {
  return tab.state === "active" || tab.state === "loading";
}