import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { lookup } from "node:dns/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appRoot } from "../paths";
import {
  BLOOD_MAX_CONCURRENCY,
  BLOOD_MAX_SCREENSHOT_BYTES,
  BLOOD_MAX_TEXT_BYTES,
  BLOOD_TIMEOUT_MS,
  buildBloodArgs,
  isNonPublicAddress,
  scrubbedBloodEnv,
  validateBloodUrl,
  type BloodFormat,
} from "./blood-policy";

/**
 * The Blood headless engine, as Nexus is willing to use it.
 *
 * Blood runs as a short-lived child process per task - no server, no port,
 * no persistent session, no cookies, no credentials. The `serve`/CDP/MCP
 * modes are never used: on Windows they require WSL, and a listening socket
 * that can drive a browser is exactly the surface Nexus's hardening refuses
 * everywhere else.
 *
 * Discovery order is deliberate: an explicit NEXUS_BLOOD_PATH, then the copy
 * pinned by scripts/fetch-blood.mjs into resources/blood/, then a per-user
 * tools folder, and only then PATH.
 */

export type BloodBinarySource = "env" | "bundled" | "user" | "path";

export type BloodBinary = { path: string; source: BloodBinarySource };

export type BloodRunResult = {
  exitCode: number;
  stdout: Buffer;
  stderr: string;
  /** True when the output hit the byte cap and was cut off. */
  truncated: boolean;
};

export type BloodRunner = (input: {
  binary: string;
  args: string[];
  timeoutMs: number;
  maxBytes: number;
}) => Promise<BloodRunResult>;

export type BloodHostLookup = (hostname: string) => Promise<string[]>;

export class BloodError extends Error {
  readonly code: "unavailable" | "invalid-url" | "timeout" | "run-failed" | "missing-output";
  constructor(code: BloodError["code"], message: string) {
    super(message);
    this.name = "BloodError";
    this.code = code;
  }
}

export const BLOOD_INSTALL_HINT =
  "Blood Browser is not installed. Run `npm run fetch:blood` in a Nexus checkout " +
  "(downloads the pinned, checksum-verified build), install Blood Browser, " +
  "or point NEXUS_BLOOD_PATH at a blood-browser executable.";

export function bloodBinaryName(platform: string = process.platform): string {
  return platform === "win32" ? "blood-browser.exe" : "blood-browser";
}

type DiscoveryDeps = {
  env: NodeJS.ProcessEnv;
  platform: string;
  existsSync: (p: string) => boolean;
  /** Packaged app resources dir; undefined outside Electron packaging. */
  resourcesPath?: string;
  appRootDir: string;
  userDataDir?: string;
};

/**
 * Where a Blood executable is allowed to come from, in trust order.
 * Pure given its deps, so the order itself is testable.
 */
export function discoverBloodBinary(deps: DiscoveryDeps): BloodBinary | null {
  const name = bloodBinaryName(deps.platform);
  const candidates: { path: string; source: BloodBinarySource }[] = [];

  const fromEnv = deps.env.NEXUS_BLOOD_PATH?.trim();
  if (fromEnv) candidates.push({ path: fromEnv, source: "env" });

  if (deps.resourcesPath) {
    candidates.push({
      path: path.join(deps.resourcesPath, "resources", "blood", name),
      source: "bundled",
    });
  }
  candidates.push({
    path: path.join(deps.appRootDir, "resources", "blood", name),
    source: "bundled",
  });

  if (deps.userDataDir) {
    candidates.push({
      path: path.join(deps.userDataDir, "tools", "blood", name),
      source: "user",
    });
  }

  const pathEnv = deps.env.PATH ?? deps.env.Path ?? "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir.trim()) candidates.push({ path: path.join(dir.trim(), name), source: "path" });
  }

  for (const candidate of candidates) {
    try {
      if (deps.existsSync(candidate.path)) return candidate;
    } catch {
      /* an unreadable candidate is simply not the binary */
    }
  }
  return null;
}

/**
 * The default runner: spawn without a shell, collect capped output, kill on
 * timeout or cap. Blood's own pages are untrusted input to a pre-alpha
 * engine, so the child gets a scrubbed environment and a short life.
 */
/**
 * A spawn failure is configuration, not a page failure, and on Windows it is
 * often not our fault at all: Smart App Control refuses to run unsigned
 * executables without reputation, which surfaces here as a raw
 * `spawn UNKNOWN` - sometimes as an async error event, sometimes as a
 * synchronous throw from spawn() itself. Either way the user gets one
 * intelligible sentence instead of a libuv error code.
 */
