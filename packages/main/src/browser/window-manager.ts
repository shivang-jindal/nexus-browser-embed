import { BrowserWindow, app, screen } from "electron";
import { randomId } from "@nexus/shared/utils/id";
import { NexusWindow, sessionForProfile, type NexusWindow as NexusWindowType } from "./window-controller";
import { attachToSession } from "../services/adblock";
import { emit, registerChromeTarget, forgetChromeTarget } from "../ipc-registry";
import { distRenderer, brandIconPath } from "../paths";
import { recordVisit } from "../handlers/data";
import { saveSession, type SavedWindow } from "../services/session";
import { getSettings } from "../bootstrap";
import { newTabTarget } from "../services/new-tab";

const controllers = new Map<number, NexusWindowType>();

/**
 * True once the app is quitting.
 *
 * This exists because of a subtle but destructive interaction. The rule "a
 * window the user closed is a window they did not want, so do not restore it"
 * is right for a window closed on its own - and completely wrong when the app
 * is quitting, because then EVERY window closes as a side effect. Without this
 * flag the session was saved once per closing window, ending with an empty
 * session, and nothing was ever restored.
 *
 * `before-quit` fires BEFORE the windows close, so the flag is set in time and
 * the authoritative save can happen while the windows are still alive.
 */
let appQuitting = false;

export function markAppQuitting(): void {
  appQuitting = true;
}

export function getController(windowId: number): NexusWindowType | undefined {
  return controllers.get(windowId);
}

export function controllerFor(webContentsId: number): NexusWindowType | undefined {
  for (const ctl of controllers.values()) {
    const active = ctl.getActiveTab();
    if (active?.view?.webContents.id === webContentsId) return ctl;
    for (const tab of ctl.listTabs()) {
      const rt = ctl.getTab(tab.id);
      if (rt?.view?.webContents.id === webContentsId) return ctl;
    }
    if (ctl.chrome.webContents.id === webContentsId) return ctl;
  }
  return undefined;
}

export function allControllers(): NexusWindowType[] {
  return [...controllers.values()];
}

export type CreateWindowOptions = {
  workspaceId: string;
  profileId: string;
  bounds?: { x?: number; y?: number; width?: number; height?: number };
  urls?: string[];
};

export function createNexusWindow(opts: CreateWindowOptions): NexusWindowType {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;

  const width = Math.min(opts.bounds?.width ?? 1440, area.width);
  const height = Math.min(opts.bounds?.height ?? 900, area.height);

  const win = new BrowserWindow({
    width,
    height,
    x: opts.bounds?.x ?? Math.round((area.width - width) / 2),
    y: opts.bounds?.y ?? Math.round((area.height - height) / 2),
    minWidth: 720,
    minHeight: 480,
    show: false,
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#030604",
    title: "Nexus",
    /*
      The window icon.

      On Windows the taskbar icon comes from the installer's exe icon, but
      a window still needs one for the places the exe does not cover - a
      pinned shortcut, a taskbar preview, a virtual desktop.
    */
    icon: brandIconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // The chrome has text fields too, and the setting is the user's.
      spellcheck: getSettings().spellcheck,
    },
  });

  // Blocking is per-profile session, so each profile gets its own hook.
  attachToSession(sessionForProfile(opts.profileId));

  const ctl = new NexusWindow(win, opts.workspaceId, opts.profileId, {
    // Every tab state change flows straight to the chrome view for this window.
    onUpdate: (tab, target) => {
      emit("tabs:onUpdated", tab, target.id);
    },
    // Record the visit once the navigation has settled.
    onVisit: (url, title, profileId) => {
      recordVisit(url, title, profileId);
    },
  });
  controllers.set(win.id, ctl);

  /*
    Apply the power settings to the new window straight away.

    Without this a window opened while "eco mode" was on would start with the
    default renderer budget and only tighten it the next time the settings
    changed - which could be never.
  */
  try {
    const { applyPowerSettings } =
      require("../services/power") as typeof import("../services/power");
    applyPowerSettings();
  } catch (err) {
    console.warn("[power] could not apply settings to the new window:", err);
  }

  // Push events are addressed to the chrome view, not the window, so the
  // registry needs to know which WebContents actually renders the UI.
  registerChromeTarget(win.id, ctl.chrome.webContents);

  const urls = opts.urls?.length ? opts.urls : [newTabTarget()];
  for (const url of urls) {
    ctl.createTab({ url, active: false });
  }
  ctl.activateTab(ctl.listTabs()[0]!.id);

  void loadChrome(ctl, win);

  win.once("ready-to-show", () => {
    win.show();
    if (app.isPackaged) win.moveTop();
  });

  /*
    Lay the views out again when the window changes size.

    Coalesced to one layout per frame. Dragging a window edge fires `resize`
    dozens of times a second, and each one used to walk every tab and set
    bounds on every view - so the cost of a drag scaled with the number of
    open tabs, and the browser felt like it was fighting the mouse.
  */
  let layoutQueued = false;
  const onResize = () => {
    if (layoutQueued) return;
    layoutQueued = true;
    setImmediate(() => {
      layoutQueued = false;
      try {
        ctl.applyLayout();
      } catch (err) {
        console.warn("[layout] could not lay out the views:", err);
      }
    });
  };
  win.on("resize", onResize);
  win.on("maximize", onResize);
  win.on("unmaximize", onResize);
  win.on("restore", onResize);
  win.on("enter-full-screen", onResize);
  win.on("leave-full-screen", onResize);

  /*
   * Announce focus changes.
   *
   * The window manager lists every window and marks the focused one, so it has
   * to know when focus moves - including when it moves to another window of
   * this app, which no other event would report.
   */
  win.on("focus", () => {
    try {
      emit("windows:onFocus", { windowId: win.id });
    } catch {
      /* a focus notification must never break the window */
    }
  });
  win.on("blur", () => {
    try {
      emit("windows:onFocus", { windowId: -1 });
    } catch {
      /* as above */
    }
  });

  // `closed` fires after the window's webContents may already be torn down,
  // so disposal has to be defensive (see NexusWindow.dispose).
  win.on("closed", () => {
    controllers.delete(win.id);
    forgetChromeTarget(win.id);
    try {
      ctl.dispose();
    } catch {
      /* nothing left to clean up */
    }

    /*
     * Save what is left of the session. The window that just closed is
     * deliberately NOT part of it: a window the user closed on its own is a
     * window they did not want, so restoring it would undo their action.
     *
     * Unless the app is quitting - see `appQuitting` for why that matters.
     */
    if (!appQuitting) saveSession(snapshotSession());
  });

  return ctl;
}

