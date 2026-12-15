// Launch Nexus as a detached process.
//
// WHY THIS EXISTS
//
// `npx electron dist/main/index.cjs` starts the app, and then the app
// disappears a few seconds later. Nothing in the app is at fault: the shell
// that ran the command owns the process tree, and when that shell goes away
// - or when a supervisor reaps the group it created - the browser goes with it.
// The same happens with a minimised `Start-Process`.
//
// The fix is to spawn the browser into its OWN process group and let the
// launching shell exit immediately. From then on the app belongs to the
// operating system, not to the shell that started it.
//
// This is also the difference between "npm start" working and not. A script
// that blocks for the lifetime of the app cannot be backgrounded, cannot be
// called from another script, and dies with its parent.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

/**
 * The Electron executable.
 *
 * `require("electron")` resolves to the binary path - that is the package's
 * documented main export - so there is no path to hardcode and nothing to get
 * wrong between Windows, macOS and Linux.
 */
function electronBinary() {
  try {
    const bin = require("electron");
    if (typeof bin === "string" && fs.existsSync(bin)) return bin;
  } catch {
    /* fall through to the error below */
  }
  throw new Error(
    "Could not find the Electron binary. Run `npm install` in the project root first.",
  );
}

/**
 * The main bundle to run.
 *
 * The built bundle, not the TypeScript source: Electron cannot run an
 * unbundled esbuild graph, and a missing bundle is a much more confusing
 * failure than a clear message here.
 */
function mainBundle() {
  const bundle = path.join(root, "dist", "main", "index.cjs");
  if (!fs.existsSync(bundle)) {
    throw new Error(
      "dist/main/index.cjs is missing. Run `npm run build` before starting Nexus.",
    );
  }
  return bundle;
}

const bin = electronBinary();
const bundle = mainBundle();

const child = spawn(bin, [bundle, ...process.argv.slice(2)], {
  cwd: root,
  // Detached: the browser gets its own process group, so it is not reaped when
  // this shell exits. `stdio: ignore` keeps it from holding the terminal open.
  detached: true,
  stdio: "ignore",
});

child.unref();

console.log(`Nexus started (pid ${child.pid}).`);
console.log("It will keep running after this command returns.");
