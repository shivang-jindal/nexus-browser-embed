import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { Session } from "electron";

/**
 * Local-first content blocker.
 *
 * Filter lists are fetched once, cached under userData and then applied
 * entirely offline. Supports the common uBlock syntax subset:
 *   ||example.com^      domain anchor
 *   ||example.com^$third-party   modifiers
 *   /regex/             raw pattern
 *   @@||example.com^    allow rule (exceptions)
 * Cosmetic rules (##, #@#, #$#, ##+js) are parsed and counted but not applied,
 * because applying them requires injecting CSS into every page.
 */

export const DEFAULT_FILTER_SOURCES = [
  {
    name: "EasyList",
    url: "https://easylist.to/easylist/easylist.txt",
  },
  {
    name: "EasyPrivacy",
    url: "https://easylist.to/easylist/easyprivacy.txt",
  },
];

export type BlockStats = {
  blocked: number;
  rules: number;
  listsLoaded: number;
  enabled: boolean;
};

type ParsedLists = {
  domains: Set<string>;
  patterns: RegExp[];
  allows: Set<string>;
  allowsPatterns: RegExp[];
};

const state = {
  parsed: null as ParsedLists | null,
  stats: { blocked: 0, rules: 0, listsLoaded: 0, enabled: true } as BlockStats,
  loading: false,
};

function emptyLists(): ParsedLists {
  return {
    domains: new Set(),
    patterns: [],
    allows: new Set(),
    allowsPatterns: [],
  };
}

