import path from "node:path";
import type { DownloadState } from "@nexus/shared/types/browser";

/**
 * Download policy - the parts that can be decided without Electron.
 *
 * The `will-download` listener is the only place that sees a DownloadItem, and
 * it is hard to exercise without actually downloading something. So the two
 * decisions that matter - where the file goes, and how Electron's state maps
 * onto the state the UI renders - live here as plain functions and are tested
 * directly.
 */

export type DownloadSavePlan =
  /** Chromium already picked a path; leave it alone. */
  | { action: "keep"; path: string }
  /** Ask the user, defaulting to this path. */
  | { action: "prompt"; defaultPath: string }
  /** Save silently to this path. */
  | { action: "save"; path: string };

/**
 * Decide what to do with a download's destination.
 *
 * `askWhereToSave` was a switch in Settings that nothing read, and
 * `downloadDir` was a stored setting that nothing read either: every download
 * went to the OS downloads folder without asking. This is where both become
 * real.
 *
 * `existing` wins over everything: when Chromium (or a `Content-Disposition`
 * filename) has already resolved a path, overriding it would move a file the
 * page asked to put somewhere specific.
 */
export function planDownloadSave(input: {
  filename: string;
  existingPath: string;
  askWhereToSave: boolean;
  downloadDir: string | null;
  defaultDownloadsDir: string;
}): DownloadSavePlan {
  if (input.existingPath) return { action: "keep", path: input.existingPath };

  // A filename from a remote page is untrusted input. Chromium already
  // sanitises it, but setSavePath() would happily follow a path separator out
  // of the downloads folder, so only the basename is ever used. Both
  // separators are stripped regardless of the host OS: the name came from the
  // network, not from this platform's path rules.
  const filename =
    input.filename.replace(/\\/g, "/").split("/").pop()?.trim() || "download";
  const dir = input.downloadDir?.trim() || input.defaultDownloadsDir;
  const target = path.join(dir, filename);

  return input.askWhereToSave
    ? { action: "prompt", defaultPath: target }
    : { action: "save", path: target };
}

/**
 * Translate Electron's DownloadItem state into the state the app stores.
 *
 * These are not the same vocabulary. Electron reports "progressing", which is
 * not in the Download union - the old code cast it straight into the database,
 * so a live download was stored as a state the schema does not know about and
 * a paused one was indistinguishable from a running one.
 */
export function mapDownloadItemState(
  state: string,
  paused: boolean,
): DownloadState {
  switch (state) {
    case "progressing":
      return paused ? "paused" : "downloading";
    case "paused":
      return "paused";
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    default:
      // An unrecognised state is reported as interrupted rather than as if
      // everything were fine.
      return "interrupted";
  }
}
