import { describe, it, expect, vi } from "vitest";

/**
 * Where push events go.
 *
 * The chrome UI is not the only subscriber: internal pages (downloads,
 * settings) live in tab views and listen from there. Events used to be
 * delivered to the chrome view only, so a downloads page never saw a progress
 * update and a settings page never saw a settings change - the listeners
 * existed and simply never fired.
 */

const fakes = vi.hoisted(() => ({
  sendInternal: vi.fn(),
  sendRemote: vi.fn(),
  sendDestroyed: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: () => [], fromId: () => null },
  webContents: {
    getAllWebContents: () => [
      {
        isDestroyed: () => false,
        getURL: () => "nexus://downloads",
        send: fakes.sendInternal,
      },
      {
        isDestroyed: () => false,
        getURL: () => "https://example.com/",
        send: fakes.sendRemote,
      },
      {
        isDestroyed: () => true,
        getURL: () => "nexus://history",
        send: fakes.sendDestroyed,
      },
    ],
  },
}));

const { emit } = await import("../../packages/main/src/ipc-registry");

const download = {
  id: "dl1",
  url: "https://example.com/file.zip",
  filename: "file.zip",
  path: null,
  totalBytes: 100,
  receivedBytes: 10,
  state: "downloading" as const,
  mimeType: "application/zip",
  createdAt: new Date(),
  completedAt: null,
};

describe("emit", () => {
  it("reaches internal pages living in tab views", () => {
    emit("downloads:onUpdated", download);
    expect(fakes.sendInternal).toHaveBeenCalledTimes(1);
    expect(fakes.sendInternal).toHaveBeenCalledWith("downloads:onUpdated", download);
  });

  it("never sends to remote pages or destroyed contents", () => {
    emit("downloads:onUpdated", download);
    expect(fakes.sendRemote).not.toHaveBeenCalled();
    expect(fakes.sendDestroyed).not.toHaveBeenCalled();
  });
});
