import { WebContentsView, session } from "electron";
import type { BrowserWindow, Session } from "electron";

import { randomId } from "@nexus/shared/utils/id";
import { installNexusHandlerOn } from "../protocol";
import { emit } from "../ipc-registry";
import { preloadPath } from "../paths";
import type { Tab, TabState } from "@nexus/shared/types/browser";
import { INTERNAL_PAGE_TITLES } from "@nexus/shared/types/internal-pages";
import { getSettings } from "../bootstrap";
import { newTabTarget } from "../services/new-tab";
import { reorderTabs } from "../services/tab-order";
import { tabsToPark } from "../services/renderer-budget";

export const INTERNAL_SCHEME = "nexus";
export const NEW_TAB_URL = "nexus://newtab";

/** Internal pages that must never be given a real network session. */
export function isInternalUrl(url: string): boolean {
  return url.startsWith(`${INTERNAL_SCHEME}://`);
}

/**
 * Human-readable titles for the internal pages.
 *
 * Every internal page used to be titled "New Tab", and because none of them set
 * `document.title` nothing ever corrected it - so a tab strip holding history,
 * bookmarks and downloads showed the same label on all three, and there was no
 * way to tell them apart or pick the right one.
 *
 * The list itself now lives in `@nexus/shared/types/internal-pages`, because
 * the renderer used to keep a second copy of it and the two had already
 * drifted apart.
 *
 * Anything not listed falls back to a prettified host, so a newly added page is
 * still readable rather than reverting to a duplicate "New Tab".
 */
const INTERNAL_TITLES: Record<string, string> = {
  ...INTERNAL_PAGE_TITLES,
  // Aliases resolve to the same page, so they carry the same title.
  proton: "VPN",
};

