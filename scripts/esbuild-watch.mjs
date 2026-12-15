import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Shared esbuild settings for the Node-side bundles. */
export function buildOptions(target) {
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
    external: [
      "electron",
      // Native addon: must be required at runtime, never inlined.
      ...(isMain ? ["better-sqlite3"] : []),
    ],
    alias: {
      "@nexus/shared": path.join(root, "packages", "shared", "src"),
    },
    outfile: path.join(
      root,
      "dist",
      target,
      isMain ? "index.cjs" : "shell.cjs",
    ),
  };
}

export async function watch(target) {
  const ctx = await esbuild.context(buildOptions(target));
  await ctx.watch();
  return ctx;
}

export { root };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = process.argv[2] ?? "main";
  await watch(target);
}