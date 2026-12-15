import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

export type Db = Database.Database;

let instance: Db | null = null;

/**
 * Ordered, append-only migrations. Each runs exactly once inside a transaction
 * and is recorded in `schema_migrations` by its applied timestamp.
 */
const MIGRATIONS: Array<{ id: string; sql: string }> = [
  {
    id: "001-profiles",
    sql: `
      CREATE TABLE IF NOT EXISTS profiles (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        email        TEXT,
        avatar       TEXT,
        color        TEXT NOT NULL DEFAULT '#00e676',
        is_default   INTEGER NOT NULL DEFAULT 0,
        sync_enabled INTEGER NOT NULL DEFAULT 1,
        theme_id     TEXT,
        created_at   INTEGER NOT NULL
      );
    `,
  },
  {
    id: "002-workspaces",
    sql: `
      CREATE TABLE IF NOT EXISTS workspaces (
        id           TEXT PRIMARY KEY,
        profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        color        TEXT NOT NULL DEFAULT '#00e676',
        icon         TEXT,
        is_pinned    INTEGER NOT NULL DEFAULT 0,
        position     INTEGER NOT NULL DEFAULT 0,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workspaces_profile
        ON workspaces(profile_id, position);
    `,
  },
  {
    id: "003-tabs",
    sql: `
      CREATE TABLE IF NOT EXISTS tabs (
        id               TEXT PRIMARY KEY,
        workspace_id     TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        url              TEXT NOT NULL,
        title            TEXT NOT NULL DEFAULT 'New Tab',
        favicon          TEXT,
        is_pinned        INTEGER NOT NULL DEFAULT 0,
        position         INTEGER NOT NULL DEFAULT 0,
        created_at       INTEGER NOT NULL,
        last_accessed_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tabs_workspace
        ON tabs(workspace_id, position);
    `,
  },
  {
    id: "004-bookmarks",
    sql: `
      CREATE TABLE IF NOT EXISTS bookmarks (
        id          TEXT PRIMARY KEY,
        parent_id   TEXT,
        folder      INTEGER NOT NULL DEFAULT 0,
        title       TEXT NOT NULL,
        url         TEXT,
        icon        TEXT,
        order_index INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bookmarks_parent ON bookmarks(parent_id, order_index);
      CREATE INDEX IF NOT EXISTS idx_bookmarks_url ON bookmarks(url);
    `,
  },
  {
    id: "005-history",
    sql: `
      CREATE TABLE IF NOT EXISTS history (
        id         TEXT PRIMARY KEY,
        url        TEXT NOT NULL,
        title      TEXT NOT NULL DEFAULT '',
        favicon    TEXT,
        visited_at INTEGER NOT NULL,
        visit_count INTEGER NOT NULL DEFAULT 1,
        profile_id TEXT NOT NULL
      );
      -- Dedupe on (profile, url): repeated visits bump visit_count instead of
      -- inserting a new row, which is what the omnibox ranking expects.
      CREATE UNIQUE INDEX IF NOT EXISTS idx_history_url_profile
        ON history(profile_id, url);
      CREATE INDEX IF NOT EXISTS idx_history_visited ON history(profile_id, visited_at DESC);
      CREATE INDEX IF NOT EXISTS idx_history_title ON history(title);
    `,
  },
  {
    id: "006-downloads",
    sql: `
      CREATE TABLE IF NOT EXISTS downloads (
        id             TEXT PRIMARY KEY,
        url            TEXT NOT NULL,
        filename       TEXT NOT NULL,
        path           TEXT,
        total_bytes    INTEGER NOT NULL DEFAULT 0,
        received_bytes INTEGER NOT NULL DEFAULT 0,
        state          TEXT NOT NULL DEFAULT 'pending',
        mime_type      TEXT NOT NULL DEFAULT '',
        created_at     INTEGER NOT NULL,
        completed_at   INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_downloads_created ON downloads(created_at DESC);
    `,
  },
  {
    id: "007-passwords",
    sql: `
      CREATE TABLE IF NOT EXISTS passwords (
        id           TEXT PRIMARY KEY,
        origin       TEXT NOT NULL,
        username     TEXT NOT NULL DEFAULT '',
        password     TEXT NOT NULL DEFAULT '',
        display_name TEXT,
        last_used_at INTEGER,
        created_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_passwords_origin ON passwords(origin);
    `,
  },
  {
    id: "008-settings",
    sql: `
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    id: "009-addons",
    sql: `
      CREATE TABLE IF NOT EXISTS addons (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        version      TEXT NOT NULL DEFAULT '0.0.0',
        description  TEXT,
        author       TEXT NOT NULL DEFAULT '',
        enabled      INTEGER NOT NULL DEFAULT 0,
        permissions  TEXT NOT NULL DEFAULT '[]',
        source       TEXT,
        installed_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: "010-ai",
    sql: `
      CREATE TABLE IF NOT EXISTS ai_providers (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        type          TEXT NOT NULL,
        base_url      TEXT,
        api_key       TEXT,
        default_model TEXT,
        enabled       INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS ai_chats (
        id           TEXT PRIMARY KEY,
        workspace_id TEXT,
        title        TEXT NOT NULL DEFAULT 'New chat',
        provider_id  TEXT NOT NULL DEFAULT '',
        model        TEXT NOT NULL DEFAULT '',
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ai_messages (
        id         TEXT PRIMARY KEY,
        chat_id    TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
        role       TEXT NOT NULL,
        content    TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_messages_chat ON ai_messages(chat_id, created_at);
    `,
  },
  {
    id: "011-themes",
    sql: `
      CREATE TABLE IF NOT EXISTS themes (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        variant     TEXT NOT NULL DEFAULT 'dark',
        author      TEXT NOT NULL DEFAULT 'Nexus',
        description TEXT,
        tokens      TEXT NOT NULL
      );
    `,
  },
  {
    id: "012-blocklist",
    sql: `
      CREATE TABLE IF NOT EXISTS blocklist (
        id         TEXT PRIMARY KEY,
        url        TEXT NOT NULL UNIQUE,
        kind       TEXT NOT NULL DEFAULT 'block',
        enabled    INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: "012b-blocklist-fts",
    sql: `
      CREATE VIRTUAL TABLE IF NOT EXISTS history_fts USING fts5(
        url, title, content='', tokenize='unicode61'
      );
    `,
  },
  {
    id: "013-vault",
    sql: `
      -- Encrypted-at-rest storage. Every row is a v1 AES-256-GCM envelope whose
      -- plaintext is only ever produced by services/crypto.ts.
      CREATE TABLE IF NOT EXISTS vault_secrets (
        id     TEXT NOT NULL,
        kind   TEXT NOT NULL,
        secret TEXT,
        PRIMARY KEY (id, kind)
      );
      CREATE INDEX IF NOT EXISTS idx_vault_kind ON vault_secrets(kind);

      CREATE TABLE IF NOT EXISTS crypto_keys (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        backend    TEXT NOT NULL,
        salt       BLOB,
        wrapped    BLOB,
        created_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: "014-password-vault-link",
    sql: `
      -- passwords.password stays for backward compatibility, but new writes go
      -- to vault_secrets (id = password id, kind = 'password'). The plaintext
      -- column is cleared by the migration in services/vault.ts.
      ALTER TABLE passwords ADD COLUMN vault_id TEXT;
    `,
  },
  {
    id: "015-site-permissions",
    sql: `
      -- Per-origin overrides driven by the security settings.
      CREATE TABLE IF NOT EXISTS site_permissions (
        origin        TEXT PRIMARY KEY,
        allow_scripts INTEGER NOT NULL DEFAULT 0,
        allow_media   INTEGER NOT NULL DEFAULT 0,
        allow_notifications INTEGER NOT NULL DEFAULT 0,
        blocked       INTEGER NOT NULL DEFAULT 0,
        updated_at    INTEGER NOT NULL
      );
    `,
  },
  {
    id: "016-permission-grants",
    sql: `
      -- Remembered permission decisions, so the user is asked once per origin
      -- and permission rather than on every page load.
      CREATE TABLE IF NOT EXISTS permission_grants (
        origin     TEXT NOT NULL,
        permission TEXT NOT NULL,
        granted    INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (origin, permission)
      );
    `,
  },
  {
    // User-defined search engines. The built-ins live in code and are never
    // rows; anything with a `user_` id prefix came from here.
    id: "2026-02-12-custom-search-engines",
    sql: `
      CREATE TABLE IF NOT EXISTS search_engines (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        url_template TEXT NOT NULL,
        created_at   INTEGER NOT NULL
      );
    `,
  },
  {
    // Per-site display preferences.
    //
    // One row per origin, holding the things a person decides about a
    // WEBSITE rather than about the browser: how far it is zoomed, and
    // whether it gets the desktop layout. Both are remembered per site,
    // which is the whole point - a zoom that reset every time you
    // navigated would be a setting you could not use.
    id: "2026-10-22-site-display-preferences",
    sql: `
      CREATE TABLE IF NOT EXISTS site_display (
        origin   TEXT PRIMARY KEY,
        zoom     REAL    NOT NULL DEFAULT 1,
        desktop  INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
    `,
  },
  {
    // Dashboard documents - docs, presentations, and forms created inside
    // Nexus. Each row is one document: title, type (doc | presentation |
    // form), content as JSON, and timestamps.
    id: "2026-11-17-dashboard-documents",
    sql: `
      CREATE TABLE IF NOT EXISTS dashboard_documents (
        id           TEXT PRIMARY KEY,
        type         TEXT    NOT NULL CHECK (type IN ('doc', 'presentation', 'form')),
        title        TEXT    NOT NULL,
        content      TEXT    NOT NULL DEFAULT '{}',
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dashboard_documents_type
        ON dashboard_documents(type, updated_at);
    `,
  },
];

export function getDb(): Db {
  if (instance) return instance;

  const dir = app.getPath("userData");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "nexus.sqlite3");

  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("synchronous = NORMAL");

  migrate(db);
  instance = db;
  return db;
}

function migrate(db: Db): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       id         TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     );`,
  );

  const appliedRows = db
    .prepare("SELECT id FROM schema_migrations")
    .all() as Array<{ id: string }>;
  const applied = new Set(appliedRows.map((r) => r.id));

  const record = db.prepare(
    "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
  );

  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    const run = db.transaction(() => {
      db.exec(m.sql);
      record.run(m.id, Date.now());
    });
    run();
  }
}

/** Empty the named tables. Restricted to a known allow-list. */
const CLEARABLE = new Set(["history", "downloads", "bookmarks"]);

export function clearTables(tables: string[]): void {
  const safe = tables.filter((t) => CLEARABLE.has(t));
  if (safe.length === 0) return;
  const run = getDb().transaction(() => {
    for (const t of safe) getDb().prepare(`DELETE FROM ${t}`).run();
  });
  run();
}

export function closeDb(): void {
  instance?.close();
  instance = null;
}

/* ------------------------- row helpers ------------------------- */

/**
 * Thin typed wrapper over better-sqlite3 statements.
 *
 * better-sqlite3's generics are positional and awkward to thread through
 * call sites; this keeps the SQL readable while still checking bind-parameter
 * arity and result shape.
 */
export type Stmt<Row, P extends unknown[] = unknown[]> = {
  get: (...params: P) => Row | undefined;
  all: (...params: P) => Row[];
  run: (...params: P) => { changes: number; lastInsertRowid: number | bigint };
};

/**
 * Count the bind placeholders in a statement.
 *
 * Question marks inside string literals are not placeholders, so the literals
 * are blanked out before counting.
 *
 * SQLite has NO backslash escape inside a string literal - `'\'` is a complete
 * literal holding one backslash, and the next quote ends it. Treating `\'` as
 * an escaped quote (the MySQL rule) swallows the rest of the statement and
 * undercounts, which is how `ESCAPE '\'` nearly looked like a missing
 * placeholder.
 */
