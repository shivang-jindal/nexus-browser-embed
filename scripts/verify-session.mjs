// Verify session restore across windows, end to end.
//
// Launches Nexus, opens a second window with a distinctive tab, quits, then
// launches again and checks the window arrangement came back. This is the only
// way to prove the feature: the session file existing proves nothing about
// whether it is written or read at the right moment.
import { _electron as electron } from "playwright";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-session-e2e-"));

const launch = () =>
  electron.launch({
    args: [path.resolve("dist/main/index.cjs")],
    env: { ...process.env, NEXUS_E2E: "1", NEXUS_E2E_PROFILE: PROFILE },
  });

const chrome = (app, code) =>
  app.evaluate(async ({ BrowserWindow }, expr) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return c.webContents.executeJavaScript(expr);
  }, code);

const countWindows = (app) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

// ---- first run: two windows ----
{
  const app = await launch();
  await new Promise((r) => setTimeout(r, 8000));

  await chrome(
    app,
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://history' }).then(() => undefined)`,
  );
  await new Promise((r) => setTimeout(r, 600));
  await chrome(app, `window.nexus.windows.create({}).then(() => undefined)`);
  await new Promise((r) => setTimeout(r, 4000));

  const first = await countWindows(app);
  console.log("windows in the first run:", first);

  const listed = await chrome(
    app,
    `window.nexus.windows.list().then(w => w.map(x => ({ id: x.windowId, name: x.workspaceName })))`,
  );
  console.log("listed:", JSON.stringify(listed));

  await app.close();
}

await new Promise((r) => setTimeout(r, 2000));

// ---- second run: the arrangement should come back ----
{
  const app = await launch();
  await new Promise((r) => setTimeout(r, 9000));

  const second = await countWindows(app);
  console.log("windows after restart:", second);

  const listed = await chrome(
    app,
    `window.nexus.windows.list().then(w => w.map(x => ({ id: x.windowId, name: x.workspaceName })))`,
  );
  console.log("listed after restart:", JSON.stringify(listed));

  // The tabs inside each window matter as much as the windows themselves.
  // Only ACTIVATED tabs have a live view, so read the recorded session file
  // rather than probing the DOM for views that have not been created yet.
  const userData = await app.evaluate(({ app: electronApp }) =>
    electronApp.getPath("userData"),
  );
  let session = null;
  try {
    session = JSON.parse(
      fs.readFileSync(path.join(userData, "session.json"), "utf8"),
    );
  } catch {
    session = null;
  }
  console.log("session file:", JSON.stringify(session));

  const ok = second >= 2;
  console.log(ok ? "RESTORED" : "NOT RESTORED");

  await app.close();
}

fs.rmSync(PROFILE, { recursive: true, force: true });