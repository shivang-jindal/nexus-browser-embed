// Screenshot the Accounts panel, with a local account set up so the panel has
// real content to show.
import { _electron as electron } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-accounts-shot-"));

const app = await electron.launch({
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

// Set up a local account, and make a failed attempt so the log has content.
const created = await chrome(`(() => {
  return window.nexus.auth.challenge().then(ch => window.nexus.auth.createAccount({
    email: 'owner@example.com',
    password: 'a-reasonably-long-passphrase',
    name: 'Local Owner',
    challengeId: ch.id,
    challengeAnswer: ch.op === '+' ? ch.a + ch.b : ch.a - ch.b,
  }).then(r => r.ok));
})()`);
console.log("account created:", created);
await chrome(
  `window.nexus.auth.unlock({ email: 'owner@example.com', password: 'wrong-one' }).then(() => undefined)`,
);
await chrome(
  `window.nexus.auth.unlock({ email: 'owner@example.com', password: 'a-reasonably-long-passphrase' }).then(() => undefined)`,
);

// Open Guard -> Accounts.
console.log(
  "guard panel:",
  await chrome(`(() => {
    const b = [...document.querySelectorAll('button[aria-label="Guard"]')][0];
    if (!b) return 'no guard button';
    b.click();
    return 'clicked';
  })()`),
);
await new Promise((r) => setTimeout(r, 800));

console.log(
  "accounts sub:",
  await chrome(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Accounts');
    if (!b) return 'no Accounts sub';
    b.click();
    return 'clicked';
  })()`),
);
await new Promise((r) => setTimeout(r, 1500));

const text = await chrome(`(() => {
  const h = [...document.querySelectorAll('h2')].find(x => x.textContent.includes('Accounts'));
  const panel = h ? h.closest('div[class*="flex-col"]') : null;
  return panel ? panel.innerText : 'PANEL NOT FOUND';
})()`);
console.log("--- panel ---");
console.log(text);

const png = await app.evaluate(async ({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0];
  const c = win.contentView.children.find(
    (v) => !v.webContents.getURL().startsWith("nexus://"),
  );
  return (await c.webContents.capturePage()).toPNG().toString("base64");
});
fs.mkdirSync("shots", { recursive: true });
fs.writeFileSync(path.join("shots", "accounts-panel.png"), Buffer.from(png, "base64"));
console.log("shot -> shots/accounts-panel.png");

await app.close();
fs.rmSync(PROFILE, { recursive: true, force: true });