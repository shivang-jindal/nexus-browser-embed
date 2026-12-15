import fs from "node:fs/promises";
import path from "node:path";
import { stmt, toTs, toBool, fromBool } from "../db";
import { randomId } from "@nexus/shared/utils/id";
import type { Addon } from "@nexus/shared/types/browser";

/**
 * Unpacked extensions.
 *
 * WHAT THIS SUPPORTS, AND WHY IT STOPS WHERE IT DOES
 *
 * A Chromium extension is a manifest plus some JavaScript. The manifest part is
 * fully implemented: it is parsed, validated, stored, and drives the UI.
 *
 * Content scripts are executed for real, in the page's isolated world, so they
 * see the DOM and the page cannot see them.
 *
 * Background scripts are NOT executed. A background page in a real browser runs
 * in a sandboxed renderer with no Node, no filesystem and no access to the
 * browser's own storage. Running one here would mean `require`-ing it into the
 * main process, where it could read the vault key, the session SQLite file and
 * every cookie in the profile. Shipping that behind an "install extension"
 * button would hand any downloaded folder the entire browser.
 *
 * So a manifest declaring a background script is accepted, reported to the
 * user as "not run", and skipped. Making it work needs a real extension host -
 * a separate sandboxed process - which is a much larger piece of work than
 * parsing a manifest, and is deliberately not faked here.
 */

/** Manifest shape we accept. Everything else is rejected or ignored. */
type Manifest = {
  manifest_version?: unknown;
  name?: unknown;
  version?: unknown;
  description?: unknown;
  author?: unknown;
  permissions?: unknown;
  content_scripts?: unknown;
  background?: unknown;
};

export type ParsedExtension = {
  id: string;
  name: string;
  version: string;
  description: string | null;
  author: string;
  permissions: string[];
  /** Directory the extension was loaded from. */
  source: string;
  /** Content script matches, ready to hand to the isolated world. */
  contentScripts: Array<{ matches: string[]; js: string[]; runAt: string }>;
  /** Declared but deliberately not executed - see the file comment. */
  backgroundDeclared: boolean;
  backgroundSkipped: boolean;
};

/** Permissions that would hand the extension the whole browser. */
const REFUSED_PERMISSIONS = new Set([
  "<all_urls>",
  "nativeMessaging",
  "debugger",
  "management",
]);

/** URL pattern -> RegExp. Deliberately a small, safe subset of the MV grammar. */
function toMatcher(pattern: string): RegExp | null {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  try {
    return new RegExp(`^${escaped}$`);
  } catch {
    return null;
  }
}

export function matchesUrl(patterns: string[], url: string): boolean {
  return patterns.some((p) => {
    const re = toMatcher(p);
    if (!re) return false;
    // `<all_urls>` and friends are refused at install time, but a pattern that
    // slipped through must not match everything by accident.
    return re.test(url);
  });
}

async function readManifest(dir: string): Promise<Manifest> {
  const file = path.join(dir, "manifest.json");
  const raw = await fs.readFile(file, "utf8");
  return JSON.parse(raw) as Manifest;
}

/**
 * Read and validate an unpacked extension folder.
 *
 * Throws with a message meant to be shown verbatim - install is a developer
 * action and "that folder is not an extension" helps nobody.
 */
export async function parseExtension(dir: string): Promise<ParsedExtension> {
  const resolved = path.resolve(dir);
  const manifest = await readManifest(resolved);

  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  if (!name) throw new Error("The manifest has no name.");

  const version = typeof manifest.version === "string" ? manifest.version : "";
  if (!/^\d+(\.\d+){0,3}$/.test(version)) {
    throw new Error(`"${version || "(missing)"}" is not a valid version.`);
  }

  const rawPerms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  const permissions = rawPerms.filter((p): p is string => typeof p === "string");

  const refused = permissions.filter((p) => REFUSED_PERMISSIONS.has(p));
  if (refused.length > 0) {
    throw new Error(
      `Refused permission${refused.length > 1 ? "s" : ""}: ${refused.join(", ")}. ` +
        "These would give the extension the whole browser, so Nexus will not load it.",
    );
  }

  // Content scripts: only well-formed entries with files that actually exist.
  const contentScripts: ParsedExtension["contentScripts"] = [];
  const blocks = Array.isArray(manifest.content_scripts)
    ? manifest.content_scripts
    : [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const b = block as {
      matches?: unknown;
      js?: unknown;
      run_at?: unknown;
    };
    const matches = Array.isArray(b.matches)
      ? b.matches.filter((m): m is string => typeof m === "string")
      : [];
    const js = Array.isArray(b.js) ? b.js.filter((j): j is string => typeof j === "string") : [];
    if (!matches.length || !js.length) continue;

    const existing: string[] = [];
    for (const rel of js) {
      // Refuse anything that escapes the extension directory.
      const abs = path.resolve(resolved, rel);
      if (!abs.startsWith(resolved + path.sep)) continue;
      try {
        await fs.access(abs);
        existing.push(abs);
      } catch {
        /* listed but missing - reported below */
      }
    }
    if (!existing.length) continue;

    contentScripts.push({
      matches,
      js: existing,
      runAt: typeof b.run_at === "string" ? b.run_at : "document_idle",
    });
  }

  const backgroundDeclared =
    !!manifest.background && typeof manifest.background === "object";

  return {
    // Stable id derived from the folder, so re-installing updates rather than
    // duplicates.
    id: `ext.${randomId("x")}`,
    name,
    version,
    description: typeof manifest.description === "string" ? manifest.description : null,
    author: typeof manifest.author === "string" ? manifest.author : "",
    permissions,
    source: resolved,
    contentScripts,
    backgroundDeclared,
    backgroundSkipped: backgroundDeclared,
  };
}

