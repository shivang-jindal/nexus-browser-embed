import { app, BrowserWindow, dialog, type WebContentsView } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { registerIpc } from "../ipc-registry";
import {
  collectCssAudit,
  combinedCssText,
  prepareSourceText,
  summarizeCssAudit,
} from "../services/css-audit";
import { collectPerf, summarizePerf } from "../services/perf-audit";
import { collectStorage, summarizeStorage } from "../services/storage-audit";
import { controllerFor } from "../browser/window-manager";
import { getSettings, saveSettings } from "../bootstrap";
import {
  applyDevToolsPolicy,
  installApplicationMenu,
  verifyIntegrity,
  isDev,
} from "../services/hardening";

/**
 * The browser's own developer tools.
 *
 * DevTools are a capability, so they are exposed as an explicit, gated feature
 * rather than something a user stumbles into with a stray keypress - and
 * rather than something quietly removed. A browser you cannot inspect is a
 * browser you cannot support.
 *
 * The gate is: `app.isPackaged === false` OR `settings.devToolsEnabled`. The
 * policy is re-applied whenever the setting changes, so flipping it takes
 * effect without a restart.
 */

let lastIntegrity = verifyIntegrity();

/**
 * Which webContents we last asked to open devtools on.
 *
 * `openDevTools()` is asynchronous, so `isDevToolsOpened()` still reports false
 * immediately after the call. Toggling off that query would open a second
 * inspector on a double shortcut press instead of closing the first - so the
 * last requested state is tracked instead of polled.
 */
const requested = new Map<number, boolean>();

function mark(wc: Electron.WebContents, open: boolean): void {
  requested.set(wc.id, open);
}

function isOpen(wc: Electron.WebContents): boolean {
  // Trust our own record when we have one, fall back to the real query.
  const want = requested.get(wc.id);
  if (want !== undefined) return want;
  return wc.isDevToolsOpened();
}

/** Refresh the cache when the user closes the window by hand. */
function track(wc: Electron.WebContents): void {
  wc.on("devtools-closed", () => mark(wc, false));
}

/** Refresh the cached integrity result. Called at boot and after builds. */
export function refreshIntegrity(): void {
  lastIntegrity = verifyIntegrity();
}

function allowed(): boolean {
  return isDev || getSettings().devToolsEnabled;
}

/**
 * Resolve which webContents to inspect.
 *
 * `null` means the chrome shell itself, which is what you want when debugging
 * the browser's own UI. A tab id targets that page.
 */
function targetOf(
  event: Electron.IpcMainInvokeEvent,
  tabId: string | null,
): Electron.WebContents | null {
  const ctl = controllerFor(event.sender.id);
  if (!ctl) return null;

  if (!tabId) return ctl.chrome.webContents;

  const view = ctl.getTab(tabId)?.view as WebContentsView | undefined;
  return view?.webContents ?? null;
}