function translateSpawnError(err: unknown): unknown {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOENT" || code === "UNKNOWN" || code === "EACCES" || code === "EPERM") {
    return new BloodError(
      "unavailable",
      `Nexus could not start the Blood executable (${code}). ` +
        "If the file exists, Windows Application Control may be refusing to run " +
        "this unsigned binary; that is an OS policy Nexus does not bypass. " +
        "See docs/BLOOD-ENGINE.md.",
    );
  }
  return err;
}

export const spawnBloodRunner: BloodRunner = ({ binary, args, timeoutMs, maxBytes }) =>
  new Promise<BloodRunResult>((resolve, reject) => {
    // stdin is ignored, stdout/stderr are pipes: exactly this stdio shape.
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(binary, args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: scrubbedBloodEnv(process.env),
        cwd: os.tmpdir(),
      });
    } catch (err) {
      reject(translateSpawnError(err));
      return;
    }

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let truncated = false;
    const stderrChunks: string[] = [];
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    timer.unref?.();

    const finish = (result: BloodRunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (truncated) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBytes) {
        const keep = maxBytes - (stdoutBytes - chunk.length);
        if (keep > 0) stdoutChunks.push(chunk.subarray(0, keep));
        truncated = true;
        child.kill("SIGKILL");
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrBytes > 65_536) return;
      const text = chunk.toString("utf8");
      stderrBytes += text.length;
      stderrChunks.push(text);
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(translateSpawnError(err));
    });
    child.on("close", (code) => {
      if (timedOut) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new BloodError("timeout", `Blood did not finish within ${Math.round(timeoutMs / 1000)}s, so the preview was abandoned.`));
        }
        return;
      }
      finish({
        exitCode: code ?? -1,
        stdout: Buffer.concat(stdoutChunks),
        stderr: stderrChunks.join("").trim(),
        truncated,
      });
    });
  });

const defaultLookup: BloodHostLookup = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
};

export type BloodEngineDeps = {
  findBinary?: () => BloodBinary | null;
  run?: BloodRunner;
  lookupHost?: BloodHostLookup;
  /** Temp directory for screenshot output. */
  tmpDir?: string;
  readFile?: (p: string) => Promise<Buffer>;
  removeFile?: (p: string) => Promise<void>;
};

export type BloodExtraction = {
  url: string;
  format: BloodFormat;
  /** Text formats: the rendered output. Screenshot: a JPEG data URL. */
  content: string;
  truncated: boolean;
};

