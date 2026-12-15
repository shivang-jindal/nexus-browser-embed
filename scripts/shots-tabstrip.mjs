// Capture the tab strip in its two states: a tab that is genuinely still
// loading, and the same tabs once they have settled.
//
// A fast local server finishes before the screenshot, so the slow route here
// deliberately stalls to hold `isLoading` true long enough to be seen.
import { _electron as electron } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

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

const shoot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return (await c.webContents.capturePage()).toPNG().toString("base64");
  });
  fs.mkdirSync("shots", { recursive: true });
  fs.writeFileSync(path.join("shots", `${name}.png`), Buffer.from(png, "base64"));
  console.log("shot ->", name);
};

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/slow")) {
    // Hold the response open so the tab stays in its loading state.
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Slow page</title><h1>Slow</h1>");
    }, 25000);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>Quick page</title>
    <body style="font:24px sans-serif;padding:40px">
      <h1>Settled</h1><p>This tab has finished loading.</p></body>`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

// One settled tab, one still loading, one internal page.
for (const url of [
  `http://127.0.0.1:${port}/quick`,
  `http://127.0.0.1:${port}/slow`,
  "nexus://history",
]) {
  await chrome(
    `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(url)} }).then(() => undefined)`,
  );
  await new Promise((r) => setTimeout(r, 700));
}

await new Promise((r) => setTimeout(r, 2500));

const states = await chrome(
  `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ url: x.url, loading: !!x.isLoading, title: x.title })))`,
);
console.log("tab states:", JSON.stringify(states.filter((s) => !s.url.includes("nexus://newtab")), null, 1));

// How many spinners are on screen, and are the close buttons hidden?
const dom = await chrome(`
  (() => {
    const spinners = document.querySelectorAll('[role="progressbar"]').length;
    const closes = [...document.querySelectorAll('button[aria-label^="Close "]')];
    return JSON.stringify({
      spinners,
      closeButtons: closes.length,
      // getComputedStyle is what the eye sees, not the class list.
      closeOpacityWhenIdle: closes.length
        ? getComputedStyle(closes[0]).opacity
        : null,
      titleWidths: [...document.querySelectorAll('.nx-tab')].map(t => Math.round(t.getBoundingClientRect().width)),
    });
  })()
`);
console.log("dom ->", dom);

await shoot("tabstrip-loading");

// Now let everything settle and capture the other state.
await new Promise((r) => setTimeout(r, 3000));
const dom2 = await chrome(`
  (() => {
    const spinners = document.querySelectorAll('[role="progressbar"]').length;
    return JSON.stringify({ spinnersAfterSettle: spinners });
  })()
`);
console.log("dom2 ->", dom2);
await shoot("tabstrip-settled");

await app.close();
server.close();