import { randomId } from "@nexus/shared/utils/id";
import { registerIpc } from "../ipc-registry";
import { getDb, stmt, tx, toTs, fromTs } from "../db";
import { BrowserWindow, dialog, shell } from "electron";
import type { DownloadItem } from "electron";
import { getSettings } from "../bootstrap";
import { onSensitiveUrl } from "../services/privacy-leak";
import type {
  Bookmark,
  HistoryEntry,
  Download,
} from "@nexus/shared/types/browser";

/* ============================== bookmarks ============================== */

type BookmarkRow = {
  id: string;
  parent_id: string | null;
  folder: number;
  title: string;
  url: string | null;
  icon: string | null;
  order_index: number;
  created_at: number;
  updated_at: number;
};

const toBookmark = (r: BookmarkRow): Bookmark => ({
  id: r.id,
  parentId: r.parent_id,
  folder: r.folder === 1,
  title: r.title,
  url: r.url,
  icon: r.icon,
  orderIndex: r.order_index,
  createdAt: fromTs(r.created_at),
  updatedAt: fromTs(r.updated_at),
});

const SELECT_BOOKMARK = "SELECT * FROM bookmarks";
// The bare SELECT has no placeholders; binding an id to it throws
// "Too many parameter values were provided". Single-row lookups must use this.
const SELECT_BOOKMARK_BY_ID = `${SELECT_BOOKMARK} WHERE id = ?`;

function nextOrder(parentId: string | null): number {
  const row = stmt<{ n: number | null }, [string | null]>(
    "SELECT MAX(order_index) AS n FROM bookmarks WHERE parent_id IS ?",
  ).get(parentId);
  return (row?.n ?? -1) + 1;
}

export function registerBookmarkHandlers(): void {
  registerIpc("bookmarks:list", () =>
    stmt<BookmarkRow, []>(`${SELECT_BOOKMARK} ORDER BY parent_id, order_index`)
      .all()
      .map(toBookmark),
  );

  registerIpc("bookmarks:create", (_e, input) => {
    const id = randomId("bm");
    const now = toTs(new Date());
    const folder = input.folder ?? false;

    stmt<unknown, [string, string | null, number, string, string | null, number, number, number]>(
      `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(
      id,
      input.parentId,
      folder ? 1 : 0,
      input.title,
      input.url,
      folder ? 0 : nextOrder(input.parentId),
      now,
      now,
    );

    return toBookmark(stmt<BookmarkRow, [string]>(SELECT_BOOKMARK_BY_ID).get(id)!);
  });

  registerIpc("bookmarks:update", (_e, input) => {
    const existing = stmt<BookmarkRow, [string]>(SELECT_BOOKMARK_BY_ID).get(input.id);
    if (!existing) throw new Error(`Unknown bookmark: ${input.id}`);

    stmt<unknown, [string, string | null, string | null, number, number, string]>(
      `UPDATE bookmarks
          SET title = ?, url = ?, parent_id = ?, order_index = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      input.patch.title ?? existing.title,
      input.patch.url !== undefined ? input.patch.url : existing.url,
      input.patch.parentId !== undefined ? input.patch.parentId : existing.parent_id,
      input.patch.orderIndex ?? existing.order_index,
      toTs(new Date()),
      input.id,
    );

    return toBookmark(stmt<BookmarkRow, [string]>(SELECT_BOOKMARK_BY_ID).get(input.id)!);
  });

  registerIpc("bookmarks:delete", (_e, input) => {
    // Remove the entire subtree so no orphaned rows accumulate.
    tx(() => {
      const stack = [input.id];
      while (stack.length) {
        const current = stack.pop()!;
        const children = stmt<{ id: string }, [string]>(
          "SELECT id FROM bookmarks WHERE parent_id = ?",
        ).all(current);
        for (const c of children) stack.push(c.id);
        stmt<unknown, [string]>("DELETE FROM bookmarks WHERE id = ?").run(current);
      }
    });
  });
}