export function createBloodEngine(deps: BloodEngineDeps = {}) {
  const findBinary =
    deps.findBinary ??
    (() => {
      let userDataDir: string | undefined;
      try {
        // Required lazily: this module is imported by unit tests that mock
        // only part of Electron.
        const { app } = require("electron") as typeof import("electron");
        userDataDir = app?.getPath?.("userData");
      } catch {
        userDataDir = undefined;
      }
      return discoverBloodBinary({
        env: process.env,
        platform: process.platform,
        existsSync: (p) => {
          try {
            return fs.statSync(p).isFile();
          } catch {
            return false;
          }
        },
        resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
        appRootDir: appRoot(),
        userDataDir,
      });
    });
  const run = deps.run ?? spawnBloodRunner;
  const lookupHost = deps.lookupHost ?? defaultLookup;
  const tmpDir = deps.tmpDir ?? os.tmpdir();
  const readFile = deps.readFile ?? ((p: string) => fs.promises.readFile(p));
  const removeFile =
    deps.removeFile ?? ((p: string) => fs.promises.rm(p, { force: true }));

  let active = 0;
  const waiters: (() => void)[] = [];
  async function withSlot<T>(task: () => Promise<T>): Promise<T> {
    // Loop, not a single wait: a slot freed for a waiter can be taken by a
    // caller that arrives first, and the waiter must re-check before taking
    // one itself or the cap is only approximate.
    while (active >= BLOOD_MAX_CONCURRENCY) {
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiters.shift()?.();
    }
  }

  /**
   * Refuse hosts that resolve to non-public addresses. Literal hosts are
   * already refused by the policy; this covers names. Resolution is this
   * process's resolver and Blood resolves again itself, so a rebinding
   * attacker keeps a narrow race - documented in docs/BLOOD-ENGINE.md. If
   * resolution fails here, Blood's own failure is surfaced instead.
   */
  async function assertHostIsPublic(url: string): Promise<void> {
    let hostname: string;
    try {
      hostname = new URL(url).hostname;
    } catch {
      return;
    }
    let addresses: string[];
    try {
      addresses = await lookupHost(hostname);
    } catch {
      return;
    }
    if (addresses.some(isNonPublicAddress)) {
      throw new BloodError(
        "invalid-url",
        "That host resolves to a local or private address, so Nexus will not render it headlessly.",
      );
    }
  }

  let versionCache: { at: number; version: string | null } | null = null;

  const engine = {
    binary(): BloodBinary | null {
      try {
        return findBinary();
      } catch {
        return null;
      }
    },

    available(): boolean {
      return engine.binary() !== null;
    },

    async version(): Promise<string | null> {
      if (versionCache && Date.now() - versionCache.at < 5 * 60_000) return versionCache.version;
      const bin = engine.binary();
      if (!bin) return null;
      try {
        const result = await run({
          binary: bin.path,
          args: ["version"],
          timeoutMs: 10_000,
          maxBytes: 4096,
        });
        const match = /blood-browser\s+(\S+)/i.exec(result.stdout.toString("utf8"));
        const version = result.exitCode === 0 && match ? match[1]! : null;
        versionCache = { at: Date.now(), version };
        return version;
      } catch {
        versionCache = { at: Date.now(), version: null };
        return null;
      }
    },

    async extract(rawUrl: string, format: BloodFormat): Promise<BloodExtraction> {
      const verdict = validateBloodUrl(rawUrl);
      if (!verdict.ok) throw new BloodError("invalid-url", verdict.reason);
      const url = verdict.url;
      await assertHostIsPublic(url);

      const bin = engine.binary();
      if (!bin) throw new BloodError("unavailable", BLOOD_INSTALL_HINT);

      return withSlot(async () => {
        if (format === "screenshot") {
          const out = path.join(tmpDir, `nexus-blood-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
          try {
            const result = await run({
              binary: bin.path,
              args: buildBloodArgs(format, url, { screenshotPath: out }),
              timeoutMs: BLOOD_TIMEOUT_MS,
              maxBytes: BLOOD_MAX_SCREENSHOT_BYTES,
            });
            if (result.exitCode !== 0) throw runFailure(result);
            let bytes: Buffer;
            try {
              bytes = await readFile(out);
            } catch {
              throw new BloodError("missing-output", "Blood reported success but produced no screenshot.");
            }
            if (bytes.length === 0) {
              throw new BloodError("missing-output", "Blood produced an empty screenshot.");
            }
            if (bytes.length > BLOOD_MAX_SCREENSHOT_BYTES) {
              // Cutting a JPEG in half would hand the UI a corrupt image and
              // call it a thumbnail. Refuse loudly instead.
              throw new BloodError(
                "run-failed",
                `Blood produced a screenshot larger than ${Math.round(BLOOD_MAX_SCREENSHOT_BYTES / 1024 / 1024)} MB, so it was discarded.`,
              );
            }
            return {
              url,
              format,
              content: `data:image/jpeg;base64,${bytes.toString("base64")}`,
              truncated: false,
            } satisfies BloodExtraction;
          } finally {
            await removeFile(out).catch(() => {});
          }
        }

        const result = await run({
          binary: bin.path,
          args: buildBloodArgs(format, url),
          timeoutMs: BLOOD_TIMEOUT_MS,
          maxBytes: BLOOD_MAX_TEXT_BYTES,
        });
        // Hitting the byte cap kills the child, so exitCode is the kill, not
        // a failure: the capped output is still a usable preview, labelled
        // truncated. An empty cap-hit is a genuine failure.
        if (result.exitCode !== 0 && !(result.truncated && result.stdout.length > 0)) {
          throw runFailure(result);
        }
        return {
          url,
          format,
          content: result.stdout.toString("utf8"),
          truncated: result.truncated,
        } satisfies BloodExtraction;
      });
    },

    /**
     * A thumbnail data URL for a tab that has no live renderer (sleeping or
     * not yet created), or null when Blood cannot provide one. Never throws:
     * the tab-strip preview degrades to the title, as it always has.
     */
    async screenshotDataUrl(url: string): Promise<string | null> {
      try {
        const shot = await engine.extract(url, "screenshot");
        return shot.content;
      } catch {
        return null;
      }
    },
  };

  return engine;
}

function runFailure(result: BloodRunResult): BloodError {
  const detail = result.stderr.replace(/\s+/g, " ").trim().slice(0, 300);
  return new BloodError(
    "run-failed",
    detail ? `Blood could not render that page: ${detail}` : "Blood could not render that page.",
  );
}

/** The process-wide engine used by handlers. */
export const bloodEngine = createBloodEngine();
