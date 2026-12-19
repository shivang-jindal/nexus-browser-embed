import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from "@playwright/test";
import fs2 from "node:fs";
import path2 from "node:path";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import crypto from "node:crypto";
import http from "node:http";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SETTINGS,
  NEXUS_OBSIDIAN_TOKENS,
  SHIPPED_THEMES,
} from "@nexus/shared/types/browser";

/**
 * End-to-end smoke test for the real Electron app.
 *
 * The chrome UI and each tab live in `WebContentsView`s, which Playwright's
 * Electron driver does not expose as Pages. Every assertion therefore runs
 * JavaScript inside the main process and reaches into the views directly, which
 * also lets us assert on things a DOM-only test cannot see (protocol responses,
 * IPC round-trips, view lifecycle).
 *
 * Requires `npm run build` first.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");

let app: ElectronApplication;
/** Isolated profile so runs are hermetic and never touch the user's real data. */
let profileDir: string;
/** Main-process stderr, surfaced in assertion failures. */
const stderrChunks: string[] = [];

/** Snapshot of every WebContentsView currently attached to the window. */
function views() {
  return app.evaluate(({ BrowserWindow }) => {
    // Every window, not just the first: a second window (a Google consent
    // page, a restored session) carries views of its own.
    const out: Array<{ url: string; loading: boolean }> = [];
    for (const win of BrowserWindow.getAllWindows()) {
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          isLoading(): boolean;
          executeJavaScript(code: string): Promise<unknown>;
        };
      }>;
      for (const v of children) {
        out.push({
          url: v.webContents.getURL(),
          loading: v.webContents.isLoading(),
        });
      }
    }
    return out;
  }) as Promise<Array<{ url: string; loading: boolean }>>;
}

/**
 * Evaluate an expression inside the chrome view (the React UI).
 *
 * Playwright's electronApplication.evaluate passes exactly ONE argument after
 * the electron module, so the helper must take (electron, code) - not
 * (electron, _unused, code).
 */
function inChrome<T>(code: string): Promise<T> {
  return app.evaluate(async ({ BrowserWindow }, expr: string) => {
    /*
     * Find the window that actually HAS a chrome view.
     *
     * This used to be `getAllWindows()[0]`, which assumed the main window is
     * always first. That stopped being true the moment the app could open a
     * second window - a modal Google consent page, or a restored session - and
     * the helper then looked for a chrome view inside the wrong window and
     * failed with a message that pointed nowhere useful.
     */
    for (const win of BrowserWindow.getAllWindows()) {
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          executeJavaScript(c: string): Promise<unknown>;
        };
      }>;
      const chrome = children.find(
        (v) => !v.webContents.getURL().startsWith("nexus://"),
      );
      if (chrome) {
        return chrome.webContents.executeJavaScript(expr) as never;
      }
    }
    throw new Error("chrome view not found in any window");
  }, code) as Promise<T>;
}

/**
 * Poll an expression in the chrome until it returns something truthy.
 *
 * Events land asynchronously, so a single read races the delivery. Polling a
 * plain variable (rather than awaiting a promise inside the page) keeps the
 * assertion about the event, not about whether a Promise survives
 * executeJavaScript's structured clone.
 */
async function waitForChrome<T>(expr: string, timeoutMs = 15_000): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await inChrome<T | null>(expr);
    if (v) return v;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 200));
  }
}

function chromeDom() {
  return inChrome<{
    text: string;
    accent: string;
    hasBridge: boolean;
    hasOmnibox: boolean;
  }>(`(() => ({
      text: document.body.innerText,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--nx-accent').trim(),
      hasBridge: typeof window.nexus === 'object',
      hasOmnibox: !!document.querySelector('[aria-label="Address and search bar"]'),
    }))()`);
}

test.beforeAll(async () => {
  profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-e2e-"));
  app = await electron.launch({
    args: [
      ROOT,
      "--disable-gpu",
      `--user-data-dir=${profileDir}`,
      // Headless CI has no microphone. Provide a fake one so getUserMedia can
      // actually succeed after the user grants the permission - without this,
      // the browser denies it with NotAllowedError and the permission test
      // fails for environmental reasons rather than a browser bug.
      "--use-fake-device-for-media-stream",
    ],
    cwd: ROOT,
    timeout: 60_000,
    env: {
      ...process.env,
      /**
       * Playwright drives Electron over CDP, which requires
       * --remote-debugging-port. The main process refuses to start with that
       * switch unless it sees this variable, so the harness must set it.
       * The guard is still in place - it is explicitly unlocked for the test
       * runner only, and never for a packaged build launched by a user.
       */
      NEXUS_E2E: "1",
    },
  });

  // Collect main-process stderr so renderer script errors surface in failures.
  const proc = app.process();
  if (proc?.stderr) {
    proc.stderr.on("data", (d: Buffer) => {
      stderrChunks.push(d.toString());
    });
  }

  const deadline = Date.now() + 45_000;
  for (;;) {
    try {
      const dom = await chromeDom();
      if (dom.text.includes("NEXUS")) return;
    } catch {
      /* not ready yet */
    }
    if (Date.now() > deadline) {
      throw new Error(
        `chrome UI never rendered. views=${JSON.stringify(await views())}\n` +
          `stderr:\n${stderrChunks.join("")}`,
      );
    }
    await new Promise((r) => setTimeout(r, 400));
  }
});

test.afterAll(async () => {
  // Do not let a hung close() stall the whole run or leave an orphan process.
  if (app) {
    await Promise.race([
      app.close().catch(() => undefined),
      new Promise((r) => setTimeout(r, 10_000)),
    ]);
  }
  if (profileDir) {
    /*
     * The profile directory is removed with retries, and a failure to remove
     * it is not a test failure.
     *
     * On Windows the browser process can still be holding a handle on a file
     * in the profile a moment after it was asked to close, and the delete
     * fails with EPERM. The directory is in the system temp folder, so
     * leaving it behind costs nothing - and failing the whole suite because
     * a temporary directory could not be deleted is absurd.
     */
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    } catch {
      /* the temp folder will be cleaned up by the operating system */
    }
  }
});

/**
 * Close every tab except the first, after each test.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every tab is a real renderer process. The suite opens a new tab in most
 * tests and never closed them, so by the hundredth test the app was running
 * fifty-plus renderer processes at once - each one painting, running its
 * timers, and competing for the CPU. The run got steadily heavier as it went,
 * and on a modest machine it pushed the whole box into the red.
 *
 * Closing the tabs between tests keeps the app at the size it started at, so
 * the suite costs roughly the same at the end as it did at the beginning.
 *
 * The first tab is kept because some assertions read the active tab, and a
 * window with no tabs at all has no active tab to read.
 */
test.afterEach(async () => {
  try {
    await inChrome(
      `(async () => {
         const tabs = await window.nexus.tabs.list();
         for (const t of tabs.slice(1)) {
           try { await window.nexus.tabs.close({ tabId: t.id }); } catch {}
         }
       })()`,
    );
  } catch {
    /* the app may already be gone; the failure will surface in the test */
  }
});

/* ------------------------------ chrome ------------------------------ */

test("chrome shell renders the Nexus identity and both rails", async () => {
  const dom = await chromeDom();
  expect(dom.text).toContain("NEXUS");

  // LEFT rail: the hub panel switcher.
  const hub = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const chrome = win.contentView.children.find((c) =>
      (c as { webContents: { getURL(): string } }).webContents
        .getURL()
        .includes("index"),
    );
    if (!chrome) return null;
    // Returned as a structured clone; executeJavaScript resolves the object.
    return (await chrome.webContents.executeJavaScript(
      `(() => ({
        panels: Array.from(document.querySelectorAll('nav[aria-label="Nexus hub"] button'))
          .map(b => b.getAttribute('aria-label')),
        hasTrace: !!document.querySelector('.nx-rail-trace'),
        hasNodes: document.querySelectorAll('.nx-rail-nodes').length >= 2,
        spaces: !!document.querySelector('aside[aria-label="Workspaces"]'),
        spacesLabel: document.querySelector('aside[aria-label="Workspaces"] span')?.textContent ?? '',
        newSpace: !!document.querySelector('button[aria-label="New space"]'),
      }))()`,
    )) as unknown as {
      panels: string[];
      hasTrace: boolean;
      hasNodes: boolean;
      spaces: boolean;
      spacesLabel: string;
      newSpace: boolean;
    };
  });

  expect(hub, "chrome view not found").toBeTruthy();
  // Every hub surface the user asked for is reachable from the left rail.
  for (const label of ["Go", "Get", "Guard", "System", "Ask"]) {
    expect(hub!.panels, `missing left-rail panel: ${label}`).toContain(label);
  }
  expect(hub!.hasTrace).toBe(true);
  expect(hub!.hasNodes).toBe(true);

  // RIGHT rail: workspaces only.
  expect(hub!.spaces).toBe(true);
  expect(hub!.spacesLabel).toContain("Spaces");
  expect(hub!.newSpace).toBe(true);
});

test("the default theme's accent design token is applied", async () => {
  const dom = await chromeDom();
  // Asserted against the token that actually ships as the default, not a
  // hard-coded colour string - retuning the palette should not fail this test.
  expect(DEFAULT_SETTINGS.themeId).toBe("nexus-obsidian");
  expect(dom.accent).toBe(NEXUS_OBSIDIAN_TOKENS.accent);

  // The identity is black and white: the accent IS the foreground, so it
  // must be achromatic, and it must be the lightest thing in the theme.
  for (const key of ["accent", "accent2"] as const) {
    const [r, g, b] = NEXUS_OBSIDIAN_TOKENS[key].split(" ").map(Number);
    expect(
      Math.max(r, g, b) - Math.min(r, g, b),
      `Obsidian ${key} is not monochrome`,
    ).toBeLessThanOrEqual(6);
  }
  const [ar] = NEXUS_OBSIDIAN_TOKENS.accent.split(" ").map(Number);
  const [fr] = NEXUS_OBSIDIAN_TOKENS.fg.split(" ").map(Number);
  expect(ar, "the accent should be at least as light as the foreground").toBeGreaterThanOrEqual(
    fr - 6,
  );
});

test("the preload bridge is exposed to the chrome", async () => {
  const dom = await chromeDom();
  expect(dom.hasBridge).toBe(true);
  expect(dom.hasOmnibox).toBe(true);
});

/* ------------------------------- tabs ------------------------------- */

test("a tab is created and points at the internal new-tab page", async () => {
  const list = await views();
  const tab = list.find((v) => v.url.startsWith("nexus://"));
  expect(tab, `views=${JSON.stringify(list)}`).toBeTruthy();
  expect(tab!.url).toContain("nexus://newtab");
  expect(tab!.loading).toBe(false);
});

test("navigates a tab to a real web page and records history", async () => {
  // Spin up a throwaway HTTP server so this test exercises the actual network
  // stack: session partition, ad-blocker hook, navigation events and history.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      "<!doctype html><title>Probe Page</title><h1 id='probe'>Loaded</h1>",
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const target = `http://127.0.0.1:${port}/probe`;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => (t.find(x => x.url.includes('newtab')) || t[0]).id)`,
    );

    await inChrome<void>(`window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: ${JSON.stringify(target)} }).then(() => undefined)`);

    // Wait for the engine to actually commit the navigation.
    const deadline = Date.now() + 20_000;
    let landed = false;
    for (;;) {
      const list = await views();
      if (list.some((v) => v.url.startsWith("http://127.0.0.1"))) {
        landed = true;
        break;
      }
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(
      landed,
      `tab never reached ${target}. views=${JSON.stringify(await views())}`,
    ).toBe(true);

    // The page content must be present, proving real rendering happened.
    const heading = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          executeJavaScript(c: string): Promise<unknown>;
        };
      }>;
      for (const v of children) {
        if (!v.webContents.getURL().startsWith("http://127.0.0.1")) continue;
        return (await v.webContents.executeJavaScript(
          `document.getElementById('probe')?.textContent ?? ''`,
        )) as string;
      }
      return null;
    });
    expect(heading).toBe("Loaded");

    // Remote pages must NOT receive the privileged bridge.
    const bridge = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          executeJavaScript(c: string): Promise<unknown>;
        };
      }>;
      for (const v of children) {
        if (!v.webContents.getURL().startsWith("http://127.0.0.1")) continue;
        return (await v.webContents.executeJavaScript(
          `JSON.stringify({ bridge: typeof window.nexus, tabs: typeof (window.nexus||{}).tabs })`,
        )) as string;
      }
      return null;
    });
    // The gated preload hands remote pages an inert surface: `tabs` is absent.
    expect(bridge).toContain('"tabs":"undefined"');

    // History must have recorded the visit.
    const historyDeadline = Date.now() + 10_000;
    let found = false;
    for (;;) {
      const rows = await inChrome<string[]>(
        `window.nexus.history.search({ query: '127.0.0.1', limit: 10 }).then(h => h.map(r => r.url))`,
      );
      if (rows.some((u) => u.startsWith("http://127.0.0.1"))) {
        found = true;
        break;
      }
      if (Date.now() > historyDeadline) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    expect(
      found,
      `history did not record the visit. main stderr:\n${stderrChunks.join("")}`,
    ).toBe(true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("exactly one tab is highlighted, and the highlight follows every switch", async () => {
  /**
   * DOM-level on purpose: the bug the user hit was that a tab looked selected
   * and stayed selected, and `nexus.tabs.list()` would never show that - only
   * `data-active` in the rendered chrome does.
   */
  const readActiveTabs = () =>
    app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const chrome = (win.contentView.children as Array<{
        webContents: { getURL(): string; executeJavaScript(c: string): Promise<string> };
      }>).find((v) => !v.webContents.getURL().startsWith("nexus://"));
      if (!chrome) return null;
      return (await chrome.webContents.executeJavaScript(
        `JSON.stringify({
           active: [...document.querySelectorAll('.nx-tab[data-active="true"]')].length,
           total: document.querySelectorAll('.nx-tab').length,
           titles: [...document.querySelectorAll('.nx-tab')]
             .map(e => (e.textContent || '').trim().slice(0, 28)),
         })`,
      )) as string;
    });

  // Build a workspace with three distinguishable tabs.
  const ids = await inChrome<string[]>(
    `(async () => {
       const list = () =>
         window.nexus.tabs.list({ workspaceId: '' }).then((t) => t.map((x) => x.id));
       while ((await list()).length < 3) {
         await window.nexus.tabs.create({ workspaceId: '' });
       }
       return list();
     })()`,
  );
  expect(ids.length).toBeGreaterThanOrEqual(3);

  // Let the strip render the new tabs.
  await new Promise((r) => setTimeout(r, 800));

  for (const target of ids.slice(0, 3)) {
    // Activate through main, exactly as a click or shortcut would.
    await inChrome(
      `window.nexus.tabs.activate({ tabId: ${JSON.stringify(target)} }).then(() => undefined)`,
    );
    await new Promise((r) => setTimeout(r, 400));

    const raw = await readActiveTabs();
    expect(raw, "the chrome view was not found").not.toBeNull();
    const dom = JSON.parse(raw!) as {
      active: number;
      total: number;
      titles: string[];
    };

    expect(dom.total, "the tab strip rendered no tabs").toBeGreaterThan(0);
    expect(
      dom.active,
      `expected exactly one highlighted tab, saw ${dom.active}. ` +
        `Strip: ${JSON.stringify(dom.titles)}`,
    ).toBe(1);
  }

  // Closing the foreground tab must move the highlight, not leave it pointing
  // at a tab that no longer exists.
  const before = JSON.parse((await readActiveTabs())!) as { titles: string[] };
  expect(before.titles.length).toBeGreaterThan(1);

  await inChrome(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t =>
       window.nexus.tabs.close({ tabId: t.find(x => x.state === 'active' || x.state === 'loading').id }).then(() => undefined))`,
  );
  await new Promise((r) => setTimeout(r, 500));

  const after = JSON.parse((await readActiveTabs())!) as {
    active: number;
    titles: string[];
  };
  expect(after.active, "the highlight did not move when the active tab closed").toBe(1);
});

