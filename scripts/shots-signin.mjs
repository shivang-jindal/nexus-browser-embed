// Set a passphrase, then capture the sign-in gate as it appears at startup.
//
// The gate only exists while locked, so the passphrase has to be set first and
// the app restarted - which is also the honest way to check that a restart
// really does re-lock.
import { _electron as electron } from "playwright";
import fs from "node:fs";
import path from "node:path";

const EMAIL = "you@example.com";
const PASS = "correct-horse-battery-staple";

const launch = async (extraEnv = {}) =>
  electron.launch({
    args: [path.resolve("dist/main/index.cjs")],
    env: { ...process.env, NEXUS_E2E: "1", ...extraEnv },
  });

const chrome = (app, code) =>
  app.evaluate(async ({ BrowserWindow }, expr) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    if (!c) return null;
    return c.webContents.executeJavaScript(expr);
  }, code);

// ---- first run: set the passphrase ----
{
  const app = await launch();
  await new Promise((r) => setTimeout(r, 8000));

  const c = await chrome(
    app,
    `window.nexus.auth.challenge().then(ch => window.nexus.auth.createAccount({
       email: ${JSON.stringify(EMAIL)},
       password: ${JSON.stringify(PASS)},
       name: 'Test User',
       challengeId: ch.id,
       challengeAnswer: ch.op === '+' ? ch.a + ch.b : ch.a - ch.b,
     }).then(r => JSON.stringify(r.ok)))`,
  );
  console.log("account created:", c);
  await app.close();
}

await new Promise((r) => setTimeout(r, 1500));

// ---- restart: the gate should be up ----
{
  const app = await launch();
  await new Promise((r) => setTimeout(r, 9000));

  const state = await chrome(app, `window.nexus.auth.state().then(s => JSON.stringify(s))`);
  console.log("gate state after restart:", state);

  const shot = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return (await c.webContents.capturePage()).toPNG().toString("base64");
  });

  if (shot) {
    fs.mkdirSync("shots", { recursive: true });
    fs.writeFileSync(path.join("shots", "signin-gate.png"), Buffer.from(shot, "base64"));
    console.log("shot -> shots/signin-gate.png");
  }

  // The vault must be unreachable while this screen is up.
  const leak = await chrome(
    app,
    `window.nexus.vault.list().then(() => 'LEAKED').catch(() => 'REFUSED')`,
  );
  console.log("vault while locked:", leak);

  // Unlock and confirm it opens.
  const unlocked = await chrome(
    app,
    `window.nexus.auth.unlock({ email: ${JSON.stringify(EMAIL)}, password: ${JSON.stringify(PASS)} })
       .then(r => JSON.stringify({ ok: r.ok }))`,
  );
  console.log("unlock:", unlocked);

  await new Promise((r) => setTimeout(r, 1200));
  const after = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return (await c.webContents.capturePage()).toPNG().toString("base64");
  });
  if (after) {
    fs.writeFileSync(path.join("shots", "signin-unlocked.png"), Buffer.from(after, "base64"));
    console.log("shot -> shots/signin-unlocked.png");
  }

  await app.close();
}

// ---- clean up so the machine is not left locked ----
{
  const app = await launch();
  await new Promise((r) => setTimeout(r, 8000));
  const out = await chrome(
    app,
    `window.nexus.auth.setLock({ enabled: false, email: ${JSON.stringify(EMAIL)}, password: ${JSON.stringify(PASS)} })
       .then(() => window.nexus.auth.deleteAccount({ email: ${JSON.stringify(EMAIL)} }))
       .then(s => JSON.stringify(s))`,
  );
  console.log("cleanup ->", out);
  await app.close();
}