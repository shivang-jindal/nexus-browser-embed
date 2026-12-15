// Capture the chrome with several tabs open and a permission prompt showing,
// which are the two layouts that were visibly broken: pinned-by-accident tabs
// with no titles, and a prompt clipped by the chrome's overflow container.
import { _electron as electron } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 8000));

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><title>Camera test page</title>
     <body style="font:16px sans-serif;padding:40px">
       <h1>Permission test</h1>
       <button id="go">Request camera + microphone</button>
       <script>
         document.getElementById('go').onclick = () =>
           navigator.mediaDevices.getUserMedia({ video: true, audio: true });
       </script>`,
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const shoot = async (name) => {
  const res = await app.evaluate(async ({ BrowserWindow }, want) => {
    const win = BrowserWindow.getAllWindows()[0];
    const chrome = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    if (!chrome) return { error: "no chrome" };
    await new Promise((r) => setTimeout(r, want.wait));
    const image = await chrome.webContents.capturePage();
    return {
      png: image.toPNG().toString("base64"),
      info: await chrome.webContents.executeJavaScript(
        `document.body ? document.body.innerText.trim().length : 0`,
      ),
    };
  }, name.wait);
  if (res.png) {
    fs.mkdirSync("shots", { recursive: true });
    fs.writeFileSync(path.join("shots", `${name.file}.png`), Buffer.from(res.png, "base64"));
    console.log(`${name.file.padEnd(22)} OK chars=${res.info}`);
  } else {
    console.log(`${name.file.padEnd(22)} FAIL ${res.error}`);
  }
};

// Open several tabs with real titles, so the strip has something to show.
await app.evaluate(async ({ BrowserWindow }, p) => {
  const win = BrowserWindow.getAllWindows()[0];
  const chrome = win.contentView.children.find(
    (v) => !v.webContents.getURL().startsWith("nexus://"),
  );
  for (const url of [
    "nexus://history",
    "nexus://bookmarks",
    "nexus://downloads",
    "nexus://themes",
    "nexus://passwords",
    `http://127.0.0.1:${p}/`,
  ]) {
    await chrome.webContents.executeJavaScript(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(url)} }).then(() => undefined)`,
    );
    await new Promise((r) => setTimeout(r, 700));
  }
}, port);

await new Promise((r) => setTimeout(r, 2500));
await shoot({ file: "chrome-tabs", wait: 500 });

// Fire the permission request from the page, then capture the prompt.
await app.evaluate(async ({ BrowserWindow }, p) => {
  const win = BrowserWindow.getAllWindows()[0];
  for (const v of win.contentView.children) {
    if (!v.webContents.getURL().includes(`:${p}/`)) continue;
    await v.webContents.executeJavaScript(
      `document.getElementById('go').click(); true`,
    );
  }
}, port);

await new Promise((r) => setTimeout(r, 3000));
await shoot({ file: "chrome-permission", wait: 800 });

await app.close();
server.close();
console.log("done");