/** The label a tab should carry for an internal URL. */
export function internalTitle(url: string): string {
  let host = url.slice(`${INTERNAL_SCHEME}://`.length);
  // Drop any path and query: nexus://history/bookmarks is still "History".
  host = host.split(/[/?#]/)[0] ?? host;
  const known = INTERNAL_TITLES[host];
  if (known) return known;
  // Fall back to capitalising the host rather than showing the scheme.
  return host.charAt(0).toUpperCase() + host.slice(1);
}

/**
 * Each profile gets a persistent session partition so cookies, logins, storage
 * and permissions are fully isolated between profiles - this is what makes the
 * "Profile" concept behave like a real browser profile.
 *
 * The nexus:// protocol handler must be installed on every one of these
 * partitions, because Electron's module-level `protocol.handle` only covers the
 * default session.
 */
export function sessionForProfile(profileId: string): Session {
  const sess = session.fromPartition(`persist:${profileId}`, { cache: true });
  installNexusHandlerOn(sess);
  /*
    The one and only request filter.

    It has to be installed before anything else that touches the network
    policy, because it is the only `onBeforeRequest` listener a session can
    have - the ad blocker, the security policy and the VPN tunnel all
    contribute decisions to it rather than registering listeners of their own.
  */
  try {
    const { installRequestPolicy } =
      require("../services/request-policy") as typeof import("../services/request-policy");
    installRequestPolicy(sess);
  } catch (err) {
    console.warn("[policy] could not install the request policy:", err);
  }
  // Transport hardening, header policy and per-site rules are installed here
  // so a profile is protected from the moment its session exists.
  try {
    const { applySecurityTo } =
      require("../services/security") as typeof import("../services/security");
    applySecurityTo(sess);
  } catch (err) {
    console.warn("[security] could not apply profile hardening:", err);
  }
  // The one and only permission authority. This must be installed after
  // applySecurityTo, which previously installed a competing handler.
  try {
    const { installPermissionHandler } =
      require("../services/permissions") as typeof import("../services/permissions");
    installPermissionHandler(sess);
  } catch (err) {
    console.warn("[permissions] could not install handler:", err);
  }
  return sess;
}

export type TabRuntime = {
  tab: Tab;
  view: WebContentsView | null;
  /** Set when the view is discarded to save memory; restored on activation. */
  parkedUrl: string | null;
};

export type Bounds = { x: number; y: number; width: number; height: number };

export const DEFAULT_CHROME_HEIGHT = 92;

/**
 * Maximum number of live tab renderers per window. Beyond this, background
 * tabs are parked (URL kept, renderer destroyed) and rebuilt on activation.
 */
export const MAX_WARM_RENDERERS = 5;

/** Palette used when auto-assigning group colours. */
const GROUP_COLORS = [
  "#00e676",
  "#00c8aa",
  "#40c4ff",
  "#7c4dff",
  "#ff6d00",
  "#ff4081",
];

export type TabHooks = {
  /** Fired whenever a tab's observable state changes. */
  onUpdate?: (tab: Tab, win: BrowserWindow) => void;
  /** Fired after a main-frame navigation settles, for history recording. */
  onVisit?: (url: string, title: string, profileId: string) => void;
};

/** Eco mode setting: when true, background tab renderers are parked more eagerly. */
export const enum EcoMode {
  Off = "off",
  On = "on",
}

export type TabGroup = {
  id: string;
  name: string;
  color: string;
  tabIds: string[];
  collapsed: boolean;
};

export type ClosedTab = {
  id: string;
  url: string;
  title: string;
  closedAt: Date;
};

export class NexusWindow {
  readonly win: BrowserWindow;
  readonly chrome: WebContentsView;
  readonly workspaceId: string;
  readonly profileId: string;
  private ecoMode: boolean = false;
  /**
   * The maximum number of live renderers in this window.
   *
   * Driven by the `ramCap` setting. Kept as a field rather than read from
   * the settings on every check so the budget is a plain number.
   */
  private rendererCap: number = MAX_WARM_RENDERERS;
  /**
   * Zen mode for this window.
   *
   * It lives on the controller rather than in a module-level table so it
   * cannot outlive the window it belongs to: a table keyed by window id
   * leaks an entry every time a window is closed.
   */
  private zen: boolean = false;
  private hooks: TabHooks;

  private tabs = new Map<string, TabRuntime>();
  private order: string[] = [];
  private activeTabId: string | null = null;
  /** Named tab clusters within this workspace ("Nexus Spaces" groups). */
  private groups = new Map<string, TabGroup>();
  /**
   * Tabs that must not be hibernated automatically.
   *
   * A "don't sleep" pin, the way a music player or a live dashboard stays
   * running while everything else is put to sleep.
   */
  private sleepPinned = new Set<string>();
  /** Most-recently-closed tabs, newest first, for Ctrl+Shift+T. */
  private recentlyClosed: ClosedTab[] = [];
  private split: {
    primaryTabId: string | null;
    secondaryTabId: string | null;
    ratio: number;
  } = { primaryTabId: null, secondaryTabId: null, ratio: 0.5 };
  /** Where the page view should sit, reported by the chrome UI. */
  private contentBounds: Bounds = {
    x: 0,
    y: DEFAULT_CHROME_HEIGHT,
    width: 0,
    height: 0,
  };

  constructor(
    win: BrowserWindow,
    workspaceId: string,
    profileId: string,
    hooks: TabHooks = {},
  ) {
    this.win = win;
    this.workspaceId = workspaceId;
    this.profileId = profileId;
    this.hooks = hooks;
    this.chrome = new WebContentsView({
      webPreferences: {
        // The shell preload is unconditional - this view only ever renders our
        // own UI, never remote content.
        preload: preloadPath("chrome"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false, // the chrome bundle needs no node, but Vite HMR does in dev
        spellcheck: getSettings().spellcheck,
        // Dedicated non-persistent partition so the chrome UI is never subject
        // to the content blocker's hooks on a profile session.
        session: session.fromPartition("nexus-chrome", { cache: false }),
      },
    });
    win.contentView.addChildView(this.chrome);
  }

  /* ------------------------------ tabs ------------------------------ */

  listTabs(): Tab[] {
    return this.order
      .map((id) => this.tabs.get(id))
      .filter((t): t is TabRuntime => !!t)
      .map((t) => t.tab);
  }

  getTab(tabId: string): TabRuntime | undefined {
    return this.tabs.get(tabId);
  }

  getActiveTabId(): string | null {
    return this.activeTabId;
  }

  /** The tab in the secondary pane of a split view, if there is one. */
  getSplitSecondaryTabId(): string | null {
    return this.split.secondaryTabId;
  }

  /**
   * When a tab was last brought to the front, in epoch milliseconds.
   *
   * The idle sweep needs this to decide which background tabs have been
   * quiet long enough to be put to sleep.
   */
  getLastAccessedAt(tabId: string): number {
    const rt = this.tabs.get(tabId);
    if (!rt) return 0;
    return rt.tab.lastAccessedAt.getTime();
  }

  getActiveTab(): TabRuntime | undefined {
    return this.activeTabId ? this.tabs.get(this.activeTabId) : undefined;
  }

  hasTab(tabId: string): boolean {
    return this.tabs.has(tabId);
  }

  createTab(opts: {
    url?: string;
    pinned?: boolean;
    active?: boolean;
  }): TabRuntime {
    const now = new Date();
    // No URL means "a new tab", and a new tab opens whatever the user chose in
    // Settings rather than a hard-coded page.
    const url = opts.url ?? newTabTarget();
    const tab: Tab = {
      id: randomId("tab"),
      workspaceId: this.workspaceId,
      url,
      title: isInternalUrl(url) ? internalTitle(url) : "Loading…",
      favicon: null,
      state: "unloaded",
      isLoading: !isInternalUrl(url),
      isPinned: opts.pinned ?? false,
      isMuted: false,
      isAudible: false,
      canGoBack: false,
      canGoForward: false,
      viewId: null,
      createdAt: now,
      lastAccessedAt: now,
    };

    const rt: TabRuntime = { tab, view: null, parkedUrl: null };
    this.tabs.set(tab.id, rt);

    if (tab.isPinned) {
      this.order.unshift(tab.id);
    } else {
      // Keep pinned tabs grouped at the front.
      let insertAt = this.order.length;
      while (insertAt > 0) {
        const prev = this.tabs.get(this.order[insertAt - 1]!);
        if (prev?.tab.isPinned) insertAt -= 1;
        else break;
      }
      this.order.splice(insertAt, 0, tab.id);
    }

    if (opts.active !== false) this.activateTab(tab.id);
    else {
      this.enforceRendererBudget();
      this.applyLayout();
    }
    return rt;
  }

  /**
   * Materialise the WebContentsView for a tab. Views are created lazily so a
   * session restore with 200 background tabs does not spawn 200 renderers.
   */
  private ensureView(rt: TabRuntime): WebContentsView {
    if (rt.view) return rt.view;

    const view = new WebContentsView({
      webPreferences: {
        // Tab preload is protocol-gated: it exposes the full bridge only to
        // nexus:// internal pages and an inert stub to remote sites.
        preload: preloadPath("shell"),
        session: sessionForProfile(this.profileId),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        spellcheck: getSettings().spellcheck,
        // Needed so the ad blocker can abort requests before they hit network.
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    view.setBackgroundColor("#06080a");
    rt.view = view;
    rt.tab.viewId = view.webContents.id;
    rt.tab.state = isInternalUrl(rt.tab.url) ? "active" : "loading";

    this.attachWebContentsListeners(rt, view);
    this.win.contentView.addChildView(view);
    this.applyLayout();

    void view.webContents.loadURL(rt.tab.url).catch((err: unknown) => {
      this.patchTab(rt, {
        title: "Page failed to load",
        isLoading: false,
        state: "background",
      });
      console.warn(`[tab] failed to load ${rt.tab.url}:`, err);
    });

    return view;
  }

  /**
   * Close a view and detach it from the window, tolerating objects that have
   * already been destroyed by Electron.
   */
  private destroyView(view: WebContentsView | null): void {
    if (!view) return;
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    } catch {
      /* already gone */
    }
    try {
      if (!this.win.isDestroyed()) {
        this.win.contentView.removeChildView(view);
      }
    } catch {
      /* already detached */
    }
  }

  /** Destroy the renderer for a background tab, keeping its URL for restore. */
  private parkView(rt: TabRuntime): void {
    if (!rt.view) return;
    try {
      rt.parkedUrl = rt.view.webContents.getURL() || rt.tab.url;
    } catch {
      rt.parkedUrl = rt.tab.url;
    }
    this.destroyView(rt.view);
    rt.view = null;
    rt.tab.viewId = null;
    rt.tab.state = "unloaded";
  }

  activateTab(tabId: string): TabRuntime | undefined {
    const rt = this.tabs.get(tabId);
    if (!rt) return undefined;
    if (this.activeTabId === tabId && rt.view) {
      this.applyLayout();
      return rt;
    }

    const prev = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined;
    if (prev && prev !== rt) {
      prev.tab.state = "background";
      // Keep the outgoing tab's renderer warm; only background tabs we have
      // never visited get parked.
      if (!prev.view) this.parkView(prev);
    }

    this.ensureView(rt);
    rt.tab.lastAccessedAt = new Date();
    rt.tab.state = rt.tab.isLoading ? "loading" : "active";
    this.activeTabId = tabId;
    this.enforceRendererBudget();
    this.applyLayout();
    return rt;
  }

  /**
   * Cap how many tab renderers stay warm.
   *
   * Every WebContentsView is a real renderer process (~40-80 MB each), so a
   * session with many background tabs will exhaust memory and Chromium starts
   * refusing to create new ones. Once more than the cap allows are alive, the
   * least-recently-used inactive tabs are parked; their URL is kept so the
   * view is rebuilt transparently when the user returns to them.
   *
   * The cap comes from the `ramCap` setting. It used to be the hard-coded
   * constant below, which meant the number in the settings page and the
   * number in the memory panel were both decorations: changing it did
   * nothing at all.
   */
  private enforceRendererBudget(): void {
    /*
     * Which renderers to drop is decided by a pure, tested policy: the active
     * tab, the split-view secondary and pinned tabs are never parked, and the
     * rest keep the most recently used `ramCap` warm. The old loop here only
     * honoured the secondary while budget remained, so a busy window parked
     * it and the split pane went blank.
     */
    const park = tabsToPark({
      live: [...this.tabs.values()]
        .filter((t) => t.view)
        .map((t) => ({
          id: t.tab.id,
          lastAccessedAt: t.tab.lastAccessedAt.getTime(),
        })),
      activeId: this.activeTabId,
      secondaryId: this.split.secondaryTabId,
      pinned: this.sleepPinned,
      cap: this.rendererCap,
      ecoMode: this.ecoMode,
    });

    for (const id of park) {
      const rt = this.tabs.get(id);
      if (rt) this.parkView(rt);
    }
  }

  /**
   * Set the maximum number of live renderers for this window.
   *
   * Takes effect immediately: lowering it parks the excess tabs right away
   * rather than at the next tab change.
   */
  setRendererCap(cap: number): void {
    const next = Math.max(1, Math.min(40, Math.floor(cap)));
    if (next === this.rendererCap) return;
    this.rendererCap = next;
    this.enforceRendererBudget();
    this.applyLayout();
  }

  /** The current renderer cap. */
  getRendererCap(): number {
    return this.rendererCap;
  }

  /** Set eco mode and recompute the renderer budget. */
  setEcoMode(enabled: boolean): void {
    if (this.ecoMode === enabled) return;
    this.ecoMode = enabled;
    this.enforceRendererBudget();
    this.applyLayout();
  }

  /* -------------------------------- zen -------------------------------- */

  /** Is this window in zen mode? */
  isZen(): boolean {
    return this.zen;
  }

  /** Turn zen mode on or off for this window. */
  setZen(active: boolean): void {
    this.zen = active;
  }

  /* ----------------------------- sleeping ----------------------------- */

  /**
   * Hibernate a tab: free its renderer process.
   *
   * The tab stays in the strip and keeps its place in the history, but nothing
   * is running behind it. Activating it rebuilds the view and reloads the page.
   *
   * This is what the memory panel's "warm renderer cap" has always claimed to
   * do, but the cap only kicks in when there are more tabs than the cap - so a
   * user with four heavy tabs and a cap of five never saw a single tab
   * suspended. Being able to ask for one by hand is the difference between a
   * setting and a tool.
   */
  hibernateTab(tabId: string): boolean {
    const rt = this.tabs.get(tabId);
    if (!rt || !rt.view) return false;
    // The tab in front cannot be put to sleep; that would blank the page.
    if (this.activeTabId === tabId) return false;
    // Nor can the split-view secondary, or the pane would go empty.
    if (this.split.secondaryTabId === tabId) return false;

    this.parkView(rt);
    this.enforceRendererBudget();
    this.applyLayout();
    return true;
  }

  /** Rebuild a hibernated tab's view. */
  wakeTab(tabId: string): boolean {
    const rt = this.tabs.get(tabId);
    if (!rt) return false;
    if (rt.view) return true;

    this.ensureView(rt);
    rt.tab.state = rt.tab.isLoading ? "loading" : "background";
    this.enforceRendererBudget();
    this.applyLayout();
    return true;
  }

  /** Which tabs are asleep, and which are pinned against sleeping. */
  sleepingTabs(): Array<{
    tabId: string;
    title: string;
    url: string;
    asleep: boolean;
    pinned: boolean;
  }> {
    return this.order
      .map((id) => this.tabs.get(id))
      .filter((rt): rt is TabRuntime => !!rt)
      .map((rt) => ({
        tabId: rt.tab.id,
        title: rt.tab.title,
        url: rt.tab.url,
        asleep: !rt.view,
        pinned: this.sleepPinned.has(rt.tab.id),
      }));
  }

  /** Pin a tab against automatic hibernation. */
  setSleepPinned(tabId: string, pinned: boolean): void {
    if (pinned) this.sleepPinned.add(tabId);
    else this.sleepPinned.delete(tabId);
  }

  closeTab(tabId: string): Tab | null {
    const rt = this.tabs.get(tabId);
    if (!rt) return null;

    // Remember it so Ctrl+Shift+T can bring it back.
    this.recentlyClosed.unshift({
      id: rt.tab.id,
      url: rt.tab.url,
      title: rt.tab.title,
      closedAt: new Date(),
    });
    if (this.recentlyClosed.length > 25) this.recentlyClosed.length = 25;

    this.destroyView(rt.view);
    this.tabs.delete(tabId);
    this.sleepPinned.delete(tabId);
    this.detachFromGroups(tabId);

    // A split pane whose tab just went away must not leave a hole.
    if (
      this.split.primaryTabId === tabId ||
      this.split.secondaryTabId === tabId
    ) {
      this.split = { primaryTabId: null, secondaryTabId: null, ratio: 0.5 };
    }

    const idx = this.order.indexOf(tabId);
    this.order = this.order.filter((id) => id !== tabId);

    if (this.activeTabId === tabId) {
      const nextId =
        this.order[Math.min(idx, this.order.length - 1)] ?? this.order[0];
      this.activeTabId = null;
      if (nextId) {
        this.activateTab(nextId);
      } else {
        // A browser always keeps at least one tab.
        this.createTab({ active: true });
      }
    } else {
      this.applyLayout();
    }
    return rt.tab;
  }

  /**
   * Apply a state change to a tab and notify listeners.
   *
   * Every mutation funnels through here so the chrome UI can never drift out
   * of sync with the engine (no polling, no missed updates).
   */
  patchTab(
    rt: TabRuntime,
    patch: Partial<Omit<Tab, "id" | "workspaceId">>,
  ): void {
    Object.assign(rt.tab, patch);
    try {
      this.hooks.onUpdate?.(rt.tab, this.win);
    } catch {
      /* a listener failure must never break navigation */
    }
  }

  reorder(from: number, to: number): Tab[] {
    /*
     * The strip sends positions in the full list (pinned tabs included) and
     * expects the drop to be where the tab lands. The index arithmetic -
     * removing first, then inserting, and keeping pinned tabs in front - is
     * the part that was wrong (a removal of zero elements made every drag a
     * no-op), so it lives in one tested helper rather than here.
     */
    this.order = reorderTabs(
      this.order,
      from,
      to,
      (id) => this.tabs.get(id)?.tab.isPinned ?? false,
    );
    this.applyLayout();
    return this.listTabs();
  }

  /* ------------------------------ groups ------------------------------ */

  listGroups(): TabGroup[] {
    return [...this.groups.values()];
  }

  /**
   * Move tabs into a new named group. Tabs already belonging to another group
   * are detached from it first, so a tab is only ever in one cluster.
   */
  createGroup(tabIds: string[], name?: string, color?: string): TabGroup {
    const id = randomId("grp");
    const members = tabIds.filter((t) => this.tabs.has(t));

    for (const other of this.groups.values()) {
      const before = other.tabIds.length;
      other.tabIds = other.tabIds.filter((t) => !members.includes(t));
      if (other.tabIds.length !== before && other.tabIds.length === 0) {
        this.groups.delete(other.id);
      }
    }

    const group: TabGroup = {
      id,
      name: name?.trim() || `Group ${this.groups.size + 1}`,
      color: color ?? GROUP_COLORS[this.groups.size % GROUP_COLORS.length]!,
      tabIds: members,
      collapsed: false,
    };
    this.groups.set(id, group);
    return group;
  }

  ungroup(tabId: string): Tab[] {
    for (const [id, g] of this.groups) {
      if (!g.tabIds.includes(tabId)) continue;
      g.tabIds = g.tabIds.filter((t) => t !== tabId);
      if (g.tabIds.length === 0) this.groups.delete(id);
    }
    return this.listTabs();
  }

  renameGroup(groupId: string, patch: Partial<Omit<TabGroup, "id" | "tabIds">>): TabGroup {
    const g = this.groups.get(groupId);
    if (!g) throw new Error(`Unknown tab group: ${groupId}`);
    if (patch.name !== undefined) g.name = patch.name.trim() || g.name;
    if (patch.color !== undefined) g.color = patch.color;
    if (patch.collapsed !== undefined) g.collapsed = patch.collapsed;
    return g;
  }

  groupOf(tabId: string): TabGroup | undefined {
    for (const g of this.groups.values()) {
      if (g.tabIds.includes(tabId)) return g;
    }
    return undefined;
  }

  /** Drop a closed tab out of any group it belonged to. */
  private detachFromGroups(tabId: string): void {
    for (const [id, g] of this.groups) {
      if (!g.tabIds.includes(tabId)) continue;
      g.tabIds = g.tabIds.filter((t) => t !== tabId);
      if (g.tabIds.length === 0) this.groups.delete(id);
    }
  }

  /* ---------------------------- navigation ---------------------------- */

  navigate(tabId: string, url: string): void {
    const rt = this.tabs.get(tabId);
    if (!rt) return;
    const target = url.trim();
    if (!target) return;
    if (!this.workspaceId) return;

    if (!rt.view) {
      rt.tab.url = target;
      this.activateTab(tabId);
      return;
    }
    void rt.view.webContents.loadURL(target).catch(() => {
      this.patchTab(rt, { title: "Page failed to load", isLoading: false });
    });
  }

  back(tabId: string): void {
    const rt = this.tabs.get(tabId) ?? this.getActiveTab();
    if (rt?.view?.webContents.navigationHistory.canGoBack()) {
      rt.view.webContents.navigationHistory.goBack();
    }
  }

  forward(tabId: string): void {
    const rt = this.tabs.get(tabId) ?? this.getActiveTab();
    if (rt?.view?.webContents.navigationHistory.canGoForward()) {
      rt.view.webContents.navigationHistory.goForward();
    }
  }

  reload(tabId: string): void {
    const rt = this.tabs.get(tabId) ?? this.getActiveTab();
    rt?.view?.webContents.reload();
  }

  /* ------------------------------ layout ------------------------------ */

  /**
   * The chrome reports the exact rectangle the page should occupy, so a
   * persistent sidebar or vertical tab rail lives beside the page rather than
   * on top of it.
   */
  setContentBounds(b: Bounds): void {
    this.contentBounds = b;
    this.applyLayout();
  }

  getContentBounds(): Bounds {
    return this.contentBounds;
  }

  /* ----------------------------- split view ----------------------------- */

  getSplitView(): {
    primaryTabId: string | null;
    secondaryTabId: string | null;
    ratio: number;
  } {
    return {
      primaryTabId: this.split.primaryTabId,
      secondaryTabId: this.split.secondaryTabId,
      ratio: this.split.ratio,
    };
  }

  /**
   * Show two tabs side by side. The primary keeps the chrome's content bounds;
   * the secondary is carved out of the right-hand side.
   */
  setSplitView(
    primaryTabId: string,
    secondaryTabId: string,
    ratio?: number,
  ): ReturnType<NexusWindow["getSplitView"]> {
    if (primaryTabId === secondaryTabId) {
      throw new Error("A tab cannot be split against itself");
    }
    if (!this.tabs.has(primaryTabId) || !this.tabs.has(secondaryTabId)) {
      throw new Error("Both split-view tabs must exist");
    }
    this.split = {
      primaryTabId,
      secondaryTabId,
      ratio: Math.min(0.8, Math.max(0.2, ratio ?? 0.5)),
    };
    // Materialise the secondary so its renderer exists before layout runs.
    this.ensureView(this.tabs.get(secondaryTabId)!);
    this.applyLayout();
    return this.getSplitView();
  }

  clearSplitView(): ReturnType<NexusWindow["getSplitView"]> {
    this.split = { primaryTabId: null, secondaryTabId: null, ratio: 0.5 };
    this.applyLayout();
    return this.getSplitView();
  }

  /* -------------------------- recently closed -------------------------- */

  getRecentlyClosed(): ClosedTab[] {
    return this.recentlyClosed;
  }

  clearRecentlyClosed(): void {
    this.recentlyClosed = [];
  }

  /**
   * Reopen the most recently closed tab. Only the newest entry is restorable at
   * a time, matching the Ctrl+Shift+T mental model.
   */
  reopenLastClosed(): TabRuntime | undefined {
    const entry = this.recentlyClosed.shift();
    if (!entry) return undefined;
    const rt = this.createTab({ url: entry.url });
    this.patchTab(rt, { title: entry.title });
    return rt;
  }

  applyLayout(): void {
    if (this.win.isDestroyed()) return;
    // getContentSize() is typed as number[], so index defensively.
    const size = this.win.getContentSize();
    const w = size[0] ?? 0;
    const h = size[1] ?? 0;

    this.chrome.setBounds({ x: 0, y: 0, width: w, height: h });

    // Clamp to the window so a stale or oversized rect can never push the page
    // off-screen.
    const base: Bounds = {
      x: Math.max(0, Math.min(this.contentBounds.x, w)),
      y: Math.max(0, Math.min(this.contentBounds.y, h)),
      width: Math.max(0, Math.min(this.contentBounds.width, w)),
      height: Math.max(0, Math.min(this.contentBounds.height, h)),
    };

    const primaryId = this.split.primaryTabId ?? this.activeTabId;
    const secondaryId = this.split.secondaryTabId;

    const primaryWidth =
      secondaryId !== null && base.width > 0
        ? Math.round(base.width * this.split.ratio)
        : base.width;

    const primaryBounds: Bounds = { ...base, width: primaryWidth };
    const secondaryBounds: Bounds = {
      ...base,
      x: base.x + primaryWidth,
      width: Math.max(0, base.width - primaryWidth),
    };

    for (const [id, rt] of this.tabs) {
      if (!rt.view) continue;
      const visible =
        id === primaryId || (secondaryId !== null && id === secondaryId);

      if (visible) {
        if (!this.win.contentView.children.includes(rt.view)) {
          this.win.contentView.addChildView(rt.view);
        }
        rt.view.setBounds(id === primaryId ? primaryBounds : secondaryBounds);
        rt.view.setVisible?.(true);
      } else {
        // Non-visible views stay attached but are collapsed to zero so they
        // keep their warm renderer without painting or taking focus.
        rt.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      }
    }
  }

  /* -------------------------- web contents -------------------------- */

  private attachWebContentsListeners(
    rt: TabRuntime,
    view: WebContentsView,
  ): void {
    const wc = view.webContents;

    // Surface page-side script errors in the main process log. A browser that
    // silently swallows renderer errors is impossible to debug.
    wc.on("console-message", (event) => {
      const level = typeof event.level === "string" ? event.level : String(event.level);
      if (level === "error" || level === "3") {
        console.warn(`[page:${rt.tab.url}] ${event.message} (${event.lineNumber})`);
      }
    });

    wc.on("preload-error", (_e, preloadPath, error) => {
      console.warn(`[tab] preload failed for ${preloadPath}:`, error);
    });

    wc.on("render-process-gone", (_e, details) => {
      console.warn(`[tab] renderer gone: ${details.reason}`);
    });

    wc.on("did-start-loading", () => {
      this.patchTab(rt, { isLoading: true });
    });

    wc.on("did-stop-loading", () => {
      const nav = wc.navigationHistory;
      const url = wc.getURL();
      const committed = nav.getEntryAtIndex(nav.getActiveIndex())?.url ?? url;
      this.patchTab(rt, {
        isLoading: false,
        canGoBack: nav.canGoBack(),
        canGoForward: nav.canGoForward(),
        state: this.activeTabId === rt.tab.id ? "active" : "background",
      });
      try {
        this.hooks.onVisit?.(committed, rt.tab.title, this.profileId);
      } catch {
        /* history recording must not break page load */
      }

      /**
       * Offer autofill once the page has settled.
       *
       * Only for the foreground tab and only over http(s): internal nexus://
       * pages have no login forms, and probing them would be pointless work on
       * every single navigation.
       */
      if (this.activeTabId === rt.tab.id && /^https?:\/\//i.test(committed)) {
        setTimeout(() => {
          void (async () => {
            try {
              const { scanForLogin } =
                require("../services/autofill") as typeof import("../services/autofill");
              await scanForLogin(wc, committed);
            } catch {
              /* autofill is best-effort; never break page load over it */
            }
          })();
        }, 350);
      }

      /*
       * Content scripts from unpacked extensions.
       *
       * Runs in the isolated world, so a page cannot see or alter them, and a
       * broken script in one extension can never break page load.
       */
      if (/^https?:\/\//i.test(committed)) {
        void (async () => {
          try {
            const { injectContentScripts } =
              require("../services/extensions") as typeof import("../services/extensions");
            await injectContentScripts(wc, committed, "document_start");
            await injectContentScripts(wc, committed, "document_idle");
          } catch {
            /* an extension must not break page load */
          }
        })();
      }
    });

    /**
     * Inject again once the page has fully finished.
     *
     * `did-stop-loading` fires when a load stops, which includes a load that
     * was CANCELLED - and a cancelled load reports the PREVIOUS page's URL. So
     * when a tab is activated (rebuilding a parked view) and then navigated,
     * the two loads race and the script can be injected against the old URL,
     * where it does not match, and never again for the new one.
     *
     * `did-finish-load` fires once the real page is done, and the injection is
     * idempotent per URL, so running it from both places is safe.
     */
    wc.on("did-finish-load", () => {
      const finalUrl = wc.getURL();
      if (!/^https?:\/\//i.test(finalUrl)) return;
      void (async () => {
        try {
          const { injectContentScripts } =
            require("../services/extensions") as typeof import("../services/extensions");
          await injectContentScripts(wc, finalUrl, "document_idle");
        } catch {
          /* an extension must not break page load */
        }
      })();
    });

    wc.on("page-title-updated", (_e, title) => {
      /*
       * Internal pages all share one index.html, so `document.title` reports
       * the same string for every one of them - "Nexus" - and accepting it here
       * overwrote the per-page title set at creation, which is why a strip
       * holding history, bookmarks and downloads showed the same label three
       * times. Internal pages are named from their host instead.
       */
      const current = wc.getURL();
      this.patchTab(rt, {
        title: isInternalUrl(current) ? internalTitle(current) : title || this.hostOf(current),
      });
    });

    wc.on("page-favicon-updated", (_e, favicons) => {
      this.patchTab(rt, { favicon: favicons[0] ?? null });
    });

    wc.on("did-start-navigation", (_e, url, _isInPlace, isMainFrame) => {
      if (!isMainFrame) return;
      this.patchTab(rt, {
        url,
        isLoading: true,
        state: this.activeTabId === rt.tab.id ? "active" : "background",
      });
    });

    /*
      Apply the site's display preferences.

      On every navigation, because the preferences belong to the HOST and a
      page can change its own host - and because a zoom that reset each time
      you navigated would be a setting you could not use.

      The desktop layout has to be set BEFORE the request goes out, because
      it changes the user agent. The zoom has to be set AFTER the page
      commits, because Chromium's zoom belongs to an ORIGIN: setting it
      while the page is still loading applies it to about:blank, and the
      real page then arrives at 100% regardless of what you asked for.
    */
    const applyDisplay = (url?: string): void => {
      try {
        const { applySiteDisplay } =
          require("../handlers/site-display") as typeof import("../handlers/site-display");
        applySiteDisplay(wc, url);
      } catch (err) {
        console.warn("[site-display] could not apply the site's preferences:", err);
      }
    };

    wc.on("did-start-navigation", (_e, url, _inPlace, isMainFrame) => {
      if (!isMainFrame) return;
      applyDisplay(url);
    });

    wc.on("did-finish-load", () => {
      applyDisplay();
    });

    wc.on("audio-state-changed", (e) => {
      this.patchTab(rt, { isAudible: e.audible });
    });

    wc.on("render-process-gone", (_e, details) => {
      this.patchTab(rt, {
        state: "crashed",
        isLoading: false,
        title: "Tab crashed",
      });
      void details;
    });

    // Never let a page open a real OS window - we route it through
    // setWindowOpenHandler so the opener decides.
    wc.setWindowOpenHandler(({ url }) => {
      const { handleNewWindow } = require("./popup") as typeof import("./popup");
      handleNewWindow(this, url);
      return { action: "deny" };
    });

    wc.on("will-navigate", (event, url) => {
      const { blockedNavigationReason } = require("./navigation") as typeof import("./navigation");
      const reason = blockedNavigationReason(url);
      if (!reason) return;
      event.preventDefault();
      // Say why. A blocked link that silently does nothing is
      // indistinguishable from a broken one.
      emit("page:onNavigationBlocked", { reason }, this.win);
    });
  }

  private hostOf(url: string): string {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "New Tab";
    }
  }

  /* ------------------------------ teardown ------------------------------ */

  /**
   * Tear down every view owned by this window.
   *
   * Must be safe to call more than once and at any point in the window's
   * lifecycle: by the time `closed` fires, the window's webContents may already
   * be destroyed, and touching a destroyed object throws "Object has been
   * destroyed" - which Electron then surfaces as a modal dialog that blocks
   * app shutdown entirely.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const rt of this.tabs.values()) {
      const view = rt.view;
      rt.view = null;
      rt.tab.viewId = null;
      if (!view) continue;
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close();
      } catch {
        /* already gone */
      }
      try {
        if (!this.win.isDestroyed()) {
          this.win.contentView.removeChildView(view);
        }
      } catch {
        /* already detached */
      }
    }

    this.tabs.clear();
    this.order = [];
    this.activeTabId = null;

    try {
      if (!this.win.isDestroyed()) {
        this.win.contentView.removeChildView(this.chrome);
      }
    } catch {
      /* already detached */
    }
  }

  private disposed = false;
}

/* ------------------------------ helpers ------------------------------ */


export type { TabState };
