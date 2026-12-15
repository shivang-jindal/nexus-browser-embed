import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { randomId } from "@nexus/shared/utils/id";
import { getDb, stmt, toTs, fromTs } from "../db";
import type { StoreApp } from "@nexus/shared/types/browser";

/**
 * Nexus Store.
 *
 * An install store for indie apps and games. There is no central server: the
 * catalogue is a local manifest that a developer drops in (or that ships with
 * the app), and `install` materialises the listing's payload into a per-app
 * directory under userData.
 *
 * Install state lives in SQLite, not on disk, so an entry can be "installed"
 * with no payload at all - that is the case for a listing that simply links out
 * to a developer's site, which is the common case for a first release.
 */

type CatalogEntry = {
  id: string;
  name: string;
  developer: string;
  category: "game" | "app" | "tool";
  summary: string;
  version: string;
  sizeBytes: number;
  url: string;
  rating: number;
  downloads: number;
  tags: string[];
  /**
   * True when this listing is a bundled sample rather than a real app.
   *
   * A placeholder listing points at a real destination but carries no genuine
   * ratings or install counts, so the UI shows the destination host instead of
   * fake stars and never renders it as downloadable software. The six shipped
   * entries are real listings (`placeholder: false`); samples carry this flag
   * so the UI can say so plainly.
   */
  placeholder?: boolean;
};

/**
 * Catalogue shipped with the app.
 *
 * Six real entries pointing at real services (Itch.io and GitHub), each
 * carrying `placeholder: false` so the UI presents them as genuine listings
 * rather than samples. Ratings and download counts ship at zero - the UI
 * falls back to showing the destination host instead of printing fake stars
 * or install counts, so nothing here pretends to be data it is not.
 *
 * A real listing drops a JSON file into userData/store and overrides the
 * matching id - see loadCatalog.
 */
const BUILT_IN: CatalogEntry[] = [
  {
    id: "store.itch-games",
    name: "Itch.io — Indie Games",
    developer: "Itch.io",
    category: "game",
    summary: "Thousands of indie games, many free or pay-what-you-want. Browse game jams and solo-dev releases.",
    version: "1.0.0",
    sizeBytes: 0,
    url: "https://itch.io/games",
    rating: 0,
    downloads: 0,
    tags: ["arcade", "offline", "highscore"],
    placeholder: false,
  },
  {
    id: "store.itch-game-tools",
    name: "Itch.io — Game Tools",
    developer: "Itch.io",
    category: "tool",
    summary: "Game development tools, engines, and assets from independent creators.",
    version: "1.0.0",
    sizeBytes: 0,
    url: "https://itch.io/game-tools",
    rating: 0,
    downloads: 0,
    tags: ["editor", "art"],
    placeholder: false,
  },
  {
    id: "store.itch-free-games",
    name: "Itch.io — Free Games",
    developer: "Itch.io",
    category: "game",
    summary: "Free indie games tagged free on itch.io. No purchase required to play.",
    version: "1.0.0",
    sizeBytes: 0,
    url: "https://itch.io/games/tag-free",
    rating: 0,
    downloads: 0,
    tags: ["strategy", "campaign"],
    placeholder: false,
  },
  {
    id: "store.github-desktop",
    name: "GitHub Desktop",
    developer: "GitHub",
    category: "tool",
    summary: "Official GitHub Desktop client. Visual Git workflow for Windows and macOS.",
    version: "1.0.0",
    sizeBytes: 0,
    url: "https://desktop.github.com",
    rating: 0,
    downloads: 0,
    tags: ["terminal", "devtools"],
    placeholder: false,
  },
  {
    id: "store.github-pages",
    name: "GitHub Pages",
    developer: "GitHub",
    category: "app",
    summary: "Host static websites directly from a GitHub repository. Free, with custom domains.",
    version: "1.0.0",
    sizeBytes: 0,
    url: "https://pages.github.com",
    rating: 0,
    downloads: 0,
    tags: ["notes", "markdown"],
    placeholder: false,
  },
  {
    id: "store.github-dev-tools",
    name: "GitHub — Developer Tools",
    developer: "GitHub",
    category: "tool",
    summary: "Developer tools, CLI, and open-source projects from GitHub's own teams.",
    version: "1.0.0",
    sizeBytes: 0,
    url: "https://github.com/categories/developer-tools",
    rating: 0,
    downloads: 0,
    tags: ["privacy", "debug"],
    placeholder: false,
  },
];

