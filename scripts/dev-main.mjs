/**
 * Dev entry point for the main process.
 *
 * 1. Builds main + preload once (so Electron has something to load).
 * 2. Rebuilds on change via esbuild's watch context.
 * 3. Launches Electron against the repo root, restarting on rebuild.
 *
 * There is deliberately no `tsx packages/main/src/index.ts` here: the Electron
 * npm package exports a path string (not the `app` object) when required from
 * plain Node, so the main process must always run inside the Electron runtime.
 */
import { spawn } from "node:child_process";
import electron from "electron";
import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function opts(target) {
  const isMain = target === "main";
  return {
    entryPoints: [
      path.join(root, "packages", target, "src", isMain ? "index.ts" : "shell.ts"),
    ],
    bundle: true,
    platform: "node",
    target: "node20",
    format: "cjs",
    sourcemap: true,
    logLevel: "info",
    external: ["electron", ...(isMain ? ["better-sqlite3"] : [])],
    alias: { "@nexus/shared": path.join(root, "packages", "shared", "src") },
    outfile: path.join(root, "dist", target, isMain ? "index.cjs" : "shell.cjs"),
  };
}

// Initial build - fail loudly if the bundle is broken.
await esbuild.build(opts("main"));
await esbuild.build(opts("preload"));

let child = null;
let restarting = false;

function start() {
  if (child) return;
  child = spawn(electron, [root], {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "development", NX_DEV: "1" },
  });
  child.on("exit", (code) => {
    child = null;
    if (!restarting) process.exit(code ?? 0);
  });
}

function restart() {
  if (!child) return start();
  restarting = true;
  child.once("exit", () => {
    restarting = false;
    start();
  });
  child.kill();
}

start();

// Keep both bundles live so `dist/` is always runnable, then relaunch the
// Electron process whenever main/shared sources change.
for (const target of ["main", "preload"]) {
  const ctx = await esbuild.context(opts(target));
  await ctx.watch();
}

// Watch the sources and restart the app on any change.
const { watch } = await import("node:fs");
const srcDirs = [
  path.join(root, "packages", "main", "src"),
  path.join(root, "packages", "shared", "src"),
];
let timer = null;
for (const dir of srcDirs) {
  watch(dir, { recursive: true }, (_event, filename) => {
    if (filename && !/\.(ts|tsx)$/.test(filename)) return;
    clearTimeout(timer);
    timer = setTimeout(restart, 220);
  });
}

console.log("[dev] Electron launched. Watching main + shared for changes.");