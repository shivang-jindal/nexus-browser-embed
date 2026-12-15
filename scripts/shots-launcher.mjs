// Open the launcher and screenshot it, to confirm the VPN page is reachable
// from where users actually start rather than only by typing nexus://vpn.
//
// Same main-driven capture constraint as scripts/shots.mjs.
import { _electron as electron } from "playwright";
import fs from "node:fs";
import path from "node:path";

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 8000));

const res = await app.evaluate(async ({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0];

  // The chrome view loads the Vite dev server first and falls back to file://,
  // and that navigation destroys any execution context we start in. Wait for
  // it to settle on a real URL before touching it.
  const settle = Date.now() + 20000;
  let chrome = null;
  for (;;) {
    chrome = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    if (chrome && !chrome.webContents.getURL().startsWith("http://localhost")) break;
    if (Date.now() > settle) return { error: "chrome view never settled" };
    await new Promise((r) => setTimeout(r, 400));
  }
  await new Promise((r) => setTimeout(r, 3000));

  // Ctrl+Shift+B is the documented shortcut. The launcher is renderer-side
  // only - there is no IPC channel for it - so the key has to be dispatched in
  // the chrome document rather than sent from main.
  chrome.webContents.executeJavaScript(
    `window.dispatchEvent(new KeyboardEvent('keydown', {
       key: 'b', code: 'KeyB', ctrlKey: true, shiftKey: true, bubbles: true,
     }))`,
  );

  const deadline = Date.now() + 10000;
  for (;;) {
    const found = await chrome.webContents.executeJavaScript(
      `[...document.querySelectorAll('button')]
         .some(b => b.textContent.includes('Providers, configs, routing'))`,
    );
    if (found) {
      const image = await chrome.webContents.capturePage();
      return { png: image.toPNG().toString("base64") };
    }
    if (Date.now() > deadline) {
      const labels = await chrome.webContents.executeJavaScript(
        `[...document.querySelectorAll('button')].map(b => b.textContent.trim()).join(' | ')`,
      );
      return { error: "launcher did not open. buttons=" + labels };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
});

if (res.png) {
  fs.mkdirSync("shots", { recursive: true });
  fs.writeFileSync(path.join("shots", "launcher.png"), Buffer.from(res.png, "base64"));
  console.log("launcher OK");
} else {
  console.log("launcher FAIL " + res.error);
}

await app.close();
console.log("done");