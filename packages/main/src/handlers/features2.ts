import { registerIpc } from "../ipc-registry";
import { controllerFor } from "../browser/window-manager";
import {
  getStats as shieldStats,
  loadFilterLists,
  setEnabled as setShieldEnabled,
} from "../services/adblock";
import type { NativeImage } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import type { TabGroup } from "../browser/window-controller";

type Controller = NonNullable<ReturnType<typeof controllerFor>>;

function ctlOf(event: Electron.IpcMainInvokeEvent): Controller {
  const ctl = controllerFor(event.sender.id);
  if (!ctl) throw new Error("No window is bound to this renderer");
  return ctl;
}

/** Shape Electron reports from the `found-in-page` event. */
type FindResult = {
  activeMatchOrdinal: number;
  matches: number;
  selection: string;
};

/**
 * Run a find and wait for the renderer to report back.
 *
 * `findInPage` is asynchronous and there is no synchronous result accessor, so
 * the `found-in-page` event is the only reliable source. A timeout guards the
 * zero-match case, where no event is emitted at all.
 */
function findInPage(
  wc: Electron.WebContents,
  query: string,
  forward: boolean,
  findNext: boolean,
  timeoutMs = 1200,
): Promise<FindResult> {
  if (!query) return Promise.resolve({ activeMatchOrdinal: 0, matches: 0, selection: "" });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: FindResult): void => {
      if (settled) return;
      settled = true;
      wc.off("found-in-page", onResult);
      clearTimeout(timer);
      resolve(r);
    };
    const onResult = (_e: unknown, res: Electron.FoundInPageResult): void => {
      finish({
        activeMatchOrdinal: res.activeMatchOrdinal,
        matches: res.matches,
        selection: String((res as unknown as { selection?: string }).selection ?? ""),
      });
    };
    wc.on("found-in-page", onResult);
    const timer = setTimeout(
      () => finish({ activeMatchOrdinal: 0, matches: 0, selection: "" }),
      timeoutMs,
    );

    wc.findInPage(query, { forward, findNext });
  });
}

/* ============================ find in page ============================ */

export function registerFindHandlers(): void {
  registerIpc("tabs:find", async (event, input) => {
    const wc = ctlOf(event).getActiveTab()?.view?.webContents;
    if (!wc) return { active: 0, matches: 0, selection: "" };
    const r = await findInPage(
      wc,
      input.query,
      input.forward !== false,
      input.findNext ?? false,
    );
    return { active: r.activeMatchOrdinal, matches: r.matches, selection: r.selection };
  });

  registerIpc("tabs:findStop", (event) => {
    ctlOf(event).getActiveTab()?.view?.webContents.stopFindInPage("clearSelection");
  });
}

/* =========================== Grid Search =========================== */

export function registerAcrossTabsHandlers(): void {
  registerIpc("search:acrossTabs", async (event, input) => {
    const ctl = ctlOf(event);
    const query = input.query.trim();
    if (!query) return [];

    const results: Array<{
      tabId: string;
      title: string;
      url: string;
      matches: number;
      excerpt: string;
    }> = [];

    for (const tab of ctl.listTabs()) {
      if (tab.url.startsWith("nexus://")) continue;
      const wc = ctl.getTab(tab.id)?.view?.webContents;
      if (!wc) continue;

      const r = await findInPage(wc, query, true, false, 700);
      wc.stopFindInPage("clearSelection");

      if (r.matches === 0) continue;

      results.push({
        tabId: tab.id,
        title: tab.title || tab.url,
        url: tab.url,
        matches: r.matches,
        excerpt: r.selection.slice(0, 200),
      });
    }

    return results.sort((a, b) => b.matches - a.matches).slice(0, input.limit ?? 20);
  });
}

/* ============================= tab groups ============================= */

export function registerGroupHandlers(): void {
  registerIpc("tabs:group", (event, input) => {
    const ctl = ctlOf(event);
    return ctl.createGroup(input.tabIds, input.name, input.color);
  });

  registerIpc("tabs:ungroup", (event, input) => ctlOf(event).ungroup(input.tabId));

  registerIpc("tabs:listGroups", (event) => ctlOf(event).listGroups());

  registerIpc("tabs:renameGroup", (event, input) =>
    ctlOf(event).renameGroup(input.groupId, {
      name: input.name,
      color: input.color,
      collapsed: input.collapsed,
    }),
  );
}

export type { TabGroup };

/* ============================ Nexus Shield ============================ */

export function registerShieldHandlers(): void {
  registerIpc("shield:stats", () => ({ ...shieldStats(), loading: false }));

  registerIpc("shield:setEnabled", (_e, input) => {
    setShieldEnabled(input.enabled);
    return { ...shieldStats(), loading: false };
  });

  registerIpc("shield:reload", async () => {
    await loadFilterLists();
    return { ...shieldStats(), loading: false };
  });
}

/* ============================== Capture ============================== */

/**
 * Save a PNG.
 *
 * `viewport` captures what is on screen. `page` temporarily grows the tab's
 * view to the document's full scroll height so long pages are captured whole,
 * then restores the original bounds.
 */
