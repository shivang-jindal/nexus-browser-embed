// Open each internal page and screenshot it, so the app-wide spacing change
// can be reviewed by eye instead of inferred from a DOM assertion.
//
// Uses a throwaway profile so it never touches real browsing data, and drives
// the capture from main: Playwright's firstWindow() is the BrowserWindow's
// blank placeholder, not the chrome WebContentsView that renders the UI.
import { _electron as electron } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PAGES = [
  "newtab",
  "settings",
  "data",
  "themes",
  "welcome",
  "vpn",
  "history",
  "passwords",
  "profiles",
  "security",
  "bookmarks",
  "addons",
];

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-shots-"));
fs.mkdirSync("shots", { recursive: true });

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 7000));

/** Find a chrome or page view by URL fragment. */
const capture = (host) =>
  app.evaluate(async ({ BrowserWindow }, want) => {
    const win = BrowserWindow.getAllWindows()[0];
    const views = win.contentView.children;

    const chrome = views.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    if (!chrome) return { error: "chrome view not found" };

    if (want === "chrome") {
      const image = await chrome.webContents.capturePage();
      return {
        png: image.toPNG().toString("base64"),
        info: await chrome.webContents.executeJavaScript(
          `document.body ? document.body.innerText.slice(0, 120) : ''`,
        ),
      };
    }

    // Reuse a single tab so the strip does not fill with duplicates.
    const list = await chrome.webContents.executeJavaScript(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => x.id))`,
    );
    const tabId = list[0];
    await chrome.webContents.executeJavaScript(
      `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: ${JSON.stringify(
        `nexus://${want}`,
      )} }).then(() => undefined)`,
    );

    // Wait for that tab's own view to render something.
    const deadline = Date.now() + 12000;
    for (;;) {
      const view = views.find(
        (v) => v.webContents.getURL().startsWith(`nexus://${want}`),
      );
      if (view) {
        const info = await view.webContents.executeJavaScript(
          `(() => {
             const root = document.getElementById('root');
             return JSON.stringify({
               chars: document.body ? document.body.innerText.trim().length : 0,
               nodes: root ? root.innerHTML.length : 0,
             });
           })()`,
        );
        const parsed = JSON.parse(info);
        if (parsed.chars > 0 && parsed.nodes > 200) {
          const image = await view.webContents.capturePage();
          return { png: image.toPNG().toString("base64"), info: parsed };
        }
      }
      if (Date.now() > deadline) return { error: `nexus://${want} never rendered` };
      await new Promise((r) => setTimeout(r, 300));
    }
  }, host);

await new Promise((r) => setTimeout(r, 4000));

for (const page of PAGES) {
  const res = await capture(page);
  const file = path.join("shots", `${page}.png`);
  if (res.png) {
    fs.writeFileSync(file, Buffer.from(res.png, "base64"));
    console.log(`${page.padEnd(10)} OK  ${JSON.stringify(res.info)}`);
  } else {
    console.log(`${page.padEnd(10)} FAIL ${res.error}`);
  }
}

await app.close();
fs.rmSync(profileDir, { recursive: true, force: true });
console.log("done");