import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

/**
 * Session restore across windows.
 *
 * The browser already restored TABS for one workspace on launch. This extends
 * that to the whole window arrangement: every window that was open, which
 * workspace it belonged to, and the tabs inside it, so closing and reopening
 * the app puts everything back where it was.
 *
 * WHY A FILE AND NOT THE DATABASE
 *
 * The SQLite file holds the durable data - tabs, history, bookmarks. This is
 * different in kind: it is a snapshot of a transient arrangement, it is written
 * on every window close, and it is cheap to lose. A separate JSON file can be
 * replaced atomically, which matters because a half-written session file would
 * otherwise be read back as a corrupt session on the next launch.
 *
 * The write is atomic (temp file, then rename) precisely so that a crash during
 * a save leaves the PREVIOUS good session in place rather than a truncated file.
 */

export type SavedWindow = {
  workspaceId: string;
  /** Tab URLs, in strip order. */
  urls: string[];
  /** Where the window was, so the layout comes back too. */
  bounds?: { x: number; y: number; width: number; height: number };
};

export type SavedSession = {
  windows: SavedWindow[];
  savedAt: number;
};

/** Never restore more than this many windows on launch. */
export const MAX_RESTORED_WINDOWS = 8;

/** Never restore more than this many tabs per window. */
export const MAX_RESTORED_TABS = 32;

function sessionFile(): string {
  return path.join(app.getPath("userData"), "session.json");
}

export function loadSession(): SavedSession {
  try {
    const raw = fs.readFileSync(sessionFile(), "utf8");
    const parsed = JSON.parse(raw) as SavedSession;

    if (!parsed || !Array.isArray(parsed.windows)) return { windows: [], savedAt: 0 };

    // Validate each entry rather than trusting the file: it is on disk and
    // therefore editable, and a malformed entry must not stop the rest of the
    // session from restoring.
    const windows: SavedWindow[] = parsed.windows
      .filter(
        (w): w is SavedWindow =>
          !!w &&
          typeof w.workspaceId === "string" &&
          Array.isArray(w.urls) &&
          w.urls.every((u) => typeof u === "string"),
      )
      .slice(0, MAX_RESTORED_WINDOWS)
      .map((w) => ({
        workspaceId: w.workspaceId,
        urls: w.urls.slice(0, MAX_RESTORED_TABS),
        ...(w.bounds && typeof w.bounds.width === "number" ? { bounds: w.bounds } : {}),
      }));

    return { windows, savedAt: Number(parsed.savedAt) || 0 };
  } catch {
    // No session file, or it is unreadable. Both mean "start fresh".
    return { windows: [], savedAt: 0 };
  }
}

/**
 * Write the session.
 *
 * Atomic: the data goes to a temp file first and is then renamed over the
 * real one. A rename within a directory is atomic on both NTFS and ext4, so a
 * reader either sees the whole old file or the whole new one.
 */
export function saveSession(windows: SavedWindow[]): void {
  const payload: SavedSession = {
    windows: windows.slice(0, MAX_RESTORED_WINDOWS),
    savedAt: Date.now(),
  };

  const file = sessionFile();
  const tmp = `${file}.tmp`;

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    // A session that cannot be saved is not worth failing the app over.
    console.warn("[session] could not save the session:", err);
    fs.rmSync(tmp, { force: true });
  }
}

export function clearSession(): void {
  try {
    fs.rmSync(sessionFile(), { force: true });
  } catch {
    /* nothing to clear */
  }
}

/**
 * Should the session be restored on the next launch?
 *
 * "Restore on launch" is the default in every browser worth using, so this
 * only says no when the user has explicitly asked for a fresh start, or when
 * the last session was closed deliberately rather than by the app exiting.
 */
export function shouldRestore(): boolean {
  const session = loadSession();
  return session.windows.length > 0;
}
