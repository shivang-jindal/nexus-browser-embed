// Install every plugin under E:\nexus-plugins, enable each one, load a page
// and confirm the content script really executed in the isolated world.
//
// The point is to prove these are working extensions, not just folders of
// plausible-looking JavaScript. A manifest that parses proves nothing.
import { _electron as electron } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const ROOT = process.argv[2] || "E:\\nexus-plugins";

const PLUGINS = fs
  .readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => path.join(ROOT, d.name))
  .filter((p) => fs.existsSync(path.join(p, "manifest.json")));

if (PLUGINS.length === 0) {
  console.error("no plugins found in " + ROOT);
  process.exit(1);
}

// A dedicated profile, so the run starts from a known state.
//
// The default profile now restores its previous SESSION on launch, which means
// it can begin with several windows already open. That is correct product
// behaviour, but it makes "the first window" ambiguous - and this script was
// written when there was only ever one.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-plugins-"));

const app = await electron.launch({
  // An explicit profile directory, so the run starts from a known state.
  //
  // The default profile now restores its previous SESSION on launch, which
  // means it can begin with several windows already open. That is correct
  // product behaviour, but it makes "the first window" ambiguous - and this
  // script was written when there was only ever one.
  args: [path.resolve("dist/main/index.cjs"), `--user-data-dir=${PROFILE}`],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 8000));

const chrome = (code) =>
  app.evaluate(async ({ BrowserWindow }, expr) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return c.webContents.executeJavaScript(expr);
  }, code);

const results = [];

for (const dir of PLUGINS) {
  const name = path.basename(dir);
  let record = { name, ok: false, detail: "" };

  try {
    const inspect = await chrome(
      `window.nexus.addons.inspect({ dir: ${JSON.stringify(dir)} })`,
    );
    record.manifest = inspect.name + " v" + inspect.version;
    record.permissions = inspect.permissions.length;

    const installed = await chrome(
      `window.nexus.addons.install({ dir: ${JSON.stringify(dir)} })`,
    );
    await chrome(
      `window.nexus.addons.setEnabled({ id: ${JSON.stringify(installed.id)}, enabled: true })`,
    );
    record.installed = true;
    record.ok = true;
  } catch (err) {
    record.detail = String(err).slice(0, 160);
  }

  results.push(record);
}

// One page that exercises all of them at once.
const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>Plugin probe page</title>
    <body style="font:16px sans-serif;padding:30px">
      <article>
        <h1>Plugin probe page</h1>
        <p>${"This paragraph exists so the reader has enough prose to extract. ".repeat(14)}</p>
        <p>${"The annotator needs selectable text and somewhere to hang a highlight. ".repeat(14)}</p>
        <p>${"Notes need a page host to store themselves against. ".repeat(14)}</p>
      </article>
      <video id="v" width="320" src="data:video/mp4;base64," controls></video>
    </body>`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

await chrome(
  `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(
    `http://127.0.0.1:${port}/`,
  )} }).then(t => t.id).then(id => window.nexus.tabs.activate({ tabId: id }))`,
);
await new Promise((r) => setTimeout(r, 4500));

/*
 * Probe each extension's real effect.
 *
 * Deliberately NOT `executeJavaScript` reading their globals. Content scripts
 * run in isolated world 9910 and the globals are correctly invisible from the
 * main world - that isolation is the whole security property, so a probe that
 * cannot see them is proof the probe was wrong, not that the extension failed.
 *
 * What the main world CAN see is the shared DOM, which is what actually matters:
 * if an extension changed your page, that change is visible here.
 */
const probe = await app.evaluate(
  async ({ BrowserWindow }, args) => {
    const win = BrowserWindow.getAllWindows()[0];
    for (const v of win.contentView.children) {
      if (!v.webContents.getURL().includes(args.port)) continue;

      // Secondary check: read the isolated world directly.
      const isolated = await v.webContents.executeJavaScriptInIsolatedWorld(
        9910,
        [
          {
            code: `JSON.stringify({
              reader: !!window.__nexusReaderLoaded,
              dark: !!window.__nexusDark,
              annotator: !!window.__nexusAnnotator,
              media: !!window.__nexusMedia,
              notes: !!window.__nexusNotes,
            })`,
          },
        ],
        false,
      );

      // Primary check: observable DOM effects in the shared tree.
      // Note: the extensions attach their UI to documentElement, not body,
      // so this must read the <html> subtree - body.innerHTML misses them.
      const dom = await v.webContents.executeJavaScript(`
        JSON.stringify({
          readerBadge: document.documentElement.innerHTML.includes('Reader ready'),
          darkApplied: document.documentElement.classList.contains('nexus-dark'),
          annotatorToolbar: document.documentElement.innerHTML.includes('Highlight'),
          mediaHint: document.documentElement.innerHTML.includes('Media keys'),
          notesTab: document.documentElement.innerHTML.includes('Alt+N'),
        })
      `);

      return JSON.stringify({ isolated: JSON.parse(isolated), dom: JSON.parse(dom) });
    }
    return "{}";
  },
  { port },
);

console.log("\n=== install ===");
for (const r of results) {
  console.log(
    (r.ok ? "  OK   " : "  FAIL ") + r.name.padEnd(20) + (r.manifest || r.detail),
  );
}

// Report the addon state at probe time, and where the app is looking for
// its profile, so a failure is diagnosable rather than just "0/5".
const state = await chrome(
  `Promise.all([
     window.nexus.addons.list().then(a => a.map(x => ({ name: x.name, enabled: x.enabled, source: !!x.source }))),
     window.nexus.env,
   ]).then(([addons, env]) => JSON.stringify({ addons, env }))`,
);
console.log("addon state:", state);

const userData = await app.evaluate(({ app: electronApp }) =>
  electronApp.getPath("userData"),
);
console.log("userData:", userData);

const views = await app.evaluate(async ({ BrowserWindow }) => {
  const out = [];
  for (const win of BrowserWindow.getAllWindows()) {
    for (const v of win.contentView.children) {
      out.push(v.webContents.getURL());
    }
  }
  return out;
});
console.log("views:", JSON.stringify(views));

const p = JSON.parse(probe);
console.log("\n=== isolated-world globals ===");
for (const [k, v] of Object.entries(p.isolated ?? {})) {
  console.log(`  ${v ? "yes" : "NO "}  ${k}`);
}
console.log("\n=== observable DOM effects (main world) ===");
for (const [k, v] of Object.entries(p.dom ?? {})) {
  console.log(`  ${v ? "yes" : "NO "}  ${k}`);
}

const live = Object.values(p.isolated ?? {}).filter(Boolean).length;
const visible = Object.values(p.dom ?? {}).filter(Boolean).length;
console.log(`\n  ${live}/5 running in the isolated world, ${visible}/5 observable in the DOM`);
if (live < PLUGINS.length) process.exitCode = 1;

await app.close();
server.close();