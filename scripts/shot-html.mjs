// Render an HTML file to a PNG, using Electron.
import { _electron as electron } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const source = process.argv[2];
const out = process.argv[3];
const width = Number(process.argv[4] || 1100);
const height = Number(process.argv[5] || 800);

if (!source || !out) {
  console.error("usage: node scripts/shot-html.mjs <file> <out.png> [w] [h]");
  process.exit(1);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-html-"));
const app = await electron.launch({
  args: [path.resolve(ROOT, "dist/main/index.cjs"), `--user-data-dir=${profile}`],
  env: { ...process.env, NEXUS_E2E: "1" },
});

await new Promise((r) => setTimeout(r, 2500));

const shot = await app.evaluate(
  async ({ BrowserWindow }, { file, w, h }) => {
    const win = new BrowserWindow({
      width: w,
      height: h,
      frame: false,
      show: false,
      backgroundColor: "#0A0A0A",
      webPreferences: { offscreen: true },
    });
    await win.loadURL("file://" + file);
    await new Promise((r) => setTimeout(r, 900));
    const image = await win.webContents.capturePage();
    const png = image.toPNG().toString("base64");
    win.destroy();
    return png;
  },
  { file: path.resolve(source), w: width, h: height },
);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.from(shot, "base64"));
console.log("wrote " + out);

try {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
} catch {
  /* the temp folder is disposable */
}
await app.close();