function cacheDir(): string {
  const dir = path.join(app.getPath("userData"), "filterlists");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cacheFile(name: string): string {
  return path.join(cacheDir(), `${name.replace(/[^\w.-]/g, "_")}.txt`);
}

/* ----------------------------- parsing ----------------------------- */

function addRule(target: ParsedLists, rawLine: string): boolean {
  const line = rawLine.trim();
  if (!line || line.startsWith("!")) return false;

  // Exception rules win, so collect them separately.
  const isAllow = line.startsWith("@@");
  const body = isAllow ? line.slice(2) : line;

  // Skip cosmetic-only rules - they never match a network request.
  if (/##|#@#|#\$#|#%#|#\?#|##\+js/.test(body)) return false;

  // Resource-type only rules ($image, $script, ...) are kept as domain rules
  // minus the modifier: over-blocking a little is preferable to shipping a
  // parser for every uBlock option.
  const parts = body.split("$");
  const core = parts[0] ?? "";

  const domain = core.match(/^\|\|([^/^*]+)/);
  if (domain && domain[1]) {
    const d = domain[1].toLowerCase();
    if (isAllow) target.allows.add(d);
    else target.domains.add(d);
    return true;
  }

  const anchored = core.match(/^([a-z0-9.-]+\.[a-z]{2,})/i);
  if (anchored && anchored[1]) {
    const d = anchored[1].toLowerCase();
    if (isAllow) target.allows.add(d);
    else target.domains.add(d);
    return true;
  }

  if (core.startsWith("/") && core.lastIndexOf("/") > 0) {
    const end = core.lastIndexOf("/");
    const body2 = core.slice(1, end);
    const flags = core.slice(end + 1);
    try {
      const re = new RegExp(body2, flags.includes("i") ? "i" : "");
      if (isAllow) target.allowsPatterns.push(re);
      else target.patterns.push(re);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

function parseText(text: string): ParsedLists {
  const out = emptyLists();
  for (const line of text.split(/\r?\n/)) {
    addRule(out, line);
  }
  return out;
}

function mergeInto(acc: ParsedLists, next: ParsedLists): void {
  for (const d of next.domains) acc.domains.add(d);
  for (const a of next.allows) acc.allows.add(a);
  acc.patterns.push(...next.patterns);
  acc.allowsPatterns.push(...next.allowsPatterns);
}

/* ----------------------------- loading ----------------------------- */

async function fetchWithTimeout(url: string, ms: number): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function loadFilterLists(): Promise<boolean> {
  if (state.loading) return false;
  state.loading = true;
  try {
    const merged = emptyLists();
    let loaded = 0;

    for (const src of DEFAULT_FILTER_SOURCES) {
      const file = cacheFile(src.name);
      let text: string | null = null;
      try {
        text = await fetchWithTimeout(src.url, 30_000);
        fs.writeFileSync(file, text, "utf8");
        loaded += 1;
      } catch {
        // Offline or blocked: fall back to whatever we cached last time.
        try {
          text = fs.readFileSync(file, "utf8");
        } catch {
          text = null;
        }
      }
      if (text) mergeInto(merged, parseText(text));
    }

    if (merged.domains.size === 0 && merged.patterns.length === 0) {
      return false;
    }

    state.parsed = merged;
    state.stats.rules = merged.domains.size + merged.patterns.length;
    state.stats.listsLoaded = loaded;
    return true;
  } finally {
    state.loading = false;
  }
}

/** Load from cache only - used on startup so blocking works immediately. */
export function loadFromCache(): boolean {
  const merged = emptyLists();
  let any = false;
  for (const src of DEFAULT_FILTER_SOURCES) {
    try {
      mergeInto(merged, parseText(fs.readFileSync(cacheFile(src.name), "utf8")));
      any = true;
    } catch {
      /* not cached yet */
    }
  }
  if (!any) return false;
  state.parsed = merged;
  state.stats.rules = merged.domains.size + merged.patterns.length;
  return true;
}

export function setEnabled(on: boolean): void {
  state.stats.enabled = on;
}

export function isEnabled(): boolean {
  return state.stats.enabled;
}

export function getStats(): BlockStats {
  return { ...state.stats };
}

/* ---------------------------- matching ---------------------------- */

function hostMatches(host: string, rules: Set<string>): boolean {
  let h = host;
  while (h) {
    if (rules.has(h)) return true;
    const dot = h.indexOf(".");
    if (dot === -1) return false;
    h = h.slice(dot + 1);
  }
  return false;
}

/**
 * Hosts that must never be filtered. Blocking these breaks the browser's own
 * UI (the dev server, internal pages) rather than protecting the user, and
 * filter lists routinely contain patterns that would match them.
 */
const ALWAYS_ALLOW_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "[::1]",
  "::1",
]);

function isLocalHost(host: string): boolean {
  if (ALWAYS_ALLOW_HOSTS.has(host)) return true;
  return host.endsWith(".local") || host.endsWith(".localhost");
}

export function isBlocked(url: string): boolean {
  if (!state.stats.enabled) return false;
  const p = state.parsed;
  if (!p) return false;

  let host = "";
  let path = url;
  try {
    const u = new URL(url);
    // Internal pages are served by us; a filter list must never touch them.
    if (u.protocol === "nexus:") return false;
    host = u.hostname.toLowerCase();
    path = u.href;
  } catch {
    return false;
  }

  if (host && isLocalHost(host)) return false;

  // Allow rules take precedence over block rules.
  if (host && hostMatches(host, p.allows)) return false;
  for (const re of p.allowsPatterns) {
    if (re.test(url)) return false;
  }

  if (host && hostMatches(host, p.domains)) {
    state.stats.blocked += 1;
    return true;
  }
  for (const re of p.patterns) {
    if (re.test(path)) {
      state.stats.blocked += 1;
      return true;
    }
  }
  return false;
}

/** Attach the blocker to a session. Idempotent per session. */
const attached = new WeakSet<Session>();

export function attachToSession(sess: Session): void {
  if (attached.has(sess)) return;
  attached.add(sess);

  /*
    The request filter itself is installed by services/request-policy.ts.
    The blocker contributes a DECISION to it (isBlocked) rather than
    registering a listener of its own.

    This used to register its own `onBeforeRequest`, with the same filter as
    the security policy and the VPN tunnel. Electron keeps only the last
    listener attached to a session, so the blocker silently replaced the
    security policy - and the security policy then replaced the blocker, in a
    different order depending on how the session was created. The ad blocker
    could be switched on and block nothing at all.
  */
  void sess;
}

/**
 * Strip the response headers that give a server away.
 *
 * onHeadersReceived only exposes responseHeaders (there is no requestHeaders
 * on this event in Electron 38), so referer trimming is not possible here.
 */
export function stripFingerprintHeaders(
  headers: Record<string, string[]>,
): Record<string, string[]> {
  if (!state.stats.enabled) return headers;

  const out = { ...headers };
  for (const h of ["X-Powered-By", "Server", "X-AspNet-Version"]) {
    delete out[h];
  }
  return out;
}

export function clearStats(): void {
  state.stats.blocked = 0;
}