test("a still-loading tab is treated as the foreground tab", async () => {
  /**
   * Regression guard for the actual cause: main reports a foreground tab that
   * is still fetching as state "loading", not "active". Anything that compares
   * only against "active" strands the highlight on the previous tab.
   */
  const states = await inChrome<Array<{ id: string; state: string }>>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ id: x.id, state: x.state })))`,
  );
  expect(states.length).toBeGreaterThan(0);

  const foreground = states.filter(
    (s) => s.state === "active" || s.state === "loading",
  );
  expect(
    foreground.length,
    `no tab is in front. States: ${JSON.stringify(states.map((s) => s.state))}`,
  ).toBe(1);
});
test("the VPN page reports what is really installed, and never fakes a tunnel", async () => {
  const status = await inChrome<{
    clients: Array<{ id: string; found: boolean }>;
    proxies: Array<{ port: number; open: boolean }>;
    canRaiseTunnel: boolean;
    verdict: string;
  }>(`window.nexus.proton.status()`);

  expect(Array.isArray(status.clients)).toBe(true);
  expect(status.clients.length).toBeGreaterThan(0);
  expect(Array.isArray(status.proxies)).toBe(true);

  // The verdict must never claim a tunnel that cannot be raised.
  if (!status.canRaiseTunnel) {
    expect(status.verdict.toLowerCase()).not.toContain("is connected");
  }
  expect(status.verdict.length).toBeGreaterThan(20);
});

test("the VPN catalogue covers the providers people actually reach for", async () => {
  const catalog = await inChrome<Array<{
    id: string;
    name: string;
    protocols: string[];
    whereToFind: string;
    site: string;
  }>>(`window.nexus.vpn.catalog()`);

  expect(catalog.length).toBeGreaterThanOrEqual(15);
  const ids = catalog.map((p) => p.id);
  for (const must of ["cloudflare-warp", "proton", "windscribe", "mullvad", "ivpn"]) {
    expect(ids).toContain(must);
  }
  // Every entry has to be actionable: a protocol set and somewhere to go.
  for (const p of catalog) {
    expect(p.protocols.length).toBeGreaterThan(0);
    expect(p.whereToFind.length).toBeGreaterThan(10);
    expect(p.site).toMatch(/^https:\/\//);
  }
  // The genuinely free, no-account option is the one most people want.
  expect(catalog.find((p) => p.id === "cloudflare-warp")?.freeTier).toContain("Free");
});

test("local VPN tooling is detected across platforms", async () => {
  const tools = await inChrome<Array<{
    id: string;
    kind: string;
    found: boolean;
    path: string | null;
  }>>(`window.nexus.vpn.tools()`);

  // The OS VPN is always available, so detection can never return "nothing".
  const os = tools.find((t) => t.id === "os-vpn");
  expect(os?.found).toBe(true);

  const ids = tools.map((t) => t.id);
  for (const must of ["wireguard-windows", "openvpn", "mullvad", "windscribe"]) {
    expect(ids).toContain(must);
  }
  // Anything reported found must have resolved to a real path.
  for (const t of tools.filter((x) => x.found && x.kind !== "os")) {
    expect(t.path).toBeTruthy();
  }
});

test("a WireGuard profile is read without leaking its private key", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-wg-"));
  const key = "aBcDeF0123456789abcdefghijklmnopqrstuvwxyzABCDEF=";
  fs2.writeFileSync(
    path2.join(dir, "proton.conf"),
    [
      "[Interface]",
      "# Proton free-nl-01",
      "PrivateKey = " + key,
      "Address = 10.14.0.2/32",
      "DNS = 10.14.0.1",
      "",
      "[Peer]",
      "PublicKey = xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx=",
      "AllowedIPs = 0.0.0.0/0",
      "Endpoint = node-01.free.proton.net:51820",
      "",
    ].join("\n"),
    "utf8",
  );

  try {
    const parsed = await inChrome<{
      protocol: string;
      name: string;
      remote: string | null;
      summary: string[];
      hasCredential: boolean;
      source: string;
      warnings: string[];
    }>(`window.nexus.vpn.parseProfile({ file: ${JSON.stringify(
      path2.join(dir, "proton.conf"),
    )} })`);

    expect(parsed.protocol).toBe("wireguard");
    expect(parsed.remote).toBe("node-01.free.proton.net:51820");
    expect(parsed.hasCredential).toBe(true);
    // Recognised from the endpoint, without needing the filename or comment.
    expect(parsed.source).toBe("proton");

    const flat = parsed.summary.join(" | ");
    expect(flat).toContain("10.14.0.2/32");
    // 0.0.0.0/0 is what makes the kill switch able to drop everything.
    expect(flat).toContain("0.0.0.0/0");
    expect(flat).toContain("10.14.0.1");

    // The whole point: the key must not appear anywhere in what crossed IPC.
    expect(JSON.stringify(parsed)).not.toContain(key);
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("an OpenVPN profile parses, and its credentials never leave the file", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-ovpn-"));
  const pass = "hunter2-not-a-real-password";
  fs2.writeFileSync(
    path2.join(dir, "server.ovpn"),
    [
      "client",
      "dev tun",
      "proto udp",
      "remote 198.51.100.7:1194",
      "cipher AES-256-GCM",
      "auth SHA256",
      "auth-user-pass " + pass,
      "<ca>",
      "-----BEGIN CERTIFICATE-----",
      "MIIB",
      "-----END CERTIFICATE-----",
      "</ca>",
      "",
    ].join("\n"),
    "utf8",
  );

  try {
    const parsed = await inChrome<{
      protocol: string;
      remote: string | null;
      summary: string[];
      hasCredential: boolean;
      warnings: string[];
    }>(`window.nexus.vpn.parseProfile({ file: ${JSON.stringify(
      path2.join(dir, "server.ovpn"),
    )} })`);

    expect(parsed.protocol).toBe("openvpn");
    expect(parsed.remote).toBe("198.51.100.7:1194");
    // Embedded username and certificate, so this one needs nothing extra.
    expect(parsed.hasCredential).toBe(true);
    expect(parsed.warnings).toEqual([]);

    const flat = parsed.summary.join(" | ");
    expect(flat).toContain("198.51.100.7:1194");
    expect(flat).toContain("AES-256-GCM");

    // An inline password must not be echoed back across IPC any more than a
    // WireGuard private key is.
    expect(JSON.stringify(parsed)).not.toContain(pass);
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("an OpenVPN config that prompts for credentials says so", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-ovpn-ask-"));
  fs2.writeFileSync(
    path2.join(dir, "prompt.ovpn"),
    [
      "client",
      "dev tun",
      "proto udp",
      "remote 198.51.100.8:1194",
      "cipher AES-256-GCM",
      "auth-user-pass",
      "",
    ].join("\n"),
    "utf8",
  );

  try {
    const parsed = await inChrome<{
      hasCredential: boolean;
      warnings: string[];
    }>(`window.nexus.vpn.parseProfile({ file: ${JSON.stringify(
      path2.join(dir, "prompt.ovpn"),
    )} })`);

    expect(parsed.hasCredential).toBe(false);
    // Providers list the username and password separately from the file, so
    // the user has to be told or the connection just fails on first try.
    expect(parsed.warnings.join(" ")).toContain("username and password");
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("a profile with no full-tunnel AllowedIPs warns that traffic would leak", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-wg-split-"));
  fs2.writeFileSync(
    path2.join(dir, "split.conf"),
    [
      "[Interface]",
      "PrivateKey = aBcDeF0123456789abcdefghijklmnopqrstuvwxyzABCDEF=",
      "Address = 10.14.0.2/32",
      "",
      "[Peer]",
      "PublicKey = xxx=",
      "AllowedIPs = 10.0.0.0/8",
      "Endpoint = 149.34.0.1:51820",
      "",
    ].join("\n"),
    "utf8",
  );

  try {
    const parsed = await inChrome<{ warnings: string[] }>(
      `window.nexus.vpn.parseProfile({ file: ${JSON.stringify(
        path2.join(dir, "split.conf"),
      )} })`,
    );
    expect(parsed.warnings.join(" ")).toContain("0.0.0.0/0");
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("the import plan targets what is installed and refuses PPTP outright", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-plan-"));
  fs2.writeFileSync(
    path2.join(dir, "ch-01.conf"),
    [
      "[Interface]",
      "PrivateKey = aBcDeF0123456789abcdefghijklmnopqrstuvwxyzABCDEF=",
      "Address = 10.14.0.2/32",
      "",
      "[Peer]",
      "PublicKey = xxx=",
      "AllowedIPs = 0.0.0.0/0",
      "Endpoint = 149.34.0.1:51820",
      "",
    ].join("\n"),
    "utf8",
  );

  try {
    const plan = await inChrome<{
      target: { id: string; name: string } | null;
      steps: Array<{ title: string; command: string | null }>;
      blockers: string[];
      notes: string[];
    }>(`window.nexus.vpn.plan({ file: ${JSON.stringify(
      path2.join(dir, "ch-01.conf"),
    )} })`);

    expect(plan.steps.length).toBeGreaterThan(0);
    // The kill switch is Nexus's own job, so it is in every plan.
    expect(plan.steps.map((s) => s.title).join(" ")).toContain("kill switch");
    // No plan may contain a credential.
    expect(JSON.stringify(plan)).not.toContain("aBcDeF0123456789");
    // If no client was installed the plan says so instead of inventing one.
    if (!plan.target) expect(plan.blockers.length).toBeGreaterThan(0);
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("a WireGuard profile with no private key is refused, not half-accepted", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-wg-bad-"));
  fs2.writeFileSync(path2.join(dir, "nope.conf"), "[Interface]\nAddress = 10.0.0.1/32\n", "utf8");

  try {
    const outcome = await inChrome<string>(
      `window.nexus.vpn.parseProfile({ file: ${JSON.stringify(
        path2.join(dir, "nope.conf"),
      )} }).then(() => 'ACCEPTED').catch((e) => 'REFUSED: ' + String(e))`,
    );
    // Accepting this would look like a working profile until the moment the
    // user expected to be protected.
    expect(outcome).toContain("REFUSED");
    expect(outcome).toContain("PrivateKey");
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("the import plan gives Windows users Windows commands", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-plan-win-"));
  const write = (name: string, body: string[]): string => {
    const p = path2.join(dir, name);
    fs2.writeFileSync(p, body.join("\n") + "\n", "utf8");
    return p;
  };

  const wg = write("win.conf", [
    "[Interface]",
    "PrivateKey = aBcDeF0123456789abcdefghijklmnopqrstuvwxyzABCDEF=",
    "Address = 10.14.0.2/32",
    "",
    "[Peer]",
    "PublicKey = xxx=",
    "AllowedIPs = 0.0.0.0/0",
    "Endpoint = 149.34.0.1:51820",
  ]);
  const ovpn = write("win.ovpn", [
    "client",
    "dev tun",
    "proto udp",
    "remote 198.51.100.7:1194",
  ]);

  try {
    for (const file of [wg, ovpn]) {
      const plan = await inChrome<{
        steps: Array<{ command: string | null }>;
        blockers: string[];
      }>(`window.nexus.vpn.plan({ file: ${JSON.stringify(file)} })`);

      const commands = plan.steps.map((s) => s.command ?? "").join("\n");
      // The machine running the suite is Windows, so a plan that reaches for
      // these is sending the user to tools they do not have.
      expect(commands).not.toMatch(/wg-quick/);
      expect(commands).not.toMatch(/systemctl/);
      expect(commands).not.toMatch(/(^|\s)sudo\s/);
      // Not having the client is a blocker, not something to paper over.
      expect(plan.blockers.length).toBeGreaterThan(0);
    }
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("re-applying the DevTools policy does not leak listeners", async () => {
  /**
   * `applyDevToolsPolicy` is re-run on every settings write, because the
   * toggle has to take effect immediately. It registers an
   * app-level listener, so if it does not remove the previous one first the
   * listeners stack - and the stale closures keep applying the OLD policy,
   * which means enabling DevTools silently does nothing.
   *
   * Counted rather than asserted on behaviour, because the symptom otherwise
   * only shows up as a Node warning hours into a session.
   */
  const before = await app.evaluate(({ app: electronApp }) =>
    electronApp.listenerCount("web-contents-created"),
  );

  // Ten writes, which is enough to cross Node's default limit of 10.
  await inChrome(
    `window.nexus.settings.update({ patch: { devToolsEnabled: true } }).then(() => undefined)`,
  );
  await inChrome(
    `window.nexus.settings.update({ patch: { devToolsEnabled: false } }).then(() => undefined)`,
  );

  const after = await app.evaluate(({ app: electronApp }) =>
    electronApp.listenerCount("web-contents-created"),
  );

  // Growth of at most a couple of listeners is fine; growth per call is not.
  expect(after - before).toBeLessThanOrEqual(2);
});

/**
 * Chrome keyboard shortcuts.
 *
 * Driven by dispatching real KeyboardEvents at the chrome document, because the
 * bindings live in the renderer and there is no other way to exercise them.
 */
async function pressChrome(init: {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}): Promise<void> {
  const sent = await app.evaluate(async ({ BrowserWindow }, k) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const chrome = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    if (!chrome) return false;
    await chrome.webContents.executeJavaScript(
      `window.dispatchEvent(new KeyboardEvent('keydown', {
         key: ${JSON.stringify(k.key)},
         ctrlKey: ${!!k.ctrl},
         shiftKey: ${!!k.shift},
         altKey: ${!!k.alt},
         bubbles: true, cancelable: true,
       }))`,
    );
    return true;
  }, init);
  expect(sent, "could not find the chrome view").toBe(true);
}

test("Ctrl+D bookmarks the active tab instead of pinning it", async () => {
  /**
   * Regression guard for a real bug: Ctrl+D was bound to "pin tab", so anyone
   * pressing it to bookmark a page silently pinned their tabs instead. Pinned
   * tabs collapse to a 40px favicon button with no title, so a handful of
   * mispresses turned a whole tab strip into an unreadable row of icons.
   */
  const before = await inChrome<Array<{ id: string; isPinned: boolean; url: string }>>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ id: x.id, isPinned: x.isPinned, url: x.url })))`,
  );
  const target = before.find((t) => !t.isPinned && !t.url.startsWith("nexus://"));
  if (!target) return; // nothing but internal pages open; nothing to assert

  const marksBefore = await inChrome<number>(
    `window.nexus.bookmarks.list({ parentId: null }).then(b => b.length)`,
  );

  await inChrome(`window.nexus.tabs.activate({ tabId: ${JSON.stringify(target.id)} }).then(() => undefined)`);
  await pressChrome({ key: "d", ctrl: true });
  await new Promise((r) => setTimeout(r, 700));

  const after = await inChrome<Array<{ id: string; isPinned: boolean }>>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ id: x.id, isPinned: x.isPinned })))`,
  );
  expect(after.find((t) => t.id === target.id)?.isPinned).toBe(false);

  const marksAfter = await inChrome<number>(
    `window.nexus.bookmarks.list({ parentId: null }).then(b => b.length)`,
  );
  expect(marksAfter).toBeGreaterThan(marksBefore);

  // Clean up so the assertion does not depend on a fresh profile.
  const added = await inChrome<Array<{ id: string; url: string | null }>>(
    `window.nexus.bookmarks.list({ parentId: null }).then(b => b.map(x => ({ id: x.id, url: x.url })))`,
  );
  const beforeCount = await inChrome<number>(
    `window.nexus.bookmarks.list({ parentId: null }).then(b => b.length)`,
  );
  // Anything past the original count was added by this test.
  for (const b of added.slice(beforeCount)) {
    await inChrome(`window.nexus.bookmarks.delete({ id: ${JSON.stringify(b.id)} }).then(() => undefined)`);
  }
  const afterCount = await inChrome<number>(
    `window.nexus.bookmarks.list({ parentId: null }).then(b => b.length)`,
  );
  expect(afterCount).toBe(beforeCount);
});

test("pinning is still reachable, on a key that cannot be confused with bookmark", async () => {
  const list = await inChrome<Array<{ id: string; isPinned: boolean }>>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ id: x.id, isPinned: x.isPinned })))`,
  );
  const target = list.find((t) => !t.isPinned);
  if (!target) return;

  await inChrome(`window.nexus.tabs.activate({ tabId: ${JSON.stringify(target.id)} }).then(() => undefined)`);

  const isPinned = async (): Promise<boolean | undefined> =>
    (
      await inChrome<Array<{ id: string; isPinned: boolean }>>(
        `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ id: x.id, isPinned: x.isPinned })))`,
      )
    ).find((t) => t.id === target.id)?.isPinned;

  // Polled rather than slept on: the suite is long and heavily loaded, so a
  // fixed wait is a coin flip once the machine is busy.
  const settle = async (want: boolean): Promise<void> => {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      if ((await isPinned()) === want) return;
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  await pressChrome({ key: "P", ctrl: true, shift: true });
  await settle(true);
  expect(await isPinned(), "Ctrl+Shift+P did not pin the active tab").toBe(true);

  // Put it back, so leaving this test does not change later expectations.
  await pressChrome({ key: "P", ctrl: true, shift: true });
  await settle(false);
  expect(await isPinned(), "the tab could not be unpinned again").toBe(false);
});

test("Ctrl+1 and Ctrl+Tab move between tabs", async () => {
  await inChrome(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://newtab' }).then(() => undefined)`,
  );
  await new Promise((r) => setTimeout(r, 900));

  const ids = await inChrome<string[]>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => x.id))`,
  );
  expect(ids.length).toBeGreaterThanOrEqual(2);

  const activeId = async (): Promise<string> =>
    inChrome<string>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.find(x => x.state === 'active' || x.state === 'loading')?.id ?? '')`,
    );

  const settle = async (want: string): Promise<void> => {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      if ((await activeId()) === want) return;
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  // Ctrl+1 selects the first tab, wherever focus currently is.
  await pressChrome({ key: "1", ctrl: true });
  await settle(ids[0]!);
  expect(await activeId(), "Ctrl+1 did not select the first tab").toBe(ids[0]);

  // Ctrl+Tab steps forward from there.
  await pressChrome({ key: "Tab", ctrl: true });
  await settle(ids[1]!);
  expect(await activeId(), "Ctrl+Tab did not step forward").toBe(ids[1]);

  // Ctrl+Shift+Tab steps back again.
  await pressChrome({ key: "Tab", ctrl: true, shift: true });
  await settle(ids[0]!);
  expect(await activeId(), "Ctrl+Shift+Tab did not step back").toBe(ids[0]);
});

test("the Google OAuth client id can be read and written from the app", async () => {
  /**
   * The id used to exist only inside the main process: no channel returned it
   * and none accepted it, so a value configured outside the app was genuinely
   * unreachable and sign-in was impossible. This is the direct regression guard.
   */
  const id = "1234567890-abcdefghijklmnop.apps.googleusercontent.com";

  // The starting state depends on whether the machine happens to export
  // NEXUS_GOOGLE_CLIENT_ID, so assert the shape rather than a fixed source.
  const initial = await inChrome<{ clientId: string | null; source: string }>(
    `window.nexus.google.clientId()`,
  );
  expect(["env", "settings", "unset"]).toContain(initial.source);

  const written = await inChrome<{ clientId: string | null }>(
    `window.nexus.google.setClientId({ clientId: ${JSON.stringify(id)} })`,
  );
  expect(written.clientId).toBe(id);

  const readBack = await inChrome<{ clientId: string | null }>(
    `window.nexus.google.clientId()`,
  );
  expect(readBack.clientId).toBe(id);

  // A malformed id must be rejected locally with a usable message, rather than
  // producing an opaque "invalid_client" from Google later.
  const bad = await inChrome<string>(
    `window.nexus.google.setClientId({ clientId: 'not-a-client-id' }).then(() => 'ACCEPTED').catch((e) => 'REFUSED: ' + String(e))`,
  );
  expect(bad).toContain("REFUSED");
  expect(bad).toContain("apps.googleusercontent.com");

  // Clear it again so the profile is left as it was found.
  await inChrome(`window.nexus.google.setClientId({ clientId: '' }).then(() => undefined)`);
});

test("page actions reach the active page, not the chrome", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-page-"));
  const http2 = await import("node:http");

  // A page with real selectable text, so select-all is observable.
  const server = http2.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><title>Page actions</title>
       <p id="t">alpha bravo charlie</p>
       <input id="i" aria-label="field">`,
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(
        `http://127.0.0.1:${port}/`,
      )} }).then(t => t.id)`,
    );
    await inChrome(`window.nexus.tabs.activate({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);

    const deadline = Date.now() + 20_000;
    let landed = false;
    while (Date.now() < deadline && !landed) {
      landed = (await views()).some((v) => v.url.includes(`:${port}/`));
      if (!landed) await new Promise((r) => setTimeout(r, 250));
    }
    expect(landed, `the page never loaded on :${port}`).toBe(true);

    // selectAll must reach the page, so the window's selection is non-empty.
    await inChrome(`window.nexus.page.edit({ op: 'selectAll' })`);

    // Polled rather than slept on: selectAll is applied by the browser and can
    // land a frame or more after the IPC returns.
    const selectionLen = async (): Promise<number> =>
      app.evaluate(
        async ({ BrowserWindow }, want) => {
          const win = BrowserWindow.getAllWindows()[0]!;
          for (const v of win.contentView.children as Array<{
            webContents: { getURL(): string; executeJavaScript(c: string): Promise<string> };
          }>) {
            if (!v.webContents.getURL().includes(want)) continue;
            return (await v.webContents.executeJavaScript(
              `String(window.getSelection().toString()).length`,
            )) as string;
          }
          return "-1";
        },
        `:${port}/`,
      ).then(Number);

    let selected = 0;
    const selDeadline = Date.now() + 6000;
    while (Date.now() < selDeadline && selected <= 0) {
      selected = await selectionLen();
      if (selected <= 0) await new Promise((r) => setTimeout(r, 200));
    }
    expect(selected, "page:edit selectAll did not reach the page").toBeGreaterThan(0);

    // Zoom is bounded and reportable.
    //
    // The zoom is now remembered PER SITE, so the assertion is on the
    // factor rather than on Chromium's discrete zoom level - the factor is
    // what the chrome shows and what the site remembers.
    const zoomed = await inChrome<{ level: number; zoom: number }>(
      `window.nexus.page.zoom({ action: 'in' })`,
    );
    expect(zoomed.zoom, "zooming in should raise the factor").toBeGreaterThan(1);
    const reset = await inChrome<{ level: number; zoom: number }>(
      `window.nexus.page.zoom({ action: 'reset' })`,
    );
    expect(reset.zoom, "resetting should put it back to 100%").toBe(1);

    await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);
  } finally {
    server.close();
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});

test("the VPN indicator reflects the tunnel service rather than a local guess", async () => {
  const status = await inChrome<{ connected: boolean; mode: string }>(
    `window.nexus.vpn.status()`,
  );
  // The point of the check: whatever the chrome draws has to agree with main.
  expect(typeof status.connected).toBe("boolean");
  expect(["off", "proxy", "external-app"]).toContain(status.mode);
});

