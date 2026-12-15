// Screenshot the probe page with every plugin installed and enabled, so the
// result can be eyeballed rather than only asserted.
import { _electron as electron } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ROOT = "E:\\nexus-plugins";

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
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

for (const name of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!name.isDirectory()) continue;
  const dir = path.join(ROOT, name.name);
  if (!fs.existsSync(path.join(dir, "manifest.json"))) continue;
  const installed = await chrome(
    `window.nexus.addons.install({ dir: ${JSON.stringify(dir)} })`,
  );
  await chrome(
    `window.nexus.addons.setEnabled({ id: ${JSON.stringify(installed.id)}, enabled: true })`,
  );
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>Plugin workspace</title>
    <body style="font:16px/1.7 Georgia,serif;padding:40px;background:#fbfbf9;color:#1a1a1a">
      <article style="max-width:40rem;margin:0 auto">
        <h1 style="font-size:2rem;margin:0 0 .3em">How link density separates prose from menus</h1>
        <p style="color:#666">example.com</p>
        <p>Reader mode has to decide which part of a page is the article. The usual
        answer scores candidate containers by how much prose they hold. Navigation is
        mostly links, so link density separates the two cleanly.</p>
        <p>Highlight any of this text to test the annotator. The toolbar sits at the
        bottom left, alongside the reader, dark mode and notes indicators.</p>
        <p>${"Everything on this page is styled by the browser's defaults, so the dark ".repeat(3)}</p>
        <p>${"mode extension has real work to do here. Scroll back to the top to see it applied. ".repeat(3)}</p>
      </article>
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

const shot = await app.evaluate(async ({ BrowserWindow }, args) => {
  const win = BrowserWindow.getAllWindows()[0];
  for (const v of win.contentView.children) {
    if (!v.webContents.getURL().includes(args.port)) continue;
    return (await v.webContents.capturePage()).toPNG().toString("base64");
  }
  return null;
}, { port });

if (shot) {
  fs.mkdirSync("shots", { recursive: true });
  fs.writeFileSync(path.join("shots", "plugins-all.png"), Buffer.from(shot, "base64"));
  console.log("shot -> shots/plugins-all.png");
}

// Report where every badge actually landed, so a missing one is diagnosable
// rather than a guess from pixels.
const badges = await app.evaluate(async ({ BrowserWindow }, args) => {
  const win = BrowserWindow.getAllWindows()[0];
  for (const v of win.contentView.children) {
    if (!v.webContents.getURL().includes(args.port)) continue;
    return await v.webContents.executeJavaScript(`
      JSON.stringify([...document.querySelectorAll('[data-nexus-badge]')].map(el => ({
        id: el.getAttribute('data-nexus-badge'),
        text: el.textContent.slice(0, 28),
        bottom: el.style.bottom,
      })), null, 1)
    `);
  }
  return "[]";
}, { port });
console.log("\n=== badges ===\n" + badges);

await app.close();
server.close();