// Click through the VPN page's four tabs and capture each one, so the new
// routing UI and the plan output can be reviewed by eye.
//
// Same constraint as scripts/shots.mjs: capture must be driven from main,
// because Playwright's firstWindow() is the blank placeholder, not the chrome
// WebContentsView.
import { _electron as electron } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

fs.mkdirSync("shots", { recursive: true });

// A realistic provider profile. The private key is a throwaway literal, which
// is the point: the shot proves it is read but never echoed into the page.
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-vpn-shot-"));
const profilePath = path.join(profileDir, "free-nl-01.conf");
fs.writeFileSync(
  profilePath,
  [
    "[Interface]",
    "PrivateKey = aBcDeF0123456789abcdefghijklmnopqrstuvwxyzABCDEF=",
    "Address = 10.14.0.2/32",
    "DNS = 10.14.0.1",
    "",
    "[Peer]",
    "PublicKey = cD4eF0123456789abcdefghijklmnopqrstuvwxyzABCD=",
    "AllowedIPs = 0.0.0.0/0",
    "Endpoint = node-01.free.proton.net:51820",
    "PersistentKeepalive = 25",
    "",
  ].join("\n"),
  "utf8",
);

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 7000));

/** Navigate to nexus://vpn, click a tab by its label, screenshot the result. */
const shoot = (label) =>
  app.evaluate(
    async ({ BrowserWindow }, want) => {
      const win = BrowserWindow.getAllWindows()[0];
      const views = win.contentView.children;
      const chrome = views.find((v) => !v.webContents.getURL().startsWith("nexus://"));

      const list = await chrome.webContents.executeJavaScript(
        `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => x.id))`,
      );
      await chrome.webContents.executeJavaScript(
        `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(list[0])}, url: 'nexus://vpn' }).then(() => undefined)`,
      );

      // Wait for the page to mount and the tabs to exist.
      const deadline = Date.now() + 15000;
      let view = null;
      for (;;) {
        view = views.find((v) => v.webContents.getURL().startsWith("nexus://vpn"));
        if (view) {
          const ok = await view.webContents.executeJavaScript(
            `document.querySelectorAll('button').length > 3`,
          );
          if (ok) break;
        }
        if (Date.now() > deadline) return { error: "vpn page never rendered" };
        await new Promise((r) => setTimeout(r, 300));
      }

      // Click the tab by its visible text rather than by index, so the shot
      // keeps working if the tab order changes.
      const clicked = await view.webContents.executeJavaScript(
        `(() => {
           const b = [...document.querySelectorAll('button')]
             .find(x => x.textContent.trim() === ${JSON.stringify(want)});
           if (!b) return 'NO SUCH TAB';
           b.click();
           return 'clicked';
         })()`,
      );
      if (clicked !== "clicked") return { error: clicked };

      await new Promise((r) => setTimeout(r, 1800));
      const image = await view.webContents.capturePage();
      return {
        png: image.toPNG().toString("base64"),
        info: await view.webContents.executeJavaScript(
          `document.body ? document.body.innerText.trim().length : 0`,
        ),
      };
    },
    label,
  );

for (const tab of ["Installed clients", "Connect", "Routing & kill switch"]) {
  const res = await shoot(tab);
  const slug = tab.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
  if (res.png) {
    fs.writeFileSync(path.join("shots", `vpn-${slug}.png`), Buffer.from(res.png, "base64"));
    console.log(`${tab.padEnd(24)} OK  chars=${res.info}`);
  } else {
    console.log(`${tab.padEnd(24)} FAIL ${res.error}`);
  }
}

/**
 * The Connect tab end to end: type a profile path, read it, then ask for the
 * plan. This is the only path that renders the step list and the command
 * blocks, so it is worth seeing rather than inferring from the API assertions.
 */
const connectFlow = await app.evaluate(
  async ({ BrowserWindow }, file) => {
    const win = BrowserWindow.getAllWindows()[0];
    const views = win.contentView.children;
    const view = views.find((v) => v.webContents.getURL().startsWith("nexus://vpn"));
    if (!view) return { error: "vpn view gone" };

    const clickText = (text) =>
      view.webContents.executeJavaScript(
        `(() => {
           const b = [...document.querySelectorAll('button')]
             .find(x => x.textContent.trim() === ${JSON.stringify(text)});
           if (!b) return 'MISSING';
           b.click();
           return 'clicked';
         })()`,
      );

    await clickText("Connect");

    // React controlled inputs need the native value setter, not a plain
    // assignment, or the component never sees the change.
    const typed = await view.webContents.executeJavaScript(
      `(() => {
         const el = document.querySelector('input[aria-label="VPN profile path"]');
         if (!el) return 'NO INPUT';
         const setter = Object.getOwnPropertyDescriptor(
           window.HTMLInputElement.prototype, 'value').set;
         setter.call(el, ${JSON.stringify(file)});
         el.dispatchEvent(new Event('input', { bubbles: true }));
         return 'typed';
       })()`,
    );
    if (typed !== "typed") return { error: typed };

    await new Promise((r) => setTimeout(r, 400));
    if ((await clickText("Read")) !== "clicked") return { error: "no Read button" };
    await new Promise((r) => setTimeout(r, 2000));

    const clickPlan = await clickText("Show me how to connect");
    if (clickPlan !== "clicked") return { error: "no plan button" };
    await new Promise((r) => setTimeout(r, 2500));

    const image = await view.webContents.capturePage();
    return {
      png: image.toPNG().toString("base64"),
      info: await view.webContents.executeJavaScript(
        `document.body ? document.body.innerText.trim().length : 0`,
      ),
    };
  },
  profilePath,
);

if (connectFlow.png) {
  fs.writeFileSync(path.join("shots", "vpn-connect-plan.png"), Buffer.from(connectFlow.png, "base64"));
  console.log(`Connect + plan        OK  chars=${connectFlow.info}`);
} else {
  console.log(`Connect + plan        FAIL ${connectFlow.error}`);
}

await app.close();
fs.rmSync(profileDir, { recursive: true, force: true });
console.log("done");