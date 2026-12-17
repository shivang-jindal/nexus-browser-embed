import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The vault IPC handlers, exercised through the registry.
 *
 * `ipcMain.handle` is captured so the real handlers can be called directly.
 * Two behaviours are guarded here:
 *
 *   - a restore reads the file the user picked (the path used to be passed to
 *     the importer as if it were the file's contents)
 *   - rotating, exporting, importing and destroying the vault go through the
 *     lock gate, like every other vault operation
 */

const mocks = vi.hoisted(() => {
  const handlers = new Map<
    string,
    (event: unknown, input: unknown) => unknown
  >();
  return {
    handlers,
    requireUnlocked: vi.fn(),
    importEncryptedVault: vi.fn((contents: string, passphrase: string) => {
      void contents;
      void passphrase;
      return { imported: 1 };
    }),
    rotateVaultKey: vi.fn(() => ({ reencrypted: 1, backend: "derived" })),
    destroyVault: vi.fn(),
    exportEncryptedVault: vi.fn(() => "{}"),
  };
});

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir() },
  shell: { openPath: vi.fn(async () => "") },
  dialog: { showMessageBoxSync: vi.fn(() => 1) },
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, input: unknown) => unknown) => {
      mocks.handlers.set(channel, fn);
    },
  },
}));

vi.mock("../../packages/main/src/browser/window-controller", () => ({
  sessionForProfile: () => ({}),
}));
vi.mock("../../packages/main/src/browser/window-manager", () => ({
  controllerFor: () => undefined,
}));
vi.mock("../../packages/main/src/services/security", () => ({
  applySettingsToSession: vi.fn(),
  enforcementReport: vi.fn(() => []),
  listSitePermissions: vi.fn(() => []),
  setSitePermission: vi.fn(),
  clearSitePermissions: vi.fn(),
}));
vi.mock("../../packages/main/src/services/permissions", () => ({
  listPending: vi.fn(() => []),
  answerPermission: vi.fn(() => false),
  denyAllPending: vi.fn(() => 0),
  listGrants: vi.fn(() => []),
  forgetGrants: vi.fn(() => 0),
  PERMISSION_COPY: {},
}));
vi.mock("../../packages/main/src/handlers/context-menu", () => ({
  handleContextMenu: vi.fn(),
  runContextMenuItem: vi.fn(),
}));
vi.mock("../../packages/main/src/handlers/auth", () => ({
  requireUnlocked: mocks.requireUnlocked,
}));
vi.mock("../../packages/main/src/services/vault", () => ({
  listPasswords: vi.fn(() => []),
  createPassword: vi.fn(),
  updatePassword: vi.fn(),
  deletePassword: vi.fn(),
  revealPassword: vi.fn(() => "secret"),
  vaultStatus: vi.fn(() => ({
    enabled: true,
    backend: "derived",
    encryptedSecrets: 0,
    vaultLocation: "",
  })),
  securityFindings: vi.fn(() => []),
  rotateVaultKey: mocks.rotateVaultKey,
  destroyVault: mocks.destroyVault,
  exportEncryptedVault: mocks.exportEncryptedVault,
  importEncryptedVault: mocks.importEncryptedVault,
  profileLocation: vi.fn(() => os.tmpdir()),
  migratePasswordsIntoVault: vi.fn(() => ({ migrated: 0 })),
  usernameFor: vi.fn(() => null),
}));
vi.mock("../../packages/main/src/bootstrap", () => ({
  getSettings: () => ({
    vaultEnabled: true,
    vaultRequireRevealConfirmation: false,
  }),
}));
vi.mock("../../packages/main/src/services/privacy-leak", () => ({
  onCredentialRevealed: vi.fn(),
}));

const { registerSecurityHandlers } = await import(
  "../../packages/main/src/handlers/security"
);
registerSecurityHandlers();

/** Call a registered handler the way ipcMain would, from a trusted frame. */
function call(channel: string, input: unknown): unknown {
  const handler = mocks.handlers.get(channel);
  if (!handler) throw new Error(`handler not registered: ${channel}`);
  // The registry validates the sender first; an internal page is the main
  // frame of a nexus:// document.
  const frame = { url: "nexus://settings" };
  return handler({ sender: { id: 1, mainFrame: frame }, senderFrame: frame }, input);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUnlocked.mockReset();
  mocks.requireUnlocked.mockImplementation(() => {});
});

describe("vault IPC", () => {
  it("restores from the path the user picked, not the path's text", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-import-"));
    const file = path.join(dir, "backup.nvault");
    const body = JSON.stringify({
      format: "nexus-vault",
      version: 1,
      kdf: "scrypt",
      salt: "c2FsdA==",
      data: "ZGF0YQ==",
    });
    fs.writeFileSync(file, body, "utf8");

    try {
      await expect(
        call("vault:import", { file, passphrase: "pw" }),
      ).resolves.toEqual({ imported: 1 });
      expect(mocks.importEncryptedVault).toHaveBeenCalledWith(body, "pw");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses privileged vault operations while the app is locked", async () => {
    mocks.requireUnlocked.mockImplementation(() => {
      throw new Error("Nexus is locked. Unlock it to continue.");
    });

    const cases: Array<[string, unknown]> = [
      ["vault:rotateKey", undefined],
      ["vault:export", { passphrase: "pw" }],
      ["vault:import", { file: "x.nvault", passphrase: "pw" }],
      ["vault:destroy", undefined],
    ];

    for (const [channel, input] of cases) {
      await expect(
        Promise.resolve().then(() => call(channel, input)),
      ).rejects.toThrow(/locked/);
    }

    expect(mocks.rotateVaultKey).not.toHaveBeenCalled();
    expect(mocks.exportEncryptedVault).not.toHaveBeenCalled();
    expect(mocks.importEncryptedVault).not.toHaveBeenCalled();
    expect(mocks.destroyVault).not.toHaveBeenCalled();
  });
});
