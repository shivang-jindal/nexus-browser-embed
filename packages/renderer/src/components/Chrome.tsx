import { useCallback, useEffect, useRef, useState } from "react";
import type { Tab, Workspace } from "@nexus/shared/types/browser";
import type { IpcEventPayload } from "@nexus/shared/types/nexus-api";
import { nexus, isForegroundTab } from "../lib/api";
import { useSettingsSnapshot } from "../lib/settings";
import { TabStrip } from "./TabStrip";
import { Omnibox } from "./Omnibox";
import { CommandDeck, GridSearchPanel, type Command } from "./CommandDeck";
import { FindBar } from "./FindBar";
import { VerticalTabs, RecentlyClosedPanel } from "./VerticalTabs";
import { NexusRail, WorkspaceRail, type PanelId, type SubId } from "./NexusRail";
import { PermissionPrompt } from "./PermissionPrompt";
import { ContextMenu } from "./ContextMenu";
import { LauncherPanel } from "./LauncherPanel";
import { AutofillBar } from "./AutofillBar";
import { SignInGate } from "./SignInGate";
import {
  IconClose,
  IconGrid,
  IconMaximize,
  IconMinus,
  IconNewWindow,
  IconPanelLeft,
  IconRestore,
} from "./icons";

export function Chrome() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [profileId, setProfileId] = useState("default");
  /*
    The live settings snapshot.

    The chrome used to read the settings once at start-up and never again, so
    the eco-mode and RAM-cap indicators went stale the moment the user
    changed them in the settings page - and the low-power styling (which
    drops the expensive frosted-glass blur) would not have applied at all.

    The snapshot keeps itself current from the main process's
    `settings:onChanged` event, so there is exactly one source of truth.
  */
  const settings = useSettingsSnapshot();
  const lowPower = settings?.lowPowerMode ?? false;
  const ecoMode = settings?.ecoMode ?? false;
  const ramCap = settings?.ramCap ?? 5;
  const [vpn, setVpn] = useState<{
    connected: boolean;
    mode: string;
    killSwitch: boolean;
    lastError: string | null;
  }>({ connected: false, mode: "off", killSwitch: false, lastError: null });
  const [maximized, setMaximized] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  const [verticalTabs, setVerticalTabs] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [sub, setSub] = useState<SubId | null>(null);
  const [spacesOpen, setSpacesOpen] = useState(true);
  const [split, setSplit] = useState<{
    primaryTabId: string | null;
    secondaryTabId: string | null;
    ratio: number;
  }>({ primaryTabId: null, secondaryTabId: null, ratio: 0.5 });
  /** The rectangle the page view should occupy. */
  const pageRef = useRef<HTMLDivElement>(null);

  const activeTab = tabs.find((t) => t.id === activeId) ?? null;

  /* --------- report the page rectangle whenever it changes --------- */
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;

    const report = (): void => {
      const box = el.getBoundingClientRect();
      void nexus.tabs.setContentBounds({
        x: Math.round(box.left),
        y: Math.round(box.top),
        width: Math.round(box.width),
        height: Math.round(box.height),
      });
    };

    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener("resize", report);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [panel, spacesOpen, verticalTabs]);

  /* ------------------------------ load state ------------------------------ */
  useEffect(() => {
    let alive = true;
    void (async () => {
      const settings = await nexus.settings.get().catch(() => null);
      const list = await nexus.tabs.list({ workspaceId: "" }).catch(() => []);
      if (!alive) return;
      setVerticalTabs(settings?.verticalTabs ?? false);
      setTabs(list);
      setActiveId(list.find(isForegroundTab)?.id ?? list[0]?.id ?? null);

      const wss = await nexus.workspaces.list({ profileId }).catch(() => []);
      if (alive && wss[0]) {
        setProfileId(wss[0].profileId);
        setWorkspace(wss[0]);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------------------- main -> chrome ---------------------------- */
  useEffect(() => {
const offUpdate = nexus.events.on("tabs:onUpdated", (tab) => {
      setTabs((prev) => {
        const i = prev.findIndex((t) => t.id === tab.id);
        if (i === -1) return [...prev, tab];
        const next = prev.slice();
        next[i] = tab;
        return next;
      });

      /*
       * The active tab is whatever main says it is.
       *
       * Previously activeId was only ever set by optimistic local calls, so any
       * activation main initiated - a tab closing and the next being promoted,
       * the command deck, the omnibox tab list - left the highlight stuck on
       * whichever tab the user last clicked. Main is the only process that
       * knows which view is really in front, so it wins.
       */
      if (isForegroundTab(tab)) setActiveId(tab.id);
    });

    const offRemoved = nexus.events.on("tabs:onRemoved", ({ tabId }) => {
      setTabs((prev) => prev.filter((t) => t.id !== tabId));
      setActiveId((cur) => (cur === tabId ? null : cur));
    });

    const offReordered = nexus.events.on("tabs:onReordered", (ordered) => setTabs(ordered));
    const offWorkspace = nexus.events.on("workspaces:onSwitched", (ws) => setWorkspace(ws));

    return () => {
      offUpdate();
      offRemoved();
      offReordered();
      offWorkspace();
    };
  }, []);

  /* --------------------------------- zen --------------------------------- */
  /**
   * Zen mode: the chrome gets out of the way.
   *
   * Not a different page and not a different tab - the same tab, with the
   * strip, the omnibox and the rails hidden. Escape brings it all back.
   */
  const [zen, setZen] = useState(false);

  useEffect(() => {
    void nexus.zen.state().then((s) => setZen(s.active)).catch(() => {});
    const off = nexus.events.on("zen:onChanged", (s) => setZen(s.active));
    return off;
  }, []);

  const toggleZen = useCallback((): void => {
    setZen((cur) => {
      void nexus.zen.set({ active: !cur }).catch(() => {});
      return !cur;
    });
  }, []);

  /* ------------------------------ tab sleeping ------------------------------ */
  /**
   * Which tabs are hibernated, and which are pinned against it.
   *
   * Kept in the chrome so the strip can show a sleeping tab as asleep, and so
   * the command deck can offer to put one to sleep.
   */
  const [sleeping, setSleeping] = useState<
    Record<string, { asleep: boolean; pinned: boolean }>
  >({});

  const refreshSleeping = useCallback((): void => {
    void nexus.tabs
      .sleeping()
      .then((rows) => {
        const next: Record<string, { asleep: boolean; pinned: boolean }> = {};
        for (const r of rows) next[r.tabId] = { asleep: r.asleep, pinned: r.pinned };
        setSleeping(next);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshSleeping();
    /*
      Only the sleep event triggers a refresh.

      This used to also listen to `tabs:onUpdated`, which fires several times
      for every navigation (loading starts, title arrives, favicon arrives).
      Each one meant an IPC round trip, a rebuild of the whole map and a
      re-render of the strip - so the browser did more work as a tab loaded,
      which is exactly backwards.
    */
    const offSleep = nexus.events.on("tabs:onSleepChanged", () => refreshSleeping());
    return offSleep;
  }, [refreshSleeping]);

  /* ------------------------------- actions ------------------------------- */
  const newTab = useCallback(
    (url?: string) => {
      /*
        With no explicit URL the main process decides what a new tab is: it is
        the only place that can read the newTabUrl setting. Sending the old
        hard-coded nexus://newtab here would override that choice.
      */
      void nexus.tabs
        .create({ workspaceId: workspace?.id ?? "", ...(url ? { url } : {}) })
        .then((tab) => setActiveId(tab.id));
    },
    [workspace?.id],
  );

  const activate = useCallback(
    (id: string) => {
      setActiveId(id);
      void nexus.tabs.activate({ tabId: id });
      /*
        Waking a sleeping tab.

        A hibernated tab has no renderer, so activating it has to rebuild the
        view and reload the page. Without this, clicking a moon-marked tab
        would select it and show a blank pane.
      */
      void nexus.tabs
        .wake({ tabId: id })
        .then(() => refreshSleeping())
        .catch(() => {});
    },
    // refreshSleeping is stable (useCallback with no deps).
    [refreshSleeping],
  );

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => prev.filter((t) => t.id !== id));
    void nexus.tabs.close({ tabId: id });
  }, []);

  const navigate = useCallback(
    (input: string) => {
      if (!activeId) return newTab(input);
      void nexus.tabs.navigate({ tabId: activeId, url: input });
    },
    [activeId, newTab],
  );

  /* --------------------------- transient notice --------------------------- */
  /**
   * A short confirmation in the chrome.
   *
   * Keyboard actions mostly happen with focus in a page, where there is nowhere
   * obvious to say "bookmarked". Without a visible result the shortcut looks
   * like it did nothing, which is how a mis-bound key goes unnoticed for
   * months.
   */
  const [flashText, setFlashText] = useState<string | null>(null);
  /** True while the local lock is shut. Covers the whole chrome when set. */
  const [locked, setLocked] = useState(false);
  const flash = useCallback((text: string): void => {
    setFlashText(text);
    window.setTimeout(() => setFlashText((cur) => (cur === text ? null : cur)), 1800);
  }, []);

  /* --------------------------- privacy leaks ----------------------------- */
  /**
   * Privacy leak notifications.
   *
   * Main emits `privacy:leak` when a credential is revealed, an autofill
   * writes a password into a page, a sensitive URL is written to disk, or a
   * secure-origin site is loaded over plain HTTP. Each leak is shown as a
   * pop-up in the chrome - but only while `privacyNotificationsEnabled` is
   * on, and the user can dismiss each one.
   */
  const [privacyLeaks, setPrivacyLeaks] = useState<Array<{
    id: string;
  } & IpcEventPayload<"privacy:leak">>>([]);
  const privacyNotifications = settings?.privacyNotificationsEnabled ?? true;

  useEffect(() => {
    const unsub = nexus.events.on("privacy:leak", (leak) => {
      if (!privacyNotifications) return;
      const id = `leak-${leak.at}-${Math.random().toString(36).slice(2)}`;
      setPrivacyLeaks((prev) => [{ id, ...leak }, ...prev].slice(0, 10));
      // Auto-dismiss after 10 seconds so a leak does not block the chrome for
      // ever - the user can still dismiss it sooner.
      window.setTimeout(() => {
        setPrivacyLeaks((prev) => prev.filter((l) => l.id !== id));
      }, 10_000);
    });
    return () => unsub();
  }, [privacyNotifications]);

  const dismissLeak = (id: string): void => {
    setPrivacyLeaks((prev) => prev.filter((l) => l.id !== id));
  };

  /**
   * Blocked navigations.
   *
   * The guard in the main process refuses `javascript:`, `file:` and the rest,
   * but a refused link otherwise looks like a broken one - nothing happens and
   * nothing says why. The reason is worded in the main process next to the
   * decision, so the notice cannot describe a different rule than the one
   * enforced.
   */
  useEffect(() => {
    const unsub = nexus.events.on("page:onNavigationBlocked", (blocked) => {
      flash(blocked.reason);
    });
    return () => unsub();
  }, [flash]);

  const leakIcon = (kind: string): string => {
    switch (kind) {
      case "credential-revealed": return "◉";
      case "credential-filled": return "◐";
      case "sensitive-url": return "▲";
      case "insecure-connection": return "⚠";
      default: return "•";
    }
  };

  /* --------------------------------- gate -------------------------------- */
  /**
   * Ask main whether the app is locked.
   *
   * Asked rather than assumed, because the answer depends on whether a
   * passphrase has been set at all - which can change from the Accounts panel
   * while the chrome is open.
   */
  const refreshGate = useCallback((): void => {
    void nexus.auth
      .state()
      .then((s) => setLocked(s.locked))
      .catch(() => {});
  }, []);
  useEffect(refreshGate, [refreshGate]);

  /*
   * Re-check the gate while the chrome is open.
   *
   * The gate can close without the renderer doing anything: the idle
   * auto-lock (`vaultAutoLockSeconds`) shuts it in the main process. Without
   * this poll the overlay would only appear after the next failed vault call,
   * which looks like a bug rather than a lock. One cheap IPC every fifteen
   * seconds is a fair price for a lock that visibly engages.
   */
  useEffect(() => {
    const timer = window.setInterval(refreshGate, 15_000);
    return () => window.clearInterval(timer);
  }, [refreshGate]);

  /* ------------------------------ split view ------------------------------ */
  /**
   * The split state comes from main, not from a local copy.
   *
   * The chrome used to track it itself, which meant the two could disagree -
   * and main is the only process that knows which views are actually on
   * screen. Reading it back after every change keeps the "Exit split view"
   * command honest.
   */
  const refreshSplit = useCallback((): void => {
    void nexus.tabs
      .getSplitView()
      .then((s) => setSplit(s))
      .catch(() => {});
  }, []);
  useEffect(() => {
    refreshSplit();
  }, [refreshSplit]);

  /* --------------------------------- vpn --------------------------------- */
  /**
   * The VPN indicator reflects the tunnel service, not a local guess.
   *
   * It used to flip optimistically the instant it was clicked and never looked
   * at the result, so a failed connect still painted a connected padlock. It
   * now reads real state, and reports the failure instead of swallowing it.
   */
  const refreshVpn = useCallback((): void => {
    void nexus.vpn
      .status()
      .then((s) =>
        setVpn({
          connected: s.connected,
          mode: s.mode,
          killSwitch: s.killSwitch,
          lastError: s.lastError,
        }),
      )
      .catch(() => {});
  }, []);
  useEffect(refreshVpn, [refreshVpn]);

  const toggleVpn = useCallback((): void => {
    void (vpn.connected ? nexus.vpn.disconnect() : nexus.vpn.connect({ region: "auto" }))
      .then(() => refreshVpn())
      .catch((err: unknown) => {
        refreshVpn();
        flash(String(err instanceof Error ? err.message : err));
      });
  }, [flash, refreshVpn, vpn.connected]);

  /* ------------------------------ shortcuts ------------------------------ */
  useEffect(() => {
    /**
     * Chrome keyboard shortcuts.
     *
     * Two rules this follows, both learned the hard way:
     *
     *  1. Do not steal a shortcut while the user is typing. Ctrl+C in an input
     *     has to copy the selection, not tell the page to do something. Only
     *     the browser-level keys (T, W, N, 1-9, Tab...) are unconditional.
     *
     *  2. Anything that acts on the PAGE - copy, cut, paste, zoom, print - is
     *     forwarded to the active view in main. The chrome is a React shell,
     *     so handling Ctrl+C here would copy the tab strip.
     *
     * Bindings follow what every other browser uses, deliberately. Ctrl+D
     * bookmarks in Chrome, Firefox and Edge; binding it to "pin tab" here
     * meant a user pressing Ctrl+D to bookmark a page silently pinned their
     * tabs instead, collapsing them to favicon-only buttons with no titles and
     * no obvious way back.
     */
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const alt = e.altKey;
      const k = e.key.toLowerCase();

      // A focused text field owns its own editing keys.
      const el = document.activeElement as HTMLElement | null;
      const typing =
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);

      /* ----------------------------- tabs ----------------------------- */

      // Ctrl+1..9 jumps to that tab; Ctrl+0 jumps to the last one.
      if (mod && !alt && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const n = Number(e.key);
        const target = n === 0 ? tabs[tabs.length - 1] : tabs[n - 1];
        if (target) activate(target.id);
        return;
      }

      // Ctrl+Tab / Ctrl+Shift+Tab cycle forwards and back, moving the relative
      // to the active tab so the behaviour matches every other browser.
      if (mod && e.key === "Tab") {
        e.preventDefault();
        if (tabs.length === 0) return;
        const at = tabs.findIndex((t) => t.id === activeId);
        const dir = shift ? -1 : 1;
        const next = (at + dir + tabs.length) % tabs.length;
        activate(tabs[next]!.id);
        return;
      }

      if (mod && (e.key === "PageDown" || e.key === "PageUp")) {
        e.preventDefault();
        if (tabs.length === 0) return;
        const at = tabs.findIndex((t) => t.id === activeId);
        const dir = e.key === "PageDown" ? 1 : -1;
        const next = (at + dir + tabs.length) % tabs.length;
        activate(tabs[next]!.id);
        return;
      }

      // Alt+1..9 switches tabs too, and Alt+Left/Right walks history.
      if (alt && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const target = Number(e.key) === 0 ? tabs[tabs.length - 1] : tabs[Number(e.key) - 1];
        if (target) activate(target.id);
        return;
      }

      if (alt && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        void (e.key === "ArrowLeft"
          ? nexus.tabs.goBack({})
          : nexus.tabs.goForward({}));
        return;
      }

      if (mod && k === "t") {
        // Ctrl+Shift+T reopens a closed tab and must be tested before Ctrl+T,
        // or the shift branch is unreachable dead code.
        if (shift) {
          e.preventDefault();
          void nexus.tabs.reopenClosed().catch(() => {});
        } else {
          e.preventDefault();
          newTab();
        }
        return;
      }

      if (mod && k === "w" && !shift) {
        e.preventDefault();
        if (activeId) closeTab(activeId);
        return;
      }

      if (mod && k === "n" && !shift) {
        e.preventDefault();
        void nexus.windows.create({});
        return;
      }

      /* ---------------------------- chrome ---------------------------- */

      if (mod && k === "l") {
        e.preventDefault();
        document
          .querySelector<HTMLInputElement>('[aria-label="Address and search bar"]')
          ?.focus();
        return;
      }

      // Ctrl+D is bookmark, everywhere. Pin moved to Ctrl+Shift+P (Firefox).
      if (mod && k === "d" && !shift) {
        e.preventDefault();
        const tab = tabs.find((t) => t.id === activeId);
        if (!tab) return;
        void nexus.bookmarks
          .create({ url: tab.url, title: tab.title || tab.url, parentId: null })
          .then(() => flash("Bookmarked"))
          .catch(() => flash("Could not bookmark this page"));
        return;
      }

      if (mod && shift && k === "p") {
        e.preventDefault();
        if (activeId) void nexus.tabs.pin({ tabId: activeId });
        return;
      }

      if (mod && k === "r") {
        e.preventDefault();
        if (shift) void nexus.page.reloadHard();
        else void nexus.tabs.reload({});
        return;
      }

      if (mod && k === "j") {
        e.preventDefault();
        newTab("nexus://downloads");
        return;
      }

      if (mod && k === "h") {
        e.preventDefault();
        newTab("nexus://history");
        return;
      }

      if (mod && shift && k === "o") {
        e.preventDefault();
        newTab("nexus://bookmarks");
        return;
      }

      // The command deck already advertised Ctrl+O; it had no binding.
      if (mod && k === "o") {
        e.preventDefault();
        setGridOpen(true);
        return;
      }

      if (mod && k === "b") {
        // Ctrl+Shift+B is the launcher; it must be checked before Ctrl+B,
        // which toggles the bookmarks panel.
        if (shift) setLauncherOpen((v) => !v);
        else setPanel((v) => (v === "go" ? null : "go"));
        e.preventDefault();
        return;
      }

      if (mod && k === "f") {
        e.preventDefault();
        setFindOpen(true);
        return;
      }

      if (mod && k === "k") {
        e.preventDefault();
        setDeckOpen((v) => !v);
        return;
      }

      // Ctrl+Shift+Z - zen mode. Deliberately a chord, because a bare key
      // would fight with the page: the user is typing into it.
      if (mod && shift && k === "z") {
        e.preventDefault();
        toggleZen();
        return;
      }

      /*
        Shift+Escape - the task manager.

        Chrome's shortcut, and a good one: the moment a browser feels slow,
        the question is always "which tab is it?", and this answers it.

        Not while typing - Escape belongs to whatever field has focus.
      */
      if (shift && e.key === "Escape" && !mod && !alt && !typing) {
        e.preventDefault();
        newTab("nexus://tasks");
        return;
      }

      if (mod && k === "p") {
        e.preventDefault();
        void nexus.page.print().catch(() => flash("Could not open the print dialog"));
        return;
      }

      if (mod && k === "s") {
        e.preventDefault();
        const tab = tabs.find((t) => t.id === activeId);
        void nexus.page
          .savePdf({ suggestedName: (tab?.title || "page").slice(0, 80) })
          .then((r) => {
            if (r.saved) flash("Saved");
          })
          .catch((err: unknown) => flash(String(err)));
        return;
      }

      /* --------------------------- clipboard -------------------------- */

      // Forwarded to the page rather than handled here. Skipped while typing
      // so a text field keeps its own native copy/paste.
      if (mod && !shift && !alt && !typing && "cvxa".includes(k)) {
        e.preventDefault();
        const op = { c: "copy", x: "cut", v: "paste", a: "selectAll" } as const;
        void nexus.page.edit({ op: op[k as keyof typeof op] });
        return;
      }

      /* ----------------------------- zoom ----------------------------- */

      if (mod && (e.key === "+" || e.key === "=" )) {
        e.preventDefault();
        void nexus.page.zoom({ action: "in" });
        return;
      }
      if (mod && e.key === "-") {
        e.preventDefault();
        void nexus.page.zoom({ action: "out" });
        return;
      }
      if (mod && e.key === "0" && !shift) {
        e.preventDefault();
        void nexus.page.zoom({ action: "reset" });
        return;
      }

      /* --------------------------- data wipe -------------------------- */

      if (mod && shift && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        void nexus.dialogs
          .confirm({
            title: "Clear browsing data",
            message: "This clears history, downloads, cookies and cache.",
          })
          .then((ok) => {
            if (!ok) return;
            return nexus.data
              .clear({ history: true, downloads: true, cookies: true, cache: true })
              .then(() => flash("Browsing data cleared"));
          });
        return;
      }

      /* ---------------------------- escape ---------------------------- */

      // Escape does two things, in order: it stops a page that is still
      // loading, and only then does it close whatever panel is open. That
      // ordering matters - a user pressing Escape to abandon a slow page
      // should not have to dismiss a panel first.
      if (e.key === "Escape") {
        // Zen mode first: it hides the chrome, so Escape has to be the way
        // back out of it before anything else can be closed.
        if (zen) {
          e.preventDefault();
          toggleZen();
          return;
        }
        const loading = tabs.find((t) => t.id === activeId)?.isLoading;
        if (loading) {
          e.preventDefault();
          void nexus.page.stop();
          return;
        }
        if (deckOpen) setDeckOpen(false);
        else if (launcherOpen) setLauncherOpen(false);
        else if (gridOpen) setGridOpen(false);
        else if (recentOpen) setRecentOpen(false);
        else if (findOpen) setFindOpen(false);
        else if (panel) setPanel(null);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    activeId,
    activate,
    closeTab,
    deckOpen,
    findOpen,
    gridOpen,
    launcherOpen,
    newTab,
    panel,
    recentOpen,
    tabs,
    // Zen mode owns the Escape key while it is on, so the handler has to
    // know about it.
    zen,
    toggleZen,
    flash,
  ]);

  /* ---------------------------- command deck ---------------------------- */
  const commands: Command[] = [
    { id: "newtab", title: "New tab", section: "Tabs", run: () => newTab() },
    {
      id: "grid-search",
      title: "Search across all tabs (Grid Search)",
      hint: "Ctrl+O",
      section: "Tabs",
      run: () => setGridOpen(true),
    },
    {
      id: "find",
      title: "Find in page",
      hint: "Ctrl+F",
      section: "Tabs",
      run: () => setFindOpen(true),
    },
    {
      id: "pin",
      title: activeId ? "Pin / unpin this tab" : "Pin tab",
      section: "Tabs",
      run: () => activeId && void nexus.tabs.pin({ tabId: activeId }),
    },
    {
      id: "mute",
      title: "Mute / unmute this tab",
      section: "Tabs",
      run: () => activeId && void nexus.tabs.mute({ tabId: activeId }),
    },
    {
      id: "group",
      title: "Group the current tab",
      section: "Tabs",
      run: () => activeId && void nexus.tabs.group({ tabIds: [activeId] }),
    },
    {
      id: "vertical",
      title: verticalTabs ? "Use horizontal tabs" : "Use vertical tabs",
      section: "View",
      run: async () => {
        const next = !verticalTabs;
        setVerticalTabs(next);
        await nexus.settings.update({ patch: { verticalTabs: next } });
      },
    },
    {
      id: "split",
      title: split.secondaryTabId
        ? "Exit split view"
        : "Split view with the next tab",
      section: "View",
      run: async () => {
        if (split.secondaryTabId) {
          setSplit(await nexus.tabs.clearSplitView());
          refreshSplit();
          return;
        }
        const other = tabs.find((t) => t.id !== activeId);
        if (!activeId || !other) return;
        setSplit(
          await nexus.tabs.setSplitView({
            primaryTabId: activeId,
            secondaryTabId: other.id,
            ratio: 0.5,
          }),
        );
        refreshSplit();
      },
    },
    {
      id: "recent",
      title: "Recently closed tabs",
      section: "View",
      run: () => setRecentOpen(true),
    },
    {
      id: "sleep-tab",
      title: "Put this tab to sleep",
      hint: "free its memory",
      section: "Tabs",
      run: () => {
        if (!activeId) return;
        void nexus.tabs.hibernate({ tabId: activeId }).then(() => {
          flash("Tab asleep — click it to wake it");
          refreshSleeping();
        });
      },
    },
    {
      id: "wake-tab",
      title: "Wake every sleeping tab",
      section: "Tabs",
      run: () => {
        const asleep = Object.entries(sleeping)
          .filter(([, v]) => v.asleep)
          .map(([id]) => id);
        for (const id of asleep) void nexus.tabs.wake({ tabId: id });
        refreshSleeping();
      },
    },
    {
      id: "pin-sleep",
      title: "Keep this tab awake",
      hint: "never sleep it automatically",
      section: "Tabs",
      run: () => {
        if (!activeId) return;
        const pinned = sleeping[activeId]?.pinned ?? false;
        void nexus.tabs
          .setSleeping({ tabId: activeId, pinned: !pinned })
          .then(() => {
            flash(pinned ? "This tab may sleep again" : "This tab will stay awake");
            refreshSleeping();
          });
      },
    },
    {
      id: "zen",
      title: zen ? "Leave zen mode" : "Zen mode",
      hint: "hide the chrome",
      section: "View",
      run: toggleZen,
    },
    {
      id: "reader",
      title: "Reader mode",
      hint: "distraction free",
      section: "View",
      run: () => activeId && void nexus.tabs.openReader({ tabId: activeId }),
    },
    {
      id: "copy-article",
      title: "Copy this article as text",
      hint: "for notes and clips",
      section: "View",
      run: async () => {
        if (!activeId) return;
        try {
          const article = await nexus.tabs.extractArticle({ tabId: activeId });
          if (!article.readable) {
            flash("No article could be found on this page");
            return;
          }
          // The clipboard write goes through the page's own webContents so it
          // lands in the real system clipboard rather than a renderer-only one.
          await navigator.clipboard.writeText(
            `${article.title}\n${article.byline ? `${article.byline}\n` : ""}\n${article.text}`,
          );
          flash(`Copied ${article.wordCount} words`);
        } catch (err) {
          flash(String(err instanceof Error ? err.message : err));
        }
      },
    },
    {
      id: "save-html",
      title: "Save page as HTML",
      hint: "download the rendered page",
      section: "View",
      run: async () => {
        if (!activeId) return;
        try {
          const r = await nexus.devtools.exportPage({ tabId: activeId, kind: "html" });
          flash(r.saved ? `Saved to ${r.path}` : "Save cancelled");
        } catch (err) {
          flash(String(err instanceof Error ? err.message : err));
        }
      },
    },
    {
      id: "css-audit",
      title: "Audit this page's CSS",
      hint: "nexus://css",
      section: "View",
      run: () => newTab("nexus://css"),
    },
    {
      id: "rename-tab",
      title: "Rename this tab",
      hint: "a title of your own",
      section: "Tabs",
      run: async () => {
        const tab = tabs.find((t) => t.id === activeId);
        if (!tab) return;
        const name = await nexus.dialogs.prompt({
          title: "Rename this tab",
          message: "Give the tab a name you will recognise.",
          default: tab.title,
        });
        if (!name || !name.trim()) return;
        await nexus.tabs.update({ tabId: tab.id, patch: { title: name.trim() } });
        flash("Tab renamed");
      },
    },
    {
      id: "open-external",
      title: "Open this page in your default browser",
      section: "View",
      run: () => {
        const tab = tabs.find((t) => t.id === activeId);
        if (!tab) return;
        if (tab.url.startsWith("nexus://")) {
          flash("Internal pages have no outside address");
          return;
        }
        void nexus.shell
          .openExternal({ url: tab.url })
          .then(() => flash("Opened in your default browser"))
          .catch(() => flash("Your system refused to open that address"));
      },
    },
    { id: "sidebar", title: "Toggle the hub", hint: "Ctrl+B", section: "View", run: () => setPanel((v) => (v ? null : "go")) },
    { id: "store", title: "Nexus Store", section: "View", run: () => { setSub("store"); setPanel("get"); } },
    { id: "gaming", title: "Gaming hub", section: "View", run: () => { setSub("gaming"); setPanel("go"); } },
    { id: "cookies", title: "Cookie manager", section: "Privacy", run: () => { setSub("cookies"); setPanel("guard"); } },
    { id: "memory", title: "Memory panel", section: "View", run: () => { setSub("memory"); setPanel("system"); } },
    {
      id: "devtools",
      title: "Developer tools",
      hint: "inspect",
      section: "Developer",
      run: async () => {
        const r = await nexus.devtools.toggle({ tabId: activeId });
        if (r.reason) {
          await nexus.dialogs.alert({ title: "Developer tools", message: r.reason });
        }
      },
    },
    {
      id: "devtools-ui",
      title: "Inspect the browser UI",
      section: "Developer",
      run: async () => {
        const r = await nexus.devtools.open({ tabId: null });
        if (r.reason) {
          await nexus.dialogs.alert({ title: "Developer tools", message: r.reason });
        }
      },
    },
    {
      id: "devtools-close",
      title: "Close developer tools",
      section: "Developer",
      run: () => void nexus.devtools.close(),
    },
    {
      id: "spaces-toggle",
      title: spacesOpen ? "Hide spaces rail" : "Show spaces rail",
      section: "View",
      run: () => setSpacesOpen((v) => !v),
    },
    { id: "fullscreen", title: "Toggle full screen", section: "View", run: () => void nexus.windows.toggleMaximize() },
    {
      id: "task-manager",
      title: "Task manager",
      hint: "which tab is using the CPU (Shift+Esc)",
      section: "Developer",
      run: () => newTab("nexus://tasks"),
    },
    {
      id: "zoom-in",
      title: "Zoom in",
      hint: "this site only, and remembered",
      section: "View",
      run: () => {
        if (!activeId) return;
        void nexus.zoom
          .step({ tabId: activeId, direction: "in" })
          .then((z) => flash(`Zoom ${Math.round(z.zoom * 100)}%`))
          .catch(() => {});
      },
    },
    {
      id: "zoom-out",
      title: "Zoom out",
      hint: "this site only, and remembered",
      section: "View",
      run: () => {
        if (!activeId) return;
        void nexus.zoom
          .step({ tabId: activeId, direction: "out" })
          .then((z) => flash(`Zoom ${Math.round(z.zoom * 100)}%`))
          .catch(() => {});
      },
    },
    {
      id: "zoom-reset",
      title: "Reset zoom",
      hint: "back to 100%",
      section: "View",
      run: () => {
        if (!activeId) return;
        void nexus.zoom
          .reset({ tabId: activeId })
          .then(() => flash("Zoom reset"))
          .catch(() => {});
      },
    },
    {
      id: "internal-pages",
      title: "Internal pages",
      hint: "every nexus:// address the browser understands",
      section: "Navigate",
      run: () => newTab("nexus://urls"),
    },
    {
      id: "brand",
      title: "Brand book",
      hint: "the mark, the palette and the rules",
      section: "Navigate",
      run: () => newTab("nexus://brand"),
    },
    {
      id: "dashboard",
      title: "Dashboard",
      hint: "documents, presentations, forms",
      section: "Navigate",
      run: () => newTab("nexus://dashboard"),
    },
    {
      id: "dashboard-new-doc",
      title: "New document",
      hint: "blank document",
      section: "Navigate",
      run: () => void nexus.dashboard.create({ type: "doc", title: "Untitled document", content: { body: "" } }).then((d) => {
        void newTab(`nexus://doc/${d.document.id}`);
      }),
    },
    {
      id: "dashboard-new-presentation",
      title: "New presentation",
      hint: "blank slide deck",
      section: "Navigate",
      run: () => void nexus.dashboard.create({ type: "presentation", title: "Untitled presentation", content: { slides: [] } }).then((d) => {
        void newTab(`nexus://presentation/${d.document.id}`);
      }),
    },
    {
      id: "dashboard-new-form",
      title: "New form",
      hint: "blank form",
      section: "Navigate",
      run: () => void nexus.dashboard.create({ type: "form", title: "Untitled form", content: { fields: [], submissions: [] } }).then((d) => {
        void newTab(`nexus://form/${d.document.id}`);
      }),
    },
    {
      id: "newtab-page",
      title: "Open Nexus Grid (new tab)", section: "Navigate", run: () => newTab("nexus://newtab") },
    { id: "settings", title: "Settings", section: "Navigate", run: () => newTab("nexus://settings") },
    { id: "history", title: "History", section: "Navigate", run: () => newTab("nexus://history") },
    { id: "bookmarks", title: "Bookmarks", section: "Navigate", run: () => newTab("nexus://bookmarks") },
    { id: "downloads", title: "Downloads", section: "Navigate", run: () => newTab("nexus://downloads") },
    { id: "shield", title: "Nexus Shield", section: "Navigate", run: () => newTab("nexus://shield") },
    { id: "addons", title: "Addons", section: "Navigate", run: () => newTab("nexus://addons") },
    { id: "themes", title: "Themes", section: "Navigate", run: () => newTab("nexus://themes") },
    { id: "workspaces", title: "Spaces (workspaces)", section: "Navigate", run: () => newTab("nexus://workspaces") },
    { id: "ai", title: "AI assistant", section: "Navigate", run: () => newTab("nexus://ai") },
    {
      id: "capture",
      title: "Capture this page",
      hint: "PNG",
      section: "Capture",
      run: () => void nexus.capture.page(),
    },
    {
      id: "capture-viewport",
      title: "Capture the viewport",
      section: "Capture",
      run: () => void nexus.capture.viewport(),
    },
    {
      id: "eco-mode",
      title: ecoMode ? "Disable Eco Mode" : "Enable Eco Mode",
      section: "View",
      run: async () => {
        await nexus.settings.update({ patch: { ecoMode: !ecoMode } });
      },
    },
    {
      id: "ram-cap",
      title: `RAM cap: ${ramCap}`,
      hint: "Adjust max warm renderers",
      section: "View",
      run: async () => {
        const newCap = Math.max(1, Math.min(40, ramCap + 1));
        await nexus.settings.update({ patch: { ramCap: newCap } });
      },
    },
    {
      id: "low-power",
      title: lowPower ? "Turn off low power mode" : "Turn on low power mode",
      hint: "drops the frosted-glass effects",
      section: "View",
      run: async () => {
        await nexus.settings.update({ patch: { lowPowerMode: !lowPower } });
      },
    },
    {
      id: "auto-sleep",
      title: `Sleep idle tabs after ${settings?.autoSleepMinutes ?? 5} min`,
      hint: "frees the memory of background tabs",
      section: "View",
      run: async () => {
        const current = settings?.autoSleepMinutes ?? 5;
        // 0 (off), 1, 5, 15, 30 - and back round to 0.
        const options = [0, 1, 5, 15, 30];
        const next = options[(options.indexOf(current) + 1) % options.length] ?? 5;
        await nexus.settings.update({ patch: { autoSleepMinutes: next } });
      },
    },
    {
      id: "sleep-idle-now",
      title: "Put idle tabs to sleep now",
      hint: "free their memory straight away",
      section: "Tabs",
      run: () => {
        void nexus.power
          .sweep()
          .then((n) => flash(n === 1 ? "1 tab put to sleep" : `${n} tabs put to sleep`))
          .catch(() => {});
      },
    },
    {
      id: "passwords",
      title: "Password manager",
      section: "Privacy",
      run: () => newTab("nexus://passwords"),
    },
    {
      id: "vpn",
      title: vpn.connected ? "Disconnect Nexus VPN" : "Connect Nexus VPN",
      section: "Privacy",
      run: toggleVpn,
    },
    {
      id: "shield-toggle",
      title: "Toggle Nexus Shield",
      section: "Privacy",
      run: () =>
        void nexus.shield
          .stats()
          .then((s) => nexus.shield.setEnabled({ enabled: !s.enabled })),
    },
    {
      id: "clear",
      title: "Clear browsing data",
      section: "Privacy",
      run: async () => {
        const ok = await nexus.dialogs.confirm({
          title: "Clear browsing data",
          message: "This clears history, downloads, cookies and cache.",
        });
        if (ok) {
          await nexus.data.clear({
            history: true,
            downloads: true,
            cookies: true,
            cache: true,
          });
        }
      },
    },
  ];

  return (
    <div
      className={`nx-browser-shell relative flex h-full w-full overflow-hidden bg-bg${
        lowPower ? " nx-low-power" : ""
      }`}
    >
      {/* Sits above everything: a permission decision must never be buried. */}
      <PermissionPrompt />
      <ContextMenu />
      <LauncherPanel
        open={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        onNavigate={navigate}
      />
      <AutofillBar />
      {/* Last, so it sits above every panel. */}
      {locked && <SignInGate onUnlocked={() => setLocked(false)} />}
      {/*
        Bottom-centre notices.

        One column, so several privacy leaks (or a leak and a flash) stack
        instead of drawing on top of each other at the same absolute position.
        The container ignores the pointer; each dismissable toast opts back in.
      */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-[950] flex flex-col items-center gap-2">
        {privacyLeaks.map((leak) => {
          const kindLabel = {
            "credential-revealed": "Credential revealed",
            "credential-filled": "Credential filled",
            "sensitive-url": "Sensitive URL stored",
            "insecure-connection": "Insecure connection",
          }[leak.kind] ?? leak.kind;
          return (
            <div
              key={leak.id}
              role="alert"
              aria-live="polite"
              className="nx-glass pointer-events-auto flex min-w-[260px] items-start gap-2 rounded-md border border-border/60 px-3 py-2 text-[12px] leading-snug"
            >
              <span className="mt-0.5 shrink-0">{leakIcon(leak.kind)}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1">
                  <span className="truncate font-semibold text-accent">{kindLabel}</span>
                  <span className="truncate text-[10px] text-fg-muted">{leak.origin}</span>
                </div>
                <p className="mt-0.5 truncate text-fg-muted">{leak.detail}</p>
              </div>
              <button
                onClick={() => void dismissLeak(leak.id)}
                className="ml-2 shrink-0 p-0.5 text-fg-muted opacity-60 hover:opacity-100"
                aria-label="Dismiss"
              >
                ×
              </button>
            </div>
          );
        })}
        {flashText && (
          <div
            role="status"
            aria-live="polite"
            className="nx-glass pointer-events-none rounded-md px-3 py-1.5 text-[12px] text-accent"
          >
            {flashText}
          </div>
        )}
      </div>

      {/*
        The way out of zen mode.

        Escape works, and Ctrl+Shift+Z works, but a mode that hides every
        control should not hide its own exit. This is a small, quiet target
        that fades away when the pointer is elsewhere, so it does not compete
        with the page.
      */}
      {zen && (
        <button
          onClick={toggleZen}
          className="nx-glass nx-zen-exit absolute right-3 top-3 z-[900] inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] text-fg-muted transition-opacity"
          title="Leave zen mode (Escape)"
          aria-label="Leave zen mode"
        >
          <IconClose className="h-3 w-3" />
          zen
        </button>
      )}
      {!zen && verticalTabs ? (
        <VerticalTabs
          tabs={tabs}
          activeId={activeId}
          onActivate={activate}
          onClose={closeTab}
          onNewTab={() => newTab()}
        />
      ) : null}

      {/* LEFT: hub rail + expandable panel */}
      <div className={`relative flex${zen ? " hidden" : ""}`}>
        <span className="nx-rail-lines" aria-hidden />
        <NexusRail
          panel={panel}
          sub={sub}
          onPanel={setPanel}
          onSub={setSub}
          onClose={() => setPanel(null)}
          onNavigate={navigate}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Row 1 - window controls + tab strip */}
        <div className={`nx-chrome-topbar nx-drag flex h-[42px] shrink-0 items-center gap-2 border-b border-border bg-surface px-2${zen ? " hidden" : ""}`}>
          <div className="nx-nodrag flex shrink-0 items-center gap-1 pl-1">
            <span className="nx-gradient-text mr-1 select-none text-[12px] font-black tracking-[0.2em]">
              NEXUS
            </span>
            <button
              onClick={() => setPanel(panel ? null : "go")}
              className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
              aria-label="Toggle the hub"
              aria-expanded={panel !== null}
              title="Hub (Ctrl+B)"
            >
              <IconPanelLeft />
            </button>
            <button
              onClick={() => setLauncherOpen(true)}
              className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
              aria-label="Open the Nexus launcher"
              aria-expanded={launcherOpen}
              title="Nexus launcher (Ctrl+Shift+B)"
            >
              <IconGrid />
            </button>
          </div>

          <TabStrip
            tabs={verticalTabs ? [] : tabs}
            activeId={activeId}
            onActivate={activate}
            onClose={closeTab}
            onNewTab={() => newTab()}
            sleeping={sleeping}
          />

          <div className="nx-nodrag flex shrink-0 items-center gap-1.5">
            <button
              onClick={toggleVpn}
              className="nx-btn nx-vpn-pill"
              data-connected={vpn.connected}
              aria-pressed={vpn.connected}
              title={
                vpn.connected
                  ? `Routing through your tunnel (kill switch ${vpn.killSwitch ? "on" : "OFF"})`
                  : "Route traffic through your configured proxy endpoint"
              }
            >
              <span
                className={`nx-dot ${vpn.connected ? "nx-dot-pulse" : "opacity-50"}`}
                aria-hidden
              />
              VPN
            </button>

            <div className="ml-0.5 flex items-center">
              <button
                className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
                aria-label="New window"
                title="New window (Ctrl+N)"
                onClick={() => void nexus.windows.create({})}
              >
                <IconNewWindow />
              </button>
              <button
                className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
                aria-label="Minimize window"
                onClick={() => void nexus.windows.minimize()}
              >
                <IconMinus />
              </button>
              <button
                className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
                aria-label={maximized ? "Restore window" : "Maximize window"}
                onClick={async () => {
                  const s = await nexus.windows.toggleMaximize();
                  setMaximized(s.maximized);
                }}
              >
                {maximized ? <IconRestore /> : <IconMaximize />}
              </button>
              <button
                className="nx-btn nx-btn-ghost nx-icon-btn nx-close-btn h-7 w-7"
                aria-label="Close window"
                onClick={async () => {
                  /*
                   * Close THIS window.
                   *
                   * The list holds every window in the session, and taking
                   * list[0] closed whichever was created first - so with two
                   * windows open, the close button of the second one closed
                   * the first. Clicking the button focuses this window, so the
                   * focused entry is the one it belongs to.
                   */
                  const list = await nexus.windows.list();
                  const mine = list.find((w) => w.focused) ?? list[0];
                  if (mine) await nexus.windows.close({ windowId: mine.windowId });
                }}
              >
                <IconClose />
              </button>
            </div>
          </div>
        </div>

        {/* Row 2 - omnibox */}
        <div className={`nx-omnibox-row flex h-[50px] shrink-0 items-center gap-3 border-b border-border bg-bg px-3${zen ? " hidden" : ""}`}>
          <Omnibox
            activeTabId={activeId}
            activeUrl={activeTab?.url ?? ""}
            activeTitle={activeTab?.title ?? ""}
            onNavigate={navigate}
          />
        </div>

        {/* Page viewport. Intentionally empty: the active tab's WebContentsView
            is composited underneath this rectangle by the main process. */}
        <div ref={pageRef} className="min-h-0 flex-1 bg-bg" aria-hidden />
      </div>

      {/* RIGHT: workspaces */}
      <div className={`relative flex${zen ? " hidden" : ""}`}>
        <WorkspaceRail
          open={spacesOpen}
          profileId={profileId}
          onClose={() => setSpacesOpen(false)}
        />
        <span className="nx-rail-edge" aria-hidden />
      </div>

      {/* Overlays live outside the flex column so a fixed/absolute child is
          never clipped or offset by the chrome's own layout. */}
      <FindBar open={findOpen} onClose={() => setFindOpen(false)} />

      {gridOpen ? (
        <GridSearchPanel
          onPick={activate}
          onClose={() => setGridOpen(false)}
        />
      ) : null}

      <RecentlyClosedPanel
        open={recentOpen}
        onClose={() => setRecentOpen(false)}
        onReopen={(id, url) => {
          // No local setActiveId: the tab strip reads the active tab
          // from tabs:onUpdated, so main is the single source of truth.
          // The catch covers a tab closed since this list was opened.
          void nexus.tabs.activate({ tabId: id }).catch(() => newTab(url));
        }}
      />

      <CommandDeck
        open={deckOpen}
        onClose={() => setDeckOpen(false)}
        commands={commands}
      />
    </div>
  );
}
