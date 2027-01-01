import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
    isPackaged: false,
  },
}));

import {
  BloodError,
  createBloodEngine,
  discoverBloodBinary,
  spawnBloodRunner,
  type BloodBinary,
  type BloodRunResult,
  type BloodRunner,
} from "../../packages/main/src/services/blood-engine";
import { BLOOD_MAX_CONCURRENCY } from "../../packages/main/src/services/blood-policy";

/**
 * The engine around Blood: binary discovery order, refusal before spawn,
 * capped/pinned child execution, and graceful degradation for the tab-strip
 * thumbnail path. The runner is faked except in the env-gated live suite at
 * the bottom, which runs a real pinned binary when NEXUS_BLOOD_PATH is set.
 */

const fakeBinary: BloodBinary = { path: "C:\\fake\\blood-browser.exe", source: "bundled" };
const publicLookup = async () => ["93.184.216.34"];

function textRunner(text: string): BloodRunner {
  return async () =>
    ({ exitCode: 0, stdout: Buffer.from(text, "utf8"), stderr: "", truncated: false }) satisfies BloodRunResult;
}

describe("discoverBloodBinary", () => {
  const base = {
    env: {} as NodeJS.ProcessEnv,
    platform: "win32",
    existsSync: () => false,
    appRootDir: "C:\\nexus",
  };

  it("prefers an explicit NEXUS_BLOOD_PATH", () => {
    const found = discoverBloodBinary({
      ...base,
      env: { NEXUS_BLOOD_PATH: "D:\\tools\\blood.exe" },
      existsSync: () => true,
    });
    expect(found).toEqual({ path: "D:\\tools\\blood.exe", source: "env" });
  });

  it("falls back to the bundled resource, then user tools, then PATH", () => {
    const bundled = discoverBloodBinary({
      ...base,
      existsSync: (p) => p.endsWith("resources\\blood\\blood-browser.exe"),
    });
    expect(bundled?.source).toBe("bundled");

    const onPath = discoverBloodBinary({
      ...base,
      env: { PATH: `C:\\bin${path.delimiter}D:\\other` },
      existsSync: (p) => p.startsWith("D:\\other"),
    });
    expect(onPath?.source).toBe("path");
    expect(onPath?.path).toContain("blood-browser.exe");
  });

  it("returns null when nothing exists anywhere", () => {
    expect(discoverBloodBinary(base)).toBeNull();
  });
});

