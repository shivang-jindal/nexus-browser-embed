// Screenshot the Window Manager panel and the Store panel, so the new UI can
// be checked by eye rather than only by DOM assertion.
import { _electron as electron } from "playwright";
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

const shootChrome = async (name) => {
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

// Open a second window so the panel has more than one row to show.
await chrome(`window.nexus.windows.create({}).then(() => undefined)`);
await new Promise((r) => setTimeout(r, 3000));

// Open the rail's "system" panel, then its "Windows" sub-section.
const buttons = await chrome(`JSON.stringify(
  [...document.querySelectorAll('button')]
    .map(b => b.getAttribute('aria-label'))
    .filter(Boolean)
)`);
console.log("aria-labels:", buttons);

const opened = await chrome(`(() => {
  const railButtons = [...document.querySelectorAll('button[aria-label="System"]')];
  if (!railButtons.length) return 'no system button';
  railButtons[0].click();
  return 'clicked';
})()`);
console.log("system panel:", opened);
await new Promise((r) => setTimeout(r, 800));

const sub = await chrome(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Windows');
  if (!b) return 'no Windows sub';
  b.click();
  return 'clicked';
})()`);
console.log("windows sub:", sub);
await new Promise((r) => setTimeout(r, 1500));

await shootChrome("window-manager");

// What does the panel actually say?
const text = await chrome(`(() => {
  const panel = [...document.querySelectorAll('div')].find(d =>
    d.textContent && d.textContent.includes('Window Manager') && d.textContent.includes('New Window'));
  return panel ? panel.innerText.slice(0, 600) : 'PANEL NOT FOUND';
})()`);
console.log("--- panel text ---");
console.log(text);

// The store, with the new real catalogue.
await chrome(`(() => {
  const b = [...document.querySelectorAll('button[aria-label="Get"]')];
  const rail = [...document.querySelectorAll('button[aria-label="Get"]')];
  if (rail.length) rail[0].click();
  return 'ok';
})()`);
await new Promise((r) => setTimeout(r, 1200));
const storeText = await chrome(`(() => {
  const panel = [...document.querySelectorAll('div')].find(d =>
    d.textContent && d.textContent.includes('Itch.io'));
  return panel ? panel.innerText.slice(0, 700) : 'STORE NOT FOUND';
})()`);
console.log("--- store text ---");
console.log(storeText);
await shootChrome("store-real");

await app.close();
console.log("done");