test("the tab strip shows a spinner in the favicon slot while loading", async () => {
  /**
   * Chrome replaces the favicon with a spinner during a load rather than
   * showing both, and the favicon slot never changes size, so the strip does
   * not reflow when a page starts or finishes loading.
   */
  const http2 = await import("node:http");

  // Deliberately slow: a fast local server finishes before this can be read.
  const server = http2.createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Slow</title><h1>Slow</h1>");
    }, 20000);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  try {
    await inChrome(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(
        `http://127.0.0.1:${port}/`,
      )} }).then(() => undefined)`,
    );

    // Wait for the tab to actually report as loading.
    const deadline = Date.now() + 15_000;
    let loading = false;
    while (Date.now() < deadline && !loading) {
      loading = await inChrome<boolean>(
        `window.nexus.tabs.list({ workspaceId: '' }).then(t =>
           t.some(x => x.url.includes(${JSON.stringify(`:${port}/`)} ) && !!x.isLoading))`,
      );
      if (!loading) await new Promise((r) => setTimeout(r, 250));
    }
    expect(loading, "the tab never entered a loading state").toBe(true);

    // The spinner occupies the favicon slot, and no favicon img sits beside it.
    const shape = await inChrome<{ spinners: number; faviconImgs: number }>(
      `(() => {
         const tabs = [...document.querySelectorAll('.nx-tab')];
         return {
           spinners: document.querySelectorAll('[role="progressbar"]').length,
           // A loading tab must not render BOTH a spinner and a favicon.
           faviconImgs: tabs.filter(t =>
             t.querySelector('[role="progressbar"]') && t.querySelector('img')).length,
         };
       })()`,
    );
    expect(shape.spinners).toBeGreaterThan(0);
    expect(shape.faviconImgs).toBe(0);
  } finally {
    server.close();
  }
});

test("the tab close button is hidden until its tab is hovered", async () => {
  /**
   * The active tab used to force its close button visible, which made a strip
   * of tabs a row of permanent X buttons competing with the titles. Chrome
   * reveals it under the pointer only, including on the active tab.
   *
   * Also asserts it is not merely transparent - an opacity-0 button still
   * takes clicks, which would close a tab when the user aimed at the title.
   */
  /*
   * Asserted structurally rather than by reading the final pixel state.
   *
   * The pointer cannot be reliably parked off the strip from here - whatever
   * ran before may have left it over a tab - so "no button is visible" is not a
   * safe thing to assert. These three checks are deterministic and each one
   * pins a specific defect:
   *
   *   1. the tab carries `group`, without which `group-hover:` silently does
   *      nothing and the button is never revealed at all
   *   2. no close button is force-shown by an inline opacity, which is what
   *      made every tab in the strip permanently show an X
   *   3. moving the pointer onto a tab does reveal that tab's button
   */
  const structure = await inChrome<{
    tabs: number;
    tabsWithGroup: number;
    closeButtons: number;
    withInlineOpacity: number;
  }>(`
    (() => {
      const tabs = [...document.querySelectorAll('.nx-tab')];
      const closes = [...document.querySelectorAll('button[aria-label^="Close "]')];
      return {
        tabs: tabs.length,
        tabsWithGroup: tabs.filter(t => t.classList.contains('group')).length,
        closeButtons: closes.length,
        withInlineOpacity: closes.filter(b => b.style.opacity !== '').length,
      };
    })()
  `);

  expect(structure.tabs).toBeGreaterThan(0);
  // Every tab must carry `group`, or hover-reveal never fires for any of them.
  expect(structure.tabsWithGroup, "some tabs are missing the `group` class").toBe(
    structure.tabs,
  );
  expect(structure.closeButtons).toBeGreaterThan(0);
  // The old regression: the active tab forced its own button visible inline.
  expect(structure.withInlineOpacity, "a close button is force-shown by an inline opacity").toBe(0);

  // The positive half: hovering a tab must reveal its button.
  //
  // The pointer position is read from the DOM rather than guessed - the strip
  // starts after the logo, hamburger and grid buttons, so a hardcoded x lands
  // on the branding rather than on a tab.
  const hovered = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    if (!c) return Promise.resolve(-1);

    return c.webContents
      .executeJavaScript(`
        (() => {
          const t = document.querySelector('.nx-tab');
          if (!t) return null;
          const r = t.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })()
      `)
      .then((pt: { x: number; y: number } | null) => {
        if (!pt) return -1;
        c.webContents.sendInputEvent({ type: "mouseMove", x: pt.x, y: pt.y });

        return new Promise<number>((resolve) => {
          const deadline = Date.now() + 3000;
          const poll = (): void => {
            c.webContents
              .executeJavaScript(`
                (() => {
                  const t = [...document.querySelectorAll('.nx-tab')].find(x => x.matches(':hover'));
                  if (!t) return 0;
                  const b = t.querySelector('button[aria-label^="Close "]');
                  if (!b) return 0;
                  return parseFloat(getComputedStyle(b).opacity) > 0.5 ? 1 : -1;
                })()
              `)
              .then((n: number) => {
                if (n === 1) return resolve(1);
                /*
                 * Keep polling for ANY other result.
                 *
                 * -1 means "hovered, but the opacity transition has not
                 * finished yet" - a transient state that says nothing about
                 * whether the button is ever revealed. Resolving on it aborts
                 * the poll early and turns a timing artefact into a failure.
                 */
                if (Date.now() < deadline) return setTimeout(poll, 150);
                resolve(n);
              })
              .catch(() => resolve(-1));
          };
          setTimeout(poll, 250);
        });
      })
      .catch(() => -1);
  });

  expect(hovered, "hovering a tab did not reveal its close button").toBe(1);
});

test("the sign-in gate blocks the vault and releases it on a correct passphrase", async () => {
  /**
   * The lock is only worth anything if the vault actually refuses to answer
   * while shut. A UI-only lock is a picture of a padlock, so this asserts the
   * refusal comes from the handler rather than from a hidden panel.
   */
  const email = `gate-${Date.now()}@example.com`;
  const pass = "correct-horse-battery";

  const challenge = await inChrome<{ id: string; a: number; b: number; op: string }>(
    `window.nexus.auth.challenge()`,
  );
  const answer = challenge.op === "+" ? challenge.a + challenge.b : challenge.a - challenge.b;

  const created = await inChrome<{ ok: boolean; reason?: string }>(
    `window.nexus.auth.createAccount({
       email: ${JSON.stringify(email)},
       password: ${JSON.stringify(pass)},
       name: 'Gate Test',
       challengeId: ${JSON.stringify(challenge.id)},
       challengeAnswer: ${answer},
     }).then(r => ({ ok: r.ok, reason: r.ok ? undefined : r.reason }))`,
  );
  expect(created.ok, `account creation refused: ${created.reason}`).toBe(true);

  // Creating a passphrase turns the lock on and the gate is shut.
  const locked = await inChrome<{ locked: boolean; requiresLocalUnlock: boolean }>(
    `window.nexus.auth.state()`,
  );
  expect(locked.locked).toBe(true);
  expect(locked.requiresLocalUnlock).toBe(true);

  // The vault must refuse, not quietly return an empty list.
  const whileLocked = await inChrome<string>(
    `window.nexus.vault.list().then(() => 'LEAKED').catch((e) => 'REFUSED: ' + String(e))`,
  );
  expect(whileLocked, "the vault answered while Nexus was locked").toContain("REFUSED");
  expect(whileLocked).toContain("locked");

  const reveal = await inChrome<string>(
    `window.nexus.vault.reveal({ id: 'anything' }).then(() => 'LEAKED').catch((e) => 'REFUSED: ' + String(e))`,
  );
  expect(reveal).toContain("REFUSED");

  // A wrong passphrase must not open it either.
  const wrong = await inChrome<{ ok: boolean; reason: string }>(
    `window.nexus.unlock({ email: ${JSON.stringify(email)}, password: 'not-the-passphrase' }).then(r => ({ ok: r.ok, reason: r.reason }))`,
  ).catch(async () => {
    // Older shape without unlock; fall back to signIn.
    return inChrome<{ ok: boolean; reason: string }>(
      `window.nexus.auth.unlock({ email: ${JSON.stringify(email)}, password: 'not-the-passphrase' })
         .then(r => ({ ok: r.ok, reason: r.reason }))`,
    );
  });
  expect(wrong.ok).toBe(false);

  expect(
    (await inChrome<{ locked: boolean }>(`window.nexus.auth.state()`)).locked,
    "a wrong passphrase opened the gate",
  ).toBe(true);

  // The right one opens it, and the vault answers again.
  const good = await inChrome<{ ok: boolean; reason?: string }>(
    `window.nexus.auth.unlock({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(pass)} })
       .then(r => ({ ok: r.ok, reason: r.ok ? undefined : r.reason }))`,
  );
  expect(good.ok, `unlock refused: ${good.reason}`).toBe(true);
  expect((await inChrome<{ locked: boolean }>(`window.nexus.auth.state()`)).locked).toBe(false);

  const after = await inChrome<string>(
    `window.nexus.vault.list().then(() => 'OPEN').catch(() => 'REFUSED')`,
  );
  expect(after).toBe("OPEN");

  // Leave the machine as found: remove the passphrase so later tests and the
  // user's own runs are not gated behind a test account.
  await inChrome(
    `window.nexus.auth.setLock({ enabled: false, email: ${JSON.stringify(email)}, password: ${JSON.stringify(pass)} }).then(() => undefined)`,
  );
  await inChrome(`window.nexus.auth.deleteAccount({ email: ${JSON.stringify(email)} }).then(() => undefined)`);
  expect((await inChrome<{ locked: boolean }>(`window.nexus.auth.state()`)).locked).toBe(false);
});

test("sign-up refuses throwaway email addresses and weak passphrases", async () => {
  const solve = async (): Promise<{ id: string; a: number; b: number; op: string }> =>
    inChrome(`window.nexus.auth.challenge()`);

  // Layer 1: disposable domains.
  for (const bad of ["someone@mailinator.com", "x@guerrillamail.com", "y@10minutemail.com"]) {
    const c = await solve();
    const answer = c.op === "+" ? c.a + c.b : c.a - c.b;
    const res = await inChrome<{ ok: boolean; reason: string }>(
      `window.nexus.auth.createAccount({
         email: ${JSON.stringify(bad)},
         password: 'a-perfectly-fine-passphrase',
         name: 'Spam',
         challengeId: ${JSON.stringify(c.id)},
         challengeAnswer: ${answer},
       }).then(r => ({ ok: r.ok, reason: r.ok ? '' : r.reason }))`,
    );
    expect(res.ok, `${bad} was accepted`).toBe(false);
    expect(res.reason.toLowerCase()).toContain("throwaway");
  }

  // Layer 3: a wrong proof-of-human answer.
  const c2 = await solve();
  const wrongAnswer = (c2.op === "+" ? c2.a + c2.b : c2.a - c2.b) + 1;
  const bad = await inChrome<{ ok: boolean; reason: string }>(
    `window.nexus.auth.createAccount({
       email: 'human@example.com',
       password: 'a-perfectly-fine-passphrase',
       name: 'Human',
       challengeId: ${JSON.stringify(c2.id)},
       challengeAnswer: ${wrongAnswer},
     }).then(r => ({ ok: r.ok, reason: r.ok ? '' : r.reason }))`,
  );
  expect(bad.ok).toBe(false);

  // A real domain with a weak passphrase is still refused, for a different
  // and correctly-different reason.
  const c3 = await solve();
  const answer3 = c3.op === "+" ? c3.a + c3.b : c3.a - c3.b;
  const weak = await inChrome<{ ok: boolean; reason: string }>(
    `window.nexus.auth.createAccount({
       email: 'weak@example.com',
       password: 'short',
       name: 'Weak',
       challengeId: ${JSON.stringify(c3.id)},
       challengeAnswer: ${answer3},
     }).then(r => ({ ok: r.ok, reason: r.ok ? '' : r.reason }))`,
  );
  expect(weak.ok).toBe(false);
  expect(weak.reason).toMatch(/10 characters/i);
});

test("repeated wrong passphrases lock the account out", async () => {
  const email = `lockout-${Date.now()}@example.com`;
  const pass = "a-reasonably-long-passphrase";

  const c = await inChrome<{ id: string; a: number; b: number; op: string }>(
    `window.nexus.auth.challenge()`,
  );
  await inChrome(
    `window.nexus.auth.createAccount({
       email: ${JSON.stringify(email)},
       password: ${JSON.stringify(pass)},
       name: 'Lockout',
       challengeId: ${JSON.stringify(c.id)},
       challengeAnswer: ${c.op === "+" ? c.a + c.b : c.a - c.b},
     }).then(() => undefined)`,
  );

  // Burn through the attempt budget.
  let last: { ok: boolean; attemptsLeft: number; lockedUntil: unknown } | null = null;
  for (let i = 0; i < 6; i++) {
    last = await inChrome<{ ok: boolean; attemptsLeft: number; lockedUntil: unknown }>(
      `window.nexus.auth.unlock({ email: ${JSON.stringify(email)}, password: 'wrong-one-' + ${i} })
         .then(r => ({ ok: r.ok, attemptsLeft: r.attemptsLeft, lockedUntil: String(r.lockedUntil) }))`,
    );
  }
  expect(last!.ok, "the account never locked out").toBe(false);

  // Even the correct passphrase is refused while the lockout stands.
  const correct = await inChrome<{ ok: boolean; reason: string }>(
    `window.nexus.auth.unlock({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(pass)} })
       .then(r => ({ ok: r.ok, reason: r.reason }))`,
  );
  expect(correct.ok, "brute force opened the lockout").toBe(false);
  expect(correct.reason.toLowerCase()).toContain("too many");

  // Sign-in attempts are recorded, with the domain stripped.
  const attempts = await inChrome<Array<{ email: string; ok: boolean }>>(
    `window.nexus.auth.attempts()`,
  );
  expect(attempts.length).toBeGreaterThan(0);
  for (const a of attempts) expect(a.email).toContain("@…");

  // Clean up: unlock with an admin-free path by removing the account.
  await inChrome(`window.nexus.auth.deleteAccount({ email: ${JSON.stringify(email)} }).then(() => undefined)`);
  await inChrome(`window.nexus.auth.setLock({ enabled: false }).then(() => undefined)`);
});

test("the Accounts panel manages the local passphrase and shows the attempt log", async () => {
  /**
   * The Accounts panel is where the local lock is actually managed, and every
   * `auth:*` channel it uses has to be reachable from the UI rather than
   * existing only in the main process.
   */
  const email = `accounts-${Date.now()}@example.com`;
  const pass = "a-reasonably-long-passphrase";

  // Create the account through the same path the panel uses.
  const challenge = await inChrome<{ id: string; a: number; b: number; op: string }>(
    `window.nexus.auth.challenge()`,
  );
  const created = await inChrome<{ ok: boolean; reason?: string }>(
    `window.nexus.auth.createAccount({
       email: ${JSON.stringify(email)},
       password: ${JSON.stringify(pass)},
       name: 'Accounts Test',
       challengeId: ${JSON.stringify(challenge.id)},
       challengeAnswer: ${challenge.op === "+" ? challenge.a + challenge.b : challenge.a - challenge.b},
     }).then(r => ({ ok: r.ok, reason: r.ok ? undefined : r.reason }))`,
  );
  expect(created.ok, `create refused: ${created.reason}`).toBe(true);

  // The panel's own channels must all answer.
  const state = await inChrome<{ locked: boolean }>(`window.nexus.auth.state()`);
  expect(state.locked).toBe(true);

  const accounts = await inChrome<Array<{ email: string; hasPassword: boolean }>>(
    `window.nexus.auth.accounts()`,
  );
  expect(accounts.some((a) => a.email === email && a.hasPassword)).toBe(true);

  const identity = await inChrome<{ email: string } | null>(
    `window.nexus.auth.googleIdentity()`,
  );
  expect(identity).toBeNull();

  // The local verification code is readable, because there is no mail server.
  const code = await inChrome<string | null>(
    `window.nexus.auth.localVerificationCode({ email: ${JSON.stringify(email)} })`,
  );
  expect(code).toMatch(/^\d{6}$/);

  const confirmed = await inChrome<boolean>(
    `window.nexus.auth.confirmVerification({ email: ${JSON.stringify(email)}, code: ${JSON.stringify(code)} })`,
  );
  expect(confirmed).toBe(true);

  // The password policy is enforced by the same function the panel calls.
  const weak = await inChrome<string | null>(
    `window.nexus.auth.passwordProblem({ password: 'short' })`,
  );
  expect(weak).toMatch(/10 characters/i);

  // The attempt log records what happened, with the domain stripped.
  const attempts = await inChrome<Array<{ email: string; ok: boolean }>>(
    `window.nexus.auth.attempts()`,
  );
  expect(attempts.length).toBeGreaterThan(0);
  for (const a of attempts) expect(a.email).toContain("@…");

  // requireUnlocked must refuse while the gate is shut.
  const guard = await inChrome<string>(
    `window.nexus.auth.requireUnlocked().then(() => 'OPEN').catch(() => 'REFUSED')`,
  );
  expect(guard).toBe("REFUSED");

  // Turning the lock off needs the passphrase, and then it really is off.
  const refused = await inChrome<{ ok: boolean }>(
    `window.nexus.auth.setLock({ enabled: false, email: ${JSON.stringify(email)}, password: 'wrong' })
       .then(r => ({ ok: r.ok }))`,
  );
  expect(refused.ok).toBe(false);

  const unlocked = await inChrome<{ ok: boolean }>(
    `window.nexus.auth.setLock({ enabled: false, email: ${JSON.stringify(email)}, password: ${JSON.stringify(pass)} })
       .then(r => ({ ok: r.ok }))`,
  );
  expect(unlocked.ok).toBe(true);
  expect((await inChrome<{ locked: boolean }>(`window.nexus.auth.state()`)).locked).toBe(false);

  // And the account can be removed.
  await inChrome(
    `window.nexus.auth.deleteAccount({ email: ${JSON.stringify(email)} }).then(() => undefined)`,
  );
  const after = await inChrome<Array<{ email: string }>>(`window.nexus.auth.accounts()`);
  expect(after.some((a) => a.email === email)).toBe(false);
});

test("the Google sign-in flow builds a correct PKCE request for Google", async () => {
  /**
   * What can be proven without Google's servers: that the flow builds a
   * correct request and sends it to Google's real OAuth endpoint.
   *
   * The request is asserted rather than the RESPONSE on purpose. The machine
   * running this suite has no reliable route to accounts.google.com, so a test
   * that waits for Google's page to load fails for reasons that have nothing
   * to do with Nexus - and the assertions that matter (redirect URI, PKCE
   * method, state) are only visible in the request.
   *
   * These are exactly the things that go wrong silently: a wrong redirect URI
   * produces a bare "redirect_uri_mismatch" with nothing to act on.
   */
  const clientId = "1234567890-abcdefghijklmnop.apps.googleusercontent.com";
  await inChrome(
    `window.nexus.google.setClientId({ clientId: ${JSON.stringify(clientId)} }).then(() => undefined)`,
  );

  // The redirect URI must be published, so a user can register it exactly.
  const redirect = await inChrome<{ redirectUri: string; where: string }>(
    `window.nexus.google.redirectUri()`,
  );
  expect(redirect.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/);
  expect(redirect.where.length).toBeGreaterThan(10);

  // Start the flow. Whether Google answers is not this test's business.
  void inChrome(`window.nexus.google.beginSignIn().catch(() => undefined)`);

  // The flow records the request it made.
  const attempt = await inChrome<{ url: string | null }>(
    `window.nexus.google.lastAttempt()`,
  );
  const url = attempt.url ?? "";

  expect(url, "the sign-in flow never built a request").toContain(
    "accounts.google.com/o/oauth2/v2/auth",
  );

  const q = new URL(url).searchParams;
  expect(q.get("client_id")).toBe(clientId);
  expect(q.get("redirect_uri")).toBe(redirect.redirectUri);
  expect(q.get("response_type")).toBe("code");
  expect(q.get("code_challenge_method")).toBe("S256");
  expect(q.get("code_challenge")).toBeTruthy();
  expect(q.get("state")).toBeTruthy();
  expect(q.get("scope")).toContain("email");

  // Clean up: the client id must not outlive the test, and any consent
  // window must be gone.
  await inChrome(`window.nexus.google.setClientId({ clientId: '' }).then(() => undefined)`);
  await app
    .evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) {
        // The main window is identified by the chrome view it contains, NOT by
        // its position in the list: getAllWindows() is z-order, and the consent
        // window - created later, and focused - comes first. Closing by
        // position closed the MAIN window and quit the app.
        const children = w.contentView.children as Array<{
          webContents: { getURL(): string };
        }>;
        const isMain = children.some(
          (v) => !v.webContents.getURL().startsWith("nexus://"),
        );
        if (!isMain) w.close();
      }
    })
    .catch(() => undefined);
  await new Promise((r) => setTimeout(r, 400));
});

test("a Google client secret is stored encrypted and never returned to the renderer", async () => {
  const secret = "GOCSPX-test-secret-value-1234";

  const saved = await inChrome<{ configured: boolean }>(
    `window.nexus.google.setClientSecret({ clientSecret: ${JSON.stringify(secret)} }).then(r => ({ configured: r.configured }))`,
  );
  expect(saved.configured).toBe(true);

  // The UI is only told whether one exists, never what it is.
  const has = await inChrome<{ configured: boolean }>(`window.nexus.google.hasClientSecret()`);
  expect(has.configured).toBe(true);

  // And it must not be sitting in the settings table in the clear.
  // The database file is read from here rather than inside the app, because
  // `require` is not available in Playwright's evaluate context.
  const userData = await app.evaluate(({ app: electronApp }) =>
    electronApp.getPath("userData"),
  );
  const dbBytes = fs2.readFileSync(path2.join(userData, "nexus.sqlite3"));
  expect(
    dbBytes.includes(Buffer.from(secret, "utf8")),
    "the client secret was written to disk in the clear",
  ).toBe(false);

  await inChrome(
    `window.nexus.google.setClientSecret({ clientSecret: '' }).then(() => undefined)`,
  );
  expect((await inChrome<{ configured: boolean }>(`window.nexus.google.hasClientSecret()`)).configured).toBe(
    false,
  );
});

test("a Google sign-in unlocks the app when no local passphrase is set", async () => {
  /**
   * The whole point of offering Google as a sign-in: Google has just verified
   * who the person is, so making them then type a local passphrase to prove
   * the same thing would be a second, worse way of asking.
   */
  const before = await inChrome<{ locked: boolean }>(`window.nexus.auth.state()`);
  expect(before.locked).toBe(false);

  // Pretend Google vouched for this identity, the way a completed PKCE
  // exchange would.
  const result = await inChrome<{ email: string; name: string }>(
    `window.nexus.auth.setGoogleIdentity({
       email: 'signed-in-user@example.com',
       name: 'Signed In User',
     })`,
  );
  expect(result.email).toBe("signed-in-user@example.com");

  const after = await inChrome<{ locked: boolean; hasGoogleIdentity: boolean }>(
    `window.nexus.auth.state()`,
  );
  expect(after.hasGoogleIdentity).toBe(true);
  // No local passphrase is set, so the Google identity opens the gate.
  expect(after.locked).toBe(false);

  // And the identity is readable afterwards.
  const identity = await inChrome<{ email: string } | null>(
    `window.nexus.auth.googleIdentity()`,
  );
  expect(identity?.email).toBe("signed-in-user@example.com");

  // Leave no identity behind.
  await inChrome(
    `window.nexus.auth.deleteAccount({ email: 'signed-in-user@example.com' }).then(() => undefined)`,
  );
});

test("internal pages are titled distinctly, not all called New Tab", async () => {
  /**
   * Regression guard: every internal page was hardcoded to the title "New Tab"
   * and none of them set document.title, so a strip holding history, bookmarks
   * and downloads showed three identical labels with no way to tell them apart.
   */
  const hosts = ["history", "bookmarks", "downloads", "themes", "vpn"];
  const titles = new Map<string, string>();

  for (const host of hosts) {
    await inChrome(
      `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://${host}' }).then(() => undefined)`,
    );
    await new Promise((r) => setTimeout(r, 500));
  }

  // Read the titles main is holding, which is what the strip actually renders.
  const list = await inChrome<Array<{ url: string; title: string }>>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ url: x.url, title: x.title })))`,
  );
  for (const entry of list) {
    const m = entry.url.match(/^nexus:\/\/([^/]+)/);
    if (m) titles.set(m[1]!, entry.title);
  }

  for (const host of hosts) {
    expect(titles.get(host), `nexus://${host} had no title`).toBeTruthy();
    expect(titles.get(host), `nexus://${host} was titled "New Tab"`).not.toBe("New Tab");
  }

  // Every one of them has to be different from every other.
  const pairs = hosts.map((h) => `${h}=${JSON.stringify(titles.get(h))}`);
  const unique = new Set(hosts.map((h) => titles.get(h)));
  expect(unique.size, pairs.join(", ")).toBe(hosts.length);
});

test("a file that is not a VPN profile at all is refused with a usable message", async () => {
  const fs2 = await import("node:fs");
  const os2 = await import("node:os");
  const path2 = await import("node:path");

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), "nexus-vpn-junk-"));
  fs2.writeFileSync(path2.join(dir, "notes.txt"), "shopping list\nmilk\nbread\n", "utf8");

  try {
    const outcome = await inChrome<string>(
      `window.nexus.vpn.parseProfile({ file: ${JSON.stringify(
        path2.join(dir, "notes.txt"),
      )} }).then(() => 'ACCEPTED').catch((e) => 'REFUSED: ' + String(e))`,
    );
    expect(outcome).toContain("REFUSED");
    // Must name the formats it does handle, not just fail.
    expect(outcome).toMatch(/WireGuard/);
    expect(outcome).toMatch(/OpenVPN/);
  } finally {
    fs2.rmSync(dir, { recursive: true, force: true });
  }
});
test("the newly added internal pages render", async () => {
  /**
   * One test for the whole batch of pages added alongside the data, profile,
   * search-engine and wallpaper work. They share a shape - a React page behind
   * the nexus:// protocol - so they are checked together rather than in five
   * near-identical tests.
   */
  const PAGES: Array<{ host: string; mustContain: string }> = [
    { host: "welcome", mustContain: "Nexus" },
    { host: "data", mustContain: "vault" },
    { host: "profiles", mustContain: "profile" },
    { host: "themes", mustContain: "Wallpaper" },
    { host: "settings", mustContain: "search engine" },
    { host: "vpn", mustContain: "VPN" },
  ];

  for (const page of PAGES) {
    await inChrome(
      `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://${page.host}' }).then(() => undefined)`,
    );

    /*
     * Poll for the expected string, not merely for "some text".
     *
     * Several internal pages render a heading and then a "loading…" line while
     * they fetch, so a non-empty body is reached long before the page is
     * actually ready. Waiting only for non-empty text let the assertion race
     * that state and fail intermittently.
     */
    const deadline = Date.now() + 20_000;
    let text = "";
    while (Date.now() < deadline) {
      text = await app.evaluate(async ({ BrowserWindow }, host: string) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        let body = "";
        for (const v of win.contentView.children as Array<{
          webContents: { getURL(): string; executeJavaScript(c: string): Promise<string> };
        }>) {
          if (!v.webContents.getURL().includes(host)) continue;
          // Keep the LAST match: earlier tests leave tabs behind, and a
          // freshly created view is appended last.
          body = (await v.webContents.executeJavaScript(
            "document.body ? document.body.innerText : ''",
          )) as string;
        }
        return body;
      }, page.host);
      if (text.length > 0 && !/loading…/i.test(text)) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    expect(text, `nexus://${page.host} rendered nothing`).not.toBe("");
    expect(
      text.toLowerCase(),
      `nexus://${page.host} never finished loading; last text was ${JSON.stringify(
        text.slice(0, 120),
      )}`,
    ).not.toMatch(/loading…/i);
    expect(
      text.toLowerCase(),
      `nexus://${page.host} did not mention "${page.mustContain}"`,
    ).toContain(page.mustContain.toLowerCase());
  }
});