function countPlaceholders(sql: string): number {
  const withoutLiterals = sql
    .replace(/'(?:[^'])*'/g, "''")
    .replace(/`(?:[^`])*`/g, "``")
    .replace(/"(?:[^"])*"/g, '""');
  return withoutLiterals.split("?").length - 1;
}

/**
 * The statement every call site goes through.
 *
 * The arity check is here, in one place, because TypeScript CANNOT catch this
 * mistake: `stmt<unknown, [string, string]>(...)` types the CALL, so passing
 * two arguments to a statement with one `?` compiles cleanly and only fails at
 * runtime, on whichever code path happens to run.
 *
 * That is not hypothetical. It happened twice: a settings key written as a SQL
 * literal while the key was ALSO bound as a parameter, and a client secret
 * with the same shape. Both produced better-sqlite3's "Too many parameter
 * values were provided" - an error that names neither the statement nor the
 * file.
 *
 * So the check happens here, and the error says exactly what is wrong.
 */
export function stmt<Row, P extends unknown[] = unknown[]>(
  sql: string,
): Stmt<Row, P> {
  const prepared = getDb().prepare(sql) as unknown as {
    get: (...params: unknown[]) => Row | undefined;
    all: (...params: unknown[]) => Row[];
    run: (...params: unknown[]) => { changes: number; lastInsertRowid: number | bigint };
  };

  const expected = countPlaceholders(sql);

  const check = (params: unknown[]): void => {
    if (params.length === expected) return;
    const where = sql.replace(/\s+/g, " ").trim();
    throw new Error(
      `SQL parameter count mismatch: the statement has ${expected} placeholder(s) ` +
        `but ${params.length} value(s) were bound.\n  ${where}`,
    );
  };

  return {
    get: (...params: P) => {
      check(params);
      return prepared.get(...params);
    },
    all: (...params: P) => {
      check(params);
      return prepared.all(...params);
    },
    run: (...params: P) => {
      check(params);
      return prepared.run(...params);
    },
  };
}

/** Execute `fn` inside a transaction. */
export function tx<R>(fn: () => R): R {
  return getDb().transaction(fn)();
}

/** better-sqlite3 has no Date support; everything is stored as epoch ms. */
export const toTs = (d: Date): number => d.getTime();
export const fromTs = (n: number | null | undefined): Date =>
  new Date(typeof n === "number" ? n : 0);

export const toBool = (n: number | boolean | null | undefined): boolean =>
  n === 1 || n === true;

export const fromBool = (b: boolean | null | undefined): number => (b ? 1 : 0);