import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  planDownloadSave,
  mapDownloadItemState,
} from "../../packages/main/src/services/download-policy";

const base = {
  filename: "report.pdf",
  existingPath: "",
  askWhereToSave: false,
  downloadDir: null,
  defaultDownloadsDir: path.join("C:", "Users", "someone", "Downloads"),
};

describe("planDownloadSave", () => {
  it("keeps a path Chromium already resolved", () => {
    const existing = path.join("D:", "chosen", "report.pdf");
    expect(planDownloadSave({ ...base, existingPath: existing })).toEqual({
      action: "keep",
      path: existing,
    });
  });

  it("saves silently to the OS downloads folder by default", () => {
    expect(planDownloadSave(base)).toEqual({
      action: "save",
      path: path.join(base.defaultDownloadsDir, "report.pdf"),
    });
  });

  it("honours a configured download folder", () => {
    const downloadDir = path.join("D:", "Nexus downloads");
    expect(planDownloadSave({ ...base, downloadDir })).toEqual({
      action: "save",
      path: path.join(downloadDir, "report.pdf"),
    });
  });

  it("asks where to save when the setting is on, defaulting to the folder", () => {
    const downloadDir = path.join("D:", "Nexus downloads");
    expect(
      planDownloadSave({ ...base, askWhereToSave: true, downloadDir }),
    ).toEqual({
      action: "prompt",
      defaultPath: path.join(downloadDir, "report.pdf"),
    });
  });

  it("never lets a remote filename escape the download folder", () => {
    const plan = planDownloadSave({
      ...base,
      filename: path.join("..", "..", "startup", "evil.bat"),
    });
    expect(plan).toEqual({
      action: "save",
      path: path.join(base.defaultDownloadsDir, "evil.bat"),
    });
    expect(plan.action === "save" && plan.path.includes("..")).toBe(false);
  });

  it("falls back to a name when the filename is empty", () => {
    expect(planDownloadSave({ ...base, filename: "" })).toEqual({
      action: "save",
      path: path.join(base.defaultDownloadsDir, "download"),
    });
  });
});

describe("mapDownloadItemState", () => {
  it("maps Electron's vocabulary onto the stored states", () => {
    expect(mapDownloadItemState("progressing", false)).toBe("downloading");
    expect(mapDownloadItemState("progressing", true)).toBe("paused");
    expect(mapDownloadItemState("paused", false)).toBe("paused");
    expect(mapDownloadItemState("completed", false)).toBe("completed");
    expect(mapDownloadItemState("cancelled", false)).toBe("cancelled");
    expect(mapDownloadItemState("interrupted", false)).toBe("interrupted");
  });

  it("reports an unrecognised state as interrupted rather than healthy", () => {
    expect(mapDownloadItemState("something-new", false)).toBe("interrupted");
  });
});