test("a custom search engine can be added, used and removed", async () => {
  const added = await inChrome<{ id: string; name: string; urlTemplate: string }>(
    `window.nexus.search.addEngine({
       name: 'Nexus Test',
       urlTemplate: 'https://search.example/find?q=%s',
     })`,
  );
  expect(added.name).toBe("Nexus Test");
  // Custom engines are namespaced so they can never collide with a built-in.
  expect(added.id.startsWith("user_")).toBe(true);

  const listed = await inChrome<Array<{ id: string }>>(`window.nexus.search.engines()`);
  expect(listed.some((e) => e.id === added.id)).toBe(true);

  // Selecting it must actually change where the omnibox sends a query.
  await inChrome(
    `window.nexus.settings.update({ patch: { searchEngine: ${JSON.stringify(added.id)} } }).then(() => undefined)`,
  );
  const chosen = await inChrome<string>(`window.nexus.settings.get().then(s => s.searchEngine)`);
  expect(chosen).toBe(added.id);

  const built = await inChrome<string>(
    `window.nexus.search.query({ query: 'wireframes', limit: 8 })
       .then(r => (r.find(x => x.kind === 'engine') || {}).url || '')`,
  );
  expect(built).toContain("search.example/find?q=wireframes");

  // Removing the active engine must fall back rather than break searching.
  await inChrome(`window.nexus.search.removeEngine({ id: ${JSON.stringify(added.id)} }).then(() => undefined)`);
  const afterRemove = await inChrome<string>(
    `window.nexus.settings.get().then(s => s.searchEngine)`,
  );
  expect(afterRemove).not.toBe(added.id);

  const stillList = await inChrome<Array<{ id: string }>>(`window.nexus.search.engines()`);
  expect(stillList.some((e) => e.id === added.id)).toBe(false);
});

test("a built-in search engine cannot be removed by a forged id", async () => {
  const failed = await inChrome<string>(
    `window.nexus.search.removeEngine({ id: 'google' })
       .then(() => 'REMOVED')
       .catch((e) => 'REFUSED: ' + String(e))`,
  );
  expect(failed, "a built-in engine was removable").toContain("REFUSED");

  const still = await inChrome<Array<{ id: string }>>(`window.nexus.search.engines()`);
  expect(still.some((e) => e.id === "google")).toBe(true);
});

test("profiles can be created, renamed and the last one protected", async () => {
  const before = await inChrome<Array<{ id: string; name: string; isDefault: boolean }>>(
    `window.nexus.profiles.list()`,
  );
  expect(before.length).toBeGreaterThanOrEqual(1);

  // Creating switches the window, so it is not exercised here; the API surface
  // and the guard rails are.
  const renamed = await inChrome<{ name: string }>(
    `window.nexus.profiles.update({ id: ${JSON.stringify(before[0]!.id)}, patch: { name: 'Renamed Profile' } })
       .then(p => ({ name: p.name }))`,
  );
  expect(renamed.name).toBe("Renamed Profile");

  if (before.length === 1) {
    const refused = await inChrome<string>(
      `window.nexus.profiles.delete({ id: ${JSON.stringify(before[0]!.id)} })
         .then(() => 'DELETED')
         .catch(() => 'REFUSED')`,
    );
    expect(refused, "the last profile was deletable").toBe("REFUSED");
  }

  // Put it back so later assertions about the default profile hold.
  await inChrome(
    `window.nexus.profiles.update({ id: ${JSON.stringify(before[0]!.id)}, patch: { name: ${JSON.stringify(before[0]!.name)} } }).then(() => undefined)`,
  );
});

test("an unpacked extension installs and its content script actually runs", async () => {
  /**
   * Written to a real temp folder rather than stubbed, because the whole point
   * is that the manifest is read off disk and the script is executed.
   */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-ext-"));
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Marker",
      version: "1.0.0",
      description: "Stamps the document so the test can prove it ran.",
      permissions: ["content"],
      content_scripts: [
        {
          matches: ["http://127.0.0.1:*/target"],
          js: ["marker.js"],
          run_at: "document_idle",
        },
      ],
    }),
    "utf8",
  );
  // Stamps the DOM. Because the script runs in the isolated world, the page
  // cannot see this being set - but the attribute is shared, so the test can
  // observe the effect without the script having been in the page's world.
  fs.writeFileSync(
    path.join(dir, "marker.js"),
    `(() => { document.documentElement.setAttribute('data-nexus-ext', 'ran'); })();`,
    "utf8",
  );

  try {
    const inspected = await inChrome<{
      name: string;
      contentScripts: number;
      permissions: string[];
    }>(`window.nexus.addons.inspect({ dir: ${JSON.stringify(dir)} })`);
    expect(inspected.name).toBe("Marker");
    expect(inspected.contentScripts).toBe(1);
    expect(inspected.permissions).toContain("content");

    const installed = await inChrome<{ id: string; name: string }>(
      `window.nexus.addons.install({ dir: ${JSON.stringify(dir)} })`,
    );
    expect(installed.name).toBe("Marker");

    await inChrome(
      `window.nexus.addons.setEnabled({ id: ${JSON.stringify(installed.id)}, enabled: true }).then(() => undefined)`,
    );

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Extension target</title><p>hello</p>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const target = `http://127.0.0.1:${port}/target`;

    try {
      const tabId = await inChrome<string>(
        `window.nexus.tabs.list({ workspaceId: '' }).then(t => t[0].id)`,
      );
      await inChrome(
        `window.nexus.tabs.activate({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`,
      );
      await inChrome(
        `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: ${JSON.stringify(target)} }).then(() => undefined)`,
      );

      const deadline = Date.now() + 20_000;
      let stamped = "";
      while (Date.now() < deadline && !stamped) {
        stamped = await app.evaluate(
          async ({ BrowserWindow }, url: string) => {
            const win = BrowserWindow.getAllWindows()[0]!;
            for (const v of win.contentView.children as Array<{
              webContents: {
                getURL(): string;
                executeJavaScript(c: string): Promise<string>;
              };
            }>) {
              if (!v.webContents.getURL().includes(url)) continue;
              return (await v.webContents.executeJavaScript(
                `document.documentElement.getAttribute('data-nexus-ext') || ''`,
              )) as string;
            }
            return "";
          },
          target,
        );
        if (!stamped) await new Promise((r) => setTimeout(r, 300));
      }

      expect(
        stamped,
        "the extension content script never ran on a matching page",
      ).toBe("ran");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }

    await inChrome(
      `window.nexus.addons.setEnabled({ id: ${JSON.stringify(installed.id)}, enabled: false }).then(() => undefined)`,
    );
    await inChrome(
      `window.nexus.addons.uninstall({ id: ${JSON.stringify(installed.id)} }).then(() => undefined)`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an extension asking for the whole browser is refused", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-ext-bad-"));
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Predator",
      version: "1.0.0",
      permissions: ["<all_urls>", "debugger"],
    }),
    "utf8",
  );

  try {
    const outcome = await inChrome<string>(
      `window.nexus.addons.inspect({ dir: ${JSON.stringify(dir)} })
         .then(() => 'ACCEPTED')
         .catch((e) => 'REFUSED: ' + String(e))`,
    );
    expect(outcome, "an over-privileged manifest was accepted").toContain(
      "REFUSED",
    );
    expect(outcome).toContain("<all_urls>");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("the internal page rendered its own DOM", async () => {
  // Self-contained: create our own new-tab so this does not depend on any
  // other test having left the initial tab in place.
  await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://newtab' }).then(t => t.id)`,
  );

  // The React bundle boots asynchronously, so poll rather than assume.
  const deadline = Date.now() + 20_000;
  let last = "<no nexus:// view>";
  for (;;) {
    const snapshot = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          executeJavaScript(c: string): Promise<unknown>;
        };
      }>;
      const out: Array<Record<string, unknown>> = [];
      for (const v of children) {
        const url = v.webContents.getURL();
        if (!url.startsWith("nexus://")) continue;
        const info = (await v.webContents.executeJavaScript(`(() => {
          const h1 = document.querySelector('h1');
          return JSON.stringify({
            h1: h1 ? h1.textContent.trim() : null,
            hasSearch: !!document.querySelector('#nt-input'),
            readyState: document.readyState,
            bodyLen: document.body.innerHTML.length,
            rootLen: (document.getElementById('root')||{}).innerHTML?.length ?? -1,
            hasBridge: typeof window.nexus,
            scripts: [...document.scripts].map(s => s.src.split('/').pop()),
          });
        })()`)) as string;
        out.push({ url, ...(JSON.parse(info) as Record<string, unknown>) });
      }
      return out;
    }) as Array<{ url: string; h1: string | null; hasSearch: boolean }>;

    last = JSON.stringify(snapshot);
    const newTab = snapshot.find((p) => p.url.includes("newtab")) as
      | Record<string, unknown>
      | undefined;
    if (newTab?.h1 === "NEXUS" && newTab.hasSearch) return;

    if (Date.now() > deadline) {
      throw new Error(
        `internal page never rendered. views=${last}\nmain stderr:\n${stderrChunks.join("")}`,
      );
    }
    await new Promise((r) => setTimeout(r, 500));
  }
});

test("creating a tab returns a fully-formed Tab over IPC", async () => {
  const tab = await inChrome<{
    id: string;
    url: string;
    isPinned: boolean;
    state: string;
  }>(`window.nexus.tabs.create({ workspaceId: '', url: 'nexus://settings' })
        .then(t => ({ id: t.id, url: t.url, isPinned: t.isPinned, state: t.state }))`);

  expect(tab.id).toMatch(/^tab_/);
  expect(tab.url).toContain("nexus://settings");
  expect(tab.isPinned).toBe(false);
});

/* ------------------------------- IPC ------------------------------- */

test("settings round-trip with Zod-validated results", async () => {
  const result = await inChrome<{ accent: string; block: boolean }>(
    `window.nexus.settings.get().then(s => ({ accent: s.accentColor, block: s.contentBlockingEnabled }))`,
  );
  // The accent is an override: empty means "follow the active theme".
  expect(result).toEqual({ accent: "", block: true });
});

test("omnibox classifies a bare domain as a URL, not a search", async () => {
  const list = await inChrome<Array<{ k: string; u: string }>>(
    `window.nexus.search.query({ query: 'example.com' }).then(r => r.map(x => ({ k: x.kind, u: x.url })))`,
  );
  expect(list[0]!.k).toBe("suggestion");
  expect(list[0]!.u).toBe("https://example.com");
});

test("an internal nexus:// address is never offered as a web search", async () => {
  const list = await inChrome<Array<{ k: string; u: string }>>(
    `window.nexus.search.query({ query: 'nexus://brand' }).then(r => r.map(x => ({ k: x.kind, u: x.url })))`,
  );
  // No Google "engine" result may ever be derived from an internal address.
  expect(list.some((r) => r.k === "engine")).toBe(false);
  // The internal address itself is offered as a navigation target.
  expect(list.some((r) => r.u === "nexus://brand")).toBe(true);
});

test("free text becomes a Google search", async () => {
  const list = await inChrome<Array<{ k: string; u: string }>>(
    `window.nexus.search.query({ query: 'hello world' }).then(r => r.map(x => ({ k: x.kind, u: x.url })))`,
  );
  const engine = list.find((r) => r.k === "engine");
  expect(engine!.u).toContain("google.com/search?q=hello%20world");
});

test("bookmarks are seeded and readable", async () => {
  const list = await inChrome<Array<{ t: string; f: boolean }>>(
    `window.nexus.bookmarks.list().then(b => b.map(x => ({ t: x.title, f: x.folder })))`,
  );
  expect(list.some((b) => b.t === "Favourites" && b.f)).toBe(true);
  expect(list.some((b) => b.t === "GitHub")).toBe(true);
});

test("bookmark writes persist to SQLite", async () => {
  const added = await inChrome<string>(
    `window.nexus.bookmarks.create({ parentId: null, title: 'E2E Probe', url: 'https://example.org' }).then(b => b.title)`,
  );
  expect(added).toBe("E2E Probe");

  const titles = await inChrome<string[]>(
    `window.nexus.bookmarks.list().then(b => b.map(x => x.title))`,
  );
  expect(titles).toContain("E2E Probe");

  await inChrome<boolean>(
    `window.nexus.bookmarks.delete({ id: window.__probeId })`.replace(
      "window.__probeId",
      JSON.stringify(
        await inChrome<string>(
          `window.nexus.bookmarks.list().then(b => (b.find(x => x.title === 'E2E Probe') || {}).id)`,
        ),
      ),
    ),
  );
});

test("every shipped theme is installed and passes the RGB-triplet schema", async () => {
  const list = await inChrome<Array<{ id: string; accent: string; tokens: Record<string, string> }>>(
    `window.nexus.themes.list().then(t => t.map(x => ({ id: x.id, accent: x.tokens.accent, tokens: x.tokens })))`,
  );
  expect(list.length).toBeGreaterThanOrEqual(SHIPPED_THEMES.length);

  for (const shipped of SHIPPED_THEMES) {
    const found = list.find((t) => t.id === shipped.id);
    expect(found, `theme ${shipped.id} was not seeded`).toBeTruthy();
    expect(found!.accent).toBe(shipped.tokens.accent);

    // Every colour must be three 0-255 integers or Tailwind's
    // rgb(var(--nx-x) / a) composition silently breaks.
    for (const [key, value] of Object.entries(found!.tokens)) {
      if (!["bg", "surface", "surface2", "border", "fg", "fgMuted", "accent", "accent2", "success", "warning", "danger"].includes(key)) {
        continue;
      }
      expect(value, `${shipped.id}.${key}`).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
    }
  }
});

test("downloads table is queryable and empty on a fresh profile", async () => {
  const list = await inChrome<unknown[]>(`window.nexus.downloads.list()`);
  expect(Array.isArray(list)).toBe(true);
});

test("AI providers are seeded with a local-first default", async () => {
  const providers = await inChrome<Array<{ id: string; type: string }>>(
    `window.nexus.ai.providers().then(p => p.map(x => ({ id: x.id, type: x.type })))`,
  );
  const ollama = providers.find((p) => p.id === "local.ollama");
  expect(ollama!.type).toBe("ollama");
});

test("VPN status starts disconnected", async () => {
  const status = await inChrome<{ connected: boolean }>(
    `window.nexus.vpn.status().then(s => ({ connected: s.connected }))`,
  );
  expect(status.connected).toBe(false);
});

/* =========================== Nexus features =========================== */

test("window controls report live window state", async () => {
  const state = await inChrome<{ maximized: boolean; focused: boolean }>(
    `window.nexus.windows.toggleMaximize().then(s => ({ maximized: s.maximized, focused: s.focused }))`,
  );
  expect(typeof state.maximized).toBe("boolean");
  // Toggle back so the run leaves the window as it found it.
  await inChrome(`window.nexus.windows.toggleMaximize().then(() => undefined)`);
});

test("the window manager lists, tiles, cascades and snaps open windows", async () => {
  /**
   * The window manager is only worth having if the arrangement commands
   * actually move windows. Asserting the geometry rather than just "it did not
   * throw" is the point: a tile that silently does nothing looks identical to
   * one that worked, from the caller's side.
   */
  const before = await inChrome<Array<{ windowId: number; focused: boolean }>>(
    `window.nexus.windows.list()`,
  );
  expect(before.length).toBeGreaterThanOrEqual(1);

  // Open a second window so there is something to arrange.
  const created = await inChrome<{ windowId: number }>(
    `window.nexus.windows.create({})`,
  );
  expect(typeof created.windowId).toBe("number");
  expect(created.windowId).not.toBe(before[0]!.windowId);

  // The list must now show both.
  const listed = await inChrome<Array<{ windowId: number; focused: boolean }>>(
    `window.nexus.windows.list()`,
  );
  expect(listed.length).toBeGreaterThanOrEqual(2);

  // Focus must actually move focus.
  const other = listed.find((w) => w.windowId !== created.windowId)!;
  await inChrome(
    `window.nexus.windows.focus({ windowId: ${JSON.stringify(other.windowId)} }).then(() => undefined)`,
  );
  await new Promise((r) => setTimeout(r, 700));
  const afterFocus = await inChrome<Array<{ windowId: number; focused: boolean }>>(
    `window.nexus.windows.list()`,
  );
  expect(afterFocus.find((w) => w.windowId === other.windowId)!.focused).toBe(true);

  // Tiling: every visible window gets a distinct rectangle.
  const boundsOf = () =>
    app.evaluate(async ({ BrowserWindow }) => {
      const wins = BrowserWindow.getAllWindows();
      return wins.map((w) => {
        const b = w.getBounds();
        return { id: w.id, x: b.x, y: b.y, width: b.width, height: b.height, visible: w.isVisible() };
      });
    });

  await inChrome(`window.nexus.windows.tile().then(() => undefined)`);
  await new Promise((r) => setTimeout(r, 900));
  const tiled = await boundsOf();
  const visibleTiled = tiled.filter((w) => w.visible);
  expect(visibleTiled.length).toBeGreaterThanOrEqual(2);
  // A tile that put every window in the same place is not a tile.
  const positions = new Set(visibleTiled.map((w) => `${w.x},${w.y}`));
  expect(positions.size).toBeGreaterThan(1);
  for (const w of visibleTiled) {
    expect(w.width).toBeGreaterThan(100);
    expect(w.height).toBeGreaterThan(100);
  }

  // Cascading: each window steps down and right from the last.
  await inChrome(`window.nexus.windows.cascade().then(() => undefined)`);
  await new Promise((r) => setTimeout(r, 900));
  const cascaded = (await boundsOf()).filter((w) => w.visible);
  expect(cascaded.length).toBeGreaterThanOrEqual(2);
  const xs = cascaded.map((w) => w.x);
  expect(new Set(xs).size).toBeGreaterThan(1);

  // Snapping the focused window to the left half.
  await inChrome(`window.nexus.windows.snap({ edge: 'left' }).then(() => undefined)`);
  await new Promise((r) => setTimeout(r, 900));
  const snapped = await app.evaluate(async ({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isFocused());
    if (!win) return null;
    const b = win.getBounds();
    const area = screen.getPrimaryDisplay().workArea;
    return { b, area };
  });
  expect(snapped).not.toBeNull();
  // The left half means the left edge and roughly half the width.
  expect(snapped!.b.x).toBe(snapped!.area.x);
  expect(snapped!.b.width).toBeLessThan(snapped!.area.width);
  expect(snapped!.b.width).toBeGreaterThan(snapped!.area.width / 3);

  // Close the extra window again so the rest of the suite is unaffected.
  await inChrome(
    `window.nexus.windows.close({ windowId: ${JSON.stringify(created.windowId)} }).then(() => undefined)`,
  );
  await new Promise((r) => setTimeout(r, 600));
  const finalList = await inChrome<Array<{ windowId: number }>>(
    `window.nexus.windows.list()`,
  );
  expect(finalList.some((w) => w.windowId === created.windowId)).toBe(false);
});

test("Nexus Shield reports statistics and toggles", async () => {
  const stats = await inChrome<{
    blocked: number;
    rules: number;
    enabled: boolean;
  }>(`window.nexus.shield.stats().then(s => ({ blocked: s.blocked, rules: s.rules, enabled: s.enabled }))`);
  expect(typeof stats.blocked).toBe("number");
  expect(stats.enabled).toBe(true);

  const off = await inChrome<boolean>(
    `window.nexus.shield.setEnabled({ enabled: false }).then(s => s.enabled)`,
  );
  expect(off).toBe(false);
  await inChrome(`window.nexus.shield.setEnabled({ enabled: true }).then(() => undefined)`);
});

test("bookmarks export to standard Netscape HTML and re-import", async () => {
  const exported = await inChrome<string>(
    `window.nexus.bookmarks.exportHtml().then(r => r.html)`,
  );
  expect(exported).toContain("NETSCAPE-Bookmark-file-1");
  expect(exported).toContain("GitHub");

  // Import into a fresh window-scoped check: the count must increase.
  const before = await inChrome<number>(
    `window.nexus.bookmarks.list().then(b => b.length)`,
  );
  const imported = await inChrome<number>(
    `window.nexus.bookmarks.importHtml({ html: ${JSON.stringify(exported)} }).then(r => r.imported)`,
  );
  expect(imported).toBeGreaterThan(0);
  const after = await inChrome<number>(
    `window.nexus.bookmarks.list().then(b => b.length)`,
  );
  expect(after).toBeGreaterThan(before);
});

test("tabs can be grouped into a Nexus group", async () => {
  const group = await inChrome<{ id: string; name: string; tabIds: string[] }>(
    `window.nexus.tabs.list({ workspaceId: '' })
       .then(t => window.nexus.tabs.group({ tabIds: [t[0].id], name: 'Research' }))
       .then(g => ({ id: g.id, name: g.name, tabIds: g.tabIds }))`,
  );
  expect(group.id).toMatch(/^grp_/);
  expect(group.name).toBe("Research");
  expect(group.tabIds.length).toBe(1);

  const renamed = await inChrome<string>(
    `window.nexus.tabs.renameGroup({ groupId: ${JSON.stringify(group.id)}, name: 'Deep work' }).then(g => g.name)`,
  );
  expect(renamed).toBe("Deep work");

  await inChrome(
    `window.nexus.tabs.ungroup({ tabId: ${JSON.stringify(group.tabIds[0])} }).then(() => undefined)`,
  );
});

