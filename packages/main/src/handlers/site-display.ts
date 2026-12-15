import { registerIpc } from "../ipc-registry";
import { controllerFor } from "../browser/window-manager";
import {
  clampZoom,
  clearSiteDisplay,
  getSiteDisplay,
  hostOf,
  listSiteDisplay,
  nextZoom,
  setSiteDesktop,
  setSiteZoom,
} from "../services/site-display";
import { app } from "electron";
import type { WebContents } from "electron";

/**
 * Per-site display preferences, and the task manager.
 *
 * ZOOM
 * ----
 * Remembered per HOST and applied on every navigation, so a site that is
 * always too small stays zoomed in when you come back to it next week.
 *
 * The zoom is applied to the WebContentsView rather than to the window, so
 * the chrome around it does not scale - the same thing Chrome does, and the
 * reason a zoomed page does not drag the tab strip with it.
 *
 * DESKTOP SITE
 * ------------
 * Some sites ship a mobile layout to a narrow window and never offer the
 * desktop one. Asking a site for the desktop layout removes the "Mobile"
 * token from its user agent and tells it the viewport is a wide one.
 *
 * TASK MANAGER
 * ------------
 * Chrome's Shift+Esc. A tab IS a renderer process, so the two can be put
 * side by side honestly, which is the only way a task manager earns its
 * place.
 */

type Controller = NonNullable<ReturnType<typeof controllerFor>>;

/**
 * Every open controller, by window id.
 *
 * The window manager owns that map; this is a thin read of it so the task
 * manager can attribute a renderer process to a tab, and so a preference
 * can be applied to every tab already showing a host.
 */
function controllersById(): Record<number, Controller> {
  const { allControllers } =
    require("../browser/window-manager") as typeof import("../browser/window-manager");
  const out: Record<number, Controller> = {};
  for (const ctl of allControllers()) out[ctl.win.id] = ctl;
  return out;
}

/**
 * The user agent each page started with.
 *
 * Electron's `getUserAgent()` returns the CURRENT one, which is the one we
 * may have changed, so restoring it needs the original kept somewhere. A
 * WeakMap keyed by the webContents means it is forgotten with the page.
 */
const originalAgents = new WeakMap<WebContents, string>();

function originalUserAgent(wc: WebContents): string {
  let ua = originalAgents.get(wc);
  if (!ua) {
    ua = wc.getUserAgent();
    originalAgents.set(wc, ua);
  }
  return ua;
}

/**
 * The desktop layout currently applied to a page.
 *
 * It is tracked so the layout is only ever CHANGED when the stored
 * preference changes. Re-applying it on every navigation resets the user
 * agent mid-load, which makes Chromium restart the request - and a page that
 * never finishes loading is a far worse bug than a stale layout.
 */
const appliedDesktop = new WeakMap<WebContents, boolean>();

/**
 * Ask a site for the desktop layout, or give it back its own.
 *
 * The user agent loses its "Mobile" token and the viewport is told it is
 * wide, which is what a desktop site does differently.
 */
export function applyDesktopLayout(wc: WebContents, desktop: boolean): void {
  /*
    "Never applied" counts as "not desktop", so the first navigation of a
    page that has no preference does not touch the user agent at all.
  */
  const current = appliedDesktop.get(wc) ?? false;
  if (current === desktop) return;
  try {
    if (desktop) {
      const ua = originalUserAgent(wc);
      // Chromium's own desktop UA, minus the "Mobile" token.
      const desktopUa = ua
        .replace(/Mobile(\/\S+)?/g, "")
        .replace(/\s+/g, " ")
        .trim();
      wc.setUserAgent(desktopUa);
      // A wide viewport, so the page lays itself out as it would on a
      // desktop rather than scaling a phone layout up.
      wc.enableDeviceEmulation({
        screenPosition: "desktop",
        screenSize: { width: 1920, height: 1080 },
        viewSize: { width: 1920, height: 1080 },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 0,
        scale: 1,
      });
    } else {
      wc.setUserAgent(originalUserAgent(wc));
      wc.disableDeviceEmulation();
    }
    appliedDesktop.set(wc, desktop);
  } catch {
    /* the view may be gone */
  }
}

/**
 * Apply a site's stored preferences to a page that has just loaded.
 *
 * Called on every navigation, because a page can change its own host and
 * the preferences belong to the host, not to the page.
 */
export function applySiteDisplay(wc: WebContents, url?: string): void {
  const host = hostOf(url ?? wc.getURL());
  if (!host) return;

  const display = getSiteDisplay(host);

  if (display.zoom !== 1) {
    try {
      // Only if it is different, for the same reason as above: setting the
      // zoom on a page that is already at it is a wasted repaint.
      if (Math.abs(wc.getZoomFactor() - display.zoom) > 0.001) {
        wc.setZoomFactor(display.zoom);
      }
    } catch {
      /* the view may be gone */
    }
  }

  applyDesktopLayout(wc, display.desktop);
}

/** Every tab currently showing a host. */
function tabsShowing(host: string): WebContents[] {
  const out: WebContents[] = [];
  for (const ctl of Object.values(controllersById())) {
    for (const tab of ctl.listTabs()) {
      const rt = ctl.getTab(tab.id);
      if (!rt?.view) continue;
      if ((hostOf(rt.tab.url) ?? "") !== host) continue;
      out.push(rt.view.webContents);
    }
  }
  return out;
}

