export type Engine = {
  id: string;
  name: string;
  urlTemplate: string;
};

export const ENGINES: Engine[] = [
  { id: "google", name: "Google", urlTemplate: "https://www.google.com/search?q=%s" },
  { id: "bing", name: "Bing", urlTemplate: "https://www.bing.com/search?q=%s" },
  { id: "duckduckgo", name: "DuckDuckGo", urlTemplate: "https://duckduckgo.com/?q=%s" },
  { id: "youtube", name: "YouTube", urlTemplate: "https://www.youtube.com/results?search_query=%s" },
  { id: "github", name: "GitHub", urlTemplate: "https://github.com/search?q=%s" },
  { id: "wikipedia", name: "Wikipedia", urlTemplate: "https://en.wikipedia.org/w/index.php?search=%s" },
  { id: "maps", name: "Maps", urlTemplate: "https://www.google.com/maps/search/%s" },
];

const LOOKS_LIKE_DOMAIN =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/** IP literal, incl. IPv6 and port forms. */
const IP_LITERAL = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$|^\[[0-9a-f:]+\](:\d+)?$/i;

export type Classification =
  | { kind: "url"; url: string }
  | { kind: "search"; url: string; query: string }
  | { kind: "internal"; url: string };

/**
 * Turn whatever the user typed into something loadable.
 *
 * Order matters: explicit schemes win, then internal pages, then bare hosts
 * (localhost/IP/known TLD), and everything else is treated as a search query.
 */
export function classify(rawInput: string, engineId = "google"): Classification {
  const input = rawInput.trim();
  if (!input) return { kind: "internal", url: "nexus://newtab" };

  const lower = input.toLowerCase();
  if (lower === "newtab" || lower === "about:newtab") {
    return { kind: "internal", url: "nexus://newtab" };
  }

  if (input.startsWith("nexus://")) {
    return { kind: "internal", url: input };
  }

  if (HAS_SCHEME.test(input)) {
    const scheme = input.slice(0, input.indexOf(":")).toLowerCase();
    if (scheme === "http" || scheme === "https" || scheme === "file") {
      return { kind: "url", url: input };
    }
    // view-source:, javascript:, data: and friends are rejected outright.
    return { kind: "search", url: buildSearch(input, engineId), query: input };
  }

  const candidate = `https://${input}`;
  try {
    const u = new URL(candidate);
    const host = u.hostname.toLowerCase();
    const isHost =
      LOCAL_HOSTS.has(host) || IP_LITERAL.test(host) || LOOKS_LIKE_DOMAIN.test(input);
    if (isHost) return { kind: "url", url: candidate };
  } catch {
    /* fall through to search */
  }

  return { kind: "search", url: buildSearch(input, engineId), query: input };
}

export function buildSearch(query: string, engineId = "google"): string {
  // Resolved through the engines service so a user's own engines work
  // everywhere, not only where they were created. Falls back to the first
  // built-in if the id no longer resolves, so a stale setting can never break
  // searching entirely.
  let template: string;
  try {
    const { templateFor } = require("./engines") as typeof import("./engines");
    template = templateFor(engineId);
  } catch {
    template = (ENGINES.find((e) => e.id === engineId) ?? ENGINES[0]!).urlTemplate;
  }
  return template.replace("%s", encodeURIComponent(query));
}

/** Host shown in the omnibox for a URL. */
export function displayHost(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === "nexus:") return u.host || "nexus";
    return u.hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}