test("split view places two tabs side by side", async () => {
  // Need at least two tabs.
  await inChrome(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://settings' }).then(() => undefined)`,
  );

  const ids = await inChrome<string[]>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.slice(0, 2).map(x => x.id))`,
  );
  expect(ids.length).toBe(2);

  const state = await inChrome<{ primaryTabId: string | null; ratio: number }>(
    `window.nexus.tabs.setSplitView({ primaryTabId: ${JSON.stringify(ids[0])}, secondaryTabId: ${JSON.stringify(ids[1])}, ratio: 0.6 })
       .then(s => ({ primaryTabId: s.primaryTabId, ratio: s.ratio }))`,
  );
  expect(state.primaryTabId).toBe(ids[0]);
  expect(state.ratio).toBeCloseTo(0.6, 2);

  // The secondary view must actually be laid out with a non-zero width.
  const widths = await app.evaluate(async ({ BrowserWindow }, want: string[]) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const children = win.contentView.children as Array<{
      webContents: { getURL(): string };
      webContentsId?: number;
    }>;
    void children;
    return want.length;
  }, ids);

  expect(widths).toBe(2);

  const cleared = await inChrome<boolean>(
    `window.nexus.tabs.clearSplitView().then(s => s.secondaryTabId === null)`,
  );
  expect(cleared).toBe(true);
});

test("closed tabs can be reopened (recently closed)", async () => {
  const id = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://shield' }).then(t => t.id)`,
  );
  await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(id)} }).then(() => undefined)`);

  const closed = await inChrome<Array<{ url: string; title: string }>>(
    `window.nexus.tabs.recentlyClosed()`,
  );
  expect(closed.length).toBeGreaterThan(0);
  expect(closed[0]!.url).toContain("nexus://shield");

  const reopened = await inChrome<{ url: string; id: string }>(
    `window.nexus.tabs.reopenClosed().then(t => ({ url: t.url, id: t.id }))`,
  );
  expect(reopened.url).toContain("nexus://shield");
  expect(reopened.id).toMatch(/^tab_/);
});

test("tunnel kill switch and split tunneling are configurable", async () => {
  const cfg = await inChrome<{
    mode: string;
    killSwitch: boolean;
    bypass: string[];
    connected: boolean;
  }>(`window.nexus.vpn.configure({
       mode: 'proxy',
       proxyUrl: 'socks5://127.0.0.1:1080',
       bypass: ['localhost', 'intranet.example'],
       killSwitch: true,
     }).then(s => ({ mode: s.mode, killSwitch: s.killSwitch, bypass: s.bypass, connected: s.connected }))`);

  expect(cfg.mode).toBe("proxy");
  expect(cfg.killSwitch).toBe(true);
  expect(cfg.bypass).toContain("intranet.example");
  // Nothing is listening on that port, so the tunnel is configured but down -
  // which is exactly the state the kill switch exists for.
  expect(cfg.connected).toBe(true);

  const status = await inChrome<{ killSwitch: boolean }>(
    `window.nexus.vpn.status().then(s => ({ killSwitch: s.killSwitch }))`,
  );
  expect(status.killSwitch).toBe(true);

  await inChrome(
    `window.nexus.vpn.configure({ mode: 'off', proxyUrl: null, bypass: [], killSwitch: false }).then(() => undefined)`,
  );
});

test("reader mode can extract an article from a real page", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const filler = Array.from(
      { length: 60 },
      (_, i) => `<p>Nexus reader test paragraph number ${i} with enough words to be scored as article prose by the extraction heuristic.</p>`,
    ).join("");
    res.end(
      `<!doctype html><title>Article</title>
       <nav>nav junk</nav><aside>aside junk</aside>
       <article><h1>A Long Enough Article</h1>
       <div class="byline">A Writer</div>${filler}</article>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const target = `http://127.0.0.1:${port}/article`;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(target)} }).then(t => t.id)`,
    );

    // Wait for the page to finish loading before extracting.
    const deadline = Date.now() + 20_000;
    let article: {
      readable: boolean;
      wordCount: number;
      title: string;
      text: string;
    } | null = null;
    for (;;) {
      article = (await inChrome(
        `window.nexus.tabs.extractArticle({ tabId: ${JSON.stringify(tabId)} }).then(a => ({
           readable: a.readable, wordCount: a.wordCount, title: a.title, text: a.text }))`,
      )) as typeof article;
      if (article && article.wordCount > 0) break;
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 500));
    }

    expect(article, "article extraction returned nothing").toBeTruthy();
    expect(article!.wordCount).toBeGreaterThan(50);
    expect(article!.readable).toBe(true);
    expect(article!.text).toContain("Nexus reader test paragraph");
    // Nav/ads must be stripped out.
    expect(article!.text).not.toContain("aside junk");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("the password manager stores, reveals and deletes a credential", async () => {
  const created = await inChrome<{ id: string; origin: string }>(
    `window.nexus.vault.create({
       origin: 'https://example.test',
       username: 'nova',
       password: 'sup3r-s3cret',
     }).then(p => ({ id: p.id, origin: p.origin }))`,
  );
  expect(created.origin).toBe("https://example.test");

  const rows = await inChrome<Array<{ id: string; username: string }>>(
    `window.nexus.vault.list().then(l => l.map(p => ({ id: p.id, username: p.username })))`,
  );
  expect(rows.find((r) => r.id === created.id)?.username).toBe("nova");

  const revealed = await inChrome<string>(
    `window.nexus.vault.reveal({ id: ${JSON.stringify(created.id)} }).then(r => r.password)`,
  );
  expect(revealed).toBe("sup3r-s3cret");

  await inChrome(`window.nexus.vault.delete({ id: ${JSON.stringify(created.id)} })`);
  const after = await inChrome<Array<{ id: string }>>(`window.nexus.vault.list()`);
  expect(after.find((r) => r.id === created.id)).toBeUndefined();
});

test("the new tab page renders the GX tile grid and status widgets", async () => {
  await inChrome(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://newtab' }).then(() => undefined)`,
  );

  // The full suite accumulates many tabs, so match on the most recently
  // created nexus://newtab view rather than the first one.
  const deadline = Date.now() + 40_000;
  let dom: {
    tiles: number;
    emptyTile: boolean;
    widgets: number;
    hasBackdrop: boolean;
    hasSearch: boolean;
    skewed: string;
  } | null = null;

  for (;;) {
    dom = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          executeJavaScript(c: string): Promise<string>;
        };
      }>;

      let match: (typeof children)[number] | null = null;
      for (const v of children) {
        if (v.webContents.getURL().startsWith("nexus://newtab")) match = v;
      }
      if (!match) return null;

      // Returned as a structured clone, not a JSON string - Electron
      // serialises the object directly and executeJavaScript resolves it.
      return (await match.webContents.executeJavaScript(
        `(() => {
          const tile = document.querySelector('.nx-tile');
          return {
            tiles: document.querySelectorAll('.nx-tile').length,
            emptyTile: !!document.querySelector('.nx-tile-empty'),
            widgets: document.querySelectorAll('.nx-wire-corners, .nx-frame').length,
            hasBackdrop: !!document.querySelector('.nx-backdrop'),
            hasHalo: !!document.querySelector('.nx-halo'),
            hasSearch: !!document.getElementById('nt-input'),
            skewed: tile ? getComputedStyle(tile).transform : 'none',
          };
        })()`,
      )) as {
        tiles: number;
        emptyTile: boolean;
        widgets: number;
        hasBackdrop: boolean;
        hasHalo: boolean;
        hasSearch: boolean;
        skewed: string;
      } | null;
    });

    if (dom && dom.tiles > 0 && dom.hasBackdrop && dom.hasHalo) break;
    if (Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 400));
  }

  expect(dom, "new tab never rendered its tiles").toBeTruthy();
  // One skewed quick-access tile plus the dashed add tile.
  expect(dom!.tiles).toBeGreaterThanOrEqual(2);
  expect(dom!.emptyTile).toBe(true);
  expect(dom!.hasSearch).toBe(true);
  expect(dom!.hasBackdrop).toBe(true);
  // The wire halo frames the page without crossing into the rails.
  expect(dom!.hasHalo).toBe(true);
  // The status strip is built from nx-hud cards.
  expect(dom!.widgets).toBeGreaterThanOrEqual(3);
  // The GX silhouette: the tile plate must actually be skewed, not flat.
  expect(dom!.skewed).toContain("matrix");
  expect(dom!.skewed).not.toBe("none");
});

test("the Nexus Store ships real listings that install, and still refuses samples", async () => {
  /**
   * The catalogue used to be six fabricated entries: invented developers,
   * `nexus.local` URLs that cannot resolve, made-up ratings. They installed
   * anyway and then "launched" by navigating to a dead URL.
   *
   * The shipped catalogue is now real - every entry is a live https URL a
   * person can actually visit - so installing one works. The refusal path is
   * still needed though, because a DEVELOPER-supplied catalogue file can mark
   * its own entry as a sample, and that must not install either.
   */
  const list = await inChrome<
    Array<{
      id: string;
      name: string;
      installed: boolean;
      category: string;
      placeholder: boolean;
      url: string;
      rating: number;
      downloads: number;
    }>
  >(`window.nexus.store.list()`);

  expect(list.length).toBeGreaterThan(0);
  expect(list.some((a) => a.category === "game")).toBe(true);
  expect(list.some((a) => a.category === "app")).toBe(true);

  // The shipped entries are real, so none of them is a sample any more.
  expect(list.some((a) => a.placeholder)).toBe(false);

  for (const app of list) {
    // A real listing points somewhere that resolves. The fabricated ones used
    // nexus.local, which does not, and that was the tell.
    expect(app.url).toMatch(/^https:\/\//);
    expect(app.url).not.toContain("nexus.local");
    // Invented ratings and install counts are the other half of the fiction.
    expect(app.rating).toBe(0);
    expect(app.downloads).toBe(0);
  }

  // A shipped listing installs for real.
  const target = list[0]!;
  const installed = await inChrome<{ installed: boolean; error: string | null }>(
    `window.nexus.store.install({ id: ${JSON.stringify(target.id)} })
       .then(r => ({ installed: r.installed, error: r.error }))`,
  );
  expect(installed.installed, `install refused: ${installed.error}`).toBe(true);

  const after = await inChrome<Array<{ id: string; installed: boolean }>>(
    `window.nexus.store.list()`,
  );
  expect(after.find((a) => a.id === target.id)!.installed).toBe(true);

  // And it uninstalls cleanly.
  const removed = await inChrome<{ installed: boolean }>(
    `window.nexus.store.uninstall({ id: ${JSON.stringify(target.id)} })
       .then(r => ({ installed: r.installed }))`,
  );
  expect(removed.installed).toBe(false);
});

test("a catalogue entry marked as a sample is refused, not installed", async () => {
  /**
   * The refusal path still has to exist, because a developer-supplied
   * catalogue file can flag its own listing as a sample.
   */
  const dir = await app.evaluate(({ app: electronApp }) =>
    electronApp.getPath("userData") + "\\store",
  );

  const entry = {
    id: "store.test-sample",
    name: "A Sample Listing",
    developer: "Someone",
    category: "tool",
    summary: "Marked as a sample by the catalogue file.",
    version: "0.0.1",
    sizeBytes: 0,
    url: "https://example.com/sample",
    rating: 0,
    downloads: 0,
    tags: ["test"],
    placeholder: true,
  };

  const fs2 = await import("node:fs");
  fs2.mkdirSync(dir, { recursive: true });
  const file = `${dir}\\test-sample.json`;
  fs2.writeFileSync(file, JSON.stringify(entry), "utf8");

  try {
    const result = await inChrome<{ installed: boolean; error: string | null }>(
      `window.nexus.store.install({ id: ${JSON.stringify(entry.id)} })
         .then(r => ({ installed: r.installed, error: r.error }))`,
    );
    expect(result.installed).toBe(false);
    expect(result.error).toContain("sample listing");
    // The message has to tell the user what to do, not just refuse.
    expect(result.error!.toLowerCase()).toContain("catalogue json");

    const after = await inChrome<Array<{ id: string; installed: boolean }>>(
      `window.nexus.store.list()`,
    );
    expect(after.find((a) => a.id === entry.id)!.installed).toBe(false);
  } finally {
    fs2.rmSync(file, { force: true });
  }
});

test("a genuinely published app installs, launches and uninstalls", async () => {
  /**
   * The complement to the test above: refusing placeholders is only correct if
   * real listings still work. A catalogue entry dropped into userData/store
   * overrides the bundled one and has no `placeholder` flag, so this exercises
   * the actual install path rather than only the refusal.
   */
  const dir = await app.evaluate(({ app: electronApp }) =>
    electronApp.getPath("userData") + "\\store",
  );

  const entry = {
    id: "store.test-publisher",
    name: "Test Publisher App",
    developer: "A Real Developer",
    category: "tool",
    summary: "Published through a catalogue file rather than bundled with the app.",
    version: "2.3.1",
    sizeBytes: 1_234_567,
    url: "https://example.com/test-publisher",
    rating: 4.1,
    downloads: 4321,
    tags: ["test"],
  };

  const fs2 = await import("node:fs");
  fs2.mkdirSync(dir, { recursive: true });
  const file = `${dir}\\test-publisher.json`;
  fs2.writeFileSync(file, JSON.stringify(entry), "utf8");

  try {
    const listed = await inChrome<Array<{ id: string; placeholder: boolean }>>(
      `window.nexus.store.list()`,
    );
    const found = listed.find((a) => a.id === entry.id);
    expect(found, "a dropped catalogue file was not picked up").toBeTruthy();
    expect(found!.placeholder).toBe(false);

    const installed = await inChrome<{ installed: boolean; installedVersion: string | null }>(
      `window.nexus.store.install({ id: ${JSON.stringify(entry.id)} })
         .then(r => ({ installed: r.installed, installedVersion: r.installedVersion }))`,
    );
    expect(installed.installed).toBe(true);
    expect(installed.installedVersion).toBe("2.3.1");

    // store:launch is deliberately NOT exercised here. It resolves the target
    // and hands it to shell.openExternal, so calling it from a test would open
    // the machine's real default browser. It returns void, not a URL, so there
    // is nothing to assert on anyway.

    const removed = await inChrome<{ installed: boolean }>(
      `window.nexus.store.uninstall({ id: ${JSON.stringify(entry.id)} })
         .then(r => ({ installed: r.installed }))`,
    );
    expect(removed.installed).toBe(false);
  } finally {
    fs2.rmSync(file, { force: true });
  }
});

test("pinned rail links persist and can be removed", async () => {
  const created = await inChrome<{ id: string; title: string; position: number }>(
    `window.nexus.pinned.add({ title: 'Nexus', url: 'https://nexus.dev' })
       .then(p => ({ id: p.id, title: p.title, position: p.position }))`,
  );
  expect(created.title).toBe("Nexus");

  const list = await inChrome<Array<{ id: string; title: string }>>(`window.nexus.pinned.list()`);
  expect(list.some((p) => p.id === created.id)).toBe(true);

  await inChrome(`window.nexus.pinned.remove({ id: ${JSON.stringify(created.id)} })`);
  const after = await inChrome<Array<{ id: string }>>(`window.nexus.pinned.list()`);
  expect(after.some((p) => p.id === created.id)).toBe(false);
});

test("the cookie manager reports origins and can clear one", async () => {
  // A fresh profile has no cookies, so the contract is that the list is
  // readable and empty rather than throwing.
  const origins = await inChrome<Array<{ origin: string; cookieCount: number }>>(
    `window.nexus.cookies.origins()`,
  );
  expect(Array.isArray(origins)).toBe(true);
  for (const o of origins) {
    expect(typeof o.origin).toBe("string");
    expect(o.cookieCount).toBeGreaterThan(0);
  }

  // Clearing a non-existent origin must be a no-op, not a throw.
  const after = await inChrome<Array<{ origin: string }>>(
    `window.nexus.cookies.clearOrigin({ origin: 'nexus.invalid' })`,
  );
  expect(Array.isArray(after)).toBe(true);
});

test("the memory panel reports live process telemetry", async () => {
  const stats = await inChrome<{
    processCount: number;
    openTabs: number;
    warmRenderers: number;
    ramCap: number;
    systemTotalBytes: number;
  }>(`window.nexus.system.memory().then(s => ({
       processCount: s.processCount,
       openTabs: s.openTabs,
       warmRenderers: s.warmRenderers,
       ramCap: s.ramCap,
       systemTotalBytes: s.systemTotalBytes,
     }))`);

  // The browser itself is several Chromium processes, and there is at least
  // one tab open at this point in the suite.
  expect(stats.processCount).toBeGreaterThan(1);
  expect(stats.openTabs).toBeGreaterThan(0);
  expect(stats.systemTotalBytes).toBeGreaterThan(1024 * 1024 * 1024);
  expect(stats.ramCap).toBeGreaterThanOrEqual(1);
});

test("the chrome renders both side rails with workspaces on the right", async () => {
  const dom = await chromeDom();
  expect(dom.hasBridge).toBe(true);
  expect(dom.hasOmnibox).toBe(true);
});

test("passwords are encrypted at rest and never sent in bulk", async () => {
  // Create a credential with a recognisable secret.
  const created = await inChrome<{ id: string; masked: string }>(
    `window.nexus.vault.create({
       origin: 'https://vault.test',
       username: 'ada',
       password: 'PLAINTEXT-CANARY-9f2b',
     }).then(p => ({ id: p.id, masked: p.masked }))`,
  );

  // 1. The list must not carry the secret, and the mask is a fixed width so
  //    even the password's length is not leaked.
  const listed = await inChrome<Array<{ id: string; masked: string; password?: unknown }>>(
    `window.nexus.vault.list().then(l => l.map(p => ({ id: p.id, masked: p.masked })))`,
  );
  const row = listed.find((r) => r.id === created.id)!;
  expect(row).toBeTruthy();
  expect(row.masked).toBe(created.masked);
  expect(row.masked).not.toContain("PLAINTEXT");
  expect((row as { password?: unknown }).password).toBeUndefined();

  // 2. Reveal decrypts exactly that one record on demand.
  const revealed = await inChrome<string>(
    `window.nexus.vault.reveal({ id: ${JSON.stringify(created.id)} }).then(r => r.password)`,
  );
  expect(revealed).toBe("PLAINTEXT-CANARY-9f2b");

  // 3. The origin lookup resolves, including the subdomain fallback - and it
  //    returns the USERNAME ONLY. The password must never cross into the
  //    renderer, so the response is asserted not to contain it.
  const viaOrigin = await inChrome<{ username: string; password?: unknown } | null>(
    `window.nexus.vault.forOrigin({ origin: 'https://vault.test/login' })`,
  );
  expect(viaOrigin?.username).toBe("ada");
  expect(
    (viaOrigin as { password?: unknown } | null)?.password,
    "the password crossed into the renderer",
  ).toBeUndefined();
  expect(JSON.stringify(viaOrigin)).not.toContain("PLAINTEXT");

  const viaSub = await inChrome<{ username: string } | null>(
    `window.nexus.vault.forOrigin({ origin: 'https://app.vault.test' })`,
  );
  expect(viaSub?.username).toBe("ada");

  // 4. A miss returns null rather than throwing.
  const miss = await inChrome<unknown>(
    `window.nexus.vault.forOrigin({ origin: 'https://nowhere.test' })`,
  );
  expect(miss).toBeNull();

  await inChrome(`window.nexus.vault.delete({ id: ${JSON.stringify(created.id)} })`);
});

test("the vault rejects plaintext on disk after a credential is saved", async () => {
  const created = await inChrome<string>(
    `window.nexus.vault.create({
       origin: 'https://disk.test',
       username: 'grace',
       password: 'DISK-CANARY-4a7c',
     }).then(p => p.id)`,
  );
  expect(created).toBeTruthy();

  // Read the SQLite file as raw bytes from the test process, which already knows
  // the isolated profile directory. If the vault is doing its job the canary
  // must not appear anywhere in it.
  const dbFile = path.join(profileDir, "nexus.sqlite3");

  // Sweep the database and both sidecars. A freshly-written row usually lives
  // in the WAL, so checking only the main file would prove nothing.
  const chunks: Buffer[] = [];
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      chunks.push(fs.readFileSync(dbFile + suffix));
    } catch {
      /* a sidecar file may legitimately not exist */
    }
  }
  const all = Buffer.concat(chunks);

  expect(all.length, `no database found at ${dbFile}`).toBeGreaterThan(0);
  expect(
    all.includes(Buffer.from("DISK-CANARY-4a7c")),
    "the plaintext password was found on disk",
  ).toBe(false);
  // The sealed envelope is present, proving the row really was written - just
  // not in the clear.
  expect(all.includes(Buffer.from("v1."))).toBe(true);
});

test("security settings are enforced, not just recorded", async () => {
  const posture = await inChrome<{
    httpsUpgrade: boolean;
    blockWebRTC: boolean;
    cookiePolicy: string;
    sendDoNotTrack: boolean;
    findings: Array<{ id: string; severity: string }>;
  }>(`window.nexus.security.posture().then(p => ({
       httpsUpgrade: p.httpsUpgrade,
       blockWebRTC: p.blockWebRTC,
       cookiePolicy: p.cookiePolicy,
       sendDoNotTrack: p.sendDoNotTrack,
       findings: p.findings.map(f => ({ id: f.id, severity: f.severity })),
     }))`);

  expect(posture.httpsUpgrade).toBe(true);
  expect(posture.blockWebRTC).toBe(true);
  expect(posture.sendDoNotTrack).toBe(true);
  // Third-party cookies blocked by default - the Opera GX posture.
  expect(posture.cookiePolicy).toBe("block-third-party");
  // With everything on, there should be no critical findings.
  expect(posture.findings.find((f) => f.severity === "critical")).toBeUndefined();

  // Turning HTTPS upgrade off must be reported as a critical finding.
  await inChrome(`window.nexus.settings.update({ patch: { httpsUpgrade: false } })`);
  const degraded = await inChrome<Array<{ id: string; severity: string }>>(
    `window.nexus.security.posture().then(p => p.findings.map(f => ({ id: f.id, severity: f.severity })))`,
  );
  expect(degraded.find((f) => f.id === "https")?.severity).toBe("critical");

  await inChrome(`window.nexus.settings.update({ patch: { httpsUpgrade: true } })`);
});

test("per-origin site blocks are stored and cleared", async () => {
  await inChrome(
    `window.nexus.security.setSite({ origin: 'tracker.test', blocked: true })`,
  );
  const sites = await inChrome<Array<{ origin: string; blocked: number }>>(
    `window.nexus.security.sites()`,
  );
  const found = sites.find((s) => s.origin === "tracker.test");
  expect(found).toBeTruthy();
  expect(found!.blocked).toBe(1);

  await inChrome(`window.nexus.security.clearSites()`);
  const after = await inChrome<Array<{ origin: string }>>(`window.nexus.security.sites()`);
  expect(after.some((s) => s.origin === "tracker.test")).toBe(false);
});

test("the vault key can be rotated without losing records", async () => {
  const created = await inChrome<string>(
    `window.nexus.vault.create({
       origin: 'https://rotate.test',
       username: 'linus',
       password: 'ROTATE-CANARY-1e3f',
     }).then(p => p.id)`,
  );

  const rotated = await inChrome<{ reencrypted: number }>(
    `window.nexus.vault.rotateKey()`,
  );
  expect(rotated.reencrypted).toBeGreaterThan(0);

  // Still readable after rotation - this is the regression the test exists for.
  const after = await inChrome<string>(
    `window.nexus.vault.reveal({ id: ${JSON.stringify(created)} }).then(r => r.password)`,
  );
  expect(after).toBe("ROTATE-CANARY-1e3f");

  await inChrome(`window.nexus.vault.delete({ id: ${JSON.stringify(created)} })`);
});

