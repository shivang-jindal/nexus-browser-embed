/**
 * Headless database self-test.
 *
 * Runs inside the Electron runtime (better-sqlite3 is compiled against
 * Electron's ABI and cannot be loaded by plain Node) but never creates a
 * window, so it exits immediately and leaves no orphaned processes.
 *
 *   npx electron scripts/db-selftest.cjs
 */
const { app } = require("electron");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");

// Use a throwaway profile so a failed run never corrupts real user data.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-dbtest-"));
app.setPath("userData", tmp);

const Database = require("better-sqlite3");

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ok    ${name}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${name}: ${err.message}`);
  }
}

app.whenReady().then(() => {
  const db = new Database(path.join(tmp, "test.sqlite3"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE bookmarks (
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
  `);

  const now = Date.now();

  check("bookmarks:create - leaf bookmark", () => {
    const st = db.prepare(
      `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    );
    st.run("bm1", null, 0, "GitHub", "https://github.com", 0, now, now);
  });

  check("bookmarks:create - folder with null url", () => {
    const st = db.prepare(
      `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    );
    st.run("bm2", null, 1, "Favourites", null, 0, now, now);
  });

  check("nextOrder - MAX with parent_id IS ?", () => {
    const st = db.prepare(
      "SELECT MAX(order_index) AS n FROM bookmarks WHERE parent_id IS ?",
    );
    st.get(null);
    st.get("bm2");
  });

  check("bookmarks:update", () => {
    const st = db.prepare(
      "UPDATE bookmarks SET title = ?, url = ?, parent_id = ?, updated_at = ? WHERE id = ?",
    );
    st.run("GitHub (renamed)", "https://github.com", null, now, "bm1");
  });

  check("history upsert uses named params (needs an object)", () => {
    db.exec(`
      CREATE TABLE history (
        id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
        favicon TEXT, visited_at INTEGER NOT NULL, visit_count INTEGER NOT NULL DEFAULT 1,
        profile_id TEXT NOT NULL
      );
      CREATE UNIQUE INDEX idx_history_url_profile ON history(profile_id, url);
    `);
    const st = db.prepare(
      `INSERT INTO history (id, url, title, favicon, visited_at, visit_count, profile_id)
       VALUES (@id, @url, @title, NULL, @visited, 1, @profile)
       ON CONFLICT(profile_id, url) DO UPDATE SET
         visited_at = excluded.visited_at,
         visit_count = history.visit_count + 1,
         title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE history.title END`,
    );
    st.run({ id: "h1", url: "https://a.test", title: "A", visited: now, profile: "p1" });
    st.run({ id: "h2", url: "https://a.test", title: "A", visited: now, profile: "p1" });
    const rows = db.prepare("SELECT * FROM history WHERE url = ?").all("https://a.test");
    if (rows.length !== 1) throw new Error(`expected 1 deduped row, got ${rows.length}`);
    if (rows[0].visit_count !== 2) throw new Error(`expected visit_count 2, got ${rows[0].visit_count}`);
  });

  check("upsertDownload-style positional run against a NAMED-parameter statement", () => {
    db.exec(`
      CREATE TABLE downloads (
        id TEXT PRIMARY KEY, url TEXT NOT NULL, filename TEXT NOT NULL, path TEXT,
        total_bytes INTEGER NOT NULL DEFAULT 0, received_bytes INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'pending', mime_type TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL, completed_at INTEGER
      );
    `);
    // This mirrors packages/main/src/handlers/data.ts upsertDownload().
    const st = db.prepare(
      `INSERT INTO downloads (id, url, filename, path, total_bytes, received_bytes, state, mime_type, created_at, completed_at)
       VALUES (@id, @url, @filename, @path, @total, @received, @state, @mime, @created, @completed)
       ON CONFLICT(id) DO UPDATE SET
         received_bytes = excluded.received_bytes,
         total_bytes    = excluded.total_bytes,
         state          = excluded.state,
         path           = excluded.path,
         completed_at   = excluded.completed_at`,
    );
    // Positional args against a named-parameter statement:
    let threw = null;
    try {
      st.run("d1", "https://x.test/a.zip", "a.zip", null, 100, 0, "pending", "application/zip", now, null, "d1");
    } catch (e) {
      threw = e;
    }
    if (!threw) throw new Error("expected the positional call to FAIL (it did not)");
    console.log(`        -> reproduces as: ${threw.message}`);

    // The correct call passes a single object.
    st.run({
      id: "d1", url: "https://x.test/a.zip", filename: "a.zip", path: null,
      total: 100, received: 0, state: "pending", mime: "application/zip",
      created: now, completed: null,
    });
    const row = db.prepare("SELECT * FROM downloads WHERE id = ?").get("d1");
    if (!row) throw new Error("named-parameter insert did not persist");
  });

  console.log(failures === 0 ? "\nALL DB CHECKS PASSED" : `\n${failures} DB CHECK(S) FAILED`);
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  app.exit(failures === 0 ? 0 : 1);
});