/* =============================== history =============================== */

type HistoryRow = {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  visited_at: number;
  visit_count: number;
  profile_id: string;
};

const toHistory = (r: HistoryRow): HistoryEntry => ({
  id: r.id,
  url: r.url,
  title: r.title,
  favicon: r.favicon,
  visitedAt: fromTs(r.visited_at),
  visitCount: r.visit_count,
  profileId: r.profile_id,
});

const SELECT_HISTORY = "SELECT * FROM history";

/** Called from the tab controller after every main-frame navigation. */
export function recordVisit(url: string, title: string, profileId: string): void {
  if (!url || url.startsWith("nexus://")) return;
  onSensitiveUrl(url);
  stmt<unknown, [string, string, string, number, string]>(
    `INSERT INTO history (id, url, title, favicon, visited_at, visit_count, profile_id)
     VALUES (?, ?, ?, NULL, ?, 1, ?)
     ON CONFLICT(profile_id, url) DO UPDATE SET
       visited_at = excluded.visited_at,
       visit_count = history.visit_count + 1,
       title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE history.title END`,
  ).run(randomId("h"), url, title, toTs(new Date()), profileId);
}

export function registerHistoryHandlers(ctx: { profileId: string }): void {
  registerIpc("history:search", (_e, input) => {
    const limit = input.limit ?? 100;
    // Escape LIKE wildcards so a literal % in the query is not a wildcard.
    const q = `%${input.query.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    return stmt<HistoryRow, [string, string, string, number]>(
      `${SELECT_HISTORY}
       WHERE profile_id = ? AND (title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')
       ORDER BY visited_at DESC LIMIT ?`,
    )
      .all(ctx.profileId, q, q, limit)
      .map(toHistory);
  });

  registerIpc("history:delete", (_e, input) => {
    stmt<unknown, [string]>("DELETE FROM history WHERE id = ?").run(input.id);
  });

  registerIpc("history:clear", () => {
    stmt<unknown, [string]>("DELETE FROM history WHERE profile_id = ?").run(
      ctx.profileId,
    );
  });
}

/* ============================== downloads ============================== */

type DownloadRow = {
  id: string;
  url: string;
  filename: string;
  path: string | null;
  total_bytes: number;
  received_bytes: number;
  state: string;
  mime_type: string;
  created_at: number;
  completed_at: number | null;
};

const toDownload = (r: DownloadRow): Download => ({
  id: r.id,
  url: r.url,
  filename: r.filename,
  path: r.path,
  totalBytes: r.total_bytes,
  receivedBytes: r.received_bytes,
  state: r.state as Download["state"],
  mimeType: r.mime_type,
  createdAt: fromTs(r.created_at),
  completedAt: r.completed_at ? fromTs(r.completed_at) : null,
});

const SELECT_DOWNLOAD = "SELECT * FROM downloads";
const SELECT_DOWNLOAD_BY_ID = `${SELECT_DOWNLOAD} WHERE id = ?`;

/** One stored download, or null. */
export function downloadById(id: string): Download | null {
  const row = stmt<DownloadRow, [string]>(SELECT_DOWNLOAD_BY_ID).get(id);
  return row ? toDownload(row) : null;
}

/**
 * The DownloadItems that are still alive, keyed by the id stored in the
 * database.
 *
 * A row in SQLite is a record; it is not the download. Cancelling used to just
 * rewrite the row to "cancelled" while the transfer kept running, and pause
 * had no way to reach the thing it was supposed to pause. The listener in
 * index.ts hands the item over here when it starts and it is dropped when it
 * finishes.
 */
const activeDownloads = new Map<string, DownloadItem>();

export function trackDownload(id: string, item: DownloadItem): void {
  activeDownloads.set(id, item);
  item.once("done", () => {
    if (activeDownloads.get(id) === item) activeDownloads.delete(id);
  });
}

/**
 * Insert or update a download row.
 *
 * The statement uses named (@foo) placeholders, so better-sqlite3 requires a
 * single object argument - passing them positionally throws
 * "Too many parameter values were provided".
 */
export function upsertDownload(row: {
  id: string;
  url: string;
  filename: string;
  path: string | null;
  total: number;
  received: number;
  state: string;
  mime: string;
  completedAt: number | null;
}): void {
  getDb()
    .prepare(
      `INSERT INTO downloads (id, url, filename, path, total_bytes, received_bytes, state, mime_type, created_at, completed_at)
       VALUES (@id, @url, @filename, @path, @total, @received, @state, @mime, @created, @completed)
       ON CONFLICT(id) DO UPDATE SET
         received_bytes = excluded.received_bytes,
         total_bytes    = excluded.total_bytes,
         state          = excluded.state,
         path           = excluded.path,
         completed_at   = excluded.completed_at`,
    )
    .run({
      id: row.id,
      url: row.url,
      filename: row.filename,
      path: row.path,
      total: row.total,
      received: row.received,
      state: row.state,
      mime: row.mime,
      created: toTs(new Date()),
      completed: row.completedAt,
    });
}

export function registerDownloadHandlers(): void {
  registerIpc("downloads:list", () =>
    stmt<DownloadRow, []>(`${SELECT_DOWNLOAD} ORDER BY created_at DESC`)
      .all()
      .map(toDownload),
  );

  registerIpc("downloads:clear", () => {
    stmt<unknown, []>("DELETE FROM downloads WHERE state = 'completed'").run();
  });

  registerIpc("downloads:cancel", (_e, input) => {
    // Cancel the transfer itself when it is still alive, then record it. The
    // record alone used to be the whole implementation, so the file kept
    // downloading after the user had been told it was cancelled.
    const item = activeDownloads.get(input.id);
    if (item) {
      activeDownloads.delete(input.id);
      item.cancel();
    }
    stmt<unknown, [string]>("UPDATE downloads SET state = 'cancelled' WHERE id = ?").run(
      input.id,
    );
  });

  registerIpc("downloads:pause", (_e, input) => {
    const item = activeDownloads.get(input.id);
    if (!item) throw new Error("That download is not running any more.");
    item.pause();
    stmt<unknown, [string]>("UPDATE downloads SET state = 'paused' WHERE id = ?").run(
      input.id,
    );
    const row = downloadById(input.id);
    if (!row) throw new Error(`Unknown download: ${input.id}`);
    return row;
  });

  registerIpc("downloads:resume", (_e, input) => {
    const item = activeDownloads.get(input.id);
    if (!item) throw new Error("That download is not running any more.");
    item.resume();
    stmt<unknown, [string]>(
      "UPDATE downloads SET state = 'downloading' WHERE id = ?",
    ).run(input.id);
    const row = downloadById(input.id);
    if (!row) throw new Error(`Unknown download: ${input.id}`);
    return row;
  });

  registerIpc("downloads:chooseDir", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: "Download folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const current = getSettings().downloadDir;
    if (current) options.defaultPath = current;

    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return { path: result.canceled ? null : (result.filePaths[0] ?? null) };
  });

  registerIpc("downloads:open", (_e, input) => {
    const row = stmt<DownloadRow, [string]>(SELECT_DOWNLOAD_BY_ID).get(input.id);
    if (row?.path) shell.showItemInFolder(row.path);
  });
}

/* ============================== passwords ============================== */

/*
 * The `passwords:*` channels are gone.
 *
 * They wrote credentials in PLAINTEXT into the `passwords` table, and the
 * vault replaced them entirely. Leaving them registered meant a second, worse
 * way for a password to reach the disk - one that skipped the encryption the
 * vault exists to provide.
 *
 * The `passwords` TABLE itself stays: it holds the vault's metadata (origin,
 * username, display name) and points at the encrypted secret in
 * `vault_secrets`. Only the API that wrote plaintext to it is gone.
 */

export { getDb };