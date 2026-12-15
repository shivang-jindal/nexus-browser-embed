import path from "node:path";
import fs from "node:fs";
import { app } from "electron";

/**
 * Where the built assets actually live.
 *
 * `app.getAppPath()` is only correct when Electron was pointed at the project
 * root. Run the normal way - `electron dist/main/index.cjs`, or the packaged
 * app - and it resolves to `dist/main`, producing paths like
 * `dist/main/dist/renderer`, and every preload silently fails to load. That
 * made the app look broken on a plain launch while working fine under the test
 * runner, which happens to use the root.
 *
 * So the location is derived from this bundle instead: it always sits at
 * `<root>/dist/main/index.cjs`, so the root is two levels up. The search walks
 * up from there so the same code works when the bundle is nested differently
 * (packaged asar, an extra workspace hop).
 */

let cached: string | null = null;

export function appRoot(): string {
  if (cached) return cached;

  // __dirname is dist/main (or the equivalent inside an asar).
  const candidates = [
    path.resolve(__dirname, "..", ".."),
    path.resolve(__dirname, ".."),
    app.getAppPath(),
  ];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "dist", "renderer", "internal.html"))) {
      cached = dir;
      return dir;
    }
  }

  // Nothing verified. Fall back to the bundle's own grandparent, which is
  // right in every layout we actually build, and let the caller's ENOENT
  // produce a useful message rather than silently pointing at nothing.
  cached = candidates[0]!;
  return cached;
}

export function distRenderer(): string {
  return path.resolve(appRoot(), "dist", "renderer");
}

export function preloadPath(file: "shell" | "chrome" = "shell"): string {
  return path.resolve(appRoot(), "dist", "preload", `${file}.cjs`);
}

/**
 * The application icon.
 *
 * It lives in `resources/`, which is shipped outside the asar so the same
 * file is readable at runtime and usable by the installer.
 */
export function brandIconPath(): string {
  return path.resolve(appRoot(), "resources", "icon.png");
}