export function registerSiteDisplayHandlers(): void {
  /* ------------------------------ preferences ----------------------------- */

  registerIpc("site:setZoom", (_e, input) => {
    const host = input.host.trim().toLowerCase();
    if (!host) return { origin: "", zoom: 1, desktop: false };
    return setSiteZoom(host, input.zoom);
  });

  registerIpc("site:setDesktop", (_e, input) => {
    const host = input.host.trim().toLowerCase();
    if (!host) return { origin: "", zoom: 1, desktop: false };
    const saved = setSiteDesktop(host, input.desktop);

    // Apply it to every tab already showing this host, not just the next
    // one to navigate.
    for (const wc of tabsShowing(host)) {
      applyDesktopLayout(wc, input.desktop);
    }
    return saved;
  });

  registerIpc("site:listDisplay", () => listSiteDisplay());

  registerIpc("site:clearDisplay", (_e, input) => {
    clearSiteDisplay(input.host);
    if (!input.host) return;
    // Put every tab showing that host back to the browser's own size.
    for (const wc of tabsShowing(input.host)) {
      try {
        wc.setZoomFactor(1);
      } catch {
        /* the view may be gone */
      }
    }
  });

  /**
   * The host a tab is on.
   *
   * It reads the TAB's record of the address, not the webContents' own.
   *
   * Those differ while a page is loading: the tab knows where it is going
   * the moment the navigation starts, while the webContents only reports
   * the new address once the page commits. Using the webContents here would
   * mean a zoom applied to a loading page had no host to attach to, and
   * silently did nothing.
   */
  const hostOfTab = (ctl: Controller | undefined, tabId: string): string =>
    hostOf(ctl?.getTab(tabId)?.tab.url ?? "") ?? "";

  /* --------------------------------- zoom -------------------------------- */

  /**
   * The zoom in force for a tab, with the host it belongs to.
   *
   * The host is what the zoom is remembered against, so it comes back with
   * the number: a caller that wants to change the zoom needs to know which
   * site's memory to write to.
   */
  const zoomState = (host: string): { host: string; zoom: number; desktop: boolean } => {
    if (!host) return { host: "", zoom: 1, desktop: false };
    const display = getSiteDisplay(host);
    return { host, zoom: display.zoom, desktop: display.desktop };
  };

  registerIpc("zoom:forTab", (event, input) => {
    const ctl = controllerFor(event.sender.id);
    const rt = ctl?.getTab(input.tabId);
    const state = zoomState(hostOfTab(ctl, input.tabId));

    /*
      The LIVE factor as well as the stored one.

      They differ while a page is loading, and the chrome shows the live
      one: a badge that says 200% while the page is at 100% is worse than
      no badge at all.
    */
    let live = state.zoom;
    try {
      live = rt?.view?.webContents.getZoomFactor() ?? state.zoom;
    } catch {
      /* the view may be gone */
    }
    return { ...state, live };
  });

  registerIpc("zoom:set", (event, input) => {
    const ctl = controllerFor(event.sender.id);
    const rt = ctl?.getTab(input.tabId);
    const wc = rt?.view?.webContents;
    const host = hostOfTab(ctl, input.tabId);
    if (!host || !wc) return zoomState("");

    const zoom = clampZoom(input.zoom);
    try {
      wc.setZoomFactor(zoom);
    } catch {
      /* the view may be gone */
    }
    setSiteZoom(host, zoom);
    return zoomState(host);
  });

  registerIpc("zoom:step", (event, input) => {
    const ctl = controllerFor(event.sender.id);
    const rt = ctl?.getTab(input.tabId);
    const wc = rt?.view?.webContents;
    const host = hostOfTab(ctl, input.tabId);
    if (!host || !wc) return zoomState("");

    const current = getSiteDisplay(host).zoom;
    const next = nextZoom(current, input.direction);
    try {
      wc.setZoomFactor(next);
    } catch {
      /* the view may be gone */
    }
    setSiteZoom(host, next);
    return zoomState(host);
  });

  registerIpc("zoom:reset", (event, input) => {
    const ctl = controllerFor(event.sender.id);
    const rt = ctl?.getTab(input.tabId);
    const wc = rt?.view?.webContents;
    const host = hostOfTab(ctl, input.tabId);
    if (!host || !wc) return zoomState("");

    try {
      wc.setZoomFactor(1);
    } catch {
      /* the view may be gone */
    }
    setSiteZoom(host, 1);
    return zoomState(host);
  });

  /* ----------------------------- task manager ---------------------------- */

  registerIpc("system:processes", () => {
    const metrics = app.getAppMetrics();

    /*
      Map renderer processes to tabs. A tab is a renderer process, so the
      task manager can say which one belongs to which tab - which is the
      whole reason it is worth having.
    */
    const tabByPid = new Map<number, { tabId: string; title: string; url: string }>();
    for (const ctl of Object.values(controllersById())) {
      for (const tab of ctl.listTabs()) {
        const rt = ctl.getTab(tab.id);
        if (!rt?.view) continue;
        try {
          const pid = rt.view.webContents.getOSProcessId();
          tabByPid.set(pid, { tabId: tab.id, title: tab.title, url: tab.url });
        } catch {
          /* the view may be gone */
        }
      }
    }

    return metrics.map((m) => {
      const tab = tabByPid.get(m.pid);
      return {
        pid: m.pid,
        type: m.type,
        title: tab?.title ?? "",
        url: tab?.url ?? "",
        tabId: tab?.tabId ?? null,
        // Electron reports the working set in KILOBYTES.
        memoryBytes: m.memory.workingSetSize * 1024,
        cpuSeconds: m.cpu.cumulativeCPUUsage ?? 0,
        cpuPercent: m.cpu.percentCPUUsage ?? 0,
      };
    });
  });
}