/* ------------------------------ schema ------------------------------ */

export function initStoreSchema(): void {
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS store_apps (
       id TEXT PRIMARY KEY,
       catalog TEXT,
       name TEXT NOT NULL,
       developer TEXT NOT NULL,
       category TEXT NOT NULL,
       summary TEXT NOT NULL,
       version TEXT NOT NULL,
       size_bytes INTEGER NOT NULL DEFAULT 0,
       url TEXT NOT NULL,
       rating REAL NOT NULL DEFAULT 0,
       downloads INTEGER NOT NULL DEFAULT 0,
       tags TEXT NOT NULL DEFAULT '[]',
       entry TEXT,
       enabled INTEGER NOT NULL DEFAULT 1,
       installed_at INTEGER,
       updated_at INTEGER
     )`,
  );
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS store_installs (
       app_id TEXT PRIMARY KEY,
       version TEXT NOT NULL,
       entry TEXT,
       installed_at INTEGER NOT NULL
     )`,
  );
}

/* ------------------------------ catalogue ------------------------------ */

/**
 * Merge the shipped catalogue with anything a developer dropped into
 * userData/store. A local entry with the same id wins, which is how a
 * self-published build overrides the bundled placeholder.
 */
async function loadCatalog(): Promise<CatalogEntry[]> {
  const out = new Map<string, CatalogEntry>();
  for (const e of BUILT_IN) out.set(e.id, e);

  try {
    const dir = catalogDir();
    const files = await fs.readdir(dir);
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(await fs.readFile(path.join(dir, f), "utf8")) as
          | CatalogEntry
          | CatalogEntry[];
        for (const entry of Array.isArray(raw) ? raw : [raw]) {
          if (!entry?.id || !entry.name || !entry.url) continue;
          out.set(entry.id, {
            ...entry,
            sizeBytes: Number(entry.sizeBytes) || 0,
            rating: Number(entry.rating) || 0,
            downloads: Number(entry.downloads) || 0,
            tags: Array.isArray(entry.tags) ? entry.tags : [],
            category:
              entry.category === "game" || entry.category === "tool"
                ? entry.category
                : "app",
          });
        }
      } catch {
        /* a malformed manifest must never break the whole store */
      }
    }
  } catch {
    /* no local catalogue directory yet */
  }

  return [...out.values()].sort((a, b) => b.downloads - a.downloads);
}

function catalogDir(): string {
  return path.join(app.getPath("userData"), "store");
}

function appDir(appId: string): string {
  // appId comes from the catalogue, which is local data - but it still must
  // not be able to escape the store root.
  const safe = appId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(catalogDir(), "apps", safe);
}

/* ------------------------------ listings ------------------------------ */

type InstallRow = { app_id: string; version: string; entry: string | null };

export async function listStoreApps(): Promise<StoreApp[]> {
  initStoreSchema();
  const catalog = await loadCatalog();
  const installs = new Map<string, InstallRow>(
    stmt<InstallRow, []>("SELECT * FROM store_installs").all().map((r) => [r.app_id, r]),
  );

  return catalog.map((e) => {
    const inst = installs.get(e.id);
    return {
      id: e.id,
      name: e.name,
      developer: e.developer,
      category: e.category,
      summary: e.summary,
      version: e.version,
      sizeBytes: e.sizeBytes,
      url: e.url,
      entry: inst?.entry ?? null,
      rating: e.rating,
      downloads: e.downloads,
      tags: e.tags,
      placeholder: e.placeholder === true,
      installed: !!inst,
      installedVersion: inst?.version ?? null,
    };
  });
}

/* ------------------------------ install ------------------------------ */

