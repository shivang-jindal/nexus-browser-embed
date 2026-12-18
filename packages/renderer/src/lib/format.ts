import type { DownloadState } from "@nexus/shared/types/browser";

/**
 * Display helpers for the internal pages.
 *
 * Kept as plain functions (no React, no IPC) so the wording and the arithmetic
 * can be tested directly: a download that says "0 B" while it is arriving, or
 * a percentage above 100, is a bug the user can see but a component test
 * without a DOM cannot.
 */

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Byte count as a short, fixed-precision size: "0 B", "512 KB", "1.4 GB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // Whole bytes are always whole; larger units keep precision only where it
  // is readable (1.42 MB, 12.5 MB, 140 MB).
  const digits = unit === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

/** Human label for a stored download state. */
export function downloadStateLabel(state: DownloadState): string {
  switch (state) {
    case "pending":
      return "Queued";
    case "downloading":
      return "Downloading";
    case "paused":
      return "Paused";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "interrupted":
      return "Interrupted";
  }
}

/** 0-100 progress, or null when the total size is unknown. */
export function downloadPercent(d: {
  receivedBytes: number;
  totalBytes: number;
  state: DownloadState;
}): number | null {
  if (d.state === "completed") return 100;
  if (!(d.totalBytes > 0)) return null;
  return Math.min(100, Math.max(0, Math.round((d.receivedBytes / d.totalBytes) * 100)));
}

/** The line under a download: "1.2 MB of 4.0 MB · 30%". */
export function downloadSummary(d: {
  receivedBytes: number;
  totalBytes: number;
  state: DownloadState;
}): string {
  const received = formatBytes(d.receivedBytes);
  const size = d.totalBytes > 0 ? `${received} of ${formatBytes(d.totalBytes)}` : received;
  const pct = downloadPercent(d);
  return pct === null ? size : `${size} · ${pct}%`;
}

/** "1 tab", "0 tabs", "1,204 entries". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}