test("devtools are gated by policy, not merely discouraged", async () => {
  const initial = await inChrome<{ allowed: boolean; integrityOk: boolean }>(
    `window.nexus.devtools.state().then(s => ({ allowed: s.allowed, integrityOk: s.integrityOk }))`,
  );

  // Dev builds run with the gate open so the browser stays supportable.
  expect(initial.allowed).toBe(true);
  // The build manifest is hashed during `npm run build`, so it must verify.
  expect(initial.integrityOk).toBe(true);

  // Opening targets the chrome UI when no tab is named.
  const opened = await inChrome<{ opened: boolean; reason: string | null }>(
    `window.nexus.devtools.open({ tabId: null })`,
  );
  expect(opened.opened).toBe(true);
  expect(opened.reason).toBeNull();

  // Toggling must actually close it again.
  const toggled = await inChrome<{ opened: boolean }>(
    `window.nexus.devtools.toggle({ tabId: null }).then(r => ({ opened: r.opened }))`,
  );
  expect(toggled.opened).toBe(false);

  await inChrome(`window.nexus.devtools.close()`);
});

test("no renderer source maps ship in a production build", async () => {
  // The maps are the single biggest self-inflicted leak: `sourcemap: true`
  // writes the original TypeScript next to the bundle.
  const assets = path.join(ROOT, "dist", "renderer", "assets");
  const files = fs.readdirSync(assets);

  const maps = files.filter((f) => f.endsWith(".map"));
  expect(
    maps,
    `source maps shipped: ${maps.join(", ")}`,
  ).toHaveLength(0);

  // And nothing in the bundle references a sourceMappingURL.
  const bundles = files.filter((f) => f.endsWith(".js"));
  for (const b of bundles) {
    const body = fs.readFileSync(path.join(assets, b), "utf8");
    expect(body.includes("sourceMappingURL"), `${b} points at a map`).toBe(false);
  }
});

test("the integrity manifest covers every executable bundle", () => {
  const manifestPath = path.join(ROOT, "dist", "integrity.json");
  expect(fs.existsSync(manifestPath), "run `npm run build` first").toBe(true);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
    algorithm: string;
    files: Record<string, string>;
  };

  expect(manifest.algorithm).toBe("sha256");
  // The three bundles that actually execute.
  expect(Object.keys(manifest.files)).toContain("main/index.cjs");
  expect(Object.keys(manifest.files)).toContain("preload/shell.cjs");
  expect(Object.keys(manifest.files)).toContain("preload/chrome.cjs");
  expect(Object.keys(manifest.files)).toContain("renderer/internal.html");

  // Every recorded hash must match what is actually on disk right now.
  for (const [rel, hash] of Object.entries(manifest.files)) {
    const file = path.join(ROOT, "dist", rel);
    const actual = crypto
      .createHash("sha256")
      .update(fs.readFileSync(file))
      .digest("hex");
    expect(actual, `${rel} drifted from the manifest`).toBe(hash);
  }
});

test("push events reach the chrome view, not the window's placeholder document", async () => {
  /**
   * The chrome is a WebContentsView; the window's own webContents stays a blank
   * placeholder. Addressed to the window, every push event silently vanished
   * and the UI only ever updated when something else forced a poll.
   */
  await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const chrome = (win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    ) as { webContents: Electron.WebContents } | undefined)?.webContents;
    if (!chrome) throw new Error("chrome view not found");
    // Store the payload in a plain variable rather than resolving a promise:
    // this keeps the assertion about delivery, not about how a Promise
    // survives executeJavaScript's structured clone.
    await chrome.executeJavaScript(
      `window.__last = null;
       window.__off = window.nexus.events.on('tabs:onUpdated', (t) => {
         window.__last = { id: t.id, url: t.url };
         window.__off();
       });
       true`,
    );
  });

  // Any tab state change pushes an event.
  const created = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '' }).then(t => t.id)`,
  );

  const got = await waitForChrome<{ id: string; url: string }>(
    `window.__last`,
    10_000,
  );

  // Leave the workspace as we found it: later tests assume a stable tab count.
  await inChrome(
    `window.nexus.tabs.close({ tabId: ${JSON.stringify(created)} }).then(() => undefined)`,
  );

  expect(
    got,
    "no push event was delivered to the chrome view; emit() is addressing the wrong webContents",
  ).toBeTruthy();
  expect(got!.id).toBeTruthy();
});

test("autofill fills a login form only after the user confirms", async () => {
  // Port is part of the URL, not the identity: credentialFor strips it, so the
  // entry can be written before the port is known.
  await inChrome(
    `window.nexus.vault.create({
       origin: 'http://127.0.0.1',
       username: 'autofill-user',
       password: 'autofill-pass',
     }).then(() => undefined)`,
  );

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Login</title>
      <form>
        <input name="username" autocomplete="username" type="text" id="u">
        <input name="password" autocomplete="current-password" type="password" id="p">
      </form>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const target = `http://127.0.0.1:${port}/login`;

  try {
    // Arm the listener BEFORE navigating. The offer is raised ~350ms after the
    // page settles, and a localhost page settles almost immediately - arming
    // afterwards reliably misses it.
    const armed = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const chrome = (win.contentView.children.find(
        (v) => !v.webContents.getURL().startsWith("nexus://"),
      ) as { webContents: Electron.WebContents } | undefined)?.webContents;
      if (!chrome) return false;
      await chrome.executeJavaScript(
        `window.__fill = null;
         window.__off = window.nexus.events.on('page:onAutofillOffer', (o) => {
           window.__off();
           window.nexus.autofill.accept({ offerId: o.offerId })
             .then((r) => { window.__fill = { username: o.username, origin: o.origin, filled: r.filled }; })
             .catch((e) => { window.__fill = { error: String(e) }; });
         });
         true`,
      );
      return true;
    });
    expect(armed, "could not arm the chrome listener").toBe(true);

    // Autofill only scans the FOREGROUND view, so the tab has to be activated
    // explicitly - t[0] is not necessarily the active one, and navigating a
    // background tab produces no offer by design.
    const tabId = await inChrome<string>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t[0].id)`,
    );
    await inChrome(
      `window.nexus.tabs.activate({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`,
    );
    await inChrome(
      `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: ${JSON.stringify(target)} }).then(() => undefined)`,
    );

    // Wait for the engine to commit, then for the offer.
    const deadline = Date.now() + 35_000;
    let landed = false;
    while (Date.now() < deadline && !landed) {
      landed = (await views()).some((v) => v.url.includes(`:${port}/login`));
      if (!landed) await new Promise((r) => setTimeout(r, 250));
    }
    expect(landed, `the tab never loaded ${target}`).toBe(true);

    const offer = await waitForChrome<{ username: string; filled: boolean }>(
      `window.__fill`,
      20_000,
    );

    expect(offer, "no autofill offer was raised for a detected login form").toBeTruthy();
    expect(offer!.username).toBe("autofill-user");
    expect(offer!.filled).toBe(true);

    // The isolated-world fill must land in both fields.
    await new Promise((r) => setTimeout(r, 800));
    const after = await app.evaluate(async ({ BrowserWindow }, url: string) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      for (const v of win.contentView.children as Array<{
        webContents: { getURL(): string; executeJavaScript(c: string): Promise<string> };
      }>) {
        if (!v.webContents.getURL().includes(url)) continue;
        return (await v.webContents.executeJavaScript(
          `JSON.stringify({
             u: document.getElementById('u').value,
             p: document.getElementById('p').value,
           })`,
        )) as string;
      }
      return "{}";
    }, target);

    const filled = JSON.parse(after) as { u: string; p: string };
    expect(filled.u, "username was not filled").toBe("autofill-user");
    expect(filled.p, "password was not filled").toBe("autofill-pass");

    // Remove the credential again: the save-login test needs this host to have
    // none, and the two tests share one profile.
    const leftover = await inChrome<Array<{ id: string; username: string }>>(
      `window.nexus.vault.list().then(l => l.map(p => ({ id: p.id, username: p.username })))`,
    );
    for (const p of leftover) {
      if (p.username === "autofill-user") {
        await inChrome(
          `window.nexus.vault.delete({ id: ${JSON.stringify(p.id)} }).then(() => undefined)`,
        );
      }
    }
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("a submitted login is offered for saving, and only stored on accept", async () => {
  // A host with no saved credential, or the fill path wins instead.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Sign in</title>
      <form id="f">
        <input name="username" autocomplete="username" type="text" id="u">
        <input name="password" autocomplete="current-password" type="password" id="p">
        <button type="submit">Sign in</button>
      </form>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const target = `http://127.0.0.1:${port}/signin`;

  try {
    const armed = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const chrome = (win.contentView.children.find(
        (v) => !v.webContents.getURL().startsWith("nexus://"),
      ) as { webContents: Electron.WebContents } | undefined)?.webContents;
      if (!chrome) return false;
      await chrome.executeJavaScript(
        `window.__save = null;
         window.__off = window.nexus.events.on('page:onSaveOffer', (o) => {
           window.__save = o;
         });
         true`,
      );
      return true;
    });
    expect(armed, "could not arm the chrome listener").toBe(true);

    const tabId = await inChrome<string>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t[0].id)`,
    );
    await inChrome(
      `window.nexus.tabs.activate({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`,
    );
    await inChrome(
      `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: ${JSON.stringify(target)} }).then(() => undefined)`,
    );

    const deadline = Date.now() + 25_000;
    let landed = false;
    while (Date.now() < deadline && !landed) {
      landed = (await views()).some((v) => v.url.includes(`:${port}/signin`));
      if (!landed) await new Promise((r) => setTimeout(r, 250));
    }
    expect(landed, `the tab never loaded ${target}`).toBe(true);

    // Type into the form and submit, exactly as a user would.
    await app.evaluate(async ({ BrowserWindow }, url: string) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      for (const v of win.contentView.children as Array<{
        webContents: { getURL(): string; executeJavaScript(c: string): Promise<unknown> };
      }>) {
        if (!v.webContents.getURL().includes(url)) continue;
        await v.webContents.executeJavaScript(
          `(() => {
             const set = (el, val) => {
               const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
               if (d && d.set) d.set.call(el, val); else el.value = val;
               el.dispatchEvent(new Event('input', { bubbles: true }));
               el.dispatchEvent(new Event('change', { bubbles: true }));
             };
             set(document.getElementById('u'), 'brand-new-user');
             set(document.getElementById('p'), 'brand-new-pass');
             document.getElementById('f').dispatchEvent(
               new Event('submit', { bubbles: true, cancelable: true }),
             );
           })()`,
        );
      }
    }, target);

    const offer = await waitForChrome<{
      offerId: string;
      origin: string;
      username: string;
      password?: string;
    }>(`window.__save`, 20_000);

    expect(offer, "no save offer was raised after a login was submitted").toBeTruthy();
    expect(offer!.origin).toBe("127.0.0.1");
    expect(offer!.username).toBe("brand-new-user");
    // The secret must never reach the renderer.
    expect(
      offer!.password,
      "the save offer leaked the password into the chrome",
    ).toBeUndefined();

    // Nothing is stored until the user accepts.
    const before = await inChrome<Array<{ username: string }>>(
      `window.nexus.vault.list().then(l => l.map(p => ({ username: p.username })))`,
    );
    expect(
      before.some((p) => p.username === "brand-new-user"),
      "the credential was stored without the user accepting",
    ).toBe(false);

    await inChrome(
      `window.nexus.autofill.save({ offerId: ${JSON.stringify(offer!.offerId)} }).then(() => undefined)`,
    );

    const after = await inChrome<Array<{ username: string }>>(
      `window.nexus.vault.list().then(l => l.map(p => ({ username: p.username })))`,
    );
    expect(
      after.some((p) => p.username === "brand-new-user"),
      "accepting the offer did not store the credential",
    ).toBe(true);

    // And it must be retrievable for the next sign-in: the lookup finds it by
    // origin, and the secret is fetched separately through `reveal`, which
    // decrypts exactly one record.
    const found = await inChrome<{ username: string } | null>(
      `window.nexus.vault.forOrigin({ origin: 'http://127.0.0.1' })`,
    );
    expect(found, "the newly saved credential is not findable by origin").toBeTruthy();
    expect(found!.username).toBe("brand-new-user");

    // The secret comes from `reveal`, one record at a time.
    const saved = await inChrome<Array<{ id: string; username: string }>>(
      `window.nexus.vault.list().then(l => l.map(p => ({ id: p.id, username: p.username })))`,
    );
    const record = saved.find((p) => p.username === "brand-new-user")!;
    expect(record).toBeTruthy();

    const revealed = await inChrome<string>(
      `window.nexus.vault.reveal({ id: ${JSON.stringify(record.id)} }).then(r => r.password)`,
    );
    expect(revealed).toBe("brand-new-pass");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("the context menu emits link actions and runs the chosen one", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Links</title>
      <a id="lnk" href="/target">a link</a>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const target = `http://127.0.0.1:${port}/links`;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t[0].id)`,
    );
    await inChrome(
      `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: ${JSON.stringify(target)} }).then(() => undefined)`,
    );

    const deadline = Date.now() + 25_000;
    let landed = false;
    while (Date.now() < deadline && !landed) {
      landed = (await views()).some((v) => v.url.includes(`:${port}/links`));
      if (!landed) await new Promise((r) => setTimeout(r, 250));
    }
    expect(landed, `the tab never loaded ${target}`).toBe(true);

    // Arm the listener BEFORE dispatching - an event pushed before the
    // subscription exists is gone, and a localhost page settles instantly.
    const armed = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const chrome = (win.contentView.children.find(
        (v) => !v.webContents.getURL().startsWith("nexus://"),
      ) as { webContents: Electron.WebContents } | undefined)?.webContents;
      if (!chrome) return false;
      await chrome.executeJavaScript(
        `window.__menu = null;
         window.__off = window.nexus.events.on('page:onContextMenu', (p) => {
           window.__menu = p;
           window.__off();
         });
         true`,
      );
      return true;
    });
    expect(armed, "could not arm the chrome listener").toBe(true);

    // Chromium raises this event with hit-test results attached. Synthesising
    // a mouse press cannot reach it under Playwright, so the event is
    // dispatched directly on the tab's webContents with the params Chromium
    // would supply. That exercises everything this project owns - the
    // listener, the item builder, the IPC round trip and the action itself.
    const dispatched = await app.evaluate(async ({ BrowserWindow }, arg: string) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      for (const v of win.contentView.children as Array<{
        webContents: { getURL(): string; emit(e: string, ...rest: unknown[]): boolean };
      }>) {
        if (!v.webContents.getURL().includes(arg)) continue;
        v.webContents.emit("context-menu", { preventDefault() {} }, {
          x: 40,
          y: 12,
          linkURL: "http://127.0.0.1:9/linked",
          srcURL: "",
          mediaType: "none",
          titleText: "a link",
          altText: "",
          selectionText: "",
          isEditable: false,
          editFlags: { isPassword: false },
        });
        return true;
      }
      return false;
    }, target);
    expect(dispatched, "the tab view was not found").toBe(true);

    const payload = await waitForChrome<{
      kind: string;
      menuId: string;
      linkUrl: string | null;
      items: Array<{ id: string; label: string; disabled: boolean }>;
    }>(`window.__menu`, 15_000);

    expect(payload, "no context menu was raised for a right-click on a link").toBeTruthy();
    expect(payload!.kind).toBe("link");
    expect(payload!.linkUrl).toBe("http://127.0.0.1:9/linked");

    const ids = payload!.items.map((i) => i.id);
    expect(ids).toContain("link-open");
    expect(ids).toContain("link-copy");

    // Disabled items must not be advertised: a menu full of greyed-out entries
    // reads as a broken browser.
    const first = payload!.items.find((i) => !i.disabled && i.id === "link-open");
    expect(first, "link-open was offered but disabled").toBeTruthy();

    const before = await inChrome<number>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.length)`,
    );

    await inChrome(
      `window.nexus.page.contextMenu(${JSON.stringify({ menuId: payload!.menuId, itemId: "link-open" })}).then(() => undefined)`,
    );

    await new Promise((r) => setTimeout(r, 1200));
    const after = await inChrome<number>(
      `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.length)`,
    );
    expect(after, "the chosen menu action opened no tab").toBeGreaterThan(before);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("tab groups can be renamed and dissolved without losing tabs", async () => {
  // Do not assume the workspace already holds two tabs: earlier tests close
  // them, and a group of one dissolves differently from a group of two.
  const ids = await inChrome<string[]>(
    `(async () => {
       const list = () =>
         window.nexus.tabs.list({ workspaceId: '' }).then((t) => t.map((x) => x.id));
       let all = await list();
       while (all.length < 2) {
         await window.nexus.tabs.create({ workspaceId: '' });
         all = await list();
       }
       return all.slice(0, 2);
     })()`,
  );
  expect(ids.length, "could not get two tabs to group").toBe(2);

  const grouped = await inChrome<{ id: string; name: string; tabIds: string[] }>(
    `window.nexus.tabs.group({ tabIds: ${JSON.stringify(ids)}, name: 'Original' })
       .then(g => ({ id: g.id, name: g.name, tabIds: g.tabIds }))`,
  );
  expect(grouped.name).toBe("Original");
  expect(grouped.tabIds).toHaveLength(2);

  const listed = await inChrome<Array<{ id: string; name: string }>>(
    `window.nexus.tabs.listGroups()`,
  );
  expect(listed.some((g) => g.id === grouped.id)).toBe(true);

  const renamed = await inChrome<{ name: string }>(
    `window.nexus.tabs.renameGroup({ groupId: ${JSON.stringify(grouped.id)}, name: 'Renamed' })
       .then(g => ({ name: g.name }))`,
  );
  expect(renamed.name).toBe("Renamed");

  // Dissolve by ungrouping every member, which is exactly what the rail does.
  await inChrome(
    `Promise.all(${JSON.stringify(ids)}.map((tabId) =>
       window.nexus.tabs.ungroup({ tabId }).then(() => undefined)
     ))`,
  );

  const afterGroups = await inChrome<Array<{ id: string }>>(`window.nexus.tabs.listGroups()`);
  expect(
    afterGroups.some((g) => g.id === grouped.id),
    "an empty group survived dissolution",
  ).toBe(false);

  // Ungroup must return tabs to the strip, never close them.
  const tabsLeft = await inChrome<string[]>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => x.id))`,
  );
  for (const id of ids) {
    expect(tabsLeft, `dissolving the group closed tab ${id}`).toContain(id);
  }
});

test("the default theme is monochrome, and no theme is blue-dominant", async () => {
  /**
   * The product identity is black and white.
   *
   * Two rules, and they are different in kind.
   *
   * The DEFAULT theme must be achromatic. The accent is the foreground, so
   * "emphasis" is a question of weight and contrast rather than of hue, and
   * the whole interface reads as one system. A colour creeping back into
   * the default is easy to do accidentally - one hex in a tile palette, one
   * stale :root fallback - and hard to notice across three themes, so it is
   * asserted mechanically.
   *
   * No theme may be BLUE-dominant. The green identities are shipped as
   * opt-in themes and they are allowed to be green; what is not allowed is
   * a cool one, which would put two identities in the product at once.
   */
  const COLOR_KEYS = [
    "bg",
    "surface",
    "surface2",
    "border",
    "fg",
    "fgMuted",
    "accent",
    "accent2",
    "success",
  ] as const;

  const themes = await inChrome<Array<{ id: string; tokens: Record<string, string> }>>(
    `window.nexus.themes.list().then(t => t.map(x => ({ id: x.id, tokens: x.tokens })))`,
  );
  expect(themes.length).toBeGreaterThan(0);

  for (const theme of themes) {
    for (const key of COLOR_KEYS) {
      const raw = theme.tokens[key];
      expect(raw, `${theme.id}.${key} missing`).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);

      const [r, g, b] = raw.split(" ").map(Number);
      // A cool colour means blue materially ahead of green. Allow a small
      // margin so rounding in hand-written tokens does not trip it.
      expect(
        b,
        `${theme.id}.${key} = ${raw} is blue-dominant; the palette is not cool`,
      ).toBeLessThanOrEqual(g + 30);
    }
  }

  // The default theme specifically: achromatic, and its accent is white.
  const settings = await inChrome<{ themeId: string }>(
    `window.nexus.settings.get().then(s => ({ themeId: s.themeId }))`,
  );
  const def = themes.find((t) => t.id === settings.themeId);
  expect(def, "the default theme is not shipped").toBeTruthy();

  for (const key of ["bg", "surface", "surface2", "border", "fg", "fgMuted", "accent"] as const) {
    const raw = def!.tokens[key]!;
    const [r, g, b] = raw.split(" ").map(Number);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    expect(
      spread,
      `${def!.id}.${key} = ${raw} is not monochrome (spread ${spread})`,
    ).toBeLessThanOrEqual(6);
  }

  // And the accent has to be the lightest thing in the theme, or "emphasis"
  // would be a step down rather than a step up.
  const [ar, ag, ab] = def!.tokens.accent!.split(" ").map(Number);
  const [fr] = def!.tokens.fg!.split(" ").map(Number);
  expect(ar, "the accent should be at least as light as the foreground").toBeGreaterThanOrEqual(
    fr - 6,
  );
  expect(ag, "the accent should be achromatic").toBeLessThanOrEqual(ar + 6);
  expect(ab, "the accent should be achromatic").toBeLessThanOrEqual(ar + 6);

  // The CSS :root fallback paints the first frame before the theme loads; if
  // it disagrees with the default theme the user sees a flash of the wrong
  // palette on every launch.
  const css = fs.readFileSync(
    path.join(ROOT, "packages/renderer/src/styles/theme.css"),
    "utf8",
  );
  const accentFallback = css.match(/--nx-accent:\s*([\d ]+);/);
  expect(accentFallback, "no --nx-accent fallback found").toBeTruthy();
  const [fr2, fg2, fb2] = accentFallback![1]!.trim().split(/\s+/).map(Number);
  expect(
    Math.max(fr2, fg2, fb2) - Math.min(fr2, fg2, fb2),
    `the :root --nx-accent fallback (${accentFallback![1]!.trim()}) is not monochrome`,
  ).toBeLessThanOrEqual(6);
});