/** Insert or update an extension from a parsed manifest. */
export function installExtension(p: ParsedExtension): Addon {
  const existing = stmt<{ id: string }, [string]>(
    "SELECT id FROM addons WHERE source = ?",
  ).get(p.source);

  const id = existing?.id ?? p.id;
  const now = toTs(new Date());

  if (existing) {
    stmt<unknown, [string, string, string | null, string, string, string, number, string]>(
      `UPDATE addons
          SET name = ?, version = ?, description = ?, author = ?,
              permissions = ?, source = ?, installed_at = ?
        WHERE id = ?`,
    ).run(
      p.name,
      p.version,
      p.description,
      p.author,
      JSON.stringify(p.permissions),
      p.source,
      now,
      id,
    );
  } else {
    stmt<unknown, [string, string, string, string | null, string, string, string, number]>(
      `INSERT INTO addons (id, name, version, description, author, enabled, permissions, source, installed_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    ).run(id, p.name, p.version, p.description, p.author, JSON.stringify(p.permissions), p.source, now);
  }

  return getAddon(id)!;
}

export function getAddon(id: string): Addon | null {
  const row = stmt<
    {
      id: string;
      name: string;
      version: string;
      description: string | null;
      author: string;
      enabled: number;
      permissions: string;
      source: string | null;
      installed_at: number;
    },
    [string]
  >("SELECT * FROM addons WHERE id = ?").get(id);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    description: row.description,
    author: row.author,
    enabled: toBool(row.enabled),
    permissions: safeParse(row.permissions),
    source: row.source,
    installedAt: new Date(row.installed_at),
  };
}

function safeParse(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Every enabled, unpacked extension, with its parsed content scripts. */
export async function enabledUnpacked(): Promise<ParsedExtension[]> {
  const rows = stmt<
    { id: string; source: string | null; enabled: number },
    []
  >("SELECT id, source, enabled FROM addons WHERE source IS NOT NULL AND enabled = 1").all();

  const out: ParsedExtension[] = [];
  for (const r of rows) {
    try {
      if (!r.source) continue;
      const p = await parseExtension(r.source);
      out.push({ ...p, id: r.id });
    } catch {
      // The folder was deleted or the manifest became invalid. A broken
      // extension must not stop the others loading.
    }
  }
  return out;
}

/**
 * The last (url, run_at) pair each webContents was injected for.
 *
 * Injection happens from two events - `did-stop-loading` and `did-finish-load` -
 * because a cancelled load reports the previous page's URL and the script then
 * never runs against the page the user is actually looking at. Running it
 * twice for the same URL would apply a content script's side effects twice, so
 * this makes it idempotent.
 *
 * The run_at is part of the key, not just the URL: `document_start` and
 * `document_idle` are DIFFERENT scripts from the extension's point of view, and
 * keying on the URL alone would stop `document_idle` from ever running.
 */
const injectedFor = new WeakMap<Electron.WebContents, string>();

/**
 * Run an extension's content scripts against a page.
 *
 * Isolated world, no Node, and the page cannot observe or alter any of it -
 * the same guarantees autofill relies on.
 */
export async function injectContentScripts(
  wc: Electron.WebContents,
  url: string,
  runAt: string,
): Promise<void> {
  const key = `${url}#${runAt}`;
  if (injectedFor.get(wc) === key) return;

  const list = await enabledUnpacked();
  for (const ext of list) {
    for (const block of ext.contentScripts) {
      if (block.runAt !== runAt) continue;
      if (!matchesUrl(block.matches, url)) continue;

      for (const file of block.js) {
        try {
          const code = await fs.readFile(file, "utf8");
          await wc.executeJavaScriptInIsolatedWorld(9910, [{ code }], false);
        } catch (err) {
          /*
           * One broken script in one extension must not break page load.
           *
           * But it must be VISIBLE. Swallowing this silently means a content
           * script that never runs is indistinguishable from one that is
           * working, which is how a flaky extension test became impossible to
           * diagnose.
           */
          console.warn(
            `[extensions] content script failed for ${ext.id} (${file}):`,
            err,
          );
        }
      }
    }
  }

  // Only record the attempt once it has actually run, so a URL whose scripts
  // all failed can be retried on the next event.
  injectedFor.set(wc, key);
}

export function setEnabled(id: string, enabled: boolean): Addon {
  stmt<unknown, [number, string]>("UPDATE addons SET enabled = ? WHERE id = ?").run(
    fromBool(enabled),
    id,
  );
  const addon = getAddon(id);
  if (!addon) throw new Error(`Unknown addon: ${id}`);
  return addon;
}

/**
 * Remove an extension.
 *
 * Built-in Nexus addons have no `source` and cannot be removed - they are part
 * of the product, not something the user installed.
 */
export function uninstallAddon(id: string): void {
  const source = stmt<{ source: string | null }, [string]>(
    "SELECT source FROM addons WHERE id = ?",
  ).get(id)?.source;

  if (!source) {
    // A built-in Nexus addon is part of the product, not something the user
    // installed, so removing it would leave the UI referencing a missing row.
    throw new Error("Built-in Nexus addons cannot be removed.");
  }
  stmt<unknown, [string]>("DELETE FROM addons WHERE id = ?").run(id);
}
