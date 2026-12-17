import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readVaultExportFile } from "../../packages/main/src/services/vault-backup";

/**
 * Restoring a vault backup.
 *
 * The UI hands over a path, so the importer has to read the file. Passing the
 * path through as contents made every restore fail with a JSON error that
 * named neither the file nor the reason.
 */

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-vault-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (name: string, body: string): string => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, "utf8");
  return file;
};

describe("readVaultExportFile", () => {
  it("reads a real export from its path", async () => {
    const body = JSON.stringify({
      format: "nexus-vault",
      version: 1,
      kdf: "scrypt",
      salt: "c2FsdA==",
      data: "ZGF0YQ==",
    });
    const file = write("backup.nvault", body);
    await expect(readVaultExportFile(file)).resolves.toBe(body);
  });

  it("refuses JSON that is not a Nexus export", async () => {
    const file = write("other.json", JSON.stringify({ hello: "world" }));
    await expect(readVaultExportFile(file)).rejects.toThrow(/not a Nexus vault export/);
  });

  it("refuses a file that is not JSON at all", async () => {
    const file = write("broken.nvault", "this is not json");
    await expect(readVaultExportFile(file)).rejects.toThrow(/not JSON/);
  });

  it("rejects a path that does not exist", async () => {
    await expect(
      readVaultExportFile(path.join(dir, "missing.nvault")),
    ).rejects.toThrow();
  });
});