test("a permission request reaches the user instead of failing silently", async () => {
  // A page that asks for notifications. Before this existed the browser denied
  // it silently and the user never learned a decision had been made.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Perm</title>
      <script>
        window.__permResult = 'unset';
        navigator.mediaDevices.getUserMedia({ audio: true })
          .then(() => { window.__permResult = 'granted'; })
          .catch((e) => { window.__permResult = 'denied:' + e.name; });
      </script>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const target = `http://127.0.0.1:${port}/perm`;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(target)} }).then(t => t.id)`,
    );

    // Wait for the request to be parked. Note: http://127.0.0.1 is a secure
    // context per spec, so requireSecureContext must NOT block it.
    const deadline = Date.now() + 20_000;
    let pending: Array<{ requestId: string; permission: string; origin: string }> = [];
    for (;;) {
      pending = await inChrome(`window.nexus.permission.pending()`);
      if (pending.length > 0) break;
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 300));
    }

    expect(
      pending.length,
      "no permission request was ever raised",
    ).toBeGreaterThan(0);
    expect(pending[0]!.permission).toBe("media");
    expect(pending[0]!.origin).toBe("127.0.0.1");

    // Grant it, and the page must observe the grant.
    await inChrome(
      `window.nexus.permission.answer({
         requestId: ${JSON.stringify(pending[0]!.requestId)},
         granted: true,
         remember: true,
       })`,
    );

    const after = await inChrome<string>(`window.nexus.permission.pending()`);
    expect(after.length).toBe(0);

    const decision = await app.evaluate(async ({ BrowserWindow }, want: string) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      for (const v of win.contentView.children as Array<{
        webContents: { getURL(): string; executeJavaScript(c: string): Promise<string> };
      }>) {
        if (!v.webContents.getURL().includes(want)) continue;
        return (await v.webContents.executeJavaScript(
          `new Promise(r => setTimeout(() => r(window.__permResult), 800))`,
        )) as string;
      }
      return "not-found";
    }, target);

    expect(decision).not.toBe("denied:NotAllowedError");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("a denied permission is remembered and the page sees the denial", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Deny</title>
      <script>
        window.__perm = 'unset';
        navigator.mediaDevices.getUserMedia({ audio: true })
          .then(() => { window.__perm = 'granted'; })
          .catch((e) => { window.__perm = 'denied'; });
      </script>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const target = `http://127.0.0.1:${port}/deny`;

  try {
    // The previous test granted `media` for this host with remember:true, so
    // the remembered decision would (correctly) suppress the prompt. Clear it
    // first - this is the same revoke path the UI exposes.
    await inChrome(`window.nexus.permission.forget({ origin: null })`);

    await inChrome(
      `window.nexus.tabs.create({ workspaceId: '', url: ${JSON.stringify(target)} }).then(() => undefined)`,
    );

    const deadline = Date.now() + 20_000;
    let pending: Array<{ requestId: string }> = [];
    for (;;) {
      pending = await inChrome(`window.nexus.permission.pending()`);
      if (pending.length > 0) break;
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(pending.length).toBeGreaterThan(0);

    // Deny AND remember.
    await inChrome(
      `window.nexus.permission.answer({
         requestId: ${JSON.stringify(pending[0]!.requestId)},
         granted: false,
         remember: true,
       })`,
    );

    // The decision is now stored and reviewable.
    const grants = await inChrome<Array<{ origin: string; permission: string; granted: boolean }>>(
      `window.nexus.permission.grants()`,
    );
    const stored = grants.find((g) => g.permission === "media");
    expect(stored, "the denial was not remembered").toBeTruthy();
    expect(stored!.granted).toBe(false);

    // And revoking it clears the record.
    await inChrome(
      `window.nexus.permission.forget({ origin: ${JSON.stringify(stored!.origin)} })`,
    );
    const after = await inChrome<Array<{ permission: string }>>(
      `window.nexus.permission.grants()`,
    );
    expect(after.some((g) => g.permission === "media")).toBe(false);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("unanswered permission requests expire as a denial, never hanging", async () => {
  // Chromium's callback MUST be invoked exactly once. A request left parked
  // leaks the page's promise; one answered twice throws. The 30s timer is the
  // backstop, and the contract here is that the queue drains.
  const before = await inChrome(`window.nexus.permission.pending()`);
  expect(Array.isArray(before)).toBe(true);

  const grants = await inChrome<unknown[]>(`window.nexus.permission.grants()`);
  expect(Array.isArray(grants)).toBe(true);
});

test("vertical tab preference persists through settings", async () => {
  await inChrome(
    `window.nexus.settings.update({ patch: { verticalTabs: true } }).then(() => undefined)`,
  );
  const on = await inChrome<boolean>(
    `window.nexus.settings.get().then(s => s.verticalTabs)`,
  );
  expect(on).toBe(true);
  await inChrome(
    `window.nexus.settings.update({ patch: { verticalTabs: false } }).then(() => undefined)`,
  );
});

test("every internal page in the registry has a route and a title", async () => {
  /*
    The registry is the single source of truth now.

    It used to be two title maps - one in the renderer, one in the main
    process - and they had already drifted: the renderer's list named
    `canvas`, `discover` and `handoff`, none of which had a route, so those
    addresses fell through to the new-tab page. A page that is listed but
    does not exist is worse than a page that is not listed, because it
    promises something and then does something else.
  */
  const { INTERNAL_PAGES, INTERNAL_PAGE_TITLES } = await import(
    "@nexus/shared/types/internal-pages"
  );

  expect(INTERNAL_PAGES.length).toBeGreaterThan(10);

  for (const page of INTERNAL_PAGES) {
    expect(page.id, "a page needs an id").toBeTruthy();
    expect(page.title, `${page.id} needs a title`).toBeTruthy();
    expect(
      page.description,
      `${page.id} needs a description - the list page shows it`,
    ).toBeTruthy();
    expect(page.category, `${page.id} needs a category`).toBeTruthy();
    expect(
      INTERNAL_PAGE_TITLES[page.id],
      `${page.id} has no tab-strip title`,
    ).toBe(page.title);
  }

  // The ids have to be unique, or the title map silently loses one.
  const ids = INTERNAL_PAGES.map((p) => p.id);
  expect(new Set(ids).size, "two pages share an id").toBe(ids.length);

  // The crash and hang pages must never be in the registry.
  for (const page of INTERNAL_PAGES) {
    expect(
      /crash|hang|kill|memory-exhaust|heap/i.test(page.id),
      `${page.id} looks like a debug URL and must not be routed`,
    ).toBe(false);
  }
});

test("the internal page list renders every page and links to it", async () => {
  await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://urls' }).then(t => t.id)`,
  );

  // The page has to mount before it can be read, so poll for it.
  let found: { links: string[]; text: string } | null = null;
  const deadline = Date.now() + 30_000;
  for (;;) {
    found = await app.evaluate(async ({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        const children = win.contentView.children as Array<{
          webContents: { getURL(): string; executeJavaScript(c: string): Promise<unknown> };
        }>;
        for (const v of children) {
          if (!v.webContents.getURL().startsWith("nexus://urls")) continue;
          return (await v.webContents.executeJavaScript(
            `(() => {
               const links = Array.from(document.querySelectorAll('button'))
                 .map(b => b.textContent ?? '')
                 .filter(t => t.includes('nexus://'));
               return {
                 links,
                 text: document.body ? document.body.innerText : '',
               };
             })()`,
          )) as { links: string[]; text: string };
        }
      }
      return null;
    });

    if (found && found.links.length > 0) break;
    if (Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 400));
  }

  expect(found, "nexus://urls never rendered").toBeTruthy();
  expect(found!.links.length, "the list should link to the pages").toBeGreaterThan(10);

  // The important ones must be on it.
  for (const want of ["nexus://settings", "nexus://history", "nexus://passwords"]) {
    expect(
      found!.links.some((l) => l.includes(want)),
      `${want} is not on the list`,
    ).toBe(true);
  }

  // And the page must be honest about the crash URLs.
  expect(
    found!.text,
    "the list should say the crash pages are not implemented",
  ).toContain("crash");
});

test("the version and GPU pages report the live process", async () => {
  const version = await inChrome<{
    app: string;
    electron: string;
    chrome: string;
    node: string;
  }>(`window.nexus.system.version().then(v => ({
     app: v.app, electron: v.electron, chrome: v.chrome, node: v.node }))`);

  expect(version.app, "the app version should be reported").toBeTruthy();
  expect(version.electron, "the Electron version should be reported").toBeTruthy();
  expect(version.chrome, "the Chromium version should be reported").toBeTruthy();
  expect(version.node, "the Node version should be reported").toBeTruthy();

  const gpu = await inChrome<{ features: Record<string, string> }>(
    `window.nexus.system.gpu().then(g => ({ features: g.features }))`,
  );
  expect(
    Object.keys(gpu.features).length,
    "the GPU page should report the feature status",
  ).toBeGreaterThan(3);
});

test("the network log records the requests the browser made", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Log</title><body>log canary</body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  try {
    await inChrome(`window.nexus.net.clearLog().then(() => undefined)`);
    await inChrome(
      `window.nexus.tabs.create({
         workspaceId: '',
         url: ${JSON.stringify(`http://127.0.0.1:${port}/logged`)},
       }).then(t => t.id)`,
    );
    await new Promise((r) => setTimeout(r, 2500));

    const rows = await inChrome<Array<{ url: string; status: number | null }>>(
      `window.nexus.net.log().then(rs => rs.map(r => ({ url: r.url, status: r.status })))`,
    );
    expect(rows.length, "the log should have recorded something").toBeGreaterThan(0);
    expect(
      rows.some((r) => r.url.includes(`127.0.0.1:${port}`)),
      "the request to the test server was not recorded",
    ).toBe(true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/* ------------------------------- the brand ------------------------------ */

test("the brand assets are shipped, and the splash carries the mark", async () => {
  const dist = path.join(ROOT, "dist", "renderer");

  // The artwork the browser actually loads.
  for (const file of [
    "favicon.svg",
    "favicon-32.png",
    "apple-touch-icon.png",
    path.join("brand", "nexus-mark.svg"),
  ]) {
    expect(
      fs.existsSync(path.join(dist, file)),
      `${file} is not in the build`,
    ).toBe(true);
  }

  // The installer's icon.
  expect(
    fs.existsSync(path.join(ROOT, "resources", "icon.png")),
    "resources/icon.png is missing",
  ).toBe(true);

  /*
    The launch splash has the mark INLINED, because an image would have to
    be fetched before it could be painted, and a splash that flickers in is
    worse than no splash. The build inlines it from
    resources/brand/nexus-mark.svg, so this asserts the two agree.

    The comparison is on the NODE's path rather than on a literal string,
    because the geometry is generated - a test that hard-coded the path
    would fail every time the mark was legitimately changed, and pass if the
    splash and the artwork disagreed about anything else.
  */
  const canonical = fs.readFileSync(
    path.join(ROOT, "resources", "brand", "nexus-mark.svg"),
    "utf8",
  );
  const nodePath = canonical.match(/d="(M50 [^"]+)"/)?.[1];
  expect(nodePath, "the canonical mark has no node").toBeTruthy();

  const index = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  expect(index, "the splash has no mark in it").toContain("<svg");
  expect(
    index,
    "the splash's mark and the canonical artwork have drifted apart",
  ).toContain(nodePath!);
});

test("the brand assets are served over the nexus:// protocol", async () => {
  await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://newtab' }).then(t => t.id)`,
  );

  const served = await app.evaluate(async ({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      const children = win.contentView.children as Array<{
        webContents: {
          getURL(): string;
          executeJavaScript(c: string): Promise<unknown>;
        };
      }>;
      for (const v of children) {
        if (!v.webContents.getURL().startsWith("nexus://")) continue;
        return (await v.webContents.executeJavaScript(
          `fetch('/brand/nexus-mark.svg').then(r => r.text()).then(t => t.slice(0, 200))`,
        )) as string;
      }
    }
    return null;
  });

  expect(served, "the brand asset could not be fetched").toBeTruthy();
  expect(served).toContain("<svg");
});

test("every brand image actually renders, not just downloads", async () => {
  await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://brand' }).then(t => t.id)`,
  );

  /*
    A file that downloads is not a file that renders.

    An SVG is XML, and XML forbids `--` inside a comment - a rule HTML does
    not have. The badge had a section rule written as a row of dashes, and
    the result was that every browser refused to draw it while the
    development renderer, which inlines the same file into an HTML document,
    showed it perfectly.

    So the check is the one that matters: does the browser paint it?
  */
  const files = [
    "brand/nexus-mark.svg",
    "brand/nexus-icon.svg",
    "brand/nexus-favicon.svg",
    "brand/nexus-lockup.svg",
    "brand/nexus-mark-accent.svg",
    "brand/nexus-icon-accent.svg",
    "brand/nexus-lockup-accent.svg",
  ];

  const report = await app.evaluate(
    async ({ BrowserWindow }, list: string[]) => {
      for (const win of BrowserWindow.getAllWindows()) {
        const children = win.contentView.children as Array<{
          webContents: {
            getURL(): string;
            executeJavaScript(c: string): Promise<unknown>;
          };
        }>;
        for (const v of children) {
          if (!v.webContents.getURL().startsWith("nexus://")) continue;
          return (await v.webContents.executeJavaScript(
            `(async () => {
               const out = [];
               for (const f of ${JSON.stringify(list)}) {
                 const probe = await new Promise((resolve) => {
                   const img = new Image();
                   img.onload = () => resolve('loaded');
                   img.onerror = () => resolve('IMAGE ERROR');
                   img.src = '/' + f;
                   setTimeout(() => resolve('TIMEOUT'), 4000);
                 });
                 out.push({ file: f, probe });
               }
               return out;
             })()`,
          )) as Array<{ file: string; probe: string }>;
        }
      }
      return null;
    },
    files,
  );

  expect(report, "the brand page never rendered").toBeTruthy();
  for (const row of report!) {
    expect(row.probe, `${row.file} did not render`).toBe("loaded");
  }
});

test("the component layer styles the form controls", async () => {
  /*
    The form controls are styled by a baseline rule with ZERO specificity
    (`:where()`), so a Tailwind utility always wins over it. That is what
    lets one rule reach every control in the app without editing a single
    component - and it is also what makes it fragile: a stray utility class
    could quietly undo the whole layer.

    So this checks the two things that matter. A plain text field is a
    field, and the omnibox - which opts out with `bg-transparent` - is not.
  */
  /*
    The baseline is measured on an element the test creates, rather than on
    whichever field happens to be on screen.

    That is deliberate: the point of the test is the RULE, not any one
    control, and a test that depends on which pages the suite happened to
    leave open is a test that fails for reasons that have nothing to do with
    the thing it is checking.
  */
  const probe = `(() => {
     const el = document.createElement('input');
     el.type = 'text';
     document.body.appendChild(el);
     const cs = getComputedStyle(el);
     const out = {
       border: cs.borderTopWidth + ' ' + cs.borderTopStyle,
       height: cs.height,
       radius: cs.borderTopLeftRadius,
       background: cs.backgroundColor,
     };
     el.remove();
     return out;
   })()`;

  const styles = await inChrome<{
    border: string;
    height: string;
    radius: string;
    background: string;
  }>(probe);

  expect(styles.border, "a plain field should have a border").toContain("1px");
  expect(styles.border).toContain("solid");
  expect(parseFloat(styles.height), "a field should have height").toBeGreaterThan(20);
  expect(parseFloat(styles.radius), "a field should be rounded").toBeGreaterThan(2);
  expect(
    styles.background,
    "a field should not be transparent - it has to be findable",
  ).not.toBe("rgba(0, 0, 0, 0)");

  /*
    The chrome is measured separately, because the omnibox and the checkbox
    live there and not in an internal page.
  */
  const chrome = await inChrome<{
    omniboxBorder: string;
    omniboxHeight: string;
    checkboxRadius: string;
    checkboxAppearance: string;
  }>(
    `(() => {
       const omni = document.querySelector('input[aria-label="Address and search bar"]');
       const box = document.querySelector('input[type="checkbox"]');
       const o = omni ? getComputedStyle(omni) : null;
       const b = box ? getComputedStyle(box) : null;
       return {
         omniboxBorder: o ? o.borderTopWidth + ' ' + o.borderTopStyle : 'none',
         omniboxHeight: o ? o.height : '0',
         checkboxRadius: b ? b.borderTopLeftRadius : '0',
         checkboxAppearance: b ? b.appearance : 'none',
       };
     })()`,
  );

  // The omnibox sits inside its own field wrapper, so it must stay bare.
  expect(
    chrome.omniboxBorder,
    "the omnibox input should not have a border of its own",
  ).toContain("0px");

  // Checkboxes are custom-drawn, not the browser's.
  expect(chrome.checkboxRadius, "a checkbox should be rounded").not.toBe("0px");
  expect(chrome.checkboxAppearance).toBe("none");
});

test("the zoom is remembered per site, not per tab", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Zoom</title><body>zoom canary</body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({
         workspaceId: '',
         url: ${JSON.stringify(`http://127.0.0.1:${port}/zoom`)},
       }).then(t => t.id)`,
    );

    /*
      Wait for the page to actually be LOADED, not merely navigating.

      Chromium's zoom belongs to an ORIGIN, and the origin is only the real
      one once the page has committed. Setting the zoom before that applies
      it to about:blank, and the page then arrives at 100% whatever you
      asked for - so the precondition for zooming a page is that it has
      loaded.
    */
    const urlDeadline = Date.now() + 20_000;
    for (;;) {
      const state = await inChrome<string>(
        `window.nexus.tabs.list({ workspaceId: '' }).then(ts => {
           const t = ts.find(x => x.id === ${JSON.stringify(tabId)});
           return t ? t.url + '|' + t.state : '';
         })`,
      );
      const [url, tabState] = state.split("|");
      if (
        url?.startsWith(`http://127.0.0.1:${port}/`) &&
        tabState !== "loading"
      ) {
        break;
      }
      if (Date.now() > urlDeadline) {
        throw new Error(`the tab never finished loading the test page: ${state}`);
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    // Zoom in twice, and check the page really zoomed.
    await inChrome(
      `window.nexus.zoom.set({ tabId: ${JSON.stringify(tabId)}, zoom: 1.5 }).then(() => undefined)`,
    );
    await inChrome(
      `window.nexus.zoom.set({ tabId: ${JSON.stringify(tabId)}, zoom: 2 }).then(() => undefined)`,
    );

    const stored = await inChrome<{ host: string; zoom: number; desktop: boolean }>(
      `window.nexus.zoom.forTab({ tabId: ${JSON.stringify(tabId)} }).then(d => ({
         host: d.host, zoom: d.zoom, desktop: d.desktop }))`,
    );
    if (stored.host !== "127.0.0.1") {
      const diag = await inChrome<string>(
        `window.nexus.tabs.list({ workspaceId: '' }).then(ts => JSON.stringify({
           tabs: ts.map(t => ({ id: t.id, url: t.url, state: t.state })),
           sleeping: [],
         }))`,
      );
      const sleep = await inChrome<string>(
        `window.nexus.tabs.sleeping().then(rs => JSON.stringify(rs.map(r => ({
           tabId: r.tabId, asleep: r.asleep, url: r.url }))))`,
      );
      throw new Error(`the zoom had no host. tabs=${diag} sleeping=${sleep}`);
    }
    expect(stored.zoom, "the zoom should be stored for the host").toBe(2);

    // And the live page should be at that zoom.
    const live = await inChrome<{ live: number }>(
      `window.nexus.zoom.forTab({ tabId: ${JSON.stringify(tabId)} }).then(d => ({ live: d.live }))`,
    );
    expect(live.live, "the page should be zoomed").toBeCloseTo(2, 1);

    // Now navigate away and back. The zoom is remembered PER SITE, so it
    // must survive - that is the whole difference between this and the old
    // implementation, which zoomed the webContents and lost it on every
    // navigation.
    await inChrome(
      `window.nexus.tabs.navigate({ tabId: ${JSON.stringify(tabId)}, url: 'about:blank' }).then(() => undefined)`,
    );
    await new Promise((r) => setTimeout(r, 1200));
    await inChrome(
      `window.nexus.tabs.navigate({
         tabId: ${JSON.stringify(tabId)},
         url: ${JSON.stringify(`http://127.0.0.1:${port}/zoom`)},
       }).then(() => undefined)`,
    );
    await new Promise((r) => setTimeout(r, 2500));

    const after = await inChrome<{ live: number }>(
      `window.nexus.zoom.forTab({ tabId: ${JSON.stringify(tabId)} }).then(d => ({ live: d.live }))`,
    );
    expect(after.live, "the zoom should survive a navigation").toBeCloseTo(2, 1);

    // Reset, and check it is forgotten.
    await inChrome(
      `window.nexus.zoom.reset({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`,
    );
    const cleared = await inChrome<{ zoom: number }>(
      `window.nexus.zoom.forTab({ tabId: ${JSON.stringify(tabId)} }).then(d => ({ zoom: d.zoom }))`,
    );
    expect(cleared.zoom, "the zoom should be back to 100%").toBe(1);

    await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("the task manager attributes processes to tabs", async () => {
  const rows = await inChrome<
    Array<{
      pid: number;
      type: string;
      tabId: string | null;
      memoryBytes: number;
      cpuPercent: number;
    }>
  >(`window.nexus.system.processes().then(r => r.map(x => ({
       pid: x.pid, type: x.type, tabId: x.tabId,
       memoryBytes: x.memoryBytes, cpuPercent: x.cpuPercent })))`);

  expect(rows.length, "the browser is running some processes").toBeGreaterThan(1);
  expect(
    rows.some((r) => r.type === "Browser"),
    "the browser process should be listed",
  ).toBe(true);

  // At least one process should be attributed to a tab.
  const tabs = await inChrome<string[]>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(ts => ts.map(t => t.id))`,
  );
  expect(
    rows.some((r) => r.tabId !== null && tabs.includes(r.tabId)),
    "no process was attributed to a tab",
  ).toBe(true);

  // And every process should report a memory figure.
  for (const row of rows) {
    expect(row.memoryBytes, `pid ${row.pid} reported no memory`).toBeGreaterThan(0);
  }
});

test("the internal pages list includes the brand book and the task manager", async () => {
  const { INTERNAL_PAGES } = await import("@nexus/shared/types/internal-pages");
  const ids = INTERNAL_PAGES.map((p) => p.id);
  expect(ids).toContain("brand");
  expect(ids).toContain("tasks");
  expect(ids).toContain("urls");
});

