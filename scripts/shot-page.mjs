// Screenshot a nexus:// page, so a visual change can be checked rather than
// assumed.
import { _electron as electron } from "playwright";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-shot-"));
const want = process.argv[2] || "nexus://newtab";
const out = process.argv[3] || "shots/page.png";

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs"), `--user-data-dir=${PROFILE}`],
  env: { ...process.env, NEXUS_E2E: "1" },
});

await new Promise((r) => setTimeout(r, 3000));

await app.evaluate(
  async ({ BrowserWindow }, url) => {
    const win = BrowserWindow.getAllWindows()[0];
    const chrome = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return await chrome.webContents.executeJavaScript(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(url)} }).then(t => t.id)`,
    );
  },
  want,
);

await new Promise((r) => setTimeout(r, 3500));

const result = await app.evaluate(async ({ BrowserWindow }) => {
  const seen = [];
  for (const win of BrowserWindow.getAllWindows()) {
    for (const v of win.contentView.children) {
      seen.push(v.webContents.getURL());
      if (!v.webContents.getURL().startsWith("nexus://")) continue;
      const image = await v.webContents.capturePage();
      if (image.isEmpty()) continue;
      return { png: image.toPNG().toString("base64"), seen };
    }
  }
  // Nothing capturable on its own: photograph the whole window instead.
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      const image = await win.webContents.capturePage();
      if (!image.isEmpty()) {
        return { png: image.toPNG().toString("base64"), seen };
      }
    } catch {
      /* nothing to capture */
    }
  }
  return { png: null, seen };
});

if (!result.png) {
  console.error("no internal page found. children: " + JSON.stringify(result.seen));
  process.exit(1);
}

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.from(result.png, "base64"));
console.log("wrote " + out);

await app.close();
try {
  fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
} catch {
  /* the temp folder is disposable */
}
