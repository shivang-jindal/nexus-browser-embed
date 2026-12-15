// Put the brand where the build needs it.
//
// WHY THIS IS A SEPARATE STEP
// ---------------------------
// The canonical brand files live in resources/brand/. The renderer needs a
// copy in its `public/` folder (Vite serves that in development and copies
// it into dist/ for a build), and electron-builder needs a 512px PNG for
// the installer's icon.
//
// Rather than keep two copies of the artwork and hope they stay in step -
// which is how a product ends up shipping an old logo in one place and a
// new one in another - the copies are generated from the canonical files
// every time the build runs.
//
// The artwork is NOT regenerated here. `npm run brand:render` does that,
// and only that needs running when the mark itself changes.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BRAND = path.join(ROOT, "resources", "brand");
const DESIGNS_DIR = path.join(BRAND, "designs");
const PUBLIC = path.join(ROOT, "packages", "renderer", "public");

/** The files the browser actually loads at runtime. */
const RUNTIME = [
  { from: "nexus-favicon.svg", to: "favicon.svg" },
  { from: "png/nexus-favicon-32.png", to: "favicon-32.png" },
  { from: "png/nexus-icon-192.png", to: "apple-touch-icon.png" },
  { from: "png/nexus-icon-512.png", to: "brand/nexus-icon-512.png" },
  { from: "nexus-mark.svg", to: "brand/nexus-mark.svg" },
  { from: "nexus-lockup.svg", to: "brand/nexus-lockup.svg" },

  // The rest of the set, so `nexus://brand` can show the whole library
  // rather than a selection of it.
  { from: "nexus-icon.svg", to: "brand/nexus-icon.svg" },
  { from: "nexus-favicon.svg", to: "brand/nexus-favicon.svg" },
  { from: "nexus-mark-accent.svg", to: "brand/nexus-mark-accent.svg" },
  { from: "nexus-icon-accent.svg", to: "brand/nexus-icon-accent.svg" },
  { from: "nexus-lockup-accent.svg", to: "brand/nexus-lockup-accent.svg" },

  /*
    The mark studies - the alternatives that were drawn and set aside.
    They are shown on the brand page, because "here is what else we
    considered" is more useful than "here is the one we picked".
  */
  { from: "studies/a-the-gate.svg", to: "brand/studies/a-the-gate.svg" },
  { from: "studies/a2-the-gate-lens.svg", to: "brand/studies/a2-the-gate-lens.svg" },
  { from: "studies/b-the-hub.svg", to: "brand/studies/b-the-hub.svg" },
  { from: "studies/c-the-gateway.svg", to: "brand/studies/c-the-gateway.svg" },
];

fs.mkdirSync(PUBLIC, { recursive: true });
fs.mkdirSync(path.join(PUBLIC, "brand"), { recursive: true });

/* ------------------------------------------------------------------ *
 * The XML check.
 *
 * An SVG file is XML, and XML has a rule HTML does not: the string `--`
 * may not appear inside a comment. HTML's parser shrugs at it; an XML
 * parser rejects the whole document.
 *
 * That is not a theoretical difference. The badge had a section rule
 * written as a row of dashes in its comment, and the consequence was that
 * every browser refused to render it - while the development renderer,
 * which inlines the same file into an HTML document, showed it perfectly.
 *
 * The artwork was therefore broken in exactly the place it matters, and
 * nothing said so. So the build checks it.
 * ------------------------------------------------------------------ */

let checked = 0;
function checkSvgTree(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      checkSvgTree(full);
      continue;
    }
    if (!entry.name.endsWith(".svg")) continue;
    const text = fs.readFileSync(full, "utf8");
    const comments = text.match(/<!--[\s\S]*?-->/g) ?? [];
    for (const comment of comments) {
      const body = comment.slice(4, -3);
      if (body.includes("--")) {
        console.error(
          `[brand] ${full} has "--" inside an XML comment, which makes the ` +
            `whole file invalid XML. Browsers will refuse to render it.`,
        );
        process.exit(1);
      }
    }
    checked += 1;
  }
}
checkSvgTree(BRAND);
console.log(`[brand] checked ${checked} svg file(s) for well-formedness`);

let copied = 0;
for (const item of RUNTIME) {
  const src = path.join(BRAND, item.from);
  if (!fs.existsSync(src)) {
    console.error(`[brand] missing ${item.from} - run "npm run brand:render" first`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(path.join(PUBLIC, item.to)), { recursive: true });
  fs.copyFileSync(src, path.join(PUBLIC, item.to));
  copied += 1;
}

/*
  The design variants - every drawn mark, complete set, under
  public/brand/designs/<id>/. The brand page shows these side by side so
  "here is what else we considered" ships with the product.
*/
for (const entry of fs.readdirSync(DESIGNS_DIR, { withFileTypes: true }).filter(
  (e) => e.isDirectory(),
)) {
  const designDir = path.join(DESIGNS_DIR, entry.name);
  const outDir = path.join(PUBLIC, "brand", "designs", entry.name);
  fs.mkdirSync(outDir, { recursive: true });
  for (const file of fs.readdirSync(designDir)) {
    if (!file.endsWith(".svg")) continue;
    fs.copyFileSync(path.join(designDir, file), path.join(outDir, file));
    copied += 1;
  }
}

console.log(`[brand] placed ${copied} file(s) for the renderer`);

/* ------------------------------------------------------------------ *
 * The launch splash.
 *
 * The splash has to paint before any script has run, so its artwork
 * cannot be fetched - it has to be in the document. That means the mark
 * is inlined into index.html rather than referenced.
 *
 * Rather than let the inline copy drift away from the canonical file,
 * the build REPLACES it with the canonical file every time. One source,
 * always.
 * ------------------------------------------------------------------ */

const INDEX = path.join(ROOT, "packages", "renderer", "index.html");
const MARK = path.join(BRAND, "nexus-mark.svg");

if (!fs.existsSync(INDEX)) {
  console.error("[brand] packages/renderer/index.html not found");
  process.exit(1);
}

const mark = fs.readFileSync(MARK, "utf8");
const index = fs.readFileSync(INDEX, "utf8");

const OPEN = "<!--NEXUS_MARK-->";
const CLOSE = "<!--/NEXUS_MARK-->";

if (!index.includes(OPEN)) {
  /*
    The placeholder is gone, which means either the mark was inlined by
    hand or something else rewrote the file. Either way, the splash would
    now be showing a stale copy of the artwork, so the build stops.
  */
  console.error(
    "[brand] index.html has no " + OPEN + " placeholder - the launch " +
      "splash would keep a stale copy of the mark",
  );
  process.exit(1);
}

// The mark's own <svg> element. The XML declaration is dropped because it
// is not valid in the middle of a document.
const inlined = mark.replace(/<\?xml[^>]*\?>\s*/i, "").trim();

/*
 * The region between the markers is replaced wholesale, so the build is
 * idempotent: running it twice gives the same result, and running it
 * after the artwork changes updates the splash.
 */
const start = index.indexOf(OPEN);
const end = index.indexOf(CLOSE);
if (end < 0 || end < start) {
  console.error("[brand] index.html has an unclosed " + OPEN + " marker");
  process.exit(1);
}

const next =
  index.slice(0, start) + OPEN + "\n" + inlined + "\n" + CLOSE + index.slice(end + CLOSE.length);

fs.writeFileSync(INDEX, next);
console.log("[brand] inlined the mark into the launch splash");
