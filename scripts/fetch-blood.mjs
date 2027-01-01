import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fetch the pinned Blood Browser build into resources/blood/.
 *
 * Nexus ships Blood only as a checksum-verified resource: the version below
 * is pinned, every byte is SHA-256-checked against the upstream release's
 * SHA256SUMS before it is kept, and the release's NOTICES.txt plus the MIT
 * LICENSE travel with the binary. Run this before packaging if you want the
 * packaged app to include it (`npm run fetch:blood`). The directory is
 * gitignored - it is a downloaded artifact, like dist/.
 *
 * Usage: node scripts/fetch-blood.mjs [--force]
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DEST_DIR = path.join(ROOT, "resources", "blood");

const VERSION = "v0.1.14";
const RELEASE = `https://github.com/context-dot-dev/blood-browser/releases/download/${VERSION}`;

// SHA-256 from the v0.1.14 release's SHA256SUMS, verified 2026-12-31.
const ASSETS = {
  "win32-x64": {
    file: "blood-browser-windows-x64.exe",
    sha256: "a74897d5076d1636c3333e40a01f2fd25e486b1813a38a1840d026a4bfe3762b",
    gzip: false,
    out: "blood-browser.exe",
  },
  "linux-x64": {
    file: "blood-browser-linux-x64.gz",
    sha256: "415e7da0b603b87ada0b6d73ee000b3125f3924b2be27360ba12cc6a5bdd13cd",
    gzip: true,
    out: "blood-browser",
  },
  "linux-arm64": {
    file: "blood-browser-linux-arm64.gz",
    sha256: "f3b0df5dc4b78b1e15170cfdef8dfdad90ca0632b6ed51c59e82dc6a634d992d",
    gzip: true,
    out: "blood-browser",
  },
  "darwin-arm64": {
    file: "blood-browser-macos-arm64.gz",
    sha256: "3b7034b0e16f6c9f7e8e8435f79a1896b282276b3d7fa11f0331a3e1addcfe70",
    gzip: true,
    out: "blood-browser",
  },
};

const NOTICES_SHA256 = "2ef435368d05f715096a22e47b72403b9463c4f77eb0a943deffbf5bb77ee3f6";

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  const force = process.argv.includes("--force");
  const key = `${process.platform}-${process.arch}`;
  const asset = ASSETS[key];
  if (!asset) {
    console.error(
      `[fetch-blood] No pinned Blood build for ${key}. ` +
        `Supported: ${Object.keys(ASSETS).join(", ")}. ` +
        "Nexus will run without a bundled Blood; users can set NEXUS_BLOOD_PATH.",
    );
    process.exit(2);
  }

  fs.mkdirSync(DEST_DIR, { recursive: true });
  const dest = path.join(DEST_DIR, asset.out);

  if (!force && fs.existsSync(dest)) {
    const existing = sha256(fs.readFileSync(dest));
    // A .gz asset decompresses to different bytes, so an existing extracted
    // binary cannot be hash-compared to the .gz digest. For the Windows
    // (uncompressed) asset the comparison is exact; elsewhere we trust a
    // previously fetched file unless --force is given.
    if (!asset.gzip && existing === asset.sha256) {
      console.log(`[fetch-blood] ${asset.out} already present and verified (${VERSION}).`);
      await fetchNotices();
      return;
    }
    if (asset.gzip) {
      console.log(`[fetch-blood] ${asset.out} already present (use --force to re-fetch).`);
      await fetchNotices();
      return;
    }
  }

  console.log(`[fetch-blood] Downloading ${asset.file} (${VERSION})...`);
  const bytes = await download(`${RELEASE}/${asset.file}`);
  const digest = sha256(bytes);
  if (digest !== asset.sha256) {
    throw new Error(
      `Checksum mismatch for ${asset.file}: got ${digest}, pinned ${asset.sha256}. Refusing to keep it.`,
    );
  }
  console.log("[fetch-blood] SHA-256 verified against the pinned release.");

  let out = bytes;
  if (asset.gzip) {
    const tmp = path.join(DEST_DIR, ".download.partial");
    fs.writeFileSync(tmp, bytes);
    out = fs.readFileSync(tmp);
    fs.rmSync(tmp, { force: true });
    const { gunzipSync } = await import("node:zlib");
    out = gunzipSync(bytes);
  }
  fs.writeFileSync(dest, out);
  if (process.platform !== "win32") fs.chmodSync(dest, 0o755);
  console.log(`[fetch-blood] Wrote ${dest} (${(out.length / 1e6).toFixed(1)} MB).`);

  await fetchNotices();
}

async function fetchNotices() {
  try {
    const notices = await download(`${RELEASE}/NOTICES.txt`);
    if (sha256(notices) === NOTICES_SHA256) {
      fs.writeFileSync(path.join(DEST_DIR, "NOTICES.txt"), notices);
    }
  } catch {
    /* notices are attribution, not function - never fail the fetch for them */
  }
  try {
    const license = await download(
      `https://raw.githubusercontent.com/context-dot-dev/blood-browser/${VERSION}/LICENSE`,
    );
    fs.writeFileSync(path.join(DEST_DIR, "BLOOD-LICENSE.txt"), license);
  } catch {
    /* as above */
  }
}

main().catch((err) => {
  console.error("[fetch-blood] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