export function registerDevToolsHandlers(): void {
  registerIpc("devtools:state", (event) => {
    const wc = targetOf(event, null);
    return {
      allowed: allowed(),
      open: wc ? isOpen(wc) : false,
      integrityOk: lastIntegrity.ok,
      integrityChecked: lastIntegrity.checked,
      integrityDetail: [
        ...lastIntegrity.mismatched.map((f) => `modified: ${f}`),
        ...lastIntegrity.missing.map((f) => `missing: ${f}`),
      ],
    };
  });

  registerIpc("devtools:open", (event, input) => {
    if (!allowed()) {
      return {
        opened: false,
        reason:
          "Developer tools are disabled. Enable them in Settings → Security → Developer.",
      };
    }
    const wc = targetOf(event, input.tabId);
    if (!wc) return { opened: false, reason: "No target to inspect" };

    try {
      // Detach first: a devtools window opened for a view that is about to be
      // parked would follow the wrong renderer.
      track(wc);
      wc.openDevTools({ mode: "detach" });
      mark(wc, true);
      return { opened: true, reason: null };
    } catch (err) {
      return { opened: false, reason: String(err) };
    }
  });

  registerIpc("devtools:close", (event) => {
    try {
      const wc = targetOf(event, null);
      wc?.closeDevTools();
      if (wc) mark(wc, false);
    } catch {
      /* nothing was open */
    }
  });

  /**
   * The webContents of one WEB tab, for the css page and exports.
   *
   * Internal pages are refused by name: `nexus://css` runs inside a tab
   * view, so "the active tab" from here is the audit page itself. The
   * renderer passes an explicit website tab id; anything else is a clear
   * error, not a silent audit of Nexus's own chrome.
   */
  function webTabOf(event: Electron.IpcMainInvokeEvent, tabId: string): Electron.WebContents {
    const ctl = controllerFor(event.sender.id);
    const view = ctl?.getTab(tabId)?.view as WebContentsView | undefined;
    const wc = view?.webContents ?? null;
    if (!wc) throw new Error("That tab is not loaded. Open the website, then try again.");
    const url = wc.getURL();
    if (url.startsWith("nexus://") || url === "about:blank") {
      throw new Error("Choose a website tab to audit — internal Nexus pages have no page CSS to measure.");
    }
    return wc;
  }

  /** Save-dialog + write shared by the page exports. */
  async function saveTextFile(
    event: Electron.IpcMainInvokeEvent,
    label: string,
    filename: string,
    contents: string,
  ): Promise<{ saved: boolean; path: string | null }> {
    const extension = path.extname(filename).slice(1) || "txt";
    const win =
      BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getAllWindows()[0];
    const options: Electron.SaveDialogOptions = {
      title: label,
      defaultPath: path.join(app.getPath("downloads"), filename),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    };
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { saved: false, path: null };
    await fs.writeFile(result.filePath, contents, "utf8");
    return { saved: true, path: result.filePath };
  }

  registerIpc("devtools:cssAudit", async (event, input) => {
    const wc = webTabOf(event, input.tabId);
    const collected = await collectCssAudit(wc);
    if (!collected) {
      throw new Error("Could not read that page's stylesheets. It may still be loading.");
    }
    return summarizeCssAudit(collected);
  });

  /** Rendered HTML of a page via isolated world (pageHTML() is missing from this Electron's types). */
  async function renderedHtml(wc: Electron.WebContents): Promise<string> {
    const raw = (await wc.executeJavaScriptInIsolatedWorld(
      9912,
      [{ code: `(() => "<!doctype html>\\n" + document.documentElement.outerHTML)()` }],
      false,
    )) as string;
    return raw;
  }

  registerIpc("devtools:perf", async (event, input) => {
    const wc = webTabOf(event, input.tabId);
    const collected = await collectPerf(wc);
    if (!collected) {
      throw new Error("Could not read that page's performance data. It may still be loading.");
    }
    return summarizePerf(collected);
  });

  registerIpc("devtools:storage", async (event, input) => {
    const wc = webTabOf(event, input.tabId);
    const collected = await collectStorage(wc);
    if (!collected) {
      throw new Error("Could not read that page's storage. It may still be loading.");
    }
    return summarizeStorage(collected);
  });

  registerIpc("devtools:pageSource", async (event, input) => {
    const wc = webTabOf(event, input.tabId);
    let html: string;
    try {
      html = await renderedHtml(wc);
    } catch {
      throw new Error("Could not read that page's HTML. It may still be loading.");
    }
    const prepared = prepareSourceText(html);
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      source: prepared.text,
      truncated: prepared.truncated,
      totalBytes: prepared.totalBytes,
      lineCount: prepared.lineCount,
    };
  });

  registerIpc("devtools:exportPage", async (event, input) => {
    const wc = webTabOf(event, input.tabId);
    let contents: string;
    let extension: string;
    let label: string;
    if (input.kind === "html") {
      contents = await renderedHtml(wc);
      extension = "html";
      label = "Save page HTML";
    } else {
      const collected = await collectCssAudit(wc);
      if (!collected) throw new Error("Could not read that page's stylesheets to export them.");
      contents = combinedCssText(collected);
      extension = "css";
      label = "Save page CSS";
    }
    const host = (() => {
      try {
        return new URL(wc.getURL()).hostname.replace(/[^\w.-]/g, "-") || "page";
      } catch {
        return "page";
      }
    })();
    return saveTextFile(event, label, `${host}.${extension}`, contents);
  });

  registerIpc("devtools:exportCssSheet", async (event, input) => {
    const wc = webTabOf(event, input.tabId);
    const collected = await collectCssAudit(wc);
    if (!collected) throw new Error("Could not read that page's stylesheets to export one.");
    const sheet = collected.sheets[input.sheetIndex];
    if (!sheet) {
      throw new Error("That stylesheet is no longer on the page — run the audit again.");
    }
    const base = sheet.href
      ? (sheet.href.split("/").pop() || "stylesheet").replace(/[^\w.-]/g, "-")
      : `stylesheet-${input.sheetIndex + 1}`;
    const filename = base.endsWith(".css") ? base : `${base}.css`;
    return saveTextFile(event, "Save stylesheet", filename, sheet.cssText);
  });

  registerIpc("devtools:toggle", (event, input) => {
    if (!allowed()) {
      return {
        opened: false,
        reason:
          "Developer tools are disabled. Enable them in Settings → Security → Developer.",
      };
    }
    const wc = targetOf(event, input.tabId);
    if (!wc) return { opened: false, reason: "No target to inspect" };

    try {
      if (isOpen(wc)) {
        wc.closeDevTools();
        mark(wc, false);
        return { opened: false, reason: null };
      }
      track(wc);
      wc.openDevTools({ mode: "detach" });
      mark(wc, true);
      return { opened: true, reason: null };
    } catch (err) {
      return { opened: false, reason: String(err) };
    }
  });
}

/**
 * Re-apply the DevTools gate after a settings change.
 *
 * Called from the settings:update handler so enabling the switch opens the
 * door immediately, and disabling it closes any inspector already open.
 */
export function syncDevToolsPolicy(): void {
  const on = allowed();
  applyDevToolsPolicy(on);
  installApplicationMenu(on);
  if (app.isPackaged) {
    // Reflect the current state in the stored settings so the UI and the
    // runtime can never disagree about whether the gate is open.
    const s = getSettings();
    if (s.devToolsEnabled !== on) saveSettings({ ...s, devToolsEnabled: on });
  }
}

export { lastIntegrity };