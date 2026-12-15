// Render the brand SVGs to PNG.
//
// WHY THIS SCRIPT EXISTS
// ----------------------
// There is no SVG rasteriser in the dependency tree - no sharp, no resvg,
// no canvas. Adding one for a build step that runs a handful of times is
// not worth the dependency, and Electron can already do the job: it can
// load an SVG document and photograph it.
//
// So the icon set is produced by launching Electron, drawing each SVG in a
// page, and capturing the result at the exact pixel size needed. That keeps
// the toolchain to what is already here.
//
// The output is committed, so this only has to run when the mark changes.

import { _electron as electron } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BRAND = path.join(ROOT, "resources", "brand");
const OUT = path.join(BRAND, "png");
const ICON_OUT = path.join(ROOT, "resources");

/** The files to render, and the sizes each one is wanted at. */
const JOBS = [
  { file: "nexus-mark-accent.svg", sizes: [64, 128, 256, 512], prefix: "nexus-mark-accent" },
  { file: "nexus-icon-accent.svg", sizes: [16, 32, 48, 64, 128, 192, 256, 512, 1024], prefix: "nexus-icon-accent" },
  { file: "nexus-lockup-accent.svg", sizes: [512, 1024], prefix: "nexus-lockup-accent" },
  { file: "nexus-mark.svg", sizes: [64, 128, 256, 512], prefix: "nexus-mark" },
  { file: "nexus-icon.svg", sizes: [16, 32, 48, 64, 128, 192, 256, 512, 1024], prefix: "nexus-icon" },
  { file: "nexus-favicon.svg", sizes: [16, 32, 48], prefix: "nexus-favicon" },
  { file: "nexus-lockup.svg", sizes: [512, 1024], prefix: "nexus-lockup" },
];

fs.mkdirSync(OUT, { recursive: true });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-brand-"));
const app = await electron.launch({
  args: [path.resolve(ROOT, "dist/main/index.cjs"), `--user-data-dir=${profile}`],
  env: { ...process.env, NEXUS_E2E: "1" },
  timeout: 60_000,
});

/** Draw an SVG at an exact pixel size and photograph it. */
async function render(svgPath, size) {
  const svg = fs.readFileSync(svgPath, "utf8");
  return app.evaluate(
    async ({ BrowserWindow }, { markup, px }) => {
      const win = new BrowserWindow({
        width: px,
        height: px,
        frame: false,
        show: false,
        transparent: true,
        backgroundColor: "#00000000",
        webPreferences: { offscreen: true },
      });
      const html = `<!doctype html><html><head><style>
        html,body{margin:0;padding:0;width:${px}px;height:${px}px;background:transparent;overflow:hidden}
        svg{display:block;width:${px}px;height:${px}px}
      </style></head><body>${markup}</body></html>`;
      await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
      // One frame for the SVG to lay out, one for the paint to land.
      await new Promise((r) => setTimeout(r, 350));
      const image = await win.webContents.capturePage();
      const png = image.toPNG();
      win.destroy();
      return png.toString("base64");
    },
    { markup: svg, px: size },
  );
}

let count = 0;
for (const job of JOBS) {
  const src = path.join(BRAND, job.file);
  if (!fs.existsSync(src)) {
    console.error(`missing ${job.file}`);
    process.exit(1);
  }
  for (const size of job.sizes) {
    const base64 = await render(src, size);
    const name = `${job.prefix}-${size}.png`;
    fs.writeFileSync(path.join(OUT, name), Buffer.from(base64, "base64"));
    count += 1;
    console.log(`  ${name}`);
  }
}

// The 512 icon is the one electron-builder and the window chrome want.
fs.copyFileSync(
  path.join(OUT, "nexus-icon-512.png"),
  path.join(ICON_OUT, "icon.png"),
);
console.log("  resources/icon.png");

await app.close();
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }); } catch { /* the temp folder is disposable */ }
console.log(`rendered ${count} png(s)`);