async function saveCapture(
  ctl: Controller,
  mode: "page" | "viewport",
): Promise<{ path: string; width: number; height: number }> {
  const rt = ctl.getActiveTab();
  if (!rt?.view) throw new Error("No active tab to capture");

  let restore: { x: number; y: number; width: number; height: number } | null = null;

  if (mode === "page") {
    try {
      const size = (await rt.view.webContents.executeJavaScript(
        `JSON.stringify({
          w: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          h: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)
        })`,
      )) as string;
      const doc = JSON.parse(size) as { w: number; h: number };
      if (doc.w > 0 && doc.h > 0 && doc.h < 20000) {
        restore = rt.view.getBounds();
        const [winW] = ctl.win.getContentSize();
        rt.view.setBounds({
          x: 0,
          y: 0,
          width: Math.max(doc.w, winW ?? doc.w),
          height: doc.h,
        });
        // Give the compositor a frame to repaint at the new size.
        await new Promise((r) => setTimeout(r, 220));
      }
    } catch {
      /* fall back to a viewport capture */
    }
  }

  const image: NativeImage = await rt.view.webContents.capturePage();

  if (restore) rt.view.setBounds(restore);
  ctl.applyLayout();

  const size = image.getSize();
  const dir = path.join(app.getPath("pictures"), "Nexus Captures");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `nexus-${mode}-${stamp}.png`);
  await fs.writeFile(file, image.toPNG());

  return { path: file, width: size.width, height: size.height };
}

export function registerCaptureHandlers(): void {
  registerIpc("capture:page", async (event) => saveCapture(ctlOf(event), "page"));
  registerIpc("capture:viewport", async (event) => saveCapture(ctlOf(event), "viewport"));
}

/* ========================= clear browsing data ========================= */

export function registerClearDataHandlers(): void {
  registerIpc("data:clear", async (event, input) => {
    const ctl = ctlOf(event);
    const wantAll =
      input.history === undefined &&
      input.downloads === undefined &&
      input.cookies === undefined &&
      input.cache === undefined;

    const { clearTables } = await import("../db");
    if (input.history || wantAll) clearTables(["history"]);
    if (input.downloads || wantAll) clearTables(["downloads"]);

    const { sessionForProfile } =
      await import("../browser/window-controller");

    if (input.cookies || wantAll) {
      await sessionForProfile(ctl.profileId).clearStorageData({
        storages: ["cookies", "localstorage", "indexdb", "websql", "serviceworkers"],
      });
    }
    if (input.cache || wantAll) {
      await sessionForProfile(ctl.profileId).clearCache();
    }
  });
}

/* ======================== bookmarks portability ======================== */

export function registerBookmarkPortabilityHandlers(): void {
  registerIpc("bookmarks:export", async () => {
    const { buildBookmarkHtml } = await import("../services/bookmarks");
    return { html: buildBookmarkHtml() };
  });

  registerIpc("bookmarks:import", async (_e, input) => {
    const { importBookmarkHtml } = await import("../services/bookmarks");
    return { imported: importBookmarkHtml(input.html) };
  });
}

/* ============================== split view ============================== */

export function registerSplitHandlers(): void {
  registerIpc("tabs:getSplitView", (event) => ctlOf(event).getSplitView());

  registerIpc("tabs:setSplitView", (event, input) => {
    const ctl = ctlOf(event);
    return ctl.setSplitView(input.primaryTabId, input.secondaryTabId, input.ratio);
  });

  registerIpc("tabs:clearSplitView", (event) => ctlOf(event).clearSplitView());
}

/* =========================== recently closed =========================== */

export function registerRecentlyClosedHandlers(): void {
  registerIpc("tabs:recentlyClosed", (event) => ctlOf(event).getRecentlyClosed());

  registerIpc("tabs:reopenClosed", (event) => {
    const rt = ctlOf(event).reopenLastClosed();
    if (!rt) throw new Error("No recently closed tab to reopen");
    return rt.tab;
  });

  registerIpc("tabs:clearRecentlyClosed", (event) => {
    ctlOf(event).clearRecentlyClosed();
  });
}

/* ============================== reader mode ============================== */

export function registerReaderHandlers(): void {
  registerIpc("tabs:extractArticle", async (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.getTab(input.tabId) ?? ctl.getActiveTab();
    const { extractArticle } = await import("../services/reader");
    return extractArticle(rt?.view?.webContents ?? null);
  });

  registerIpc("tabs:openReader", async (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.getTab(input.tabId) ?? ctl.getActiveTab();
    if (!rt) throw new Error("No tab to read");
    const { applyReaderStyles } = await import("../services/reader");
    const ok = await applyReaderStyles(rt.view?.webContents ?? null);
    if (!ok) throw new Error("Could not apply reader mode to this page");
    return rt.tab;
  });
}

export function registerFeatureHandlers(): void {
  registerFindHandlers();
  registerAcrossTabsHandlers();
  registerGroupHandlers();
  registerShieldHandlers();
  registerCaptureHandlers();
  registerClearDataHandlers();
  registerBookmarkPortabilityHandlers();
  registerSplitHandlers();
  registerRecentlyClosedHandlers();
  registerReaderHandlers();
}