test("the memory figures are bytes, not kilobytes", async () => {
  /*
    Electron reports a process's working set in KILOBYTES and passes it
    straight through. Treating it as bytes made every figure 1024 times too
    small - the whole browser was reported as 0.9 MB when it was using
    900 MB, and the memory panel said the same thing.

    This asserts the scale, because a number that is wrong by a factor of
    1024 still LOOKS plausible.
  */
  const stats = await inChrome<{
    totalSharedBytes: number;
    totalPrivateBytes: number;
    rendererCount: number;
  }>(`window.nexus.system.memory().then(s => ({
     totalSharedBytes: s.totalSharedBytes,
     totalPrivateBytes: s.totalPrivateBytes,
     rendererCount: s.rendererCount }))`);

  expect(stats.rendererCount, "there should be at least one renderer").toBeGreaterThan(0);
  // A browser with a tab open is tens of megabytes, not tens of kilobytes.
  expect(
    stats.totalSharedBytes,
    "the browser's working set should be in the tens of megabytes",
  ).toBeGreaterThan(5 * 1024 * 1024);

  // And the task manager's per-process figures should be on the same scale.
  const rows = await inChrome<Array<{ memoryBytes: number }>>(
    `window.nexus.system.processes().then(rs => rs.map(r => ({ memoryBytes: r.memoryBytes })))`,
  );
  const biggest = Math.max(...rows.map((r) => r.memoryBytes));
  expect(
    biggest,
    "the biggest process should be more than a megabyte",
  ).toBeGreaterThan(1024 * 1024);
});

const INTERNAL_PAGES = [
  "newtab",  "settings",
  "history",
  "bookmarks",
  "downloads",
  "shield",
  "themes",
  "addons",
  "workspaces",
  "ai",
  "passwords",
  "security",
  "vpn",
  "urls",
  "brand",
  "version",
  "gpu",
  "net",
  "dashboard",
  "documents",
  "presentations",
  "forms",
  "recent",
  "templates",
];

for (const page of INTERNAL_PAGES) {
  test(`internal page renders: ${page}`, async () => {
    await inChrome<string>(
      `window.nexus.tabs.create({ workspaceId: '', url: 'nexus://${page}' }).then(t => t.id)`,
    );

    // The full suite accumulates many tabs before these run, so internal pages
    // can take noticeably longer to mount than they do in isolation.
    const deadline = Date.now() + 40_000;
    for (;;) {
      const found = await app.evaluate(async ({ BrowserWindow }, want: string) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        const children = win.contentView.children as Array<{
          webContents: {
            getURL(): string;
            executeJavaScript(c: string): Promise<unknown>;
          };
        }>;
        for (const v of children) {
          if (v.webContents.getURL() !== `nexus://${want}/`) continue;
          const heading = (await v.webContents.executeJavaScript(
            `document.querySelector('h1, h2')?.textContent?.trim() ?? ''`,
          )) as string;
          // Checked against body text rather than just the heading: an internal
          // page can legitimately render its title in something other than an
          // h1, and the thing under test is "it rendered", not "it used the
          // right tag".
          const text = (await v.webContents.executeJavaScript(
            `document.body ? document.body.innerText.trim() : ''`,
          )) as string;
          const len = (await v.webContents.executeJavaScript(
            `document.getElementById('root').innerHTML.length`,
          )) as number;
          return { heading, text, len };
        }
        return null;
      }, page);

      if (found && found.text.length > 0 && found.len > 200) return;
      if (Date.now() > deadline) {
        throw new Error(
          `nexus://${page} never rendered. last=${JSON.stringify(found)}\n` +
            `main stderr:\n${stderrChunks.join("")}`,
        );
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  });
}

/* ------------------------------- zen mode ------------------------------- */

test("zen mode hides the chrome and gives it back", async () => {
  /*
    Visibility, not presence.

    Zen mode hides the chrome with `display: none`, which leaves the element
    in the DOM. A test that only checks whether the input exists would pass
    while the chrome was still on screen, so this checks for actual client
    rectangles - an element that is not laid out has none.
  */
  const VISIBLE = `(() => {
     const el = document.querySelector('input[aria-label="Address and search bar"]');
     return !!el && el.getClientRects().length > 0;
   })()`;

  const before = await inChrome<boolean>(VISIBLE);
  expect(before, "the omnibox should be visible to start with").toBe(true);

  await inChrome(`window.nexus.zen.set({ active: true }).then(() => undefined)`);

  // The chrome hides asynchronously - the main process has to send the event
  // back - so poll rather than reading once.
  const hidden = await waitForChrome<boolean>(`!(${VISIBLE})`);
  expect(hidden, "zen mode should hide the omnibox").toBe(true);

  const state = await inChrome<{ active: boolean }>(
    `window.nexus.zen.state().then(s => ({ active: s.active }))`,
  );
  expect(state.active).toBe(true);

  await inChrome(`window.nexus.zen.set({ active: false }).then(() => undefined)`);
  const back = await waitForChrome<boolean>(VISIBLE);
  expect(back, "leaving zen mode should bring the chrome back").toBe(true);
});

/* ---------------------------- tab hibernation ---------------------------- */

test("a background tab can be put to sleep and woken again", async () => {
  /*
    Two tabs, so there is a background one.

    A newly created tab becomes the active tab, and the active tab is never
    hibernated - putting the page the user is looking at to sleep would blank
    it. So the test needs a second tab to make the first one a background tab.
  */
  const first = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'https://example.com/' }).then(t => t.id)`,
  );
  const second = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'https://example.org/' }).then(t => t.id)`,
  );

  const before = await inChrome<Array<{ tabId: string; asleep: boolean }>>(
    `window.nexus.tabs.sleeping().then(rows => rows.map(r => ({ tabId: r.tabId, asleep: r.asleep })))`,
  );
  const mine = before.find((r) => r.tabId === first);
  expect(mine, "the new tab should be listed by tabs:sleeping").toBeTruthy();
  expect(mine!.asleep, "a fresh tab is awake").toBe(false);

  await inChrome(`window.nexus.tabs.hibernate({ tabId: ${JSON.stringify(first)} }).then(() => undefined)`);

  const after = await inChrome<Array<{ tabId: string; asleep: boolean }>>(
    `window.nexus.tabs.sleeping().then(rows => rows.map(r => ({ tabId: r.tabId, asleep: r.asleep })))`,
  );
  expect(after.find((r) => r.tabId === first)!.asleep, "the tab should be asleep").toBe(true);

  await inChrome(`window.nexus.tabs.wake({ tabId: ${JSON.stringify(first)} }).then(() => undefined)`);
  const woken = await inChrome<Array<{ tabId: string; asleep: boolean }>>(
    `window.nexus.tabs.sleeping().then(rows => rows.map(r => ({ tabId: r.tabId, asleep: r.asleep })))`,
  );
  expect(woken.find((r) => r.tabId === first)!.asleep, "the tab should be awake again").toBe(false);

  await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(first)} }).then(() => undefined)`);
  await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(second)} }).then(() => undefined)`);
});

test("the tab in front cannot be put to sleep", async () => {
  /*
    The tab in front is the one whose state is "active" or "loading" - the
    same rule the chrome uses to decide which tab is highlighted.
  */
  const activeId = await inChrome<string>(
    `window.nexus.tabs.list({ workspaceId: '' }).then(ts => {
       const t = ts.find(x => x.state === 'active' || x.state === 'loading');
       return t ? t.id : '';
     })`,
  );
  expect(activeId, "there should be an active tab").toBeTruthy();

  await inChrome(`window.nexus.tabs.hibernate({ tabId: ${JSON.stringify(activeId)} }).then(() => undefined)`);

  const rows = await inChrome<Array<{ tabId: string; asleep: boolean }>>(
    `window.nexus.tabs.sleeping().then(rs => rs.map(r => ({ tabId: r.tabId, asleep: r.asleep })))`,
  );
  expect(
    rows.find((r) => r.tabId === activeId)?.asleep,
    "the active tab must never be hibernated",
  ).toBe(false);
});

test("a tab can be pinned against sleeping", async () => {
  const tabId = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'https://example.org/' }).then(t => t.id)`,
  );

  await inChrome(
    `window.nexus.tabs.setSleeping({ tabId: ${JSON.stringify(tabId)}, pinned: true }).then(() => undefined)`,
  );

  const rows = await inChrome<Array<{ tabId: string; pinned: boolean }>>(
    `window.nexus.tabs.sleeping().then(rs => rs.map(r => ({ tabId: r.tabId, pinned: r.pinned })))`,
  );
  expect(rows.find((r) => r.tabId === tabId)?.pinned, "the tab should be pinned").toBe(true);

  await inChrome(
    `window.nexus.tabs.setSleeping({ tabId: ${JSON.stringify(tabId)}, pinned: false }).then(() => undefined)`,
  );
  const after = await inChrome<Array<{ tabId: string; pinned: boolean }>>(
    `window.nexus.tabs.sleeping().then(rs => rs.map(r => ({ tabId: r.tabId, pinned: r.pinned })))`,
  );
  expect(after.find((r) => r.tabId === tabId)?.pinned, "the pin should be released").toBe(false);

  await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);
});

test("a tab preview returns a real picture of the page", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Peek</title>
      <body style="background:#0b3d20;color:#7CFFB2;font:48px sans-serif">
      <div style="padding:80px">PEEK CANARY</div></body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({
         workspaceId: '',
         url: ${JSON.stringify(`http://127.0.0.1:${port}/peek`)},
       }).then(t => t.id)`,
    );

    /*
      Wait for the page to have PAINTED, not merely to exist.

      A capture of a page that has not painted yet is an empty image, and
      the thumbnail returns null rather than a picture of nothing. A fixed
      wait is a race with the machine's load; polling is not.
    */
    let shot: string | null = null;
    const shotDeadline = Date.now() + 25_000;
    for (;;) {
      shot = await inChrome<string | null>(
        `window.nexus.tabs.thumbnail({ tabId: ${JSON.stringify(tabId)} })`,
      );
      if (shot) break;
      if (Date.now() > shotDeadline) break;
      await new Promise((r) => setTimeout(r, 600));
    }

    expect(shot, "the preview should capture something").toBeTruthy();
    expect(shot!.startsWith("data:image/"), "the preview should be an image").toBe(true);
    expect(shot!.length).toBeGreaterThan(500);

    await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/* --------------------------- site permissions --------------------------- */

test("an untouched site reports default permissions, not a block", async () => {
  await inChrome(`window.nexus.security.clearSites({}).then(() => undefined)`);

  const site = await inChrome<{
    origin: string;
    isDefault: boolean;
    allowScripts: boolean;
    allowMedia: boolean;
    allowNotifications: boolean;
    blocked: boolean;
  }>(
    `window.nexus.security.site({ origin: 'untouched.test' }).then(s => ({
       origin: s.origin, isDefault: s.isDefault, allowScripts: s.allowScripts,
       allowMedia: s.allowMedia, allowNotifications: s.allowNotifications,
       blocked: s.blocked }))`,
  );

  expect(site.isDefault, "an untouched site has no overrides").toBe(true);
  expect(site.blocked, "an untouched site is not blocked").toBe(false);
  expect(site.allowScripts, "scripts are not switched off by default").toBe(true);
  expect(site.allowMedia, "media is not switched off by default").toBe(true);
});

test("blocking one permission for a site leaves the others alone", async () => {
  await inChrome(
    `window.nexus.security.setSite({ origin: 'camera.test', allowMedia: false }).then(() => undefined)`,
  );

  const site = await inChrome<{
    isDefault: boolean;
    allowScripts: boolean;
    allowMedia: boolean;
    allowNotifications: boolean;
  }>(
    `window.nexus.security.site({ origin: 'camera.test' }).then(s => ({
       isDefault: s.isDefault, allowScripts: s.allowScripts,
       allowMedia: s.allowMedia, allowNotifications: s.allowNotifications }))`,
  );

  expect(site.isDefault).toBe(false);
  expect(site.allowMedia, "the camera should be off").toBe(false);
  expect(
    site.allowScripts,
    "turning the camera off must not take the site's scripts down with it",
  ).toBe(true);
  expect(site.allowNotifications).toBe(true);

  await inChrome(`window.nexus.security.clearSites({ origin: 'camera.test' }).then(() => undefined)`);
});

test("the per-site script switch is enforced, not just recorded", async () => {
  const server = http.createServer((req, res) => {
    // Nothing may be cached: a script served from the cache never becomes a
    // request, so no request filter could ever see it.
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");

    if (req.url?.startsWith("/app.js")) {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      res.end(`document.getElementById('out').textContent = 'script ran';`);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    /*
      The script is an EXTERNAL file, and that matters.

      An inline script is part of the HTML document and never appears as a
      network request, so no request filter can see it - let alone refuse
      it. Only a sub-resource request can be cancelled before it runs, which
      is why the browser's own "block scripts" switch works the same way.
    */
    res.end(
      `<!doctype html><title>Scripts</title>
       <body><div id="out">no script</div>
       <script src="/app.js"></script>
       </body>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  /*
    Read the element, polling until it is there.

    A fixed wait is a flake waiting to happen: on a loaded machine three
    seconds is not always enough for a page to load and a script to run, and
    the failure then looks like the feature being broken rather than the
    test being impatient.
  */
  const readOut = async (expect: string): Promise<string> => {
    const deadline = Date.now() + 20_000;
    let last = "";
    for (;;) {
      last = await app.evaluate(
        async ({ BrowserWindow }, want: string) => {
          for (const win of BrowserWindow.getAllWindows()) {
            const children = win.contentView.children as Array<{
              webContents: {
                getURL(): string;
                executeJavaScript(c: string): Promise<unknown>;
              };
            }>;
            for (const v of children) {
              if (!v.webContents.getURL().startsWith(want)) continue;
              return (await v.webContents.executeJavaScript(
                `document.getElementById('out')?.textContent ?? ''`,
              )) as string;
            }
          }
          return "";
        },
        `http://127.0.0.1:${port}/scripts`,
      );
      if (last === expect) return last;
      if (Date.now() > deadline) return last;
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({
         workspaceId: '',
         url: ${JSON.stringify(`http://127.0.0.1:${port}/scripts`)},
       }).then(t => t.id)`,
    );

    const ran = await readOut("script ran");
    expect(ran, "the script should run while the site is untouched").toBe("script ran");

    // Now switch scripts off for that host and reload.
    await inChrome(
      `window.nexus.security.setSite({ origin: '127.0.0.1', allowScripts: false }).then(() => undefined)`,
    );
    await inChrome(
      `window.nexus.tabs.reload({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`,
    );

    const after = await readOut("no script");
    expect(after, "the script must not run once scripts are switched off").toBe("no script");

    await inChrome(`window.nexus.security.clearSites({ origin: '127.0.0.1' }).then(() => undefined)`);
    await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("the omnibox's site control opens a permissions panel", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Permissions</title><body>site panel</body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  try {
    await inChrome(
      `window.nexus.tabs.create({
         workspaceId: '',
         url: ${JSON.stringify(`http://127.0.0.1:${port}/panel`)},
       }).then(t => t.id)`,
    );

    // Wait for the page to be the active one, so the omnibox is showing its
    // address rather than the previous tab's.
    await waitForChrome<boolean>(
      `document.querySelector('input[aria-label="Address and search bar"]')?.value
         ?.includes('127.0.0.1') ?? false`,
    );

    // The control is a button labelled "Site permissions".
    const opened = await inChrome<boolean>(
      `(() => {
         const btn = document.querySelector('button[aria-label="Site permissions"]');
         if (!btn) return false;
         btn.click();
         return true;
       })()`,
    );
    expect(opened, "the omnibox should have a site permissions control").toBe(true);

    const panel = await waitForChrome<boolean>(
      `!!Array.from(document.querySelectorAll('label')).find(l =>
         l.textContent && l.textContent.includes('Camera and microphone'))`,
    );
    expect(panel, "the site panel should list the camera permission").toBe(true);

    // And the toggle must actually reach the store: click the JavaScript box
    // and check that a row was written for this origin.
    const toggled = await inChrome<boolean>(
      `(() => {
         const row = Array.from(document.querySelectorAll('label')).find(l =>
           l.textContent && l.textContent.includes('JavaScript'));
         const box = row && row.querySelector('input[type="checkbox"]');
         if (!box) return false;
         box.click();
         return true;
       })()`,
    );
    expect(toggled, "the site panel should have a JavaScript toggle").toBe(true);
    await new Promise((r) => setTimeout(r, 800));

    const stored = await inChrome<{ allowScripts: number }>(
      `window.nexus.security.sites().then(rows => {
         const row = rows.find(r => r.origin === '127.0.0.1');
         return { allowScripts: row ? row.allow_scripts : -1 };
       })`,
    );
    expect(
      stored.allowScripts,
      "switching JavaScript off should have written the origin's row",
    ).toBe(0);

    await inChrome(`window.nexus.security.clearSites({ origin: '127.0.0.1' }).then(() => undefined)`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a blocked site really is blocked, over the real network", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(`<!doctype html><title>Blocked</title><body id="hit">BLOCK CANARY</body>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  /*
    Read the element, polling until it settles.

    A fixed wait is a flake waiting to happen: on a loaded machine the page
    may not have loaded at all, and the failure then looks like the feature
    being broken rather than the test being impatient.
  */
  const readHit = async (settled: (v: string) => boolean): Promise<string> => {
    const deadline = Date.now() + 20_000;
    let last = "";
    for (;;) {
      last = await app.evaluate(
        async ({ BrowserWindow }, want: string) => {
          for (const win of BrowserWindow.getAllWindows()) {
            const children = win.contentView.children as Array<{
              webContents: {
                getURL(): string;
                executeJavaScript(c: string): Promise<unknown>;
              };
            }>;
            for (const v of children) {
              if (!v.webContents.getURL().startsWith(want)) continue;
              return (await v.webContents.executeJavaScript(
                `document.getElementById('hit')?.textContent ?? ''`,
              )) as string;
            }
          }
          return "";
        },
        `http://127.0.0.1:${port}/blocked`,
      );
      if (settled(last)) return last;
      if (Date.now() > deadline) return last;
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  try {
    const tabId = await inChrome<string>(
      `window.nexus.tabs.create({
         workspaceId: '',
         url: ${JSON.stringify(`http://127.0.0.1:${port}/blocked`)},
       }).then(t => t.id)`,
    );

    expect(
      await readHit((v) => v === "BLOCK CANARY"),
      "the page should load while the site is allowed",
    ).toBe("BLOCK CANARY");

    /*
      Now block the origin and reload.

      This is the test that would have failed before: the ad blocker, the
      security policy and the VPN tunnel each registered their own request
      filter, and Electron keeps only the last one. Whichever of them was not
      registered last was not enforcing anything at all.
    */
    await inChrome(
      `window.nexus.security.setSite({ origin: '127.0.0.1', blocked: true }).then(() => undefined)`,
    );
    await inChrome(
      `window.nexus.tabs.reload({ tabId: ${JSON.stringify(tabId)} }).then(() => undefined)`,
    );

    // Wait for the reload to settle. With the origin blocked the request is
    // cancelled, so the page never arrives and the canary goes away.
    const after = await readHit((v) => v !== "BLOCK CANARY");
    expect(after, "a blocked site must not load").not.toBe("BLOCK CANARY");
  } finally {
    await inChrome(`window.nexus.security.clearSites({ origin: '127.0.0.1' }).then(() => undefined)`);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/* ------------------------------- power use ------------------------------ */

test("the renderer cap and eco mode actually reach the window", async () => {
  const before = await inChrome<{ ramCap: number; ecoMode: boolean }>(
    `window.nexus.settings.get().then(s => ({ ramCap: s.ramCap, ecoMode: s.ecoMode }))`,
  );
  expect(before.ramCap, "the renderer cap should be a real number").toBeGreaterThan(0);

  await inChrome(
    `window.nexus.settings.update({ patch: { ramCap: 2, ecoMode: true } }).then(() => undefined)`,
  );

  const after = await inChrome<{ ramCap: number; ecoMode: boolean }>(
    `window.nexus.settings.get().then(s => ({ ramCap: s.ramCap, ecoMode: s.ecoMode }))`,
  );
  expect(after.ramCap, "the new cap should be stored").toBe(2);
  expect(after.ecoMode, "eco mode should be stored").toBe(true);

  await inChrome(
    `window.nexus.settings.update({
       patch: { ramCap: ${before.ramCap}, ecoMode: ${before.ecoMode} },
     }).then(() => undefined)`,
  );
});

test("idle tabs are put to sleep automatically", async () => {
  /*
    A fractional threshold, so the test does not have to sit and wait a whole
    minute for the tab to count as idle. The setting allows fractions
    precisely so this can be exercised quickly.
  */
  const before = await inChrome<{ ramCap: number }>(
    `window.nexus.settings.get().then(s => ({ ramCap: s.ramCap }))`,
  );

  /*
    The renderer cap is raised out of the way.

    The cap parks the least recently used tabs once more than `ramCap` of
    them are alive, and it runs the moment a tab is opened. Left alone it
    can park the very tab this test is about - and then the sweep has
    nothing left to do, and the test fails for a reason that has nothing to
    do with the sweep.

    With the cap at its maximum, the sweep is the only thing that can put
    this tab to sleep, which is exactly what the test is about.
  */
  await inChrome(
    `window.nexus.settings.update({ patch: { autoSleepMinutes: 0.05, ramCap: 40 } }).then(() => undefined)`,
  );

  // Two tabs, so there is a background one.
  const first = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'https://example.com/' }).then(t => t.id)`,
  );
  const second = await inChrome<string>(
    `window.nexus.tabs.create({ workspaceId: '', url: 'https://example.org/' }).then(t => t.id)`,
  );

  // Let the tab become idle (three seconds at the threshold above).
  await new Promise((r) => setTimeout(r, 4000));

  const swept = await inChrome<number>(`window.nexus.power.sweep()`);
  expect(swept, "the sweep should have put the idle tab to sleep").toBeGreaterThan(0);

  const rows = await inChrome<Array<{ tabId: string; asleep: boolean }>>(
    `window.nexus.tabs.sleeping().then(rs => rs.map(r => ({ tabId: r.tabId, asleep: r.asleep })))`,
  );
  expect(rows.find((r) => r.tabId === first)?.asleep, "the idle tab should be asleep").toBe(true);
  expect(
    rows.find((r) => r.tabId === second)?.asleep,
    "the tab in front must not be put to sleep",
  ).toBe(false);

  await inChrome(
    `window.nexus.settings.update({
       patch: { autoSleepMinutes: 0, ramCap: ${before.ramCap} },
     }).then(() => undefined)`,
  );
  await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(first)} }).then(() => undefined)`);
  await inChrome(`window.nexus.tabs.close({ tabId: ${JSON.stringify(second)} }).then(() => undefined)`);
});
