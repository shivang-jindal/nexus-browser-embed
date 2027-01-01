import { registerIpc, emit } from "../ipc-registry";
import { controllerFor } from "../browser/window-manager";
import { stmt, tx, toTs } from "../db";
import { NEW_TAB_URL } from "../browser/window-controller";
import { getSettings } from "../bootstrap";
import { bloodEngine } from "../services/blood-engine";
import type { Tab } from "@nexus/shared/types/browser";

type Controller = NonNullable<ReturnType<typeof controllerFor>>;

function ctlOf(event: Electron.IpcMainInvokeEvent): Controller {
  const ctl = controllerFor(event.sender.id);
  if (!ctl) throw new Error("No window is bound to this renderer");
  return ctl;
}

function targetTabId(ctl: Controller, tabId: string | undefined): string | null {
  if (tabId) return tabId;
  return ctl.getActiveTabId();
}

/** Mirror the in-memory tab list into SQLite so a restart restores the session. */
function persistTabs(ctl: Controller): void {
  const tabs = ctl.listTabs();
  const now = toTs(new Date());
  tx(() => {
    stmt<unknown, [string]>("DELETE FROM tabs WHERE workspace_id = ?").run(
      ctl.workspaceId,
    );
    const ins = stmt<
      unknown,
      [string, string, string, string, string | null, number, number, number, number]
    >(
      `INSERT INTO tabs (id, workspace_id, url, title, favicon, is_pinned, position, created_at, last_accessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    tabs.forEach((t, i) => {
      ins.run(
        t.id,
        t.workspaceId,
        t.url,
        t.title,
        t.favicon,
        t.isPinned ? 1 : 0,
        i,
        toTs(t.createdAt),
        toTs(t.lastAccessedAt) || now,
      );
    });
  });
}

function push(ctl: Controller, tab: Tab): void {
  emit("tabs:onUpdated", tab, ctl.win.id);
}

export function registerTabHandlers(): void {
  registerIpc("tabs:create", (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.createTab({
      url: input.url,
      pinned: input.pinned,
      active: input.active ?? !input.background,
    });
    push(ctl, rt.tab);
    persistTabs(ctl);
    return rt.tab;
  });

  registerIpc("tabs:list", (event, input) => {
    const ctl = ctlOf(event);
    const all = ctl.listTabs();
    if (!input.workspaceId) return all;
    return all.filter((t) => t.workspaceId === input.workspaceId);
  });

  registerIpc("tabs:activate", (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.activateTab(input.tabId);
    if (!rt) throw new Error(`Unknown tab: ${input.tabId}`);
    for (const t of ctl.listTabs()) push(ctl, t);
    persistTabs(ctl);
    return rt.tab;
  });

  registerIpc("tabs:close", (event, input) => {
    const ctl = ctlOf(event);
    const victim = ctl.getTab(input.tabId);
    if (!victim) return null;
    ctl.closeTab(input.tabId);
    emit("tabs:onRemoved", { tabId: input.tabId, workspaceId: ctl.workspaceId }, ctl.win.id);
    persistTabs(ctl);
    const active = ctl.getActiveTab();

    // Closing the foreground tab promotes a neighbour. Announce it, or the
    // chrome sees only a removal and is left with no idea which tab is now in
    // front - the highlight simply disappears instead of moving.
    if (active) push(ctl, active.tab);

    return active ? active.tab : null;
  });

  registerIpc("tabs:navigate", (event, input) => {
    const ctl = ctlOf(event);
    // An empty tabId means "the active tab" - every internal page passes ""
    // because the renderer cannot know which tab hosts it. Without this
    // fallback, navigating from the dashboard was a silent no-op.
    const id = targetTabId(ctl, input.tabId);
    if (id) ctl.navigate(id, input.url);
  });

  registerIpc("tabs:reload", (event, input) => {
    const ctl = ctlOf(event);
    const id = targetTabId(ctl, input.tabId);
    if (id) ctl.reload(id);
  });

  registerIpc("tabs:goBack", (event, input) => {
    const ctl = ctlOf(event);
    const id = targetTabId(ctl, input.tabId);
    if (id) ctl.back(id);
  });

  registerIpc("tabs:goForward", (event, input) => {
    const ctl = ctlOf(event);
    const id = targetTabId(ctl, input.tabId);
    if (id) ctl.forward(id);
  });

  registerIpc("tabs:update", (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.getTab(input.tabId);
    if (!rt) return;
    ctl.patchTab(rt, input.patch);
    push(ctl, rt.tab);
    persistTabs(ctl);
  });

  registerIpc("tabs:move", (event, input) => {
    const ctl = ctlOf(event);
    const ordered = ctl.reorder(input.from, input.to);
    emit("tabs:onReordered", ordered, ctl.win.id);
    persistTabs(ctl);
    return ordered;
  });

  registerIpc("tabs:setContentBounds", (event, input) => {
    const ctl = ctlOf(event);
    ctl.setContentBounds({
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
    });
  });

  registerIpc("tabs:pin", (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.getTab(input.tabId);
    if (!rt) return;
    ctl.patchTab(rt, { isPinned: !rt.tab.isPinned });
    const ordered = ctl.reorder(0, 0);
    for (const t of ctl.listTabs()) push(ctl, t);
    emit("tabs:onReordered", ordered, ctl.win.id);
    persistTabs(ctl);
  });

  registerIpc("tabs:mute", (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.getTab(input.tabId);
    if (!rt?.view) return;
    rt.view.webContents.setAudioMuted(!rt.tab.isMuted);
    ctl.patchTab(rt, { isMuted: !rt.tab.isMuted });
    push(ctl, rt.tab);
  });

  /* --------------------------- tab sleeping --------------------------- */

  registerIpc("tabs:hibernate", (event, input) => {
    const ctl = ctlOf(event);
    if (!ctl.hibernateTab(input.tabId)) return;
    emit(
      "tabs:onSleepChanged",
      { tabId: input.tabId, asleep: true },
      ctl.win.id,
    );
  });

  registerIpc("tabs:wake", (event, input) => {
    const ctl = ctlOf(event);
    if (!ctl.wakeTab(input.tabId)) return;
    emit(
      "tabs:onSleepChanged",
      { tabId: input.tabId, asleep: false },
      ctl.win.id,
    );
  });

  registerIpc("tabs:setSleeping", (event, input) => {
    const ctl = ctlOf(event);
    ctl.setSleepPinned(input.tabId, input.pinned);
  });

  registerIpc("tabs:sleeping", (event) => ctlOf(event).sleepingTabs());

  /* ------------------------------ tab peek ------------------------------ */

  /**
   * Thumbnails, keyed by tab id.
   *
   * Capturing a page is a full raster of the viewport, so the result is
   * cached and only recaptured when the tab navigates. Without the cache,
   * hovering across a strip of ten tabs would rasterise ten pages.
   */
  const thumbnails = new Map<
    string,
    { url: string; data: string | null; at: number }
  >();

  /** How long a thumbnail is considered current. */
  const THUMB_TTL_MS = 30_000;

  registerIpc("tabs:thumbnail", async (event, input) => {
    const ctl = ctlOf(event);
    const rt = ctl.getTab(input.tabId);
    if (!rt) return null;

    const cached = thumbnails.get(input.tabId);
    if (cached && cached.url === rt.tab.url && Date.now() - cached.at < THUMB_TTL_MS) {
      return cached.data;
    }

    /*
      A tab with no view is sleeping (or not yet created): it has no renderer
      to capture from, and waking one just to hover a preview would spend
      the very memory sleeping saved. When the user has opted into the Blood
      headless engine, let it render the public page instead - a short-lived
      child process, no cookies, nothing to wake. Any failure (off, not
      installed, page refuses) falls through to the title-only card.
    */
    if (!rt.view) {
      if (getSettings().bloodEngineEnabled) {
        const data = await bloodEngine.screenshotDataUrl(rt.tab.url);
        if (data) {
          thumbnails.set(input.tabId, { url: rt.tab.url, data, at: Date.now() });
          return data;
        }
      }
      return null;
    }

    /*
      A sleeping tab has no view at all, and a tab that is still painting may
      not have a frame yet. Both are normal, not errors: the caller falls back
      to the title.
    */
    let shot: Electron.NativeImage | null = null;
    try {
      shot = await rt.view.webContents.capturePage();
    } catch {
      shot = null;
    }

    /*
      A capture of a page that has not painted yet is an empty image, and
      that is a TRANSIENT state, not the page's appearance. Caching it
      would poison the preview for the whole cache lifetime - so a failure
      is not cached at all.
    */
    if (!shot || shot.isEmpty()) {
      return null;
    }

    /*
      Scale down hard. The card is 280 CSS pixels wide; a full-page JPEG at
      device resolution would be several hundred kilobytes to draw at 280
      pixels, and this travels over IPC every time the cache misses.
    */
    const scaled = shot
      .resize({ width: 280, quality: "good" })
      .resize({ height: 180, quality: "good" });
    const data = scaled.toDataURL();

    thumbnails.set(input.tabId, { url: rt.tab.url, data, at: Date.now() });
    return data;
  });
}

export { NEW_TAB_URL };