/**
 * Snapshot every open window for the session file.
 *
 * A window with no tabs is skipped: it carries no information worth restoring,
 * and an empty one would open as a blank shell.
 */
export function snapshotSession(): SavedWindow[] {
  const out: SavedWindow[] = [];

  for (const ctl of controllers.values()) {
    const urls = ctl
      .listTabs()
      .map((t) => t.url)
      .filter((u) => !!u);
    if (urls.length === 0) continue;

    let bounds: SavedWindow["bounds"];
    try {
      if (!ctl.win.isDestroyed()) {
        const b = ctl.win.getBounds();
        bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
    } catch {
      /* a destroyed window has no bounds worth keeping */
    }

    out.push({ workspaceId: ctl.workspaceId, urls, ...(bounds ? { bounds } : {}) });
  }

  return out;
}

/**
 * Where the chrome shell is loaded from.
 *
 * Opt-in via NEXUS_DEV_SERVER=1, and only when the dev server actually answers.
 *
 * This used to be "not packaged means use Vite, and hope the request fails if
 * it is not there". Hoping is the problem: `loadURL` against a refused http://
 * URL does not reliably reject - it resolves onto an error page - so the window
 * came up blank roughly half the time and the whole thing looked like a random
 * intermittent failure.
 *
 * Probing first makes the answer the same every run, and keeps the chrome and
 * the internal pages in agreement about which renderer is in use. Serving the
 * chrome from Vite while the pages come from dist would give a shell and a
 * UI that do not match.
 */
async function chromeEntry(): Promise<string> {
  const path = require("node:path") as typeof import("node:path");
  const distIndex = path.resolve(distRenderer(), "index.html");
  const fileUrl = `file://${distIndex.replace(/\\/g, "/")}`;

  if (app.isPackaged || process.env.NEXUS_DEV_SERVER !== "1") return fileUrl;

  const { net } = require("electron") as typeof import("electron");
  try {
    // net.fetch resolves with an error Response rather than rejecting, so the
    // status has to be read.
    const res = await net.fetch("http://localhost:5173/", { method: "GET" });
    if (res.ok) return "http://localhost:5173/";
  } catch {
    /* unreachable */
  }

  console.warn("[chrome] NEXUS_DEV_SERVER=1 but no dev server on 5173; using the built bundle");
  return fileUrl;
}

/** Load the chrome bundle from whichever source resolved above. */
async function loadChrome(ctl: NexusWindowType, win: BrowserWindow): Promise<void> {
  const wc = ctl.chrome.webContents;

  // The window itself needs a document before its first paint, or the frame
  // shows nothing while the real page is still loading.
  await win.loadURL(
    `data:text/html,${encodeURIComponent("<!doctype html><title>Nexus</title>")}`,
  ).catch(() => {});

  const entry = await chromeEntry();
  await wc.loadURL(entry).catch((err: unknown) => {
    // Only reachable if the built bundle is genuinely missing, which is a real
    // problem worth saying out loud rather than a blank window.
    console.error("[chrome] failed to load", entry, err);
  });
}

export function focusWindow(windowId: number): void {
  const win = BrowserWindow.fromId(windowId);
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
}

export function newWorkspaceId(): string {
  return randomId("ws");
}
