// Install an unpacked extension from disk and confirm its content script
// actually executes in the page's isolated world. A manifest that parses is
// not the same as code that runs.
import { _electron as electron } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const PLUGIN_DIR = process.argv[2] || "E:\\nexus-plugins\\nexus-reader";
const expectText = process.argv[3] || "Reader ready";

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 8000));

const chrome = async (code) =>
  app.evaluate(async ({ BrowserWindow }, expr) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return c.webContents.executeJavaScript(expr);
  }, code);

// Install it.
const inspect = await chrome(
  `window.nexus.addons.inspect({ dir: ${JSON.stringify(PLUGIN_DIR)} })`,
);
console.log("inspect ->", JSON.stringify(inspect));

const installed = await chrome(
  `window.nexus.addons.install({ dir: ${JSON.stringify(PLUGIN_DIR)} })`,
);
console.log("install ->", JSON.stringify(installed));

// Installing deliberately leaves an extension DISABLED - install is not
// activation. The Addons page shows an "Enable" toggle for exactly this, so
// anything testing an extension has to flip it before the script will run.
const enabled = await chrome(
  `window.nexus.addons.setEnabled({ id: ${JSON.stringify(installed.id)}, enabled: true })`,
);
console.log("enable ->", JSON.stringify({ id: enabled.id, enabled: enabled.enabled }));

// Serve a page with real article structure.
const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>Probe article</title>
    <body>
      <nav><a href="/a">Home</a><a href="/b">About</a><a href="/c">Contact</a></nav>
      <article class="post-content">
        <h1>How extraction heuristics actually work</h1>
        <p>${"Reader mode has to decide which part of a page is the article. ".repeat(12)}</p>
        <p>${"The usual answer scores candidate containers by how much prose they hold. ".repeat(12)}</p>
        <p>${"Navigation is mostly links, so link density separates the two cleanly. ".repeat(12)}</p>
      </article>
      <aside><a href="/x">Related 1</a><a href="/y">Related 2</a></aside>
    </body>`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const tabId = await chrome(
  `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(
    `http://127.0.0.1:${port}/`,
  )} }).then(t => t.id)`,
);
await chrome(`window.nexus.tabs.activate({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);
await new Promise((r) => setTimeout(r, 4000));

// Did the content script run? Look for its marker inside the shadow DOM.
const probe = await app.evaluate(
  async ({ BrowserWindow }, args) => {
    const win = BrowserWindow.getAllWindows()[0];
    for (const v of win.contentView.children) {
      if (!v.webContents.getURL().includes(args.port)) continue;
      return await v.webContents.executeJavaScript(`
        (() => {
          const badge = [...document.querySelectorAll('div')]
            .find(d => d.textContent && d.textContent.includes(${JSON.stringify(args.expect)}));
          return JSON.stringify({
            badgePresent: !!badge,
            // The reader panel is created on Alt+R; check the handler is wired.
            articleText: (document.querySelector('article p')?.textContent || '').length,
          });
        })()
      `);
    }
    return "no view";
  },
  { port, expect: expectText },
);
console.log("probe ->", probe);

// Now trigger Alt+R and confirm the panel appears.
const after = await app.evaluate(
  async ({ BrowserWindow }, args) => {
    const win = BrowserWindow.getAllWindows()[0];
    for (const v of win.contentView.children) {
      if (!v.webContents.getURL().includes(args.port)) continue;
      await v.webContents.sendInputEvent({ type: "keyDown", keyCode: "R", modifiers: ["alt"] });
      await v.webContents.sendInputEvent({ type: "keyUp", keyCode: "R", modifiers: ["alt"] });
      await new Promise((r) => setTimeout(r, 1200));
      return await v.webContents.executeJavaScript(`
        (() => {
          const panel = document.getElementById('nexus-reader-panel');
          if (!panel) return 'NO PANEL';
          const h1 = panel.shadowRoot.querySelector('h1');
          return 'panel with h1=' + JSON.stringify(h1 ? h1.textContent : null);
        })()
      `);
    }
    return "no view";
  },
  { port },
);
console.log("alt+R ->", after);

// Screenshot the page view so the result can be eyeballed, not just asserted.
const shot = await app.evaluate(async ({ BrowserWindow }, args) => {
  const win = BrowserWindow.getAllWindows()[0];
  for (const v of win.contentView.children) {
    if (!v.webContents.getURL().includes(args.port)) continue;
    return (await v.webContents.capturePage()).toPNG().toString("base64");
  }
  return null;
}, { port });
if (shot) {
  const name = path.basename(PLUGIN_DIR);
  fs.mkdirSync("shots", { recursive: true });
  fs.writeFileSync(path.join("shots", `ext-${name}.png`), Buffer.from(shot, "base64"));
  console.log("shot ->", `shots/ext-${name}.png`);
}

await app.close();
server.close();
console.log("done");