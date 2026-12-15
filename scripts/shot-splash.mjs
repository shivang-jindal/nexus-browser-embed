// Screenshot the launch splash.
//
// The splash only exists for a moment before the bundle takes over, so this
// reproduces its markup in isolation: the same inline SVG and the same CSS
// out of the built index.html, with the script removed so it stays on screen.

import { _electron as electron } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const INDEX = path.join(ROOT, "dist", "renderer", "index.html");

let html = fs.readFileSync(INDEX, "utf8");
// Take the head's style block and the boot element; drop the module script.
const style = html.match(/<style>[\s\S]*?<\/style>/)?.[0] ?? "";
const boot = html.match(/<div id="boot">[\s\S]*?<\/div>\s*<\/body>/)?.[0] ?? "";

const page = `<!doctype html><html><head>${style}</head><body>
<div id="root"></div>
${boot.replace("</div>\n    </body>", "</div>")}
</body></html>`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-splash-"));
const app = await electron.launch({
  args: [path.join(ROOT, "dist", "main", "index.cjs"), `--user-data-dir=${profile}`],
  env: { ...process.env, NEXUS_E2E: "1" },
});

const shot = await app.evaluate(
  async ({ BrowserWindow }, markup) => {
    const win = new BrowserWindow({
      width: 520,
      height: 520,
      frame: false,
      show: false,
      backgroundColor: "#030604",
    });
    await win.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(markup),
    );
    await new Promise((r) => setTimeout(r, 900));
    const image = await win.webContents.capturePage();
    const png = image.toPNG().toString("base64");
    win.destroy();
    return png;
  },
  page,
);

fs.mkdirSync(path.join(ROOT, "shots"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "shots", "splash.png"), Buffer.from(shot, "base64"));
console.log("wrote shots/splash.png");

await app.close();
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }); } catch { /* the temp folder is disposable */ }
