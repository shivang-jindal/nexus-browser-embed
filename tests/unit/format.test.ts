import { describe, it, expect } from "vitest";
import {
  count,
  downloadPercent,
  downloadStateLabel,
  downloadSummary,
  formatBytes,
} from "../../packages/renderer/src/lib/format";

describe("formatBytes", () => {
  it("handles zero, negatives and non-numbers without printing NaN", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
  });

  it("scales through the units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10.0 MB");
    expect(formatBytes(140 * 1024 * 1024)).toBe("140 MB");
    expect(formatBytes(1.4 * 1024 * 1024 * 1024)).toBe("1.40 GB");
  });
});

describe("download labels and progress", () => {
  it("names every stored state", () => {
    expect(downloadStateLabel("pending")).toBe("Queued");
    expect(downloadStateLabel("downloading")).toBe("Downloading");
    expect(downloadStateLabel("paused")).toBe("Paused");
    expect(downloadStateLabel("completed")).toBe("Completed");
    expect(downloadStateLabel("cancelled")).toBe("Cancelled");
    expect(downloadStateLabel("interrupted")).toBe("Interrupted");
  });

  it("returns null progress until the total size is known", () => {
    expect(downloadPercent({ receivedBytes: 10, totalBytes: 0, state: "downloading" })).toBeNull();
  });

  it("clamps progress to 0-100 and treats completed as full", () => {
    expect(downloadPercent({ receivedBytes: 50, totalBytes: 100, state: "downloading" })).toBe(50);
    expect(downloadPercent({ receivedBytes: 300, totalBytes: 100, state: "downloading" })).toBe(100);
    expect(downloadPercent({ receivedBytes: 0, totalBytes: 100, state: "completed" })).toBe(100);
  });

  it("summarises size and percentage, omitting unknown parts", () => {
    expect(downloadSummary({ receivedBytes: 0, totalBytes: 0, state: "pending" })).toBe("0 B");
    expect(downloadSummary({ receivedBytes: 1024, totalBytes: 4096, state: "downloading" })).toBe(
      "1.00 KB of 4.00 KB · 25%",
    );
    expect(downloadSummary({ receivedBytes: 2048, totalBytes: 2048, state: "completed" })).toBe(
      "2.00 KB of 2.00 KB · 100%",
    );
  });
});

describe("count", () => {
  it("pluralises and groups", () => {
    expect(count(0, "entry", "entries")).toBe("0 entries");
    expect(count(1, "entry", "entries")).toBe("1 entry");
    expect(count(1204, "entry", "entries")).toBe("1,204 entries");
    expect(count(2, "tab")).toBe("2 tabs");
  });
});
