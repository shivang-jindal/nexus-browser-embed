import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

/**
 * Write dist/integrity.json: a SHA-256 per shipped bundle.
 *
 * Run after `npm run build`. The main process verifies this at startup
 * (services/hardening.ts) and reports any file that no longer matches, which
 * catches the realistic tamper case: unpack, edit a bundle, repackage.
 *
 * Run with --dev to skip: in development the bundles are rebuilt constantly
 * and a manifest would fail on every single run.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, "../dist");

/** Only these are hashed. Maps and licences are not executable. */
const INCLUDE = [
  /^preload\/(shell|chrome)\.cjs$/,
  /^renderer\/(index|internal)\.html$/,
  /^renderer\/assets\/.+\.(js|css)$/,
  /^main\/index\.cjs$/,
  /*
    The brand assets.

    An SVG is not executable in the same way a script is, but it IS served
    to the renderer from inside the bundle, and an SVG can carry a script.
    The splash's copy of the mark is already covered by index.html; these
    are the ones fetched at runtime.
  */
  /^renderer\/(favicon\.svg|favicon-32\.png|apple-touch-icon\.png)$/,
  /^renderer\/brand\/.+\.(svg|png)$/,
];

function walk(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full, base));
    } else {
      out.push(path.relative(base, full).split(path.sep).join("/"));
    }
  }
  return out;
}

function main() {
  if (process.argv.includes("--dev")) {
    console.log("[integrity] skipped (--dev)");
    return;
  }

  const files = {};
  let skipped = 0;

  for (const rel of walk(DIST)) {
    if (!INCLUDE.some((re) => re.test(rel))) {
      skipped += 1;
      continue;
    }
    const hash = crypto
      .createHash("sha256")
      .update(fs.readFileSync(path.join(DIST, rel)))
      .digest("hex");
    files[rel] = hash;
  }

  // --check compares against what is already on disk instead of writing, so
  // CI can fail a build whose artifacts drifted from the recorded manifest.
  if (process.argv.includes("--check")) {
    const manifestPath = path.join(DIST, "integrity.json");
    if (!fs.existsSync(manifestPath)) {
      console.error("[integrity] FAIL: no manifest. Run `npm run build:integrity`.");
      process.exit(1);
    }
    const prev = JSON.parse(fs.readFileSync(manifestPath, "utf8")).files ?? {};
    const changed = [
      ...Object.keys(files).filter((f) => prev[f] !== files[f]),
      ...Object.keys(prev).filter((f) => !(f in files)),
    ];
    if (changed.length) {
      console.error(`[integrity] FAIL: ${changed.length} file(s) drifted:\n  ${changed.join("\n  ")}`);
      process.exit(1);
    }
    console.log(`[integrity] OK: ${Object.keys(files).length} files match`);
    return;
  }

  const manifest = {
    version: 1,
    algorithm: "sha256",
    builtAt: new Date().toISOString(),
    files,
  };

  fs.writeFileSync(
    path.join(DIST, "integrity.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );

  console.log(
    `[integrity] ${Object.keys(files).length} files hashed, ${skipped} skipped`,
  );
}

main();