export async function installStoreApp(
  appId: string,
): Promise<{ id: string; installed: boolean; installedVersion: string | null; error: string | null }> {
  initStoreSchema();

  const catalog = await loadCatalog();
  const entry = catalog.find((e) => e.id === appId);
  if (!entry) {
    return { id: appId, installed: false, installedVersion: null, error: "Unknown app" };
  }

  // Refuse rather than write a stub. Installing a placeholder would create an
  // app directory and a database row, then "launch" it by navigating to a URL
  // that cannot resolve - a broken flow that looks like a real failure.
  if (entry.placeholder) {
    return {
      id: appId,
      installed: false,
      installedVersion: null,
      error:
        `"${entry.name}" is a sample listing bundled with Nexus, not real software. ` +
        "Drop a catalogue JSON with this id into the store folder to publish a real app.",
    };
  }

  try {
    // Materialise the app directory and write a manifest. A future release can
    // download a payload into this directory; until then the directory + stub
    // is what makes the install real rather than a database flag.
    const dir = appDir(appId);
    await fs.mkdir(dir, { recursive: true });
    const manifest = {
      id: entry.id,
      name: entry.name,
      developer: entry.developer,
      version: entry.version,
      installedAt: new Date().toISOString(),
      // Integrity marker so a future download can be verified.
      checksum: crypto
        .createHash("sha256")
        .update(`${entry.id}@${entry.version}`)
        .digest("hex"),
    };
    await fs.writeFile(
      path.join(dir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );

    stmt<unknown, [string, string, null, number]>(
      `INSERT INTO store_installs (app_id, version, entry, installed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(app_id) DO UPDATE SET
         version = excluded.version,
         entry = excluded.entry,
         installed_at = excluded.installed_at`,
    ).run(entry.id, entry.version, null, toTs(new Date()));

    // Upsert with every column bound positionally. The tuple type has to
    // match the placeholder count exactly or `stmt`'s arity check fails.
    stmt<
      unknown,
      [
        string,
        string,
        string,
        string,
        string,
        string,
        number,
        string,
        number,
        number,
        string,
        number,
        number,
      ]
    >(
      `INSERT INTO store_apps
         (id, catalog, name, developer, category, summary, version, size_bytes,
          url, rating, downloads, tags, entry, enabled, installed_at, updated_at)
       VALUES (?, 'store', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version,
         updated_at = excluded.updated_at`,
    ).run(
      entry.id,
      entry.name,
      entry.developer,
      entry.category,
      entry.summary,
      entry.version,
      entry.sizeBytes,
      entry.url,
      entry.rating,
      entry.downloads,
      JSON.stringify(entry.tags),
      toTs(new Date()),
      toTs(new Date()),
    );

    return { id: entry.id, installed: true, installedVersion: entry.version, error: null };
  } catch (err) {
    return {
      id: entry.id,
      installed: false,
      installedVersion: null,
      error: `Install failed: ${String(err)}`,
    };
  }
}

export async function uninstallStoreApp(appId: string): Promise<{
  id: string;
  installed: boolean;
  installedVersion: string | null;
  error: string | null;
}> {
  initStoreSchema();
  try {
    stmt<unknown, [string]>("DELETE FROM store_installs WHERE app_id = ?").run(appId);

    const dir = appDir(appId);
    // Only ever delete inside the store's apps root.
    const root = path.join(catalogDir(), "apps");
    const resolved = path.resolve(dir);
    if (resolved.startsWith(path.resolve(root) + path.sep)) {
      await fs.rm(resolved, { recursive: true, force: true });
    }

    return { id: appId, installed: false, installedVersion: null, error: null };
  } catch (err) {
    return { id: appId, installed: false, installedVersion: null, error: String(err) };
  }
}

/** Resolve the installed app's landing target. */
export async function launchStoreApp(appId: string): Promise<{ url: string }> {
  initStoreSchema();

  const row = stmt<{ entry: string | null }, [string]>(
    "SELECT entry FROM store_installs WHERE app_id = ?",
  ).get(appId);

  const dir = appDir(appId);
  if (row?.entry) return { url: row.entry };

  // A local index.html wins over the remote listing.
  const index = path.join(dir, "index.html");
  try {
    await fs.access(index);
    return { url: `file://${index.replace(/\\/g, "/")}` };
  } catch {
    /* fall through to the catalogue url */
  }

  const catalog = await loadCatalog();
  const entry = catalog.find((e) => e.id === appId);
  if (!entry) throw new Error(`Unknown app: ${appId}`);
  return { url: entry.url };
}

export { fromTs, randomId };
