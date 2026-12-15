import { app, type WebContentsView } from "electron";
import { registerIpc } from "../ipc-registry";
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