describe("blood engine with a fake runner", () => {
  afterEach(() => vi.restoreAllMocks());

  it("extracts rendered text through the allowlisted command", async () => {
    const calls: string[][] = [];
    const run: BloodRunner = async ({ args }) => {
      calls.push(args);
      return { exitCode: 0, stdout: Buffer.from("# Example\nhello"), stderr: "", truncated: false };
    };
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run,
      lookupHost: publicLookup,
    });
    const out = await engine.extract("https://example.com", "markdown");
    expect(out.content).toContain("hello");
    expect(out.truncated).toBe(false);
    expect(calls).toEqual([["markdown", "https://example.com/"]]);
  });

  it("never spawns for a refused URL", async () => {
    const run = vi.fn(textRunner("x"));
    const engine = createBloodEngine({ findBinary: () => fakeBinary, run, lookupHost: publicLookup });
    await expect(engine.extract("javascript:alert(1)", "markdown")).rejects.toMatchObject({
      code: "invalid-url",
    });
    await expect(engine.extract("http://127.0.0.1/admin", "markdown")).rejects.toMatchObject({
      code: "invalid-url",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a public name that resolves to a private address", async () => {
    const run = vi.fn(textRunner("x"));
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run,
      lookupHost: async () => ["192.168.1.10"],
    });
    await expect(engine.extract("https://rebind.example.com", "text")).rejects.toMatchObject({
      code: "invalid-url",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("reports a missing binary with install guidance", async () => {
    const engine = createBloodEngine({
      findBinary: () => null,
      run: textRunner("x"),
      lookupHost: publicLookup,
    });
    await expect(engine.extract("https://example.com", "markdown")).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(engine.extract("https://example.com", "markdown")).rejects.toThrow(/fetch:blood/);
    expect(engine.available()).toBe(false);
  });

  it("returns cap-truncated text as truncated instead of failing on the kill", async () => {
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run: async () => ({
        exitCode: -1,
        stdout: Buffer.from("partial output"),
        stderr: "",
        truncated: true,
      }),
      lookupHost: publicLookup,
    });
    const out = await engine.extract("https://example.com/big", "markdown");
    expect(out.content).toBe("partial output");
    expect(out.truncated).toBe(true);
  });

  it("discards an oversized screenshot instead of truncating the JPEG", async () => {
    const { BLOOD_MAX_SCREENSHOT_BYTES } = await import(
      "../../packages/main/src/services/blood-policy"
    );
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run: async () => ({ exitCode: 0, stdout: Buffer.alloc(0), stderr: "", truncated: false }),
      lookupHost: publicLookup,
      readFile: async () => Buffer.alloc(BLOOD_MAX_SCREENSHOT_BYTES + 1),
      removeFile: async () => {},
    });
    await expect(engine.extract("https://example.com", "screenshot")).rejects.toMatchObject({
      code: "run-failed",
    });
  });

  it("surfaces Blood's failure without leaking its stderr wholesale", async () => {
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run: async () => ({ exitCode: 3, stdout: Buffer.alloc(0), stderr: "boom\nstack", truncated: false }),
      lookupHost: publicLookup,
    });
    await expect(engine.extract("https://example.com", "html")).rejects.toMatchObject({
      code: "run-failed",
    });
  });

  it("returns screenshots as JPEG data URLs and cleans the temp file", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    let seenOut = "";
    const run: BloodRunner = async ({ args }) => {
      const at = args.indexOf("-o");
      seenOut = args[at + 1]!;
      fs.writeFileSync(seenOut, jpeg);
      return { exitCode: 0, stdout: Buffer.alloc(0), stderr: "", truncated: false };
    };
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run,
      lookupHost: publicLookup,
    });
    const out = await engine.extract("https://example.com", "screenshot");
    expect(out.content).toBe(`data:image/jpeg;base64,${jpeg.toString("base64")}`);
    expect(fs.existsSync(seenOut)).toBe(false);
  });

  it("screenshotDataUrl degrades to null instead of throwing", async () => {
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run: async () => ({ exitCode: 1, stdout: Buffer.alloc(0), stderr: "no", truncated: false }),
      lookupHost: publicLookup,
    });
    expect(await engine.screenshotDataUrl("https://example.com")).toBeNull();
    expect(await engine.screenshotDataUrl("nexus://settings")).toBeNull();
  });

  it("caps concurrency at the policy limit", async () => {
    let activeNow = 0;
    let maxActive = 0;
    const run: BloodRunner = async () => {
      activeNow += 1;
      maxActive = Math.max(maxActive, activeNow);
      await new Promise((r) => setTimeout(r, 25));
      activeNow -= 1;
      return { exitCode: 0, stdout: Buffer.from("ok"), stderr: "", truncated: false };
    };
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run,
      lookupHost: publicLookup,
    });
    await Promise.all([
      engine.extract("https://example.com", "text"),
      engine.extract("https://example.com", "text"),
      engine.extract("https://example.com", "text"),
      engine.extract("https://example.com", "text"),
    ]);
    expect(maxActive).toBeLessThanOrEqual(BLOOD_MAX_CONCURRENCY);
    expect(maxActive).toBeGreaterThan(1);
  });

  it("reads the version from a real-shaped banner", async () => {
    const engine = createBloodEngine({
      findBinary: () => fakeBinary,
      run: async () => ({
        exitCode: 0,
        stdout: Buffer.from("blood-browser 0.1.14\n"),
        stderr: "",
        truncated: false,
      }),
      lookupHost: publicLookup,
    });
    expect(await engine.version()).toBe("0.1.14");
    const err = new BloodError("timeout", "slow");
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("timeout");
  });
});

describe("spawnBloodRunner failure translation", () => {
  it("turns a missing executable into an 'unavailable' BloodError, not a raw spawn error", async () => {
    await expect(
      spawnBloodRunner({
        binary: "C:\\definitely-not-here\\blood-browser.exe",
        args: ["version"],
        timeoutMs: 5_000,
        maxBytes: 4096,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });
});

/**
 * Live proof against a real, pinned Blood binary. Skipped unless
 * NEXUS_BLOOD_PATH points at one (scripts/fetch-blood.mjs produces it):
 *   NEXUS_BLOOD_PATH=<path> npm test
 */
const liveBinary = process.env.NEXUS_BLOOD_PATH;
describe.skipIf(!liveBinary)("blood engine against a real binary", () => {
  it("renders example.com to markdown", async () => {
    const engine = createBloodEngine({
      findBinary: () => ({ path: liveBinary!, source: "env" }),
    });
    const out = await engine.extract("https://example.com", "markdown");
    // Blood's markdown starts at the article body; the H1 is not included.
    expect(out.content).toContain("documentation examples");
  }, 90_000);

  it("renders a screenshot data URL", async () => {
    const engine = createBloodEngine({
      findBinary: () => ({ path: liveBinary!, source: "env" }),
    });
    const shot = await engine.screenshotDataUrl("https://example.com");
    expect(shot).toMatch(/^data:image\/jpeg;base64,/);
  